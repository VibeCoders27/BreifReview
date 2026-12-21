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

  return { brief: sample.brief as Brief, isSample: true };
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
