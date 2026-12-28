import { useEffect, useRef, useState } from 'react';
import { authenticate, AuthMessage, demoEmail, emptyProfile, sampleMode } from './auth';
import { ProfileFields } from './ProfileForm';
import { CopyButton } from './ResultSections';

const EVALUATOR_DEMO_CREDENTIALS = {
  email: 'demo@briefreview.app',
  password: 'BriefReview',
};

function EyeButton({ visible, field, toggle }: { visible: boolean; field: string; toggle: () => void }) {
  return <button type="button" className="text-button eye-button" aria-label={(visible ? 'Hide ' : 'Show ') + field}
    onClick={toggle}><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>
      {visible && <path d="m3 3 18 18"/>}
    </svg></button>;
}

export function AuthForm({ onClose, expired, needsLogin, allowAccount }: {
  needsLogin: boolean;
  onClose: () => void;
  expired: boolean;
  allowAccount: (email: string) => boolean;
}) {
  const [register, setRegister] = useState(false);
  const [profile, setProfile] = useState(emptyProfile);
  const [confirm, setConfirm] = useState('');
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [working, setWorking] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);

  function changeMode(create: boolean) {
    if (create === register) return;
    setRegister(create); setConfirm(''); setConfirmVisible(false); setPassword(''); setVisible(false); setError(''); setNotice('');
  }

  async function submit() {
    if (working || !allowAccount(email.trim())) return;
    if (register && !profile.name.trim()) { setError('Enter your name to create your account.'); return; }
    if (register && password !== confirm) { setError('Your passwords differ. Enter the same password in both boxes.'); return; }
    setWorking(true); setError(''); setNotice('');
    try {
      if (await authenticate(email, password, register, { ...profile, name: profile.name.trim(), mainWork: profile.mainWork.trim() })) onClose();
      else {
        changeMode(false);
        setNotice('Check your inbox for a confirmation link. Once you confirm your email, sign in here.');
      }
    } catch (err) {
      setError(err instanceof AuthMessage ? err.message : 'Could not connect. Please try again.');
    } finally { setWorking(false); }
  }

  return <main className="auth-desk page-shell">
    <div className="auth-intro">
      <span className="intro-rule" aria-hidden="true" />
      <h1 ref={heading} tabIndex={-1}>{register ? 'Start your' : 'Open your'} <em>project file.</em></h1>
      <p>{register ? 'Create an account to save briefs, track client replies and revisit earlier versions.'
        : 'Sign in to pick up your briefs, action plans and saved versions.'}</p>
      <div className="auth-illustration" aria-hidden="true">
        <i className="folder-back" /><i className="folder-page" /><i className="folder-front"><b /><b /><b /></i>
      </div>
    </div>
    <section className="auth-file" aria-labelledby="auth-title">
      <div className="auth-tabs" role="group" aria-label="Account options">
        {[false, true].map(create => <button key={String(create)} type="button" aria-pressed={register === create}
          disabled={working} onClick={() => changeMode(create)}>{create ? 'Sign up' : 'Sign in'}</button>)}
      </div>
      <div className="auth-paper">
        <h2 id="auth-title">{register ? 'Create an account' : 'Sign in'}</h2>
        {needsLogin && !expired && <p>Sign in to analyze your request. Your text will be ready when you choose a project.</p>}
        {expired && <p>Your session expired. Sign in again to continue with your work.</p>}
        <form className="auth-form" onSubmit={e => { e.preventDefault(); void submit(); }}>
          {register && <ProfileFields profile={profile} disabled={working}
            onChange={value => { setProfile(value); setError(''); }} />}
          <label htmlFor="auth-email">Email address</label>
          <input id="auth-email" type="email" autoComplete="email" required disabled={working}
            value={email} onChange={e => { setEmail(e.target.value); setError(''); }} />
          <label htmlFor="auth-password">Password</label>
          <div className="auth-password">
            <input id="auth-password" type={visible ? 'text' : 'password'} required disabled={working}
              minLength={register ? 6 : undefined} aria-describedby={register ? 'password-help' : undefined}
              autoComplete={register ? 'new-password' : 'current-password'}
              value={password} onChange={e => { setPassword(e.target.value); setError(''); }} />
            <EyeButton visible={visible} field="password" toggle={() => setVisible(value => !value)} />
          </div>
          {register && <small id="password-help">Use at least 6 characters.</small>}
          {register && <><label htmlFor="auth-confirm">Confirm password</label>
            <div className="auth-password"><input id="auth-confirm" type={confirmVisible ? 'text' : 'password'}
              required autoComplete="new-password" disabled={working} value={confirm}
              onChange={e => { setConfirm(e.target.value); setError(''); }} />
              <EyeButton visible={confirmVisible} field="confirmation password" toggle={() => setConfirmVisible(value => !value)} />
            </div></>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <div role="status">{notice}</div>
          <button ref={submitButton} className="primary-button" disabled={working}>
            {working ? 'Please wait…' : register ? 'Create account' : 'Sign in'} <span aria-hidden="true">→</span>
          </button>
        </form>
        {!sampleMode && !register && <section className="auth-demo" aria-labelledby="auth-demo-title">
          <h3 id="auth-demo-title">Demo account for evaluators</h3>
          <dl>
            <dt>Email</dt>
            <dd>
              <span>{EVALUATOR_DEMO_CREDENTIALS.email}</span>
              <CopyButton label="Copy" ariaLabel="Copy demo email" text={EVALUATOR_DEMO_CREDENTIALS.email} />
            </dd>
            <dt>Password</dt>
            <dd>
              <span>{EVALUATOR_DEMO_CREDENTIALS.password}</span>
              <CopyButton label="Copy" ariaLabel="Copy demo password" text={EVALUATOR_DEMO_CREDENTIALS.password} />
            </dd>
          </dl>
          <button type="button" className="small-button" disabled={working} onClick={() => {
            setEmail(EVALUATOR_DEMO_CREDENTIALS.email);
            setPassword(EVALUATOR_DEMO_CREDENTIALS.password);
            setVisible(false);
            setError('');
            setNotice('Demo details filled in. Choose Sign in to continue.');
            submitButton.current?.focus();
          }}>Fill demo login</button>
          <small>Shared demo account. Please don't enter private information.</small>
        </section>}
        {sampleMode && !register && <div className="auth-sample">
          <button className="text-button" disabled={working} onClick={() => {
            setEmail(demoEmail); setPassword('sample-bakery'); setVisible(false); setError('');
            setNotice('Sample details filled in. Choose Sign in to continue.'); submitButton.current?.focus();
          }}>Fill bakery sample login</button>
          <small>{demoEmail}</small>
        </div>}
        {sampleMode && register && <p className="auth-caption">Use made-up details for a temporary sample account.</p>}
        <div className="auth-return"><button className="text-button" disabled={working} onClick={onClose}>
          {expired ? 'Return to workspace' : 'Back to request'} <span aria-hidden="true">→</span>
        </button></div>
      </div>
    </section>
  </main>;
}
