import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { LANGUAGE_NAMES } from './i18n';
import type { Language } from './i18n';
import { useLanguage } from './language';

const languages = Object.keys(LANGUAGE_NAMES) as Language[];

export function LanguageMenu() {
  const { language, setLanguage, t } = useLanguage();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const options = useRef<(HTMLButtonElement | null)[]>([]);
  const suppressFocus = useRef(false);
  const focusOnOpen = useRef<number | null>(null);
  const menuId = useId();

  function close(restoreFocus = false) {
    if (restoreFocus && document.activeElement !== trigger.current) {
      suppressFocus.current = true;
      trigger.current?.focus();
      suppressFocus.current = false;
    }
    setOpen(false);
  }

  useLayoutEffect(() => {
    if (!open || focusOnOpen.current === null) return;
    options.current[focusOnOpen.current]?.focus();
    focusOnOpen.current = null;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) close();
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      const focused = root.current?.contains(document.activeElement) ?? false;
      if (focused) event.preventDefault();
      close(focused);
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return <div ref={root} className="language-control"
    onPointerEnter={event => { if (event.pointerType === 'mouse') setOpen(true); }}
    onPointerLeave={() => { if (!root.current?.contains(document.activeElement)) close(); }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }}
    onKeyDown={event => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const active = options.current.findIndex(option => option === document.activeElement);
      const last = languages.length - 1;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? last
        : event.key === 'ArrowDown' ? (active + 1) % languages.length
          : active <= 0 ? last : active - 1;
      if (open) options.current[next]?.focus();
      else { focusOnOpen.current = next; setOpen(true); }
    }}>
    <button ref={trigger} className="account-action" type="button" aria-label={t('Choose language')}
      aria-expanded={open} aria-haspopup="menu" aria-controls={menuId} title={t('Language')}
      onFocus={() => { if (!suppressFocus.current) setOpen(true); }} onClick={() => setOpen(true)}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3Z" />
      </svg>
    </button>
    <div id={menuId} className="language-menu" role="menu" aria-label={t('Language')} hidden={!open}>
      {languages.map((code, i) => <button ref={element => { options.current[i] = element; }} key={code}
        type="button" role="menuitemradio" aria-checked={language === code} lang={code}
        onClick={() => { setLanguage(code); close(true); }}>
        {LANGUAGE_NAMES[code]}{language === code && <span aria-hidden="true">✓</span>}
      </button>)}
    </div>
  </div>;
}
