import { accessSession } from './auth';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function signInRequired(): never {
  window.dispatchEvent(new Event('briefready:reauth'));
  throw new ApiError(401, 'Please sign in again, then retry. Your work is still here.');
}

export async function apiRequest<T>(path: string, method: string, body?: object, required = true): Promise<T> {
  const base = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, '');
  if (!base) throw new Error('The connection to BriefReady has not been set up yet.');
  const session = await accessSession().catch(signInRequired);
  if (required && !session) signInRequired();
  async function send(token?: string) {
    try {
      return await fetch(base + path, {
        method, headers: {
          ...(body && { 'Content-Type': 'application/json' }),
          ...(token && { Authorization: 'Bearer ' + token }),
        },
        body: body && JSON.stringify(body), signal: AbortSignal.timeout(120000),
      });
    } catch { throw new Error('Could not reach BriefReady. Check your connection and try again.'); }
  }
  let response = await send(session?.access_token);
  if (response.status === 401 && session) {
    const refreshed = await accessSession(true).catch(signInRequired);
    if (!refreshed || refreshed.user.id !== session.user.id) signInRequired();
    response = await send(refreshed.access_token);
  }
  if (response.status === 401) signInRequired();
  if (!response.ok) {
    const messages: Record<number, string> = {
      400: 'Check the details you entered and try again.',
      404: 'This project or version is unavailable. You can retry or return to Projects.',
      409: 'A newer version has been saved.',
      429: 'Too many requests. Please wait a moment and retry.',
      500: 'BriefReady could not finish this request. Please retry.',
      503: 'Sign-in is temporarily unavailable. Please retry shortly.',
    };
    const wait = Number(response.headers.get('Retry-After'));
    if (response.status === 429 && wait > 0) messages[429] = 'Please retry in ' + wait + ' seconds.';
    throw new ApiError(response.status, messages[response.status] ?? 'Could not complete the request. Please retry.');
  }
  if (response.status === 204) return undefined as T;
  try { return await response.json(); }
  catch { throw new Error('The response could not be read. Please retry.'); }
}
