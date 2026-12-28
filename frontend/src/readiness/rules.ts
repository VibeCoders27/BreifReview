import type { Point } from '../brief';

export const GROUPS = ['scope', 'timeline', 'budget', 'approval', 'peopleContent', 'other'] as const;
export type ReadinessGroup = typeof GROUPS[number];

// A critical category can block readiness. Coverage gaps are reported separately
// from scored points and never add a synthetic point to the denominator.
export const CATEGORY_RULES = {
  deliverable: { weight: 5, critical: true, group: 'scope' },
  date: { weight: 5, critical: true, group: 'timeline' },
  budget: { weight: 4, critical: true, group: 'budget' },
  approval: { weight: 4, critical: true, group: 'approval' },
  feature: { weight: 3, critical: false, group: 'scope' },
  responsibility: { weight: 3, critical: false, group: 'peopleContent' },
  content: { weight: 3, critical: false, group: 'peopleContent' },
  constraint: { weight: 2, critical: false, group: 'scope' },
  other: { weight: 1, critical: false, group: 'other' },
} as const satisfies Record<Point['category'], { weight: number; critical: boolean; group: ReadinessGroup }>;

export const CATEGORIES = Object.keys(CATEGORY_RULES) as (keyof typeof CATEGORY_RULES)[];

// Values use hundredths to keep earned weight exact before rounding the score.
// A manual edit takes precedence over the stored status, but earns partial credit.
export const VALUE_SCALE = 100;
export const POINT_VALUES = { confirmed: 100, edited: 80, unclear: 30, vague: 15, missing: 0 } as const;

// Round the weighted score first. Each contradiction still on the brief is open.
// Apply the contradiction penalty, then the cap for an unresolved critical point.
export const SCORE_RULES = {
  minimum: 0,
  maximum: 100,
  contradictionPenalty: 8,
  maximumContradictionPenalty: 24,
  unresolvedCriticalCap: 69,
} as const;

// In descending order. The upper bound of each band follows from the one above it.
export const LEVELS = [
  { code: 'ready', minimum: 85 },
  { code: 'almost', minimum: 60 },
  { code: 'notReady', minimum: SCORE_RULES.minimum },
] as const;

// Surface recorded conflicts first, then questions in their existing priority
// order, then points without a question (critical before other points).
export const ACTION_ORDER = { contradiction: 0, question: 1, criticalPoint: 2, point: 3 } as const;
