import { accessSession } from './auth';
import { UiError } from './i18n';
import type { MessageKey, Notice } from './i18n';

export class ApiError extends UiError {
  constructor(public status: number, notice: Notice) { super(notice); }
}

const errorCodes: Record<string, MessageKey> = {
  INVALID_INPUT: 'Check the details you entered and try again.',
  TEXT_TOO_LONG: 'The text is too long. Check the character limit.',
  INVALID_OUTPUT_LANGUAGE: 'This output language is unavailable.',
  RATE_LIMITED: 'Too many requests. Please wait a moment and retry.',
  ANALYSIS_FAILED: 'BriefReady could not finish this request. Please retry.',
  UNAUTHENTICATED: 'Please sign in again, then retry. Your work is still here.',
  PROJECT_NOT_FOUND: 'This project is unavailable.',
  VERSION_NOT_FOUND: 'This version is unavailable.',
  VERSION_CONFLICT: 'A newer version has been saved.',
  STORAGE_FAILED: 'Changes could not be saved or loaded. Please retry.',
  AUTH_UNAVAILABLE: 'Sign-in is temporarily unavailable. Please retry shortly.',
};

function signInRequired(): never {
  window.dispatchEvent(new Event('briefready:reauth'));
  throw new ApiError(401, 'Please sign in again, then retry. Your work is still here.');
}

export async function apiRequest<T>(path: string, method: string, body?: object, required = true): Promise<T> {
  const base = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, '');
  if (!base) throw new UiError('The connection to BriefReady has not been set up yet.');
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
    } catch { throw new UiError('Could not reach BriefReady. Check your connection and try again.'); }
  }
  let response = await send(session?.access_token);
  if (response.status === 401 && session) {
    const refreshed = await accessSession(true).catch(signInRequired);
    if (!refreshed || refreshed.user.id !== session.user.id) signInRequired();
    response = await send(refreshed.access_token);
  }
  if (response.status === 401) signInRequired();
  if (!response.ok) {
    const messages: Record<number, MessageKey> = {
      400: 'Check the details you entered and try again.',
      404: 'This project or version is unavailable. You can retry or return to Projects.',
      409: 'A newer version has been saved.',
      429: 'Too many requests. Please wait a moment and retry.',
      500: 'BriefReady could not finish this request. Please retry.',
      503: 'Sign-in is temporarily unavailable. Please retry shortly.',
    };
    const data = await response.json().catch(() => null);
    const code = data?.error?.code;
    const wait = Number(response.headers.get('Retry-After'));
    if ((code === 'RATE_LIMITED' || response.status === 429) && Number.isFinite(wait) && wait > 0) {
      throw new ApiError(response.status, { key: 'Please retry in {seconds} seconds.', values: { seconds: wait } });
    }
    const notice = typeof code === 'string' && Object.hasOwn(errorCodes, code) ? errorCodes[code] : messages[response.status];
    throw new ApiError(response.status, notice ?? 'Could not complete the request. Please retry.');
  }
  if (response.status === 204) return undefined as T;
  try { return await response.json(); }
  catch { throw new UiError('The response could not be read. Please retry.'); }
}
