import { useEffect, useId, useRef, useState } from 'react';
import { AuthMessage, saveProfile, workRoles } from './auth';
import type { Profile } from './auth';

export function ProfileFields({ profile, onChange, disabled }: {
  profile: Profile; onChange: (profile: Profile) => void; disabled: boolean;
}) {
  const id = useId();
  return <>
    <label htmlFor={id + '-name'}>Your name</label>
    <input id={id + '-name'} autoComplete="name" required disabled={disabled} value={profile.name}
      onChange={e => onChange({ ...profile, name: e.target.value })} />
    <label htmlFor={id + '-role'}>I work as <span className="field-hint">(optional)</span></label>
    <select id={id + '-role'} value={profile.workRole} disabled={disabled}
      onChange={e => onChange({ ...profile, workRole: workRoles.find(role => role === e.target.value) ?? '' })}>
      <option value="" disabled>Select one</option>
      {workRoles.map(role => <option key={role}>{role}</option>)}
    </select>
    {profile.workRole && <button type="button" className="text-button clear-role" disabled={disabled}
      onClick={() => { onChange({ ...profile, workRole: '' }); document.getElementById(id + '-role')?.focus(); }}>Clear selection</button>}
    <label htmlFor={id + '-work'}>Main kind of work <span className="field-hint">(optional)</span></label>
    <input id={id + '-work'} disabled={disabled} value={profile.mainWork} placeholder="e.g. websites, apps, design or writing"
      onChange={e => onChange({ ...profile, mainWork: e.target.value })} />
  </>;
}

export function EditProfile({ account, onClose }: { account: Profile; onClose: (saved: boolean) => void }) {
  const [profile, setProfile] = useState<Profile>({ name: account.name, workRole: account.workRole, mainWork: account.mainWork });
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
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
      setError(err instanceof AuthMessage ? err.message : 'Could not save your profile. Please try again.');
    } finally { setWorking(false); }
  }

  return <dialog ref={dialog} className="auth-paper profile-dialog" aria-labelledby="profile-title"
    onCancel={e => { e.preventDefault(); if (!working) onClose(false); }}>
    <h2 id="profile-title">Edit profile</h2>
    <form className="auth-form" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <ProfileFields profile={profile} disabled={working} onChange={value => { setProfile(value); setError(''); }} />
      {error && <p role="alert" className="auth-error">{error}</p>}
      <div className="tools profile-actions">
        <button className="small-button save-button" disabled={working}>{working ? 'Saving…' : 'Save'}</button>
        <button className="text-button" type="button" disabled={working} onClick={() => onClose(false)}>Cancel</button>
      </div>
    </form>
  </dialog>;
}
