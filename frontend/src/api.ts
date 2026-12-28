import { analysisInput, quoteRange, REQUEST_LIMIT, sameSources, SOURCE_KINDS } from './brief';
import type { AnalysisResult, Brief, Point, QuoteReference, Source, UpdateResult } from './brief';

import { sampleMode, sampleAccountId } from './auth';
import { apiRequest } from './http';
import { UiError } from './i18n';
import type { Language } from './i18n';

function invalidResponse(): never {
  throw new UiError('The server returned a brief that does not match the API contract. Please try again.');
}

function validateText(text: string) {
  if (!text.trim() || Array.from(text).length > REQUEST_LIMIT) {
    throw new UiError('Please enter between 1 and 5,000 characters.');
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
    (value.quoteSource === null || value.quoteSource === 'request' || value.quoteSource === 'reply' || value.quoteSource === 'source') &&
    (value.sourceId == null || typeof value.sourceId === 'string') &&
    (value.replyIndex === null || Number.isInteger(value.replyIndex)) &&
    typeof value.isVagueTerm === 'boolean' && typeof value.editedByUser === 'boolean';
}

function isSource(value: unknown): value is Source {
  return isRecord(value) && typeof value.id === 'string' && !!value.id.trim() &&
    typeof value.name === 'string' && !!value.name.trim() && typeof value.kind === 'string' &&
    Object.hasOwn(SOURCE_KINDS, value.kind) && typeof value.text === 'string' && !!value.text.trim();
}

function isQuoteReference(value: unknown): value is QuoteReference {
  return isRecord(value) && (value.quoteSource === 'request' || value.quoteSource === 'reply' || value.quoteSource === 'source') &&
    (value.sourceId === null || typeof value.sourceId === 'string') &&
    (value.replyIndex === null || Number.isInteger(value.replyIndex)) &&
    Number.isInteger(value.quoteStart) && Number.isInteger(value.quoteEnd);
}

type ExpectedBrief = Pick<Brief, 'originalRequest' | 'replies' | 'sources' | 'outputLanguage'>;

function validateBrief(value: unknown, expected: ExpectedBrief, allowRequestEvidence = true): Brief {
  const { originalRequest, replies, sources, outputLanguage } = expected;
  if (!isRecord(value) || value.originalRequest !== originalRequest || !isStringArray(value.replies) ||
      value.replies.length !== replies.length || value.replies.some((reply, i) => reply !== replies[i]) ||
      (value.sources !== undefined && (!Array.isArray(value.sources) || !value.sources.every(isSource))) ||
      (value.outputLanguage !== undefined && (typeof value.outputLanguage !== 'string' || !/^[a-z]{2}$/.test(value.outputLanguage))) ||
      !Array.isArray(value.points) || !value.points.every(isPoint) ||
      !Array.isArray(value.checklist) || !Array.isArray(value.questions) || !Array.isArray(value.contradictions)) {
    invalidResponse();
  }
  const brief = value as unknown as Brief;
  if (!sameSources(sources ?? [], brief.sources ?? []) ||
      (sources !== undefined && brief.sources === undefined) ||
      (outputLanguage === undefined ? (brief.outputLanguage ?? 'en') !== 'en' : brief.outputLanguage !== outputLanguage)) {
    invalidResponse();
  }
  const validQuote = (quote: Parameters<typeof quoteRange>[1]) =>
    (allowRequestEvidence || quote?.quoteSource !== 'request') && !!quoteRange(brief, quote);
  const points = new Map(brief.points.map(point => [point.id, point]));
  if (points.size !== brief.points.length) invalidResponse();
  for (const point of brief.points) {
    if (point.status === 'missing') {
      if ([point.quote, point.quoteStart, point.quoteEnd, point.quoteSource, point.replyIndex].some(field => field !== null) ||
          point.sourceId != null ||
          (!point.editedByUser && point.value !== 'To be confirmed')) invalidResponse();
    } else if (!validQuote(point) || (!point.editedByUser && point.status === 'unclear' &&
      point.value !== 'To be confirmed')) invalidResponse();
  }
  const validItem = (item: unknown): item is { id: string; text: string; pointId: string } =>
    isRecord(item) && typeof item.id === 'string' && typeof item.text === 'string' &&
    typeof item.pointId === 'string' && points.has(item.pointId);
  function validContradiction(item: unknown): boolean {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.explanation !== 'string' ||
        typeof item.question !== 'string' || !isStringArray(item.quotes) ||
        !isStringArray(item.pointIds) || !item.pointIds.every(id => points.has(id))) return false;
    const { quoteReferences, quotes } = item;
    if (quoteReferences === undefined) {
      const texts = allowRequestEvidence ? [originalRequest, ...replies] : replies;
      return quotes.every(quote => texts.some(text => text.includes(quote)));
    }
    return Array.isArray(quoteReferences) && quoteReferences.length === quotes.length &&
      quoteReferences.every((ref, i) => isQuoteReference(ref) && validQuote({ ...ref, quote: quotes[i] }));
  }
  if (!brief.checklist.every(item => validItem(item) && points.get(item.pointId)?.status === 'confirmed') ||
      !brief.questions.every(item => validItem(item) && Number.isInteger(item.priority) && item.priority >= 1) ||
      !brief.contradictions.every(validContradiction)) invalidResponse();
  for (const items of [brief.checklist, brief.questions, brief.contradictions]) {
    if (new Set(items.map(item => item.id)).size !== items.length) invalidResponse();
  }
  return brief;
}

async function post(path: string, payload: object): Promise<Record<string, unknown>> {
  if (sampleMode) sampleAccountId();
  const data = await apiRequest<unknown>(path, 'POST', payload, !sampleMode);
  if (!isRecord(data)) invalidResponse();
  return data;
}

export async function analyzeRequest(request: string, sources: Source[], outputLanguage: Language): Promise<AnalysisResult> {
  const input = analysisInput(request, sources);
  if (!input.hasInput || !input.validSources) throw new UiError('Add a client request or a named source with text.');
  if (input.tooLong) throw new UiError('The request or sources exceed the analysis limits. Review the character counts.');
  if (sampleMode && sources.length) {
    sampleAccountId();
    const { sampleAnalysis } = await import('./sampleAnalysis');
    const brief = sampleAnalysis(outputLanguage);
    return { brief: validateBrief(brief, brief, false) };
  }
  const data = await post('/analyze', { ...input.payload, outputLanguage });
  const requestOnlyEnglish = !sources.length && outputLanguage === 'en';
  const brief = validateBrief(data.brief, {
    originalRequest: input.payload.request ?? sources[0].text,
    sources: requestOnlyEnglish ? undefined : sources,
    outputLanguage: requestOnlyEnglish ? undefined : outputLanguage,
    replies: [],
  }, input.payload.request !== undefined);
  if (brief.points.some(point => point.editedByUser)) invalidResponse();
  return { brief };
}

export async function updateRequest(current: Brief, reply: string): Promise<UpdateResult> {
  validateText(reply);
  const data = await post('/update', { brief: current, reply });
  const brief = validateBrief(data.brief, { ...current, replies: [...current.replies, reply] });
  const points = new Map(brief.points.map(point => [point.id, point]));
  const previousPoints = new Map(current.points.map(point => [point.id, point]));
  for (const previous of current.points) {
    const point = points.get(previous.id);
    if (!point || (previous.editedByUser && (Object.keys(previous) as (keyof Point)[])
      .some(key => previous[key] !== point[key]))) {
      throw new UiError('The server did not preserve the existing brief. Your edits are safe. Please try again.');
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
