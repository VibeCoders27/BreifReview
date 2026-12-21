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
}

export const REQUEST_LIMIT = 5000;
export const SAMPLE_REQUEST = 'Build a simple one-page website for my bakery ASAP. Add separate pages for the menu and contact. I will send the photos.';

export type ChecklistItem = Brief['checklist'][number];
export type Question = Brief['questions'][number];
export type Change = { pointId: string; oldValue: string; newValue: string };
export type UpdateResult = AnalysisResult & { changes: Change[] };

export function pointValue(point: Point): string {
  return point.editedByUser || point.status === 'confirmed' ? point.value : 'To be confirmed';
}

export function needsReview(brief: Brief, pointId: string, reviewIds: string[] = [], itemId = ''): boolean {
  return reviewIds.includes(itemId) || brief.points.some((point) => point.id === pointId && point.editedByUser);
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
    'Project brief',
    ...groups.filter(group => group.points.length).map(group =>
      [group.label, ...group.points.map(point =>
        `- ${point.title}: ${pointValue(point)}${point.editedByUser ? ' (Edited by you)' : ''}`)].join('\n')),
  ].join('\n\n');
}

export function checklistText(result: AnalysisResult, checkedIds: string[], reviewIds: string[], previousItems: ChecklistItem[]): string {
  return [
    'Deliverables checklist',
    ...result.brief.checklist.map(item =>
      `[${checkedIds.includes(item.id) ? 'x' : ' '}] ${item.text}${needsReview(result.brief, item.pointId, reviewIds, item.id) ? ' (Please review)' : ''}`),
    ...previousItems.map(item => `[ ] ${item.text} (Previously ticked — Please review)`),
  ].join('\n');
}

export function questionsText(result: AnalysisResult, reviewIds: string[]): string {
  return [
    'Client questions',
    ...orderedQuestions(result.brief).map(question =>
      `Priority ${question.priority}: ${question.text}${needsReview(result.brief, question.pointId, reviewIds, question.id) ? ' (Please review)' : ''}`),
  ].join('\n');
}

export function quoteRange(brief: Brief, point: Point | undefined) {
  if (!point || !point.quoteSource ||
      point.quote === null || point.quoteStart === null || point.quoteEnd === null) {
    return null;
  }

  const source = point.quoteSource === 'request' && point.replyIndex === null
    ? brief.originalRequest
    : point.quoteSource === 'reply' && point.replyIndex !== null && Number.isInteger(point.replyIndex)
      ? brief.replies[point.replyIndex]
      : undefined;
  if (source === undefined) return null;
  const characters = Array.from(source);
  const { quoteStart: start, quoteEnd: end } = point;

  if (!Number.isInteger(start) || !Number.isInteger(end) ||
      start < 0 || end <= start || end > characters.length ||
      characters.slice(start, end).join('') !== point.quote) {
    return null;
  }

  return {
    replyIndex: point.replyIndex,
    before: characters.slice(0, start).join(''),
    quote: characters.slice(start, end).join(''),
    after: characters.slice(end).join(''),
  };
}
