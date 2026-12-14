import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowUpRight, Check, CircleCheck, Download, Link2, Play, Plus, ScanLine, Sparkles, Square, UserRound } from 'lucide-react';
import { APIError, json, message } from '../src/http';
import { Brand, Feedback, LanguagePicker, LanguageProvider, ThemePicker, useLocale } from '../src/ui';
import { quizText, type QuizKey } from './copy';
import '../src/common.css';
import './quiz.css';

const api = '/api/v1/quiz/run';
const validURL = /^https:\/\/naurok\.com\.ua\/test\/join\/?\?gamecode=[0-9]{6,9}$/;
const validName = /^\p{L}[\p{L}\p{M}.'’ʼ-]*( \p{L}[\p{L}\p{M}.'’ʼ-]*)*$/u;
const counts = ['total', 'correct', 'incorrect', 'partial', 'skipped'] as const;
type Stats = Partial<Record<typeof counts[number] | 'grade' | 'maxGrade' | 'points' | 'maxPoints' | 'percent', number>>;
type Session = { quizEnabled: boolean; demo: boolean; csrfToken: string };
type Status = {
  id?: string; step: number; action: string; note: string; elapsedSeconds: number; result?: Stats;
  state: 'idle' | 'running' | 'done' | 'stopped' | 'model' | 'stalled' | 'access' | 'browser' | 'blocked' | 'limit';
};
const idle: Status = { state: 'idle', step: 0, action: '', note: '', elapsedSeconds: 0 };

function useQuizText() {
  const { lang } = useLocale();
  return (key: QuizKey) => quizText(lang, key);
}

function StatsPanel({ status }: { status: Status }) {
  const { lang } = useLocale();
  const q = useQuizText();
  const { result = {}, elapsedSeconds: seconds } = status;
  const format = new Intl.NumberFormat(lang, { maximumFractionDigits: 3 });
  const score = (value: number, max?: number) => <>{format.format(value)}{max != null && <small> / {format.format(max)}</small>}</>;
  return <section className="quiz-stats" aria-labelledby="stats-title">
    <h2 id="stats-title" className="p-title">{q('statistics')}</h2>
    <dl>
      {result.grade != null && <div className="quiz-grade"><dt>{q('grade')}</dt><dd>{score(result.grade, result.maxGrade)}</dd></div>}
      {result.points != null && <div><dt>{q('points')}</dt><dd>{score(result.points, result.maxPoints)}</dd></div>}
      {result.percent != null && <div><dt>{q('percent')}</dt><dd>{format.format(result.percent)}%</dd></div>}
      {counts.map((key) => result[key] != null && <div key={key} className={'quiz-' + key}><dt>{q(key)}</dt><dd>{result[key]}</dd></div>)}
      <div><dt>{q('duration')}</dt><dd>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</dd></div>
    </dl>
    {result.grade == null && result.points == null && result.percent == null && <p className="p-sub">{q('noGrade')}</p>}
  </section>;
}

function Screenshot({ status }: { status: Status }) {
  const q = useQuizText();
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState('');
  const final = status.state === 'done';
  const url = `${api}/${status.id}/frame?${final ? 'final=1' : 'step=' + status.step}&v=${retry}`;
  if (!status.id || !status.step) return null;
  return <section className="quiz-screen" aria-labelledby="screen-title">
    <div className="quiz-row">
      <h2 className="p-title" id="screen-title">{q(final ? 'final' : 'screen')}</h2>
      {final && <a href={url + '&download=1'} className="btn"><Download size={16} aria-hidden="true"/>{q('download')}</a>}
    </div>
    {failed === url ? <div><Feedback error>{q('frameError')}</Feedback>
      <button type="button" className="btn" onClick={() => setRetry((value) => value + 1)}>{q('retry')}</button></div>
      : <a className="quiz-frame" href={url} target="_blank" rel="noreferrer">
        <img key={url} src={url} alt={q(final ? 'final' : 'screen')} onError={() => setFailed(url)}/>
        <ArrowUpRight size={20} aria-hidden="true"/>
      </a>}
    {final && <p className="p-sub">{q('expires')}</p>}
  </section>;
}

function Quiz() {
  const { lang } = useLocale();
  const q = useQuizText();
  const [session, setSession] = useState<Session>();
  const [link, setLink] = useState('');
  const [name, setName] = useState('');
  const [invalid, setInvalid] = useState<'invalidLink' | 'invalidName'>();
  const [status, setStatus] = useState<Status>();
  const [problem, setProblem] = useState<unknown>();
  const [writeError, setWriteError] = useState<unknown>();
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const writing = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const state = status?.state ?? 'idle';
  const running = state === 'running';
  const finished = state === 'done';
  const error = problem ?? writeError;
  const expired = error instanceof APIError && error.status === 401;

  useEffect(() => { document.title = quizText(lang, finished ? 'done' : 'title') + ' · KURUMA Tutor'; }, [lang, finished]);
  useEffect(() => {
    if (state !== 'idle') heading.current?.focus();
  }, [state]);

  useEffect(() => {
    if (saving) return;
    const controller = new AbortController();
    const signal = controller.signal;
    let timer: number;
    async function read() {
      try {
        const access = session ?? await json<Session>('/api/v1/quiz/session', { signal });
        if (signal.aborted) return;
        if (!session) { setSession(access); setProblem(undefined); return; }
        const result = access.quizEnabled ? await json<Status>(api, { signal }) : idle;
        if (signal.aborted || writing.current) return;
        setStatus(result);
        setProblem(undefined);
        if (result.id) {
          setWriteError((previous: unknown) => previous instanceof APIError && previous.status === 0 ? undefined : previous);
          timer = window.setTimeout(read, result.state === 'running' ? 1500 : 30000);
        }
      } catch (err) {
        if (signal.aborted || writing.current) return;
        setProblem(err);
        if (err instanceof APIError && err.status === 401) { setStatus(undefined); return; }
        if (session) timer = window.setTimeout(read, 5000);
      }
    }
    void read();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [session, saving, refresh]);

  async function change(start: boolean) {
    if (!session?.quizEnabled || writing.current || !status || (start ? state !== 'idle' : !status.id)) return;
    const url = link.trim();
    const fullName = name.trim().replace(/\s+/gu, ' ');
    if (start) {
      if (!validURL.test(url)) { setInvalid('invalidLink'); document.getElementById('quiz-link')?.focus(); return; }
      const length = Array.from(fullName).length;
      if (!validName.test(fullName) || length < 2 || length > 80) {
        setInvalid('invalidName'); document.getElementById('quiz-name')?.focus(); return;
      }
    }
    writing.current = true;
    setSaving(true); setProblem(undefined); setWriteError(undefined); setInvalid(undefined);
    const headers = { 'X-CSRF-Token': session.csrfToken };
    try {
      if (start) {
        setStatus(await json<Status>(api, { method: 'POST', headers, body: { url, name: fullName, lang } }));
      } else {
        await json(`${api}/${status.id}`, { method: 'DELETE', headers });
        if (!running) { setName(''); setLink(''); setStatus(idle); }
      }
    } catch (err) {
      if (err instanceof APIError && (err.status === 401 || err.status === 403)) {
        setSession(undefined); setStatus(undefined);
      } else if (start && err instanceof APIError && (err.status === 0 || err.code === 'server_error')) {
        // The server may have accepted the start. Reconcile before allowing a new attempt.
        setStatus(undefined);
      }
      if (!start && err instanceof APIError && err.status === 404) {
        setName(''); setLink(''); setStatus(idle);
      } else setWriteError(err);
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void change(true);
  }
  const title = state === 'idle' ? 'title' : running || finished || state === 'stopped' ? state : 'failed';
  const unavailable = session && !session.quizEnabled;
  return <>
    <header className="top"><div className="wrap top-inner"><Brand/>
      <div className="top-tools"><ThemePicker/><LanguagePicker/></div>
    </div></header>
    <main className={'wrap quiz-page' + (state === 'idle' ? ' quiz-start' : '')}>
      <div className="panel quiz-card">
        <div className="quiz-intro">
          <div>
            <div className="quiz-label">{finished ? <CircleCheck size={17} aria-hidden="true"/> : <ScanLine size={17} aria-hidden="true"/>} {state === 'idle' ? 'DeepSeek Flash' : q('title')}</div>
            <h1 ref={heading} tabIndex={-1}>{q(title)}</h1>
            {state === 'idle' && <p>{q('description')}</p>}
          </div>
          {state === 'idle' && <div className="quiz-paper" aria-hidden="true"><Sparkles size={27}/><Check/><Check/><Check/></div>}
          {status?.id && <button className={'btn' + (running ? ' danger' : '')} type="button" disabled={saving} onClick={() => void change(false)}>
            {running ? <Square size={15} aria-hidden="true"/> : <Plus size={17} aria-hidden="true"/>}
            {q(running ? 'stop' : finished ? 'newTest' : 'clear')}</button>}
        </div>
        <div className="quiz-body">
          {error !== undefined && <div className="quiz-row"><Feedback error>{expired ? q('sessionError') : error instanceof APIError && error.code === 'quiz_busy' ? q('busy') : message(error, lang)}</Feedback>
            <button className="btn" type="button" onClick={() => {
              if (expired) { location.reload(); return; }
              setWriteError(undefined); setRefresh((v) => v + 1);
            }}>{q('retry')}</button></div>}
          {state === 'idle' && <form onSubmit={submit} noValidate>
            <div className="field"><label htmlFor="quiz-link">{q('link')}</label>
              <div className="quiz-input"><Link2 size={18} aria-hidden="true"/>
                <input className="field-input" id="quiz-link" type="url" maxLength={100} autoComplete="off" required spellCheck={false}
                  value={link} disabled={saving} onChange={(e) => { setLink(e.target.value); setInvalid(undefined); }}
                  placeholder="https://naurok.com.ua/test/join?gamecode=…" aria-invalid={invalid === 'invalidLink'} aria-describedby={invalid === 'invalidLink' ? 'quiz-error' : undefined}/>
              </div>
            </div>
            <div className="field"><label htmlFor="quiz-name">{q('name')}</label>
              <div className="quiz-input"><UserRound size={18} aria-hidden="true"/>
                <input className="field-input" id="quiz-name" autoComplete="off" maxLength={160} required value={name} placeholder={q('example')}
                  onChange={(e) => { setName(e.target.value); setInvalid(undefined); }} disabled={saving}
                  aria-invalid={invalid === 'invalidName'} aria-describedby={invalid === 'invalidName' ? 'quiz-error' : undefined}/>
              </div>
            </div>
            {invalid && <div id="quiz-error"><Feedback error>{q(invalid)}</Feedback></div>}
            {unavailable && <Feedback>{q(session.demo ? 'demo' : 'disabled')}</Feedback>}
            <button className="btn accent full" type="submit" disabled={unavailable || !status || saving || problem !== undefined}>
              <Play size={17} aria-hidden="true"/>{saving ? q('opening') : q('start')}</button>
            <p className="quiz-disclosure">{q('note')}</p>
          </form>}
          {status && state !== 'idle' && <>
            {running && <div className="quiz-row" role="status">
              <strong><span className="status-dot"/>{q(status.action === 'summary' || status.action === 'done' ? 'summary' : status.step === 0 ? 'opening' : status.action === 'wait' ? 'wait' : 'reading')}</strong>
              <span>{q('step')} {status.step} / 96</span>
            </div>}
            {title === 'failed' && <Feedback error>{q(state)}</Feedback>}
            {status.note && !finished && <p className="quiz-note">{status.note}</p>}
            <div className={finished ? 'quiz-report' : undefined}>
              {finished && <StatsPanel status={status}/>}
              <Screenshot status={status}/>
            </div>
          </>}
        </div>
      </div>
      {state === 'idle' && <p className="dialog-note">{q('limits')}</p>}
    </main>
  </>;
}

window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });
createRoot(document.getElementById('root')!).render(<LanguageProvider><Quiz/></LanguageProvider>);
