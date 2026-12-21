import { quoteRange, REQUEST_LIMIT } from './brief';
import type { AnalysisResult, Brief, Point, UpdateResult } from './brief';

const baseUrl = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, '');

function invalidResponse(): never {
  throw new Error('The server returned a brief that does not match the API contract. Please try again.');
}

function validateText(text: string) {
  if (!text.trim() || Array.from(text).length > REQUEST_LIMIT) {
    throw new Error('Please enter between 1 and 5,000 characters.');
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

const categories = ['deliverable', 'feature', 'constraint', 'date', 'responsibility', 'content',
  'budget', 'approval', 'other'];

function isPoint(value: unknown): value is Point {
  if (!isRecord(value)) return false;
  return typeof value.id === 'string' && typeof value.category === 'string' &&
    categories.includes(value.category) && typeof value.title === 'string' &&
    typeof value.value === 'string' && typeof value.status === 'string' &&
    ['confirmed', 'unclear', 'missing'].includes(value.status) &&
    (value.quote === null || typeof value.quote === 'string') &&
    (value.quoteStart === null || Number.isInteger(value.quoteStart)) &&
    (value.quoteEnd === null || Number.isInteger(value.quoteEnd)) &&
    (value.quoteSource === null || value.quoteSource === 'request' || value.quoteSource === 'reply') &&
    (value.replyIndex === null || Number.isInteger(value.replyIndex)) &&
    typeof value.isVagueTerm === 'boolean' && typeof value.editedByUser === 'boolean';
}

function validateBrief(value: unknown, request: string, replies: string[]): Brief {
  if (!isRecord(value) || value.originalRequest !== request || !isStringArray(value.replies) ||
      value.replies.length !== replies.length || value.replies.some((reply, i) => reply !== replies[i]) ||
      !Array.isArray(value.points) || !value.points.every(isPoint) ||
      !Array.isArray(value.checklist) || !Array.isArray(value.questions) || !Array.isArray(value.contradictions)) {
    invalidResponse();
  }
  const brief = value as unknown as Brief;
  const points = new Map(brief.points.map(point => [point.id, point]));
  if (points.size !== brief.points.length) invalidResponse();
  for (const point of brief.points) {
    if (point.status === 'missing') {
      if ([point.quote, point.quoteStart, point.quoteEnd, point.quoteSource, point.replyIndex].some(field => field !== null) ||
          (!point.editedByUser && point.value !== 'To be confirmed')) invalidResponse();
    } else if (!quoteRange(brief, point) || (!point.editedByUser && point.status === 'unclear' &&
      point.value !== 'To be confirmed')) invalidResponse();
  }
  const validItem = (item: unknown): item is { id: string; text: string; pointId: string } =>
    isRecord(item) && typeof item.id === 'string' && typeof item.text === 'string' &&
    typeof item.pointId === 'string' && points.has(item.pointId);
  if (!brief.checklist.every(item => validItem(item) && points.get(item.pointId)?.status === 'confirmed') ||
      !brief.questions.every(item => validItem(item) && Number.isInteger(item.priority) && item.priority >= 1) ||
      !brief.contradictions.every(item => isRecord(item) && typeof item.id === 'string' &&
        typeof item.explanation === 'string' && typeof item.question === 'string' &&
        isStringArray(item.quotes) && item.quotes.every(quote => [request, ...replies].some(source => source.includes(quote))) &&
        isStringArray(item.pointIds) && item.pointIds.every(id => points.has(id)))) invalidResponse();
  for (const items of [brief.checklist, brief.questions, brief.contradictions]) {
    if (new Set(items.map(item => item.id)).size !== items.length) invalidResponse();
  }
  return brief;
}

async function post(path: string, payload: object): Promise<Record<string, unknown>> {
  if (!baseUrl) throw new Error('The API address is missing. Set VITE_API_BASE_URL in frontend/.env.');
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 120_000);
  try {
    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch {
      throw new Error(controller.signal.aborted
        ? 'The server took too long to respond. Please try again.'
        : 'Could not reach BriefReady’s backend. Check that it is running and try again.');
    }
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      if (isRecord(data) && isRecord(data.error) && typeof data.error.message === 'string') {
        throw new Error(data.error.message);
      }
      throw new Error('The server could not complete the request. Please try again.');
    }
    if (!isRecord(data)) invalidResponse();
    return data;
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function analyzeRequest(request: string): Promise<AnalysisResult> {
  validateText(request);
  const data = await post('/analyze', { request });
  const brief = validateBrief(data.brief, request, []);
  if (brief.points.some(point => point.editedByUser)) invalidResponse();
  return { brief };
}

export async function updateRequest(current: Brief, reply: string): Promise<UpdateResult> {
  validateText(reply);
  const data = await post('/update', { brief: current, reply });
  const brief = validateBrief(data.brief, current.originalRequest, [...current.replies, reply]);
  const points = new Map(brief.points.map(point => [point.id, point]));
  const previousPoints = new Map(current.points.map(point => [point.id, point]));
  for (const previous of current.points) {
    const point = points.get(previous.id);
    if (!point || (previous.editedByUser && (Object.keys(previous) as (keyof Point)[])
      .some(key => previous[key] !== point[key]))) {
      throw new Error('The server did not preserve the existing brief. Your edits are safe. Please try again.');
    }
  }
  if (brief.points.some(point => point.editedByUser && !previousPoints.get(point.id)?.editedByUser)) {
    invalidResponse();
  }
  if (!Array.isArray(data.changes) || !data.changes.every(change => isRecord(change) &&
    typeof change.pointId === 'string' && points.has(change.pointId) &&
    typeof change.oldValue === 'string' && typeof change.newValue === 'string' &&
    previousPoints.get(change.pointId)?.value === change.oldValue &&
    points.get(change.pointId)?.value === change.newValue && change.oldValue !== change.newValue)) invalidResponse();
  const changes = data.changes as UpdateResult['changes'];
  const changedIds = new Set(changes.map(change => change.pointId));
  if (changedIds.size !== changes.length || current.points.some(point =>
    point.value !== points.get(point.id)?.value && !changedIds.has(point.id))) invalidResponse();
  return { brief, changes };
}
