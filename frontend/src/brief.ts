import sample from '../../contract/sample.json';

export type PointStatus = 'confirmed' | 'unclear' | 'missing';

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
  quoteSource: 'request' | 'reply' | null;
  replyIndex: number | null;
  editedByUser: boolean;
}

export interface Brief {
  originalRequest: string;
  replies: string[];
  points: Point[];
  checklist: { id: string; text: string; pointId: string }[];
  questions: { id: string; text: string; pointId: string; priority: number }[];
  contradictions: {
    id: string;
    explanation: string;
    quotes: string[];
    pointIds: string[];
    question: string;
  }[];
}

export interface AnalysisResult {
  brief: Brief;
  isSample: boolean;
}

export const REQUEST_LIMIT = 5000;
export const SAMPLE_REQUEST = sample.brief.originalRequest;

// Replace this function with the POST /analyze integration when the API is ready.
export async function analyzeRequest(request: string): Promise<AnalysisResult> {
  if (!request.trim() || Array.from(request).length > REQUEST_LIMIT) {
    throw new Error('Enter a request between 1 and 5,000 characters.');
  }

  return { brief: structuredClone(sample.brief as Brief), isSample: true };
}

export function pointValue(point: Point): string {
  return point.editedByUser || point.status === 'confirmed' ? point.value : 'To be confirmed';
}

export function needsReview(brief: Brief, pointId: string): boolean {
  return brief.points.some((point) => point.id === pointId && point.editedByUser);
}

export function orderedQuestions(brief: Brief) {
  return [...brief.questions].sort((a, b) => a.priority - b.priority);
}

export function briefText(result: AnalysisResult): string {
  const groups = [
    { label: 'Confirmed', points: result.brief.points.filter(p => !p.editedByUser && p.status === 'confirmed') },
    { label: 'Unclear', points: result.brief.points.filter(p => !p.editedByUser && p.status === 'unclear') },
    { label: 'Missing', points: result.brief.points.filter(p => !p.editedByUser && p.status === 'missing') },
    { label: 'Edited by you', points: result.brief.points.filter(p => p.editedByUser) },
  ];
  return [
    result.isSample ? 'Project brief — Sample data' : 'Project brief',
    ...groups.filter(group => group.points.length).map(group =>
      [group.label, ...group.points.map(point =>
        `- ${point.title}: ${pointValue(point)}${point.editedByUser ? ' (Edited by you)' : ''}`)].join('\n')),
  ].join('\n\n');
}

export function checklistText(result: AnalysisResult, checkedIds: string[]): string {
  return [
    result.isSample ? 'Deliverables checklist — Sample data' : 'Deliverables checklist',
    ...result.brief.checklist.map(item =>
      `[${checkedIds.includes(item.id) ? 'x' : ' '}] ${item.text}${needsReview(result.brief, item.pointId) ? ' (Please review)' : ''}`),
  ].join('\n');
}

export function questionsText(result: AnalysisResult): string {
  return [
    result.isSample ? 'Client questions — Sample data' : 'Client questions',
    ...orderedQuestions(result.brief).map(question =>
      `Priority ${question.priority}: ${question.text}${needsReview(result.brief, question.pointId) ? ' (Please review)' : ''}`),
  ].join('\n');
}

export function requestQuoteRange(originalRequest: string, point: Point | undefined) {
  if (!point || point.quoteSource !== 'request' || point.replyIndex !== null ||
      point.quote === null || point.quoteStart === null || point.quoteEnd === null) {
    return null;
  }

  const characters = Array.from(originalRequest);
  const { quoteStart: start, quoteEnd: end } = point;

  if (!Number.isInteger(start) || !Number.isInteger(end) ||
      start < 0 || end <= start || end > characters.length ||
      characters.slice(start, end).join('') !== point.quote) {
    return null;
  }

  return {
    before: characters.slice(0, start).join(''),
    quote: characters.slice(start, end).join(''),
    after: characters.slice(end).join(''),
  };
}
