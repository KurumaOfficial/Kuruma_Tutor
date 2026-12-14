import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { type Attempt, BookingDialog, type DayTime } from './booking-dialog';
import { calendarPageDays, lastCalendarOffset, quickDayCount, type Day, Heatmap, QuickDays, Slots } from './calendar';
import { ContactBubble } from './contacts';
import { monday, osloDate, shift } from './dates';
import { json, message } from './http';
import { langText } from './i18n';
import { AboutLessons, CustomProjects, Footer, Header, Steps } from './landing';
import { isWinter, WinterPreview, WinterSnow, type WinterPreviewMode } from './season';
import { LanguageProvider, Modal, useLocale } from './ui';
import './common.css';
import './public.css';
import './seasons.css';

const compactQuery = '(max-width: 800px)';
const customProjectsEnabled = document.querySelector<HTMLMetaElement>('meta[name="custom-projects"]')?.content === 'true';
type Clock = { now: string; environment: string };
function useAvailability(start: string, revision: number, enabled: boolean, count = calendarPageDays) {
  const [data, setData] = useState<{ start: string; days: Day[] }>();
  const [problem, setProblem] = useState<unknown>();
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setBusy(true);
    setProblem(undefined);
    void json<{ days: Day[] }>('/api/v1/availability?' + new URLSearchParams({ from: start, to: shift(start, count - 1) }), { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setData({ start, days: result.days }); })
      .catch((error) => { if (!controller.signal.aborted) setProblem(error); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [start, revision, enabled, count]);

  return { days: data?.start === start ? data.days : [], problem, busy };
}

function App() {
  const { lang } = useLocale();
  const [today, setToday] = useState(() => osloDate(new Date()));
  const [clockReady, setClockReady] = useState(false);
  const [preview, setPreview] = useState(false);
  const [winterOverride, setWinterOverride] = useState<WinterPreviewMode>('auto');
  const [compact, setCompact] = useState(() => matchMedia(compactQuery).matches);
  const [sheet, setSheet] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [offset, setOffset] = useState(0);
  const [selection, setSelection] = useState<{ date: string; focusId: string }>();
  const [time, setTime] = useState('');
  const [booking, setBooking] = useState<DayTime>();
  const [revision, setRevision] = useState(0);
  const attempt = useRef<Attempt | null>(null);
  const base = monday(today);
  const last = shift(today, 364);
  const start = shift(base, offset * 7);
  // The compact list covers 45 days from today, starting at this week's Monday.
  // Fetch the full range on demand, including when stepping past the compact list.
  const quickRange = quickDayCount + 6;
  const fullRange = offset === 0 && (expanded || (selection && selection.date >= shift(base, quickRange)));
  const nearest = useAvailability(base, revision, clockReady, fullRange ? calendarPageDays : quickRange);
  const other = useAvailability(start, revision, clockReady && offset !== 0);
  const { days, problem, busy } = offset === 0 ? nearest : other;
  const defaultDay = compact ? undefined : days.find(({ status }) => status === 'free' || status === 'partial');
  const selectedDate = selection && selection.date >= today ? selection.date : defaultDay?.date;
  const day = days.find(({ date }) => date === selectedDate);
  const winter = preview && winterOverride !== 'auto' ? winterOverride === 'winter' : isWinter(today);
  const refresh = useCallback(() => setRevision((r) => r + 1), []);

  useEffect(() => { document.title = 'KURUMA — ' + langText(lang, customProjectsEnabled ? 'siteTitle' : 'aboutTitle'); }, [lang]);
  useEffect(() => {
    const query = matchMedia(compactQuery);
    function resize() { setCompact(query.matches); if (!query.matches) setSheet(false); }
    query.addEventListener('change', resize);
    return () => query.removeEventListener('change', resize);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let fixed = false;
    let difference = 0;
    void json<Clock>('/api/v1/health', { signal: controller.signal }).then(({ now, environment }) => {
      const serverTime = new Date(now);
      setToday(osloDate(serverTime));
      fixed = environment === 'benchmark';
      setPreview(fixed);
      difference = serverTime.getTime() - Date.now();
    }).catch(() => undefined).finally(() => { if (!controller.signal.aborted) setClockReady(true); });
    function update() {
      if (!fixed) setToday(osloDate(new Date(Date.now() + difference)));
      if (document.visibilityState === 'visible') refresh();
    }
    const timer = window.setInterval(update, 60000);
    window.addEventListener('focus', update);
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener('focus', update); };
  }, [refresh]);
  function move(delta: number) {
    setOffset((value) => Math.max(0, Math.min(lastCalendarOffset, value + delta)));
    setSelection(undefined);
    setTime('');
  }
  function selectDay(date: string, focusId: string, preferredTime = '') {
    setSelection({ date, focusId });
    setTime(preferredTime);
    if (compact) setSheet(true);
  }
  function shiftDate(delta: -1 | 1) {
    if (!selectedDate) return;
    const date = shift(selectedDate, delta);
    if (date < today || date > last) return;
    if (date < start || date > shift(start, calendarPageDays - 1)) {
      setOffset(date <= shift(base, calendarPageDays - 1) ? 0 : offset + delta);
    }
    setSelection({ date, focusId: selection?.focusId ?? 'chosen-date' });
    setTime('');
  }
  function openBooking() {
    if (day?.slots.some((slot) => slot.available && slot.time === time)) { setSheet(false); setBooking({ date: day.date, time }); }
  }
  const slots = { day, date: selectedDate, today, last, busy, selectedTime: time, onShiftDate: shiftDate, onSelect: setTime, onBook: openBooking };
  return <>
    {winter && <WinterSnow/>}
    <Header winter={winter}/>
    <main className="wrap page">
      {preview && <WinterPreview current={winterOverride} onChange={setWinterOverride}/>}
      {customProjectsEnabled && <CustomProjects winter={winter}/>}
      <AboutLessons winter={winter} primary={!customProjectsEnabled}/>
      <div className="main-grid">
        <div className="calendar-stack">
          <QuickDays today={today} days={nearest.days} selected={selectedDate ?? ''} busy={nearest.busy}
            error={nearest.problem === undefined ? '' : message(nearest.problem, lang)} expanded={expanded}
            onSelect={(date, first) => { setOffset(0); selectDay(date, 'quick-date-' + date, first); }}
            onToggle={() => setExpanded((open) => !open)} onRetry={refresh}/>
          <div id="full-calendar" hidden={!expanded}>
            {expanded && <Heatmap start={start} today={today} days={days} offset={offset} selected={selectedDate ?? ''} busy={busy}
              error={problem === undefined ? '' : message(problem, lang)} onOffset={move}
              onSelect={(date) => selectDay(date, 'date-' + date)} onRetry={refresh}/>}
          </div>
        </div>
        {!compact && <aside className="panel" aria-labelledby="time-title"><Slots {...slots}/></aside>}
      </div>
      <Steps/>
    </main>
    <Footer today={today}/>
    {!sheet && !booking && <ContactBubble/>}
    {compact && sheet && <Modal sheet labelledBy="time-title" restoreId={selection?.focusId} onClose={() => setSheet(false)}>
      <Slots {...slots} onClose={() => setSheet(false)}/>
    </Modal>}
    {booking && <BookingDialog slot={booking} attempt={attempt} onClose={() => setBooking(undefined)} onRefresh={refresh}
      restoreId={compact ? selection?.focusId ?? 'quick-date-' + booking.date : 'chosen-date'}/>}
  </>;
}

createRoot(document.getElementById('root')!).render(<LanguageProvider><App/></LanguageProvider>);
