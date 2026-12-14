import { createContext, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ChevronDown, Monitor, Moon, Sun } from 'lucide-react';
import { languages, langText, readLang, setDocumentLang, type Lang, type TextKey } from './i18n';
import { getBrandLogo, getTheme, setTheme, subscribeTheme, themeOptions } from './theme';

const Locale = createContext<{ lang: Lang; change: (lang: Lang) => void }>({ lang: 'uk', change: () => undefined });
export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, change] = useState(readLang);
  useEffect(() => setDocumentLang(lang), [lang]);
  return <Locale.Provider value={{ lang, change }}>{children}</Locale.Provider>;
}
export function useLocale() {
  const { lang, change } = useContext(Locale);
  return { lang, change, t: (key: TextKey) => langText(lang, key) };
}

export function Brand({ winter = false, showSubtitle = false }: { winter?: boolean; showSubtitle?: boolean }) {
  const { t } = useLocale();
  const logo = useSyncExternalStore(subscribeTheme, getBrandLogo);
  return <a href="/" className="brand">
    <img className="brand-logo" src={logo} width="435" height="112" alt="KURUMA Tutor"/>
    {showSubtitle && <span className="brand-sub">{t('brand')}</span>}
    {winter && <span className="brand-winter-hat" aria-hidden="true"><span/></span>}
  </a>;
}
export function LanguagePicker() {
  const { lang, change, t } = useLocale();
  const short = languages.find(({ code }) => code === lang)!.short;
  return <HeaderMenu kind="language" label={`${t('language')} · ${short}`} selected={lang} onChange={change}
    choices={languages.map(({code, name}) => ({ value:code, label:name, lang:code }))}>
    <span className="language-trigger-text" aria-hidden="true">{short}</span>
  </HeaderMenu>;
}

const themeItems = {
  auto: { label: 'themeAuto', Icon: Monitor },
  light: { label: 'themeLight', Icon: Sun },
  dark: { label: 'themeDark', Icon: Moon },
} as const;

export function ThemePicker() {
  const { t } = useLocale();
  const theme = useSyncExternalStore(subscribeTheme, getTheme);
  return <HeaderMenu kind="theme" label={t('theme')} selected={theme} onChange={setTheme}
    choices={themeOptions.map((value) => {
      const { label, Icon } = themeItems[value];
      return { value, label:t(label), icon:<Icon size={17} aria-hidden="true"/> };
    })}>
    <span className="theme-trigger-icon" aria-hidden="true">
      <Sun size={16} className="theme-sun"/>
      <Moon size={16} className="theme-moon"/>
    </span>
  </HeaderMenu>;
}

function HeaderMenu<Value extends string>({ kind, label, selected, choices, onChange, children }: {
  kind: 'theme' | 'language';
  label: string;
  selected: Value;
  choices: readonly { value: Value; label: string; icon?: ReactNode; lang?: Lang }[];
  onChange: (value: Value) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const firstFocus = useRef(0);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelectorAll('button')[firstFocus.current]?.focus({ preventScroll: true });
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  function show(index: number) {
    firstFocus.current = index;
    setOpen(true);
  }
  function close() {
    trigger.current?.focus({ preventScroll: true });
    setOpen(false);
  }
  function handleMenuKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      close();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll('button'));
    const index = items.findIndex((item) => item === document.activeElement);
    const next = {
      ArrowDown: (index + 1) % items.length,
      ArrowUp: (index + items.length - 1) % items.length,
      Home: 0,
      End: items.length - 1,
    };
    items[next[event.key as keyof typeof next]]?.focus({ preventScroll: true });
  }

  return <div className={`header-picker ${kind}-picker`} ref={root} onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button type="button" className={`header-trigger ${kind}-trigger`} ref={trigger} id={menuId + '-trigger'}
      title={label} aria-label={label} aria-description={choices.find(({ value }) => value === selected)?.label}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
      onClick={() => open ? close() : show(choices.findIndex(({value}) => value === selected))} onKeyDown={(event) => {
        if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
          event.preventDefault();
          show(event.key === 'ArrowDown' ? 0 : choices.length - 1);
        }
      }}>
      {children}
      <ChevronDown size={12} className="header-chevron" aria-hidden="true"/>
    </button>
    {open && <div id={menuId} className="header-menu" role="menu" aria-labelledby={menuId + '-trigger'} ref={menu} onKeyDown={handleMenuKeys}>
      {choices.map(({ value, label:choiceLabel, icon, lang }) => <button key={value} type="button" role="menuitemradio" lang={lang}
        aria-checked={selected === value} className="header-option" tabIndex={-1} onClick={() => { onChange(value); close(); }}>
        {icon}<span>{choiceLabel}</span>
        {selected === value && <Check className="header-check" size={16} aria-hidden="true"/>}
      </button>)}
    </div>}
  </div>;
}

export function Modal({ children, busy = false, onClose, sheet = false, labelledBy = 'dlg-title', restoreId }: {
  children: ReactNode; busy?: boolean; onClose: () => void; sheet?: boolean; labelledBy?: string; restoreId?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    el.showModal();
    return () => {
      el.close();
      if (previous?.isConnected && !previous.matches(':disabled')) previous.focus();
      else if (restoreId) document.getElementById(restoreId)?.focus();
    };
  }, [restoreId]);
  return <dialog ref={dialog} className={'dialog native-dialog' + (sheet ? ' time-sheet panel' : '')}
    aria-labelledby={labelledBy} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
    {children}
  </dialog>;
}
export function Feedback({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <p className={'feedback' + (error ? ' error' : '')} role={error ? 'alert' : 'status'}>{children}</p>;
}
