import { createClient } from '@supabase/supabase-js';

export const sampleMode = import.meta.env.DEV && import.meta.env.VITE_USE_SAMPLE_PROJECTS === 'true';
const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();
function configuredClient() {
  if (sampleMode || !url || !key) return null;
  try { return createClient(url, key); } catch { return null; }
}
const client = configuredClient();
let expectedUser: string | null = null;

export type Account = { id: string; email?: string; name: string };
export const demoEmail = 'baker@example.test';
const accounts = new Map([[demoEmail, { password: 'sample-bakery', name: 'Baker' }]]);
let sampleUser: Account | null = null;
const listeners = new Set<(user: Account | null) => void>();

export function observeAccount(listener: (user: Account | null) => void) {
  if (client) {
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' && sessionReads > 0) {
        window.dispatchEvent(new Event('briefready:reauth'));
      } else {
        expectedUser = session?.user.id ?? null;
        const profile = session?.user;
        const name = profile?.user_metadata?.full_name ?? profile?.user_metadata?.name;
        listener(profile ? { id: profile.id, email: profile.email,
          name: typeof name === 'string' && name.trim() ? name.trim() : 'Your account' } : null);
      }
    });
    return () => data.subscription.unsubscribe();
  }
  listeners.add(listener);
  listener(sampleUser);
  return () => { listeners.delete(listener); };
}

let sessionReads = 0;
export async function accessSession(refresh = false) {
  if (!client) return null;
  sessionReads++;
  try {
    const { data, error } = refresh ? await client.auth.refreshSession() : await client.auth.getSession();
    if (error || (expectedUser && data.session?.user.id !== expectedUser)) throw new Error('Please sign in again to continue.');
    return data.session;
  } finally { sessionReads--; }
}

export async function authenticate(email: string, password: string, register: boolean, name: string) {
  email = email.trim().toLowerCase();
  if (sampleMode) {
    if (register && accounts.has(email)) throw new Error('Try signing in with this email.');
    if (register) accounts.set(email, { password, name });
    const account = accounts.get(email);
    if (!account || account.password !== password) throw new Error('Check your email and password and try again.');
    sampleUser = { id: email, email, name: account.name };
    listeners.forEach(listener => listener(sampleUser));
    return true;
  }
  if (!client) throw new Error('Sign-in is waiting for the Supabase connection to be set up.');
  const { data, error } = register ? await client.auth.signUp({ email, password, options: { data: { full_name: name } } })
    : await client.auth.signInWithPassword({ email, password });
  if (error) {
    if (error.code === 'email_not_confirmed') throw new Error('Confirm your email using the link in your inbox, then sign in.');
    if (error.status === 429) throw new Error('Too many attempts. Wait a moment and try again.');
    if (error.code === 'weak_password') throw new Error('Choose a stronger password and try again.');
    throw new Error(register ? 'Could not create your account. Check your details and try again.'
      : 'Could not sign in. Check your connection, email and password, then try again.');
  }
  return !!data.session;
}

export function sampleAccountId() {
  if (!sampleMode || !sampleUser) throw new Error('Sign in to open your projects.');
  return sampleUser.id;
}

export async function signOut() {
  if (client) {
    const { error } = await client.auth.signOut({ scope: 'local' });
    if (error) throw new Error('Could not sign out. Please try again.');
  } else {
    sampleUser = null;
    listeners.forEach(listener => listener(null));
  }
}
