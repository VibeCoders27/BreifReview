import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { MessageKey, Notice } from './i18n';
import { useLanguage } from './language';
import { LanguageMenu } from './LanguageMenu';

export type AskConfirmation = (message: Notice, action?: MessageKey) => Promise<boolean>;

export function useConfirmation() {
  const [prompt, setPrompt] = useState<{ message: Notice; action: MessageKey } | null>(null);
  const resolver = useRef<((accepted: boolean) => void) | null>(null);

  const confirm: AskConfirmation = (message, action = 'Continue') => {
    if (resolver.current) return Promise.resolve(false);
    return new Promise(resolve => {
      resolver.current = resolve;
      setPrompt({ message, action });
    });
  };

  function finish(accepted: boolean) {
    const resolve = resolver.current;
    resolver.current = null;
    setPrompt(null);
    resolve?.(accepted);
  }

  useEffect(() => () => {
    resolver.current?.(false);
    resolver.current = null;
  }, []);

  return { confirm, dialog: prompt && <Confirmation {...prompt} finish={finish} /> };
}

function Confirmation({ message, action, finish }: { message: Notice; action: MessageKey; finish: (accepted: boolean) => void }) {
  const { t } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const title = useId();
  const description = useId();
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    cancel.current?.focus();
    return () => element.close();
  }, []);

  return <dialog ref={dialog} className="auth-paper profile-dialog" aria-labelledby={title} aria-describedby={description}
    onCancel={event => { event.preventDefault(); finish(false); }}>
    <div className="profile-dialog-heading"><h2 id={title}>{t(action)}</h2><LanguageMenu /></div>
    <p id={description}>{t(message)}</p>
    <div className="tools profile-actions">
      <button ref={cancel} className="small-button" type="button" onClick={() => finish(false)}>{t('Cancel')}</button>
      <button className="small-button save-button" type="button" onClick={() => finish(true)}>{t(action)}</button>
    </div>
  </dialog>;
}
