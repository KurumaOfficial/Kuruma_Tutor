import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CalendarDays, ScanLine, X } from 'lucide-react';
import { labelDate, osloDate } from '../src/dates';
import { APIError, json, message } from '../src/http';
import { Feedback, Brand, LanguagePicker, LanguageProvider, Modal, ThemePicker } from '../src/ui';
import { Blocks, BookingList, Statistics, WeekEditor, useAdminLocale, type Block, type Booking, type Filter, type Summary, type Weekly } from './sections';
import { adminText, type AdminKey } from './messages';
import { Quiz } from './quiz';
import { quizText } from './quiz-copy';
import '../src/common.css';
import './admin.css';

const api = '/api/v1/admin';
window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });
type Session = { csrfToken: string; demo: boolean; now: string; quizEnabled: boolean };
type Action = { method: string; path: string; body?: object; success?: AdminKey };
type Confirmation = { title: AdminKey; detail: string; button: AdminKey; action: Action };
const expire = (error: unknown) => { if (error instanceof APIError && error.status === 401) location.reload(); };

function Admin() {
  const { t, a, lang } = useAdminLocale();
  const [session, setSession] = useState<Session>();
  const [tests, setTests] = useState(location.hash === '#tests');
  const [visited, setVisited] = useState(tests);
  const [summary, setSummary] = useState<Summary>();
  const [weekly, setWeekly] = useState<Weekly>();
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [bookingProblem, setBookingProblem] = useState<unknown>();
  const [problem, setProblem] = useState<unknown>();
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<AdminKey>();
  const [ask, setAsk] = useState<Confirmation>();
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [scheduleVersion, setScheduleVersion] = useState(0);
  const [sessionRetry, setSessionRetry] = useState(0);
  const busyRef = useRef(false);

  useEffect(() => {
    function navigate() {
      const open = location.hash === '#tests';
      setTests(open);
      if (open) setVisited(true);
    }
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  useEffect(() => { document.title = (tests ? quizText(lang, 'title') : adminText(lang, 'room')) + ' · KURUMA Tutor'; }, [lang, tests]);
  useEffect(() => {
    const controller = new AbortController();
    void json<Session>(api + '/session', { signal: controller.signal }).then(setSession).catch((error) => {
      if (!controller.signal.aborted) { expire(error); setProblem(error); }
    });
    return () => controller.abort();
  }, [sessionRetry]);
  useEffect(() => {
    if (!session || tests) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !busyRef.current) setRefresh((value) => value + 1);
    }, 30000);
    return () => window.clearInterval(timer);
  }, [session, tests]);
  useEffect(() => {
    if (!session || tests) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    void Promise.all([json<Summary>(api + '/summary', options), json<{ blocks: Block[] }>(api + '/blocks', options)])
      .then(([stats, dates]) => { setSummary(stats); setBlocks(dates.blocks); })
      .catch((error) => { if (!controller.signal.aborted) { expire(error); setProblem(error); } });
    return () => controller.abort();
  }, [session, refresh, tests]);
  useEffect(() => {
    if (!session || tests || weekly) return;
    const controller = new AbortController();
    void json<{ weekly: Weekly }>(api + '/weekly', { signal: controller.signal }).then((result) => setWeekly(result.weekly))
      .catch((error) => { if (!controller.signal.aborted) { expire(error); setProblem(error); } });
    return () => controller.abort();
  }, [session, scheduleVersion, tests, weekly]);
  useEffect(() => {
    if (!session || tests) return;
    const controller = new AbortController();
    setLoading(true);
    setBookingProblem(undefined);
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ filter, q: query.trim() });
      void json<{ bookings: Booking[] }>(api + '/bookings?' + params, { signal: controller.signal })
        .then((result) => setBookings(result.bookings))
        .catch((error) => { if (!controller.signal.aborted) { expire(error); setBookingProblem(error); } })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, query ? 180 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [session, filter, query, refresh, tests]);

  async function act(action: Action) {
    if (!session || busyRef.current) return false;
    busyRef.current = true;
    setBusy(true); setNotice(undefined); setProblem(undefined);
    try {
      await json(api + action.path, { method: action.method, body: action.body, headers: { 'X-CSRF-Token': session.csrfToken } });
      if (action.path === '/logout') { location.replace('/admin'); return true; }
      if (action.path === '/demo/reset') {
        setWeekly(undefined); setScheduleVersion((value) => value + 1); setQuery(''); setFilter('all');
      }
      setNotice(action.success);
      setRefresh((value) => value + 1);
      return true;
    } catch (error) { expire(error); setProblem(error); return false; }
    finally { busyRef.current = false; setBusy(false); }
  }
  function retry() {
    setProblem(undefined); setNotice(undefined);
    if (!session) setSessionRetry((value) => value + 1);
    else { setRefresh((value) => value + 1); if (!weekly) setScheduleVersion((value) => value + 1); }
  }
  const today = session ? osloDate(new Date(session.now)) : osloDate(new Date());
  return <>
    <header className="top console-header"><div className="wrap top-inner"><Brand showSubtitle/>
      <div className="top-tools"><ThemePicker/><LanguagePicker/>{session && <button type="button" className="btn" disabled={busy}
        onClick={() => void act({ method: 'POST', path: '/logout' })}>{a('logout')}</button>}</div>
    </div></header>
    <main className="wrap page">
      {session && <nav className="console-nav" aria-label={a('room')}>
        <a href="#lessons" aria-current={!tests ? 'page' : undefined}><CalendarDays size={17} aria-hidden="true"/>{quizText(lang, 'lessons')}</a>
        <a href="#tests" aria-current={tests ? 'page' : undefined}><ScanLine size={17} aria-hidden="true"/>{quizText(lang, 'tests')}</a>
      </nav>}
      <section className={'overview admin-overview' + (tests ? ' quiz-overview' : '')}>
        <div><div className="eyebrow">{a(session?.demo ? 'demo' : 'room')}</div>
          <h1 id="console-title" tabIndex={-1}>{tests ? quizText(lang, 'title') : a('adminTitle')}</h1>
          <p>{tests ? quizText(lang, 'description') : a('adminDesc')}</p></div>
        {tests && <div className="quiz-provider"><ScanLine size={21} aria-hidden="true"/>DeepSeek Flash</div>}
        {session && !tests && <div className="admin-actions">
          <a href={api + '/bookings.csv?include=contact'} className="btn" download>{a('export')}</a>
          {session.demo && <button type="button" className="btn ghost" disabled={busy} onClick={() => setAsk({
            title: 'resetQuestion', detail: a('resetDescription'), button: 'reset',
            action: { method: 'POST', path: '/demo/reset', success: 'resetSuccess' },
          })}>{a('reset')}</button>}
        </div>}
      </section>
      {!ask && ((!tests && notice) || problem !== undefined) && <div className="console-status">
        {!tests && notice && <Feedback>{a(notice)}</Feedback>}
        {problem !== undefined && <><Feedback error>{message(problem, lang)}</Feedback>
          <button type="button" className="btn" onClick={retry}>{a('refresh')}</button></>}
      </div>}
      {!session && problem === undefined && <Feedback>{t('loading')}</Feedback>}
      {session && visited && <div hidden={!tests}><Quiz enabled={session.quizEnabled} demo={session.demo} csrf={session.csrfToken} expire={expire}/></div>}
      {session && <div hidden={tests}>
        <Statistics data={summary}/>
        <div className="admin-grid">
          <BookingList {...{ bookings, query, filter, loading }} problem={bookingProblem === undefined ? '' : message(bookingProblem, lang)}
            disabled={busy} onQuery={setQuery} onFilter={setFilter} onRetry={retry}
            onCancel={(booking) => setAsk({ title: 'cancelQuestion',
              detail: booking.name + ' · ' + labelDate(booking.date, 'long', lang) + ' · ' + booking.time, button: 'confirmCancellation',
              action: { method: 'POST', path: '/bookings/' + booking.id + '/cancel', success: 'cancelled' } })}/>
          <Blocks data={blocks} today={today} busy={busy}
            onAdd={(date, reason) => act({ method: 'PUT', path: '/blocks/' + date, body: { reason }, success: 'blockSuccess' })}
            onRemove={(block) => void act({ method: 'DELETE', path: '/blocks/' + block.date, success: 'openSuccess' })}/>
        </div>
        {weekly && <WeekEditor initial={weekly} key={scheduleVersion} busy={busy}
          save={(value) => act({ method: 'PUT', path: '/weekly', body: { weekly: value }, success: 'saved' })}/>}
      </div>}
    </main>
    <footer className="wrap footer"><b>kuruma.</b><span>Europe/Oslo · UTC+1 / UTC+2</span></footer>
    {ask && <Modal busy={busy} onClose={() => setAsk(undefined)} restoreId="console-title">
      <div className="dlg-head"><div><h2 id="dlg-title">{a(ask.title)}</h2><p>{ask.detail}</p></div>
        <button type="button" className="xbtn" aria-label={t('close')} disabled={busy} onClick={() => setAsk(undefined)}><X size={18} aria-hidden="true"/></button></div>
      <div className="dlg-body">
        {problem !== undefined && <Feedback error>{message(problem, lang)}</Feedback>}
        <div className="confirm-controls">
          <button type="button" className="btn" disabled={busy} onClick={() => setAsk(undefined)}>{a('return')}</button>
          <button type="button" className="btn danger" disabled={busy} onClick={() => {
            void act(ask.action).then((ok) => { if (ok) setAsk(undefined); });
          }}>{a(busy ? 'saving' : ask.button)}</button>
        </div>
      </div>
    </Modal>}
  </>;
}

createRoot(document.getElementById('root')!).render(<LanguageProvider><Admin/></LanguageProvider>);
