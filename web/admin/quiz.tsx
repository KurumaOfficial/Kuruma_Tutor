import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUpRight, CheckCircle2, CircleAlert, Link2, Monitor, Play, ScanLine, Square, UserRound } from 'lucide-react';
import { APIError, json, message } from '../src/http';
import { Feedback, useLocale } from '../src/ui';
import { quizText, type QuizKey } from './quiz-copy';
import './quiz.css';

const api = '/api/v1/admin/quiz';
type Status = {
  id?: string; step: number; action: string; note: string;
  state: 'idle' | 'running' | 'done' | 'stopped' | 'model' | 'stalled' | 'access' | 'browser' | 'blocked' | 'limit';
};
const idle: Status = { state: 'idle', step: 0, action: '', note: '' };
const validURL = /^https:\/\/naurok\.com\.ua\/test\/join\/?\?gamecode=[0-9]{6,9}$/;
const validName = /^\p{L}[\p{L}\p{M}.'’ʼ-]*( \p{L}[\p{L}\p{M}.'’ʼ-]*)+$/u;

export function Quiz({ enabled, demo, csrf, expire }: {
  enabled: boolean; demo: boolean; csrf: string; expire: (error: unknown) => void;
}) {
  const { lang, t } = useLocale();
  const q = (key: QuizKey) => quizText(lang, key);
  const [link, setLink] = useState('');
  const [name, setName] = useState('');
  const [invalid, setInvalid] = useState<'invalidLink' | 'invalidName'>();
  const [status, setStatus] = useState<Status>();
  const [problem, setProblem] = useState<unknown>();
  const [writeError, setWriteError] = useState<unknown>();
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [failedFrame, setFailedFrame] = useState('');
  const writing = useRef(false);
  const running = status?.state === 'running';
  const state = status?.state ?? 'idle';
  const failed = !['running', 'idle', 'done', 'stopped'].includes(state);
  const error = problem ?? writeError;
  const frame = status?.id && status.step ? `${api}/${status.id}/frame?step=${status.step}&v=${refresh}` : '';

  useEffect(() => {
    if (!enabled || saving) return;
    const controller = new AbortController();
    let timer: number;
    async function read() {
      try {
        const result = await json<Status>(api, { signal: controller.signal });
        if (controller.signal.aborted || writing.current) return;
        setStatus(result);
        setProblem(undefined);
        if (result.state === 'running') timer = window.setTimeout(read, 1500);
        else if (result.id) timer = window.setTimeout(read, 30000);
      } catch (error) {
        if (controller.signal.aborted || writing.current) return;
        expire(error); setProblem(error);
        timer = window.setTimeout(read, 5000);
      }
    }
    void read();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [enabled, saving, refresh, expire]);

  async function change(start: boolean) {
    if (!enabled || writing.current || !status || (!start && !status.id)) return;
    const url = link.trim();
    const fullName = name.trim().replace(/\s+/gu, ' ');
    if (start) {
      if (!validURL.test(url)) { setInvalid('invalidLink'); document.getElementById('quiz-link')?.focus(); return; }
      if (!validName.test(fullName) || Array.from(fullName).length > 80) {
        setInvalid('invalidName'); document.getElementById('quiz-name')?.focus(); return;
      }
    }
    writing.current = true;
    setSaving(true); setProblem(undefined); setWriteError(undefined); setInvalid(undefined);
    const headers = { 'X-CSRF-Token': csrf };
    try {
      if (start) {
        setStatus(await json<Status>(api, { method: 'POST', headers, body: { url, name: fullName, lang } }));
      } else {
        await json(`${api}/${status.id}`, { method: 'DELETE', headers });
        if (!running) { setName(''); setLink(''); setStatus(idle); }
      }
    } catch (error) {
      expire(error); setWriteError(error);
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!running) void change(true);
  }
  const disabled = !enabled || !status || saving || running;
  const hint = !enabled ? q(demo ? 'demo' : 'disabled') : !status ? t('loading') : q('preview');
  return <div className="quiz-grid">
    <section className="panel quiz-entry" aria-labelledby="quiz-settings">
      <div className="p-head"><h2 className="p-title" id="quiz-settings"><UserRound size={19} aria-hidden="true"/>{q('setup')}</h2></div>
      <form onSubmit={submit} className="p-body" noValidate>
        <div className="field"><label htmlFor="quiz-link">{q('link')}</label>
          <div className="quiz-url"><Link2 size={17} aria-hidden="true"/>
            <input className="field-input" id="quiz-link" type="url" maxLength={100} autoComplete="off" required spellCheck={false}
              value={link} disabled={running || saving} onChange={(e) => { setLink(e.target.value); setInvalid(undefined); }}
              placeholder="https://naurok.com.ua/test/join?gamecode=…" aria-invalid={invalid === 'invalidLink'} aria-describedby={invalid === 'invalidLink' ? 'quiz-error' : undefined}/>
          </div>
        </div>
        <div className="field"><label htmlFor="quiz-name">{q('name')}</label>
          <input className="field-input" id="quiz-name" autoComplete="off" maxLength={160} required value={name} placeholder={q('example')}
            onChange={(e) => { setName(e.target.value); setInvalid(undefined); }} disabled={running || saving}
            aria-invalid={invalid === 'invalidName'} aria-describedby={invalid === 'invalidName' ? 'quiz-error' : undefined}/>
        </div>
        {invalid && <div id="quiz-error"><Feedback error>{q(invalid)}</Feedback></div>}
        <p className="quiz-disclosure">{q('note')}</p>
        {running ? <button className="btn danger full" type="button" disabled={saving} onClick={() => void change(false)}>
          <Square size={16} aria-hidden="true"/>{q('stop')}</button>
          : <button className="btn accent full" type="submit" disabled={disabled}><Play size={16} aria-hidden="true"/>{q('start')}</button>}
        <p className="dialog-note">{q('limits')}</p>
      </form>
    </section>
    <section className="panel quiz-monitor" aria-labelledby="quiz-screen">
      <div className="p-head"><h2 className="p-title" id="quiz-screen"><Monitor size={19} aria-hidden="true"/>{q('screen')}</h2>
        {status?.id && !running && <button className="btn ghost" type="button" disabled={saving} onClick={() => void change(false)}>{q('clear')}</button>}
      </div>
      <div className="p-body">
        {error !== undefined && <div className="quiz-warning"><Feedback error>{error instanceof APIError && error.code === 'quiz_busy' ? q('busy') : message(error, lang)}</Feedback>
          <button className="btn" type="button" onClick={() => { setWriteError(undefined); setRefresh((v) => v + 1); }}>{q('retry')}</button></div>}
        {state === 'idle' ? <div className="quiz-empty">
          <span className="quiz-icon"><ScanLine size={30} aria-hidden="true"/></span>
          <strong>{q('idle')}</strong><p role="status">{hint}</p>
        </div> : <>
          <div className="quiz-state" role="status">
            <strong>{failed ? <CircleAlert size={18} aria-hidden="true"/> : state === 'done' ? <CheckCircle2 size={18} aria-hidden="true"/> : running && <span className="status-dot"/>}
              {q(failed ? 'failed' : state)}</strong>
            <span>{q('step')} {status?.step} / 96</span>
          </div>
          {failed && <Feedback error>{q(state)}</Feedback>}
          {status?.note ? <p className="quiz-note">{status.note}</p> : running && <p className="quiz-note">{q(!status?.step ? 'opening' : status.action === 'wait' ? 'wait' : 'reading')}</p>}
          {frame && (failedFrame === frame ? <div><Feedback error>{q('frameError')}</Feedback>
            <button type="button" className="btn" onClick={() => setRefresh((v) => v + 1)}>{q('retry')}</button></div>
            : <a className="quiz-frame" href={frame} target="_blank" rel="noreferrer"><img src={frame} width={1280} height={900} alt={q('screen')} onError={() => setFailedFrame(frame)}/>
              <ArrowUpRight size={20} aria-hidden="true"/></a>)}
          {frame && <p className="p-sub">{q('expires')}</p>}
        </>}
      </div>
    </section>
  </div>;
}
