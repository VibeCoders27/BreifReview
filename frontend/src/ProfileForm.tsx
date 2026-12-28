import { useLanguage } from './language';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { saveProfile, workRoles } from './auth';
import type { Profile } from './auth';
import { errorNotice } from './i18n';
import type { Notice } from './i18n';
import { LanguageMenu } from './LanguageMenu';

export function ProfileFields({ profile, onChange, disabled }: {
  profile: Profile; onChange: (profile: Profile) => void; disabled: boolean;
}) {
  const { t } = useLanguage();
  const id = useId();
  return <>
    <label htmlFor={id + '-name'}>{t("Your name")}</label>
    <input id={id + '-name'} autoComplete="name" required disabled={disabled} value={profile.name}
      onChange={e => onChange({ ...profile, name: e.target.value })} />
    <label htmlFor={id + '-role'}>{t("I work as")} <span className="field-hint">{t("(optional)")}</span></label>
    <select id={id + '-role'} value={profile.workRole} disabled={disabled}
      onChange={e => onChange({ ...profile, workRole: workRoles.find(role => role === e.target.value) ?? '' })}>
      <option value="" disabled>{t("Select one")}</option>
      {workRoles.map(role => <option key={role} value={role}>{t(role)}</option>)}
    </select>
    {profile.workRole && <button type="button" className="text-button clear-role" disabled={disabled}
      onClick={() => { onChange({ ...profile, workRole: '' }); document.getElementById(id + '-role')?.focus(); }}>{t("Clear selection")}</button>}
    <label htmlFor={id + '-work'}>{t("Main kind of work")} <span className="field-hint">{t("(optional)")}</span></label>
    <input id={id + '-work'} disabled={disabled} value={profile.mainWork} placeholder={t("e.g. websites, apps, design or writing")}
      onChange={e => onChange({ ...profile, mainWork: e.target.value })} />
  </>;
}

export function EditProfile({ account, onClose }: { account: Profile; onClose: (saved: boolean) => void }) {
  const { t } = useLanguage();
  const [profile, setProfile] = useState<Profile>({ name: account.name, workRole: account.workRole, mainWork: account.mainWork });
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<Notice | ''>('');
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector<HTMLInputElement>('input[autocomplete="name"]')?.focus();
    return () => element.close();
  }, []);

  async function submit() {
    if (working) return;
    if (!profile.name.trim()) { setError('Enter your name before saving.'); return; }
    setWorking(true); setError('');
    try {
      await saveProfile({ ...profile, name: profile.name.trim(), mainWork: profile.mainWork.trim() });
      onClose(true);
    } catch (err) {
      setError(errorNotice(err, 'Could not save your profile. Please try again.'));
    } finally { setWorking(false); }
  }

  return <dialog ref={dialog} className="auth-paper profile-dialog" aria-labelledby="profile-title"
    onCancel={e => { e.preventDefault(); if (!working) onClose(false); }}>
    <div className="profile-dialog-heading"><h2 id="profile-title">{t("Edit profile")}</h2><LanguageMenu /></div>
    <form className="auth-form" noValidate onSubmit={e => { e.preventDefault(); void submit(); }}>
      <ProfileFields profile={profile} disabled={working} onChange={value => { setProfile(value); setError(''); }} />
      {error && <p role="alert" className="auth-error">{t(error)}</p>}
      <div className="tools profile-actions">
        <button className="small-button save-button" disabled={working}>{t(working ? 'Saving…' : 'Save')}</button>
        <button className="text-button" type="button" disabled={working} onClick={() => onClose(false)}>{t("Cancel")}</button>
      </div>
    </form>
  </dialog>;
}
