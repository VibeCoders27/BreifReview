import type { ActionState } from '../actionState';
import type { Brief, Point } from '../brief';
import { ACTION_ORDER, CATEGORIES, CATEGORY_RULES, GROUPS, LEVELS, POINT_VALUES, SCORE_RULES, VALUE_SCALE } from './rules.ts';
import type { ReadinessGroup } from './rules.ts';

type Category = Point['category'];
type PointState = keyof typeof POINT_VALUES;

type Blocker =
  | { code: 'contradiction'; id: string }
  | { code: 'criticalPoint'; id: string; state: 'missing' | 'unclear' | 'vague' }
  | { code: 'uncovered'; category: Category };

type Risk = { code: 'vague' | 'edited'; id: string };
type Action =
  | { code: 'contradiction' | 'point'; id: string; gain: number }
  | { code: 'question'; id: string; gain: number; review: boolean };

function pointState(point: Point): PointState {
  if (point.editedByUser) return 'edited';
  return point.status === 'unclear' && point.isVagueTerm ? 'vague' : point.status;
}

function scoreFor(earned: number, weight: number, contradictions: number, unresolvedCritical: number): number | null {
  if (!weight) return null;
  const weighted = Math.round(earned * SCORE_RULES.maximum / (weight * VALUE_SCALE));
  const penalty = Math.min(contradictions * SCORE_RULES.contradictionPenalty, SCORE_RULES.maximumContradictionPenalty);
  const cap = unresolvedCritical ? SCORE_RULES.unresolvedCriticalCap : SCORE_RULES.maximum;
  return Math.max(SCORE_RULES.minimum, Math.min(weighted - penalty, cap));
}

export function calculateReadiness(brief: Brief, actionState: ActionState) {
  const breakdown = GROUPS.map(group => ({ group, confirmed: 0, total: 0 }));
  const rows = new Map<ReadinessGroup, typeof breakdown[number]>(breakdown.map(row => [row.group, row]));
  const covered = new Set<Category>();
  const blockers: Blocker[] = brief.contradictions.map(({ id }) => ({ code: 'contradiction', id }));
  const risks: Risk[] = [];
  let weight = 0;
  let earned = 0;
  let unresolvedCritical = 0;

  const points = brief.points.map(point => {
    const rule = CATEGORY_RULES[point.category];
    const state = pointState(point);
    const row = rows.get(rule.group)!;
    const pointsEarned = rule.weight * POINT_VALUES[state];
    covered.add(point.category);
    weight += rule.weight;
    earned += pointsEarned;
    row.total++;
    if (state === 'confirmed') row.confirmed++;
    const criticalGap = rule.critical && state !== 'confirmed' && state !== 'edited';
    if (criticalGap) {
      blockers.push({ code: 'criticalPoint', id: point.id, state });
      unresolvedCritical++;
    }
    if (point.isVagueTerm) risks.push({ code: 'vague', id: point.id });
    if (state === 'edited') risks.push({ code: 'edited', id: point.id });
    return { id: point.id, rule, state, pointsEarned, criticalGap };
  });
  for (const category of CATEGORIES) {
    if (CATEGORY_RULES[category].critical && !covered.has(category)) blockers.push({ code: 'uncovered', category });
  }

  const contradictions = brief.contradictions.length;
  const score = scoreFor(earned, weight, contradictions, unresolvedCritical);
  const level = score === null ? null : LEVELS.find(level => score >= level.minimum)!.code;

  // Each estimate starts from the current score. Resolving a conflict removes
  // just that penalty. Confirming a point changes its value and critical status.
  const gain = (estimated: number | null) => score === null || estimated === null ? 0 : estimated - score;
  const pointById = new Map(points.map(point => [point.id, point]));
  const pointGains = new Map(points.map(point => [point.id, gain(scoreFor(
    earned + point.rule.weight * POINT_VALUES.confirmed - point.pointsEarned,
    weight, contradictions, unresolvedCritical - Number(point.criticalGap),
  ))]));
  const conflictGain = contradictions ? gain(scoreFor(earned, weight, contradictions - 1, unresolvedCritical)) : 0;
  const ranked: { action: Action; order: number; priority: number }[] = [];
  for (const { id } of brief.contradictions) {
    ranked.push({ action: { code: 'contradiction', id, gain: conflictGain }, order: ACTION_ORDER.contradiction, priority: 0 });
  }
  const askedAbout = new Set<string>();
  for (const question of brief.questions) {
    const point = pointById.get(question.pointId);
    const preference = actionState.questionPreferences.find(item =>
      item.currentId === question.id && item.source.pointId === question.pointId);
    if (!point || preference?.text === null) continue;
    askedAbout.add(question.pointId);
    const review = point.state === 'edited' || !!preference?.review || actionState.questionReviewIds.includes(question.id);
    ranked.push({ action: { code: 'question', id: question.id, gain: pointGains.get(point.id)!, review },
      order: ACTION_ORDER.question, priority: question.priority });
  }
  for (const point of points) {
    if (point.state === 'confirmed' || askedAbout.has(point.id)) continue;
    ranked.push({ action: { code: 'point', id: point.id, gain: pointGains.get(point.id)! },
      order: point.rule.critical ? ACTION_ORDER.criticalPoint : ACTION_ORDER.point, priority: 0 });
  }
  // Stable sort preserves brief order for equal priorities and gains.
  ranked.sort((a, b) => a.order - b.order || a.priority - b.priority || b.action.gain - a.action.gain);

  return { score, level, breakdown, blockers, risks, actions: ranked.map(item => item.action) };
}

export type Readiness = ReturnType<typeof calculateReadiness>;
