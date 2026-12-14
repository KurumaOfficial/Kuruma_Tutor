import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { CalendarPlus, Check, Copy, MapPin, MessageCircle, Send, Video, X } from 'lucide-react';
import { telegramHandle, telegramURL } from './contacts';
import { labelDate } from './dates';
import { APIError, json, message } from './http';
import { lessonPrice, type Lang } from './i18n';
import { Feedback, Modal, useLocale } from './ui';

export type DayTime = { date: string; time: string };
type Mode = 'online' | 'inperson';
type Confirmation = {
  booking: DayTime & { id: string; status: 'confirmed'; startAt: string; endAt: string };
  calendarUrl: string;
  emailStatus: 'pending' | 'sent' | 'failed' | 'disabled';
};
type Draft = DayTime & { name: string; phone: string; mode: Mode; email: string; note: string; lang: Lang };
export type Attempt = { key: string; data: Draft };
const mapURL = 'https://maps.app.goo.gl/Uo837bdpJbj539wZ8';
const mapEmbed = 'https://www.google.com/maps?q=59.981369%2C12.120114&z=15&output=embed';
const discordName = 'Kuruma_official';
const modeArt = {
  online: new URL('./media/tutoring-online.webp', import.meta.url).href,
  inperson: new URL('./media/tutoring-in-person.webp', import.meta.url).href,
};

function OnlineContacts() {
  const { t } = useLocale();
  const [clipboard, setClipboard] = useState<'discordCopied' | 'discordCopyFailed'>();

  async function copyDiscord() {
    try {
      await navigator.clipboard.writeText(discordName);
      setClipboard('discordCopied');
    } catch {
      setClipboard('discordCopyFailed');
    }
  }

  return <section className="online-contacts" aria-labelledby="online-contacts-title">
    <h3 id="online-contacts-title">{t('onlineContacts')}</h3>
    <div className="online-contact-list">
      <a className="online-contact contact-telegram" href={telegramURL} target="_blank" rel="noopener noreferrer">
        <span className="contact-icon"><Send size={17} aria-hidden="true"/></span>
        <span className="contact-text"><strong>Telegram</strong><span>{telegramHandle}</span></span>
      </a>
      <div className="online-contact contact-discord">
        <span className="contact-icon"><MessageCircle size={17} aria-hidden="true"/></span>
        <span className="contact-text"><strong>Discord</strong><span>{discordName}</span></span>
        <button type="button" className="contact-copy" onClick={() => void copyDiscord()}
          aria-label={t('copyDiscord')} title={t('copyDiscord')}>
          {clipboard === 'discordCopied' ? <Check size={17} aria-hidden="true"/> : <Copy size={16} aria-hidden="true"/>}
        </button>
      </div>
    </div>
    {clipboard && <p className="contact-feedback" role="status">{t(clipboard)}</p>}
  </section>;
}

function normalizePhone(value: string) {
  const compact = value.trim().replace(/[\s().-]/gu, '');
  if (compact.startsWith('00')) return '+' + compact.slice(2);
  if (/^[0-9]{8}$/u.test(compact)) return '+47' + compact;
  return compact;
}

export function BookingDialog({ slot, onClose, onRefresh, attempt, restoreId }: {
  slot: DayTime; onClose: () => void; onRefresh: () => void; attempt: RefObject<Attempt | null>; restoreId: string;
}) {
  const { lang, t } = useLocale();
  const [result, setResult] = useState<Confirmation>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<unknown>();
  const [validation, setValidation] = useState<'phoneError' | 'nameError' | 'noteError'>();
  const [conflict, setConflict] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const name = useRef<HTMLInputElement>(null);
  const phone = useRef<HTMLInputElement>(null);
  const note = useRef<HTMLTextAreaElement>(null);
  const previous = attempt.current?.data;
  const draft = previous?.date === slot.date && previous.time === slot.time ? previous : undefined;
  const [form, setForm] = useState(() => ({ name: draft?.name ?? '', phone: draft?.phone ?? '', email: draft?.email ?? '', note: draft?.note ?? '', mode: draft?.mode ?? 'online' as Mode }));
  const displayDate = labelDate(slot.date, 'long', lang) + ' · ' + slot.time + ' · Europe/Oslo';
  function update(key: keyof typeof form, value: string) {
    setValidation(undefined);
    setForm((input) => ({ ...input, [key]: value }));
  }

  useEffect(() => { if (result) title.current?.focus(); else name.current?.focus({ preventScroll: true }); }, [result]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || conflict) return;
    const data: Draft = {
      ...slot, mode: form.mode, phone: normalizePhone(form.phone), name: form.name.trim(),
      email: form.email.trim(), note: form.note.trim(), lang,
    };
    setValidation(undefined);
    setProblem(undefined);
    const nameLength = Array.from(data.name).length;
    if (nameLength < 2 || nameLength > 80) { setValidation('nameError'); name.current?.focus(); return; }
    if (!/^\+[1-9][0-9]{6,14}$/u.test(data.phone)) { setValidation('phoneError'); phone.current?.focus(); return; }
    if (Array.from(data.note).length > 600) { setValidation('noteError'); note.current?.focus(); return; }
    if (JSON.stringify(attempt.current?.data) !== JSON.stringify(data)) attempt.current = { data, key: crypto.randomUUID() };
    setBusy(true);
    try {
      const confirmation = await json<Confirmation>('/api/v1/bookings', {
        method: 'POST', body: data, headers: { 'Idempotency-Key': attempt.current!.key },
      });
      attempt.current = null;
      setResult(confirmation);
      onRefresh();
    } catch (error) {
      if (error instanceof APIError && error.code === 'slot_conflict') {
        attempt.current = null;
        setConflict(true);
        onRefresh();
      }
      setProblem(error);
    } finally { setBusy(false); }
  }
  const closeButton = <button type="button" className="xbtn" aria-label={t('close')} disabled={busy} onClick={onClose}><X size={18} aria-hidden="true"/></button>;
  return <Modal busy={busy} onClose={onClose} restoreId={restoreId}>
    {result ? <div className="success">
      <div className="dlg-head"><div><div className="eyebrow">{t('done')}</div><h2 id="dlg-title" ref={title} tabIndex={-1}>{t('created')}</h2></div>{closeButton}</div>
      <div className="dlg-body">
        <div className="ok-mark"><Check size={29} aria-hidden="true"/></div><p>{t(result.emailStatus)}</p>
        <div className="ticket"><b>{displayDate}</b><span>{normalizePhone(form.phone)}</span><span>{t(form.mode)}</span>
          <span>{t('cost') + ' · ' + lessonPrice + ' / ' + t('durationValue')}</span>
          {form.mode === 'inperson' && <a className="success-location" href={mapURL} target="_blank" rel="noreferrer">{t('openMap')}</a>}
        </div>
        {form.mode === 'online' && <OnlineContacts/>}
        <div className="success-buttons">
          <a href={result.calendarUrl} className="btn accent full" download><CalendarPlus size={17} aria-hidden="true"/>{t('calendar')}</a>
          <button type="button" className="btn full" onClick={onClose}>{t('back')}</button>
        </div>
      </div>
    </div> : <>
      <div className="dlg-head"><div><div className="eyebrow">{t('confirmation')}</div><h2 id="dlg-title">{t('bookingTitle')}</h2><p>{t('bookingDesc')}</p></div>{closeButton}</div>
      <div className="dlg-body">
        <form onSubmit={submit}>
          <div className="field"><label htmlFor="student-name">{t('name')}</label>
            <input ref={name} className="field-input" id="student-name" autoComplete="name" maxLength={160} required disabled={busy}
              aria-invalid={validation === 'nameError'} aria-describedby={validation === 'nameError' ? 'name-error' : undefined}
              value={form.name} onChange={(event) => update('name', event.target.value)} placeholder={t('namePlaceholder')}/>
            {validation === 'nameError' && <div id="name-error"><Feedback error>{t(validation)}</Feedback></div>}</div>
          <div className="field"><label htmlFor="student-phone">{t('phone')}</label>
            <input ref={phone} className="field-input" id="student-phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={32} required disabled={busy}
              aria-invalid={validation === 'phoneError'} aria-describedby={validation === 'phoneError' ? 'phone-error' : undefined}
              value={form.phone} onChange={(event) => update('phone', event.target.value)} placeholder="+47"/>
            {validation === 'phoneError' && <div id="phone-error"><Feedback error>{t(validation)}</Feedback></div>}</div>
          <div className="field"><label htmlFor="student-email">{t('email')}</label>
            <input className="field-input" id="student-email" type="email" autoComplete="email" maxLength={180}
              aria-describedby="student-email-hint" value={form.email} onChange={(event) => update('email', event.target.value)} disabled={busy}/>
            <p id="student-email-hint" className="field-hint">{t('emailHelp')}</p>
          </div>
          <fieldset className="lesson-mode" disabled={busy}><legend>{t('format')}</legend>
            <div className="mode-grid">
              {(['online', 'inperson'] as const).map((mode) => <label key={mode} className="mode-option">
                <input type="radio" name="lesson-mode" value={mode} checked={form.mode === mode} onChange={() => setForm((state) => ({ ...state, mode }))}/>
                <span className="mode-content">
                  <img className="mode-art" src={modeArt[mode]} alt="" decoding="async" width={480} height={252}/>
                  <span className="mode-description">
                    <span className="mode-symbol">{mode === 'online' ? <Video size={17} aria-hidden="true"/> : <MapPin size={17} aria-hidden="true"/>}</span>
                    <strong>{t(mode)}</strong><small>{t(mode === 'online' ? 'onlineHelp' : 'inpersonHelp')}</small>
                  </span>
                </span>
              </label>)}
            </div>
          </fieldset>
          {form.mode === 'online' ? <OnlineContacts/> : <div className="location-preview">
            <div className="location-details"><div><strong>{t('meeting')}</strong><span>59.981369, 12.120114 · {t('locationCountry')}</span></div>
              <a href={mapURL} target="_blank" rel="noreferrer">{t('openMap')}</a></div>
            <iframe title={t('mapTitle')} src={mapEmbed} loading="lazy" referrerPolicy="no-referrer"/>
            <p className="map-caption">{t('mapCaption')}</p>
          </div>}
          <div className="field"><label htmlFor="student-note">{t('note')}</label>
            <textarea ref={note} className="field-input" id="student-note" maxLength={1200} disabled={busy}
              aria-invalid={validation === 'noteError'} aria-describedby={validation === 'noteError' ? 'note-limit note-error' : 'note-limit'}
              value={form.note} onChange={(event) => update('note', event.target.value)} placeholder={t('notePlaceholder')}/>
            <span id="note-limit" className="field-hint">{Array.from(form.note.trim()).length} / 600</span>
            {validation === 'noteError' && <div id="note-error"><Feedback error>{t(validation)}</Feedback></div>}</div>
          <div className="ticket"><span>{displayDate}</span><strong>{t('durationValue')}</strong></div>
          <div className="price-summary"><span>{t('priceLabel')}</span><strong>{lessonPrice}</strong></div>
          {problem !== undefined && <Feedback error>{message(problem, lang)}</Feedback>}
          {conflict ? <button type="button" className="btn full" onClick={onClose}>{t('back')}</button>
            : <button className="btn accent full" type="submit" disabled={busy}>{t(busy ? 'confirming' : 'confirm')}</button>}
          <p className="dialog-note">{t('privacy')}</p>
        </form>
      </div>
    </>}
  </Modal>;
}
