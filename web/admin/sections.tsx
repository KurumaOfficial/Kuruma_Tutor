import { useState, type FormEvent } from 'react';
import { dayNames, labelDate } from '../src/dates';
import { languages, type Lang } from '../src/i18n';
import { Feedback, useLocale } from '../src/ui';
import { adminText, type AdminKey } from './messages';

export type Summary = { total: number; weekUpcoming: number; openSlots14Days: number; blockedDates: number };
export type Booking = { id: string; date: string; time: string; startAt: string; endAt: string;
  name: string; email: string; phone?: string; mode?: 'online' | 'inperson'; lang?: Lang; topic: string; note: string };
export type Block = { date: string; reason: string };
export type Weekly = Record<string, string[]>;
export type Filter = 'all' | 'future';
export function useAdminLocale() {
  const locale = useLocale();
  return { ...locale, a: (key: AdminKey) => adminText(locale.lang, key) };
}

const stats = [['total', 'statTotal', 'statActive'], ['weekUpcoming', 'statWeek', 'statUpcoming'],
  ['openSlots14Days', 'statFree', 'statTwoWeeks'], ['blockedDates', 'statBlocked', 'statManual']] as const;
export function Statistics({ data }: { data?: Summary }) {
  const { a } = useAdminLocale();
  return <div className="stats">{stats.map(([key, name, detail]) => <div className="stat" key={key}>
    <span>{a(name)}</span><b>{data?.[key] ?? '—'}</b><span>{a(detail)}</span>
  </div>)}</div>;
}

export function BookingList({ bookings, query, filter, loading, problem, disabled, onQuery, onFilter, onCancel, onRetry }: {
  bookings: Booking[]; query: string; filter: Filter; loading: boolean; problem: string; disabled: boolean;
  onQuery: (value: string) => void; onFilter: (value: Filter) => void; onCancel: (booking: Booking) => void; onRetry: () => void;
}) {
  const { a, t, lang } = useAdminLocale();
  return <section className="panel" aria-labelledby="bookings-title">
    <div className="p-head"><div><h2 className="p-title" id="bookings-title">{a('students')}</h2></div>
      <span className="tag">{loading ? '…' : bookings.length}</span></div>
    <div className="searchbar">
      <input type="search" className="field-input" placeholder={a('searchPlaceholder')} aria-label={a('search')} maxLength={180}
        value={query} onChange={(event) => onQuery(event.target.value)}/>
      <div className="filters">
        {(['all','future'] as const).map((value) => <button key={value} type="button"
          className={'filter' + (filter === value ? ' active' : '')} aria-pressed={filter === value} onClick={() => onFilter(value)}>{a(value)}</button>)}
      </div>
    </div>
    {problem && <div className="p-body console-search-empty"><Feedback error>{problem}</Feedback><button type="button" className="btn" onClick={onRetry}>{t('retry')}</button></div>}
    {!problem && <div className="record-list" aria-busy={loading}>
      {loading ? <div className="p-body" role="status">{t('loading')}</div>
        : !bookings.length ? <div className="p-body"><strong>{a('noBookings')}</strong><div className="p-sub">{a(query ? 'tryAnother' : 'bookingEmpty')}</div></div>
        : bookings.map((booking) => {
          const language = languages.find(({ code }) => code === booking.lang);
          return <article className="record" key={booking.id}>
            <time className="record-day" dateTime={booking.date} title={labelDate(booking.date, 'long', lang)}>
              <b>{booking.date.slice(8)}</b><span>{labelDate(booking.date, 'month', lang)}</span></time>
            <div className="record-main"><strong>{booking.name}</strong>
              {booking.phone && <span>{booking.phone}</span>}{booking.email && <span>{booking.email}</span>}
              {booking.mode && <span>{t(booking.mode)}</span>}
              <p className="record-language">{a('bookingLanguage')} <b lang={language?.code}>{language?.name ?? a('languageUnknown')}</b></p>
              {booking.topic && <span>{booking.topic}</span>}
              {booking.note && <span className="record-note">{booking.note}</span>}</div>
            <div className="record-actions"><b>{booking.time}</b>
              <button type="button" className="linkbtn" disabled={disabled} aria-label={a('cancelBooking') + ' ' + booking.name}
                onClick={() => onCancel(booking)}>{a('cancel')}</button></div>
          </article>;
        })}
    </div>}
  </section>;
}

export function Blocks({ data, today, busy, onAdd, onRemove }: {
  data: Block[]; today: string; busy: boolean; onAdd: (date: string, reason: string) => Promise<boolean>; onRemove: (block: Block) => void;
}) {
  const { a, lang } = useAdminLocale();
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    if (await onAdd(String(form.get('date')), String(form.get('reason')))) element.reset();
  }
  return <div className="admin-side"><section className="panel" aria-labelledby="block-title">
    <div className="p-head"><div><h2 className="p-title" id="block-title">{a('closeDate')}</h2><p className="p-sub">{a('closeDateSub')}</p></div></div>
    <div className="form-pad"><form onSubmit={add}>
      <div className="field"><label htmlFor="block-date">{a('date')}</label>
        <input className="field-input" id="block-date" name="date" type="date" min={today} required disabled={busy}/></div>
      <div className="field"><label htmlFor="block-reason">{a('reason')}</label>
        <input className="field-input" id="block-reason" name="reason" maxLength={90} disabled={busy} placeholder={a('reasonPlaceholder')}/></div>
      <button className="btn full" type="submit" disabled={busy}>{a('blockDate')}</button>
    </form><div className="block-list">
      {data.map((block) => <div key={block.date} className="block-row">
        <div><strong>{labelDate(block.date, 'long', lang)}</strong><small>{block.reason}</small></div>
        <button type="button" className="linkbtn" disabled={busy} aria-label={a('openDate') + ' ' + labelDate(block.date, 'long', lang)}
          onClick={() => onRemove(block)}>{a('open')}</button>
      </div>)}
    </div></div>
  </section></div>;
}

type WeeklyRow = { enabled: boolean; value: string };
const order = [1, 2, 3, 4, 5, 6, 0];
const validTime = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
export function WeekEditor({ initial, busy, save }: {
  initial: Weekly; busy: boolean; save: (weekly: Weekly) => Promise<boolean>;
}) {
  const { a, lang } = useAdminLocale();
  const weekdays = dayNames[lang];
  const [rows, setRows] = useState<WeeklyRow[]>(() => weekdays.map((_, i) => ({
    enabled: Boolean(initial[i]?.length), value: initial[i]?.join(', ') ?? '',
  })));
  const [problem, setProblem] = useState<number>();
  const update = (i: number, changes: Partial<WeeklyRow>) => setRows((previous) =>
    previous.map((row, index) => index === i ? { ...row, ...changes } : row));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem(undefined);
    const weekly: Weekly = {};
    for (const i of order) {
      const row = rows[i]!;
      const values = row.enabled ? [...new Set(row.value.split(',').map((value) => value.trim()))].sort() : [];
      if (values.length > 20 || values.some((value) => !validTime.test(value))) {
        setProblem(i);
        document.getElementById('weekly-' + i)?.focus();
        return;
      }
      weekly[i] = values;
    }
    if (await save(weekly)) setRows((previous) => previous.map((row, i) =>
      row.enabled ? { ...row, value: weekly[i]!.join(', ') } : row));
  }
  return <form className="panel week-panel" onSubmit={submit} aria-labelledby="week-title">
    <div className="p-head"><div><h2 className="p-title" id="week-title">{a('weekTitle')}</h2><p className="p-sub">{a('weekDesc')}</p></div></div>
    <div className="week-controls">{order.map((i) => {
      const row = rows[i]!;
      return <div key={i} className="week-row">
        <label htmlFor={'weekly-' + i}>{weekdays[i]}</label>
        <button type="button" role="switch" disabled={busy} aria-label={weekdays[i]} aria-checked={row.enabled} className={'switch' + (row.enabled ? ' on' : '')}
          onClick={() => update(i, { enabled: !row.enabled })}/>
        <input id={'weekly-' + i} className="field-input" type="text" disabled={!row.enabled || busy}
          value={row.value} maxLength={240} placeholder="16:00, 17:30, 19:00" onChange={(event) => update(i, { value: event.target.value })}/>
      </div>;
    })}</div>
    <div className="week-panel-foot">
      <div>{problem !== undefined && <Feedback error>{weekdays[problem] + '. ' + a('weekError')}</Feedback>}<p>{a('weekHelp')}</p></div>
      <button className="btn accent" type="submit" disabled={busy}>{a('save')}</button>
    </div>
  </form>;
}
