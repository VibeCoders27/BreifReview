import type { Brief, ChecklistItem, Question } from './brief';

interface QuestionPreference {
  source: Question;
  currentId: string;
  text: string | null;
  review: boolean;
}

interface PreviousChecklistItem extends ChecklistItem {
  pointValueAtCheck: string | null;
}

export interface ActionState {
  checkedIds: string[];
  checklistReviewIds: string[];
  previousItems: PreviousChecklistItem[];
  questionReviewIds: string[];
  questionPreferences: QuestionPreference[];
}

export const emptyActionState: ActionState = {
  checkedIds: [], checklistReviewIds: [], previousItems: [],
  questionReviewIds: [], questionPreferences: [],
};

function sameText(a: string, b: string) {
  return a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();
}

function sameChecklistItem(a: ChecklistItem, b: ChecklistItem) {
  return a.pointId === b.pointId && sameText(a.text, b.text);
}

function pointChanged(before: Brief, after: Brief, id: string) {
  const old = before.points.find(point => point.id === id);
  const next = after.points.find(point => point.id === id);
  return !old || !next || old.status !== next.status || old.value !== next.value ||
    old.title !== next.title || old.quote !== next.quote;
}

export function rememberQuestion(state: ActionState, question: Question, text: string | null): ActionState {
  const previous = state.questionPreferences.find(item => item.currentId === question.id &&
    item.source.pointId === question.pointId);
  const preference: QuestionPreference = previous
    ? { ...previous, text }
    : { source: question, currentId: question.id, text, review: false };
  return {
    ...state,
    questionPreferences: [...state.questionPreferences.filter(item => item !== previous), preference],
  };
}

export function reconcileActionPlan(before: Brief, after: Brief, state: ActionState) {
  const checkedIds: string[] = [];
  const checklistReviewIds: string[] = [];
  const matchedOldIds = new Set<string>();
  const previousItems = state.previousItems.filter(item => !after.checklist.some(next => sameChecklistItem(item, next)));

  for (const item of after.checklist) {
    const oldForPoint = before.checklist.filter(previous => previous.pointId === item.pointId);
    const newForPoint = after.checklist.filter(next => next.pointId === item.pointId);
    const exactMatches = oldForPoint.filter(previous => sameChecklistItem(previous, item));
    const uniqueWording = newForPoint.filter(next => sameChecklistItem(next, item)).length === 1;

    // Checklist IDs may be reassigned. A point-level match is safe when each
    // version has only one item for that point; multiple items need unique wording.
    const old = uniqueWording && exactMatches.length === 1
      ? exactMatches[0]
      : oldForPoint.length === 1 && newForPoint.length === 1
        ? oldForPoint[0]
        : undefined;

    const oldPoint = before.points.find(point => point.id === item.pointId);
    const newPoint = after.points.find(point => point.id === item.pointId);
    const valueUnchanged = !!oldPoint && !!newPoint && oldPoint.value === newPoint.value;
    const archived = state.previousItems.find(previous => sameChecklistItem(previous, item));

    if (old) {
      matchedOldIds.add(old.id);
      if (valueUnchanged && state.checkedIds.includes(old.id)) checkedIds.push(item.id);
    } else if (archived && uniqueWording && newPoint && archived.pointValueAtCheck === newPoint.value) {
      checkedIds.push(item.id);
    }

    if (archived || (old && state.checklistReviewIds.includes(old.id)) ||
        (oldPoint && !valueUnchanged) ||
        (oldForPoint.length > 0 && (!old || pointChanged(before, after, item.pointId)))) {
      checklistReviewIds.push(item.id);
    }
  }
  for (const item of before.checklist) {
    if (state.checkedIds.includes(item.id) && !matchedOldIds.has(item.id) &&
        !previousItems.some(previous => sameChecklistItem(previous, item))) {
      previousItems.push({
        ...item,
        pointValueAtCheck: before.points.find(point => point.id === item.pointId)?.value ?? null,
      });
    }
  }

  // The server refreshes question IDs and wording. Match within the same stable point.
  const preferences = state.questionPreferences.filter(preference => {
    const point = after.points.find(item => item.id === preference.source.pointId);
    return point && point.status !== 'confirmed';
  });
  const matches = new Map<QuestionPreference, Question>();
  const usedQuestions = new Set<string>();
  function assign(preference: QuestionPreference, question: Question | undefined) {
    if (question) {
      matches.set(preference, question);
      usedQuestions.add(question.id);
    }
  }
  for (const preference of preferences) {
    assign(preference, after.questions.find(question => !usedQuestions.has(question.id) &&
      question.pointId === preference.source.pointId && sameText(question.text, preference.source.text)));
  }
  for (const preference of preferences.filter(item => !matches.has(item))) {
    assign(preference, after.questions.find(question => !usedQuestions.has(question.id) &&
      question.pointId === preference.source.pointId && question.id === preference.source.id));
  }
  for (const preference of preferences.filter(item => !matches.has(item))) {
    const candidates = after.questions.filter(question => !usedQuestions.has(question.id) &&
      question.pointId === preference.source.pointId);
    const remaining = preferences.filter(item => !matches.has(item) && item.source.pointId === preference.source.pointId);
    if (candidates.length === 1 && remaining.length === 1) assign(preference, candidates[0]);
  }

  const questions = after.questions.filter(question => !usedQuestions.has(question.id));
  const reservedIds = new Set(after.questions.map(question => question.id));
  const questionReviewIds: string[] = [];
  const questionPreferences: QuestionPreference[] = preferences.map(preference => {
    const match = matches.get(preference);
    const review = preference.review || !match || !sameText(preference.source.text, match.text) ||
      pointChanged(before, after, preference.source.pointId);
    let currentId = match?.id ?? preference.currentId;
    if (preference.text !== null) {
      if (!match) {
        while (reservedIds.has(currentId)) currentId = `manual-${currentId}`;
        reservedIds.add(currentId);
      }
      questions.push({ ...(match ?? preference.source), id: currentId, text: preference.text });
      if (review) questionReviewIds.push(currentId);
    }
    return { source: match ?? preference.source, currentId, text: preference.text, review };
  });

  return {
    brief: { ...after, questions },
    state: { checkedIds, checklistReviewIds, previousItems, questionReviewIds, questionPreferences },
  };
}
