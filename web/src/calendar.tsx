import { useMemo, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Info, X } from 'lucide-react';
import { dayAxis, dayNames, labelDate, shift, weekday } from './dates';
import { lessonPrice, type TextKey } from './i18n';
import { Feedback, useLocale } from './ui';

export type Status = 'free' | 'partial' | 'busy' | 'closed' | 'past';
export type Slot = { time: string; available: boolean; startAt: string; endAt: string };
export type Day = { date: string; status: Status; slots: Slot[] };
const legend: Status[] = ['free', 'partial', 'busy', 'closed'];
const calendarWeeks = 26;
export const quickDayCount = 45;
export const calendarPageDays = calendarWeeks * 7;
export const lastCalendarOffset = calendarWeeks + 1;

export function QuickDays({ today, days, selected, busy, error, expanded, onSelect, onToggle, onRetry }: {
  today: string; days: Day[]; selected: string; busy: boolean; error: string; expanded: boolean;
  onSelect: (date: string, time: string) => void; onToggle: () => void; onRetry: () => void;
}) {
  const { lang, t } = useLocale();
  const end = shift(today, quickDayCount - 1);
  const upcoming = days.filter(({ date }) => date >= today && date <= end)
    .map(({ date, status, slots }) => ({ date, status, times: slots.filter(({ available }) => available).map(({ time }) => time) }))
    .filter(({ times }) => times.length).slice(0, 6);

  return <section className="panel quick-panel" aria-labelledby="quick-title" id="book">
    <div className="quick-head">
      <span className="quick-symbol"><CalendarDays size={22} aria-hidden="true"/></span>
      <div><h2 id="quick-title">{t('nearestDays')}</h2><p>{t('title')}</p></div>
    </div>
    <div className="quick-body">
      {error && <div className="cal-error"><Feedback error>{error}</Feedback><button className="btn" type="button" onClick={onRetry}>{t('retry')}</button></div>}
      {upcoming.length ? <div className="quick-grid" aria-busy={busy}>
        {upcoming.map(({ date, status, times }) => <button type="button" key={date} id={'quick-date-' + date}
          className="quick-day" data-status={status} aria-pressed={selected === date} onClick={() => onSelect(date, times[0]!)}>
          <strong>{labelDate(date, 'short', lang)}</strong>
          <span className="quick-weekday">{dayNames[lang][weekday(date)]}</span>
          <span className="quick-times">{times.map((time) => <span className="quick-time" key={time}>{time}</span>)}</span>
        </button>)}
      </div> : !error && <p className="quick-empty" role="status">{t(busy ? 'loading' : 'nearestEmpty')}</p>}
      <button type="button" className="btn calendar-toggle" aria-expanded={expanded} aria-controls="full-calendar" onClick={onToggle}>
        <CalendarDays size={17} aria-hidden="true"/>{t(expanded ? 'hideCalendar' : 'showCalendar')}
        <ChevronDown className="calendar-toggle-chevron" size={17} aria-hidden="true"/>
      </button>
    </div>
  </section>;
}

type HeatmapProps = {
  start: string; today: string; days: Day[]; offset: number; selected: string; busy: boolean; error: string;
  onOffset: (delta: number) => void; onSelect: (date: string) => void; onRetry: () => void;
};
export function Heatmap({ start, today, days, offset, selected, busy, error, onOffset, onSelect, onRetry }: HeatmapProps) {
  const { lang, t } = useLocale();
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const firstAllowed = start > today ? start : today;
  const lastAllowed = shift(today, 364);
  const tabDate = selected >= firstAllowed && selected <= lastAllowed && selected <= shift(start, calendarPageDays - 1) ? selected : firstAllowed;
  const numbers = useMemo(() => Array.from({ length: calendarPageDays }, (_, i) => shift(start, i)), [start]);
  const dates = useMemo(() => new Map(days.map((day) => [day.date, day])), [days]);
  const months = useMemo(() => {
    const groups: { date: string; column: number; weeks: number }[] = [];
    for (let index = 0; index < calendarWeeks; index++) {
      // Thursday belongs to the month containing most days in this column.
      const date = numbers[index * 7 + 3]!;
      const previous = groups.at(-1);
      if (previous?.date.slice(0, 7) === date.slice(0, 7)) previous.weeks++;
      else groups.push({ date, column: index + 1, weeks: 1 });
    }
    return groups;
  }, [numbers]);

  function navigate(event: KeyboardEvent<HTMLButtonElement>, date: string) {
    const offsets: Record<string, number> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };
    const amount = offsets[event.key];
    if (amount === undefined && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const target = event.key === 'Home' ? firstAllowed
      : event.key === 'End' ? (numbers.at(-1)! < lastAllowed ? numbers.at(-1)! : lastAllowed) : shift(date, amount!);
    buttons.current.get(target)?.focus();
  }

  return <section className="panel" aria-labelledby="availability-title">
    <div className="p-head">
      <div><h2 className="p-title" id="availability-title">{t('availability')}</h2><p className="p-sub">{t('availabilitySub')}</p></div>
      <div className="panel-action">
        <button type="button" className="iconbtn" aria-label={t('previous')} title={t('previous')} onClick={() => onOffset(-4)} disabled={offset === 0}><ChevronLeft size={19} aria-hidden="true"/></button>
        <button type="button" className="iconbtn" aria-label={t('next')} title={t('next')} onClick={() => onOffset(4)} disabled={offset === lastCalendarOffset}><ChevronRight size={19} aria-hidden="true"/></button>
      </div>
    </div>
    <div className="p-body">
      {error && <div className="cal-error"><Feedback error>{error}</Feedback><button type="button" className="btn" onClick={onRetry}>{t('retry')}</button></div>}
      <div className="calendar-wrap">
        <div className="heatmap-layout" style={{ '--heatmap-weeks': calendarWeeks } as CSSProperties}>
          <div className="month-row" aria-hidden="true">
            {months.map(({ date, column, weeks }) => <span key={date} className={weeks === 1 ? 'short-month' : undefined}
              style={{ gridColumn: `${column} / span ${weeks}` }}>{labelDate(date, 'month', lang).replace('.', '')}</span>)}
          </div>
          <div className="days-axis" aria-hidden="true">
            {dayAxis[lang].map((label, row) => <span key={row}>{label}</span>)}
          </div>
          <div className="heatmap" role="group" aria-label={t('days')} aria-busy={busy}>
            {numbers.map((date) => {
              const day = dates.get(date);
              const status = day?.status ?? (date < today ? 'past' : date > lastAllowed ? 'closed' : 'loading');
              const active = selected === date;
              const key: TextKey = status;
              const label = labelDate(date, 'long', lang) + ' · ' + t(key);
              return <button key={date} id={'date-' + date} data-date={date} type="button" className={'cell ' + status + (active ? ' active' : '')}
                ref={(button) => { if (button) buttons.current.set(date, button); else buttons.current.delete(date); }}
                aria-label={label} title={label} aria-pressed={active} tabIndex={date === tabDate ? 0 : -1}
                disabled={!day || date < today || date > lastAllowed} onKeyDown={(event) => navigate(event, date)} onClick={() => onSelect(date)}>
                {Number(date.slice(-2))}
              </button>;
            })}
          </div>
        </div>
      </div>
      <span className="mobile-hint">{t('swipe')}</span>
      <div className="cal-foot">
        <div className="legend">{legend.map((status) => <span key={status} className="legend-item"><i className={'sq ' + status} aria-hidden="true"/>{t(status)}</span>)}</div>
        <span className="range">{labelDate(start, 'period', lang)} — {labelDate(shift(start, calendarPageDays - 1), 'period', lang)}</span>
      </div>
      <div className="banner-note"><Info size={17} aria-hidden="true"/><span>{t('timeZone')}</span></div>
    </div>
  </section>;
}

export function Slots({ day, date, today, last, busy, selectedTime, onShiftDate, onSelect, onBook, onClose }: {
  day?: Day; date?: string; today: string; last: string; busy: boolean; selectedTime: string;
  onShiftDate: (delta: -1 | 1) => void; onSelect: (value: string) => void; onBook: () => void; onClose?: () => void;
}) {
  const { lang, t } = useLocale();
  const free = day?.slots.filter((slot) => slot.available).length ?? 0;
  const selected = day?.slots.some((slot) => slot.time === selectedTime && slot.available) ?? false;
  return <>
    <div className="p-head"><h2 className="p-title" id="time-title">{t('selectTime')}</h2>
      <div className="panel-action">
        {day && <span className={'tag ' + day.status}>{t(day.status)}</span>}
        {onClose && <button type="button" className="xbtn" aria-label={t('close')} onClick={onClose}><X size={18} aria-hidden="true"/></button>}
      </div>
    </div>
    <div className="p-body">
      <div className="selected-date">
        <button type="button" className="iconbtn date-shift" aria-label={t('previousDay')} disabled={!date || date <= today}
          onClick={() => onShiftDate(-1)}><ChevronLeft size={19} aria-hidden="true"/></button>
        <div className="selected-date-copy" aria-live="polite"><span className="label">{t('selectedDate')}</span>
          <div className="big-date" tabIndex={-1} id="chosen-date">{date ? labelDate(date, 'short', lang) : t('chooseDate')}</div>
          <div className="p-sub">{date ? dayNames[lang][weekday(date)] : t('dateHint')}</div>
        </div>
        <button type="button" className="iconbtn date-shift" aria-label={t('nextDay')} disabled={!date || date >= last}
          onClick={() => onShiftDate(1)}><ChevronRight size={19} aria-hidden="true"/></button>
      </div>
      <div className="slots-top"><span className="label">{t('startsAt')}</span><span className="tiny">{day ? free + ' / ' + day.slots.length + ' ' + t('slotCount') : '—'}</span></div>
      <div className="slots">{day?.slots.length ? day.slots.map((slot) =>
        <button key={slot.time} type="button" className={'slot' + (slot.available ? (slot.time === selectedTime ? ' active' : '') : ' disabled')}
          aria-label={slot.time + (slot.available ? '' : ' · ' + t('unavailable'))} aria-pressed={slot.available && slot.time === selectedTime}
          disabled={!slot.available} onClick={() => onSelect(slot.time)}>{slot.time}</button>)
        : <div className="slots-empty">{t(day ? 'noSlots' : date && busy ? 'loading' : 'dateHint')}</div>}
      </div>
      <div className="slots-bottom">
        <div className="kv"><span>{t('duration')}</span><strong>{t('durationValue')}</strong></div>
        <div className="kv"><span>{t('cost')}</span><strong>{lessonPrice}</strong></div>
        <button className="btn accent full" id="open-booking" type="button" disabled={!selected} onClick={onBook}>
          {selected ? t('book') + ' · ' + selectedTime : t('chooseTime')}
        </button>
        <div className="micro">{t('phoneCaption')}</div>
      </div>
    </div>
  </>;
}
