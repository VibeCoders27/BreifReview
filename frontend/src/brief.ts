import { isLanguage, translator } from './i18n.ts';
import type { Translate } from './i18n.ts';

export type PointStatus = 'confirmed' | 'unclear' | 'missing';
export const SOURCE_KINDS = {
  pasted: 'Pasted text', pdf: 'PDF', docx: 'Word', email: 'Email', text: 'Text file',
} as const;
export const SAMPLE_UPLOAD_ID = 'demo-upload';

export interface Source {
  id: string;
  name: string;
  kind: keyof typeof SOURCE_KINDS;
  text: string;
}

export interface QuoteReference {
  quoteSource: 'request' | 'reply' | 'source';
  sourceId: string | null;
  replyIndex: number | null;
  quoteStart: number;
  quoteEnd: number;
}

export interface Point {
  id: string;
  category: 'deliverable' | 'feature' | 'constraint' | 'date' | 'responsibility' |
    'content' | 'budget' | 'approval' | 'other';
  title: string;
  value: string;
  status: PointStatus;
  quote: string | null;
  quoteStart: number | null;
  quoteEnd: number | null;
  isVagueTerm: boolean;
  quoteSource: QuoteReference['quoteSource'] | null;
  sourceId?: string | null;
  replyIndex: number | null;
  editedByUser: boolean;
}

export interface Brief {
  originalRequest: string;
  sources?: Source[];
  outputLanguage?: string;
  replies: string[];
  points: Point[];
  checklist: { id: string; text: string; pointId: string }[];
  questions: { id: string; text: string; pointId: string; priority: number }[];
  contradictions: {
    id: string;
    explanation: string;
    quotes: string[];
    quoteReferences?: QuoteReference[];
    pointIds: string[];
    question: string;
  }[];
}

export interface AnalysisResult {
  brief: Brief;
}

export const REQUEST_LIMIT = 5000;
export const SOURCE_LIMIT = 5;
export const SOURCE_TEXT_LIMIT = 10000;
export const TOTAL_TEXT_LIMIT = 25000;

export function analysisInput(request: string, sources: Source[]) {
  const hasRequest = !!request.trim();
  const requestCount = Array.from(request).length;
  const sourceCounts = sources.map(source => Array.from(source.text).length);
  const total = sourceCounts.reduce((sum, count) => sum + count, hasRequest ? requestCount : 0);
  const tooLong = (hasRequest && requestCount > REQUEST_LIMIT) || sources.length > SOURCE_LIMIT ||
    sourceCounts.some(count => count > SOURCE_TEXT_LIMIT) || total > TOTAL_TEXT_LIMIT;
  return {
    requestCount, sourceCounts, total, tooLong,
    hasInput: hasRequest || sources.length > 0,
    validSources: sources.every(source => source.name.trim() && source.text.trim()),
    payload: { ...(hasRequest ? { request } : {}), ...(sources.length ? { sources } : {}) },
  };
}

export function sameSources(first: Source[], second: Source[]): boolean {
  return first.length === second.length && first.every((source, i) => {
    const other = second[i];
    return source.id === other.id && source.name === other.name && source.kind === other.kind && source.text === other.text;
  });
}

export function requestDraft(brief: Brief): string {
  // A sources-only snapshot copies the first source into originalRequest for display.
  const hasRequestEvidence = brief.points.some(point => point.quoteSource === 'request') ||
    brief.contradictions.some(item => item.quoteReferences?.some(ref => ref.quoteSource === 'request'));
  return !hasRequestEvidence && brief.sources?.[0]?.text === brief.originalRequest ? '' : brief.originalRequest;
}

export type ChecklistItem = Brief['checklist'][number];
export type Question = Brief['questions'][number];
export type Change = { pointId: string; oldValue: string; newValue: string };
export type UpdateResult = AnalysisResult & { changes: Change[] };

export function pointValue(point: Point): string {
  return point.editedByUser || point.status === 'confirmed' ? point.value : 'To be confirmed';
}

export function displayPointValue(point: Point, t: Translate): string {
  return point.editedByUser || point.status === 'confirmed' ? point.value : t('To be confirmed');
}

function briefTranslator(brief: Brief): Translate {
  return translator(isLanguage(brief.outputLanguage) ? brief.outputLanguage : 'en');
}

export function needsReview(brief: Brief, pointId: string, reviewIds: string[] = [], itemId = ''): boolean {
  return reviewIds.includes(itemId) || brief.points.some((point) => point.id === pointId && point.editedByUser);
}

export function orderedQuestions(brief: Brief) {
  return [...brief.questions].sort((a, b) => a.priority - b.priority);
}

export function briefText(result: AnalysisResult): string {
  const { brief } = result;
  const t = briefTranslator(brief);
  const groups = [
    { label: t('Confirmed'), points: brief.points.filter(p => !p.editedByUser && p.status === 'confirmed') },
    { label: t('Unclear'), points: brief.points.filter(p => !p.editedByUser && p.status === 'unclear') },
    { label: t('Missing'), points: brief.points.filter(p => !p.editedByUser && p.status === 'missing') },
    { label: t('Edited by you'), points: brief.points.filter(p => p.editedByUser) },
  ];
  return [
    t('Project brief'),
    ...groups.filter(group => group.points.length).map(group =>
      [group.label, ...group.points.map(point => {
        const source = brief.sources?.length ? ` [${quoteDocument(brief, point, t)?.name ?? t('No client quote')}]` : '';
        return `- ${point.title}: ${displayPointValue(point, t)}${point.editedByUser ? ` (${t('Edited by you')})` : ''}${source}`;
      })].join('\n')),
  ].join('\n\n');
}

export function checklistText(result: AnalysisResult, checkedIds: string[], reviewIds: string[], previousItems: ChecklistItem[]): string {
  const t = briefTranslator(result.brief);
  return [
    t('Deliverables checklist'),
    ...result.brief.checklist.map(item =>
      `[${checkedIds.includes(item.id) ? 'x' : ' '}] ${item.text}${needsReview(result.brief, item.pointId, reviewIds, item.id) ? ` (${t('Please review')})` : ''}`),
    ...previousItems.map(item => `[ ] ${item.text} (${t('Previously ticked')} — ${t('Please review')})`),
  ].join('\n');
}

export function questionsText(result: AnalysisResult, reviewIds: string[]): string {
  const t = briefTranslator(result.brief);
  return [
    t('Client questions'),
    ...orderedQuestions(result.brief).map(question =>
      `${t('Priority {number}', { number: question.priority })}: ${question.text}${needsReview(result.brief, question.pointId, reviewIds, question.id) ? ` (${t('Please review')})` : ''}`),
  ].join('\n');
}

function sourceLabel(source: Source, t: Translate): string {
  return source.id === SAMPLE_UPLOAD_ID && source.name === 'Uploaded file' ? t('Uploaded file') : source.name;
}

export function evidenceDocuments(brief: Brief, t = translator('en')) {
  return [
    { key: 'request', name: t('Original request'), text: brief.originalRequest },
    ...(brief.sources ?? []).map(source => ({ key: `source:${source.id}`, name: sourceLabel(source, t), text: source.text })),
    ...brief.replies.map((text, i) => ({ key: `reply:${i}`, name: t('Client reply {number}', { number: i + 1 }), text })),
  ];
}

export function quoteDocument(brief: Brief, ref: Pick<Point, 'quoteSource' | 'sourceId' | 'replyIndex'>, t = translator('en')) {
  if (ref.quoteSource === 'source' && typeof ref.sourceId === 'string' && ref.replyIndex === null) {
    const source = brief.sources?.find(source => source.id === ref.sourceId);
    return source && { key: `source:${source.id}`, name: sourceLabel(source, t), text: source.text };
  }
  if (ref.sourceId != null) return undefined;
  if (ref.quoteSource === 'request' && ref.replyIndex === null) {
    return { key: 'request', name: t('Original request'), text: brief.originalRequest };
  }
  if (ref.quoteSource === 'reply' && ref.replyIndex !== null && Number.isInteger(ref.replyIndex)) {
    const text = brief.replies[ref.replyIndex];
    if (text !== undefined) return { key: `reply:${ref.replyIndex}`, name: t('Client reply {number}', { number: ref.replyIndex + 1 }), text };
  }
  return undefined;
}

export function quoteRange(brief: Brief, point: Pick<Point, 'quote' | 'quoteStart' | 'quoteEnd' | 'quoteSource' | 'sourceId' | 'replyIndex'> | undefined, t = translator('en')) {
  if (!point || point.quote === null || point.quoteStart === null || point.quoteEnd === null) return null;
  const document = quoteDocument(brief, point, t);
  if (!document) return null;
  const characters = Array.from(document.text);
  const { quoteStart: start, quoteEnd: end } = point;

  if (!Number.isInteger(start) || !Number.isInteger(end) ||
      start < 0 || end <= start || end > characters.length ||
      characters.slice(start, end).join('') !== point.quote) {
    return null;
  }

  return {
    key: document.key,
    name: document.name,
    replyIndex: point.replyIndex,
    before: characters.slice(0, start).join(''),
    quote: characters.slice(start, end).join(''),
    after: characters.slice(end).join(''),
  };
}
