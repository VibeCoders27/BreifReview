import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculateReadiness } from './calculate.ts';

const emptyActions = {
  checkedIds: [], checklistReviewIds: [], previousItems: [], questionReviewIds: [], questionPreferences: [],
};
const point = (category, status = 'confirmed', options = {}) => ({
  id: category, title: category, category, status, editedByUser: false, isVagueTerm: false, ...options,
});
const brief = (points, extra = {}) => ({ originalRequest: '', replies: [], points, questions: [],
  checklist: [], contradictions: [], ...extra });
const critical = ['deliverable', 'date', 'budget', 'approval'];
const confirmed = critical.map(category => point(category));
const conflict = { id: 'conflict', pointIds: ['deliverable'], quotes: [], explanation: '', question: '' };
const calculate = (input, actions = emptyActions) => calculateReadiness(input, actions);

test('all confirmed is 100 and Ready to start, and the group counts use confirmed points', () => {
  const result = calculate(brief([...confirmed, point('feature'), point('content'), point('other')]));
  assert.equal(result.score, 100);
  assert.equal(result.level, 'ready');
  assert.deepEqual(result.breakdown.map(({ confirmed, total }) => [confirmed, total]),
    [[2, 2], [1, 1], [1, 1], [1, 1], [1, 1], [1, 1]]);
});

test('all missing is zero; zero points has no score', () => {
  const result = calculate(brief(critical.map(category => point(category, 'missing'))));
  assert.equal(result.score, 0);
  assert.equal(result.level, 'notReady');
  assert.equal(calculate(brief([])).score, null);
});

test('contradictions subtract 8 each up to 24; gains use the actual penalty and floor', () => {
  const single = calculate(brief(confirmed, { contradictions: [conflict] }));
  assert.equal(single.score, 92);
  assert.deepEqual(single.actions[0], { code: 'contradiction', id: 'conflict', gain: 8 });
  const several = calculate(brief(confirmed, { contradictions: [0, 1, 2, 3].map(i => ({ ...conflict, id: `c${i}` })) }));
  assert.equal(several.score, 76);
  assert.equal(several.actions[0].gain, 0);
  assert.equal(calculate(brief([point('other', 'missing')], { contradictions: [conflict] })).score, 0);
});

test('edited overrides any status and earns 0.8 without counting as client-confirmed', () => {
  for (const status of ['confirmed', 'missing', 'unclear']) {
    const result = calculate(brief([point('date', status, { editedByUser: true })]));
    assert.equal(result.score, 80);
    assert.deepEqual(result.risks, [{ code: 'edited', id: 'date' }]);
    assert.deepEqual(result.breakdown[1], { group: 'timeline', confirmed: 0, total: 1 });
    assert.ok(!result.blockers.some(item => item.code === 'criticalPoint'));
    assert.equal(result.actions[0].gain, 20);
  }
});

test('a vague deadline is both a blocker and a risk and earns 0.15', () => {
  const result = calculate(brief([point('date', 'unclear', { isVagueTerm: true })]));
  assert.equal(result.score, 15);
  assert.ok(result.blockers.some(item => item.code === 'criticalPoint' && item.id === 'date' && item.state === 'vague'));
  assert.deepEqual(result.risks, [{ code: 'vague', id: 'date' }]);
});

test('an uncovered budget is a blocker without an invented point or weight', () => {
  const result = calculate(brief(confirmed.filter(point => point.category !== 'budget')));
  assert.equal(result.score, 100);
  assert.deepEqual(result.blockers, [{ code: 'uncovered', category: 'budget' }]);
  assert.deepEqual(result.breakdown[2], { group: 'budget', confirmed: 0, total: 0 });
});

test('the critical cap is applied after the penalty and is recomputed for each action', () => {
  const points = [...confirmed, point('date', 'unclear', { id: 'other-date' }),
    ...Array.from({ length: 10 }, (_, i) => point('feature', 'confirmed', { id: `f${i}` }))];
  const result = calculate(brief(points, { contradictions: [conflict] }));
  assert.equal(result.score, 69);
  assert.equal(result.level, 'almost');
  assert.equal(result.actions.find(action => action.code === 'contradiction').gain, 0);
  assert.equal(result.actions.find(action => action.id === 'other-date').gain, 23);
});

test('questions, checkmarks and question review only change the suggested actions', () => {
  const points = [point('date', 'unclear'), point('budget', 'missing')];
  const q1 = { id: 'later', pointId: 'date', priority: 2, text: 'Later' };
  const q2 = { id: 'first', pointId: 'budget', priority: 1, text: 'First' };
  const input = brief(points, { questions: [q1, q2] });
  const initial = calculate(input, { ...emptyActions, checkedIds: ['c1'], questionReviewIds: ['first'] });
  assert.equal(initial.score, calculate(brief(points)).score);
  assert.deepEqual(initial.actions.map(({ id }) => id), ['first', 'later']);
  assert.equal(initial.actions[0].review, true);
  const removed = calculate(input, { ...emptyActions, questionPreferences: [{ currentId: q2.id, source: q2, text: null, review: false }] });
  assert.equal(removed.score, initial.score);
  assert.deepEqual(removed.actions.map(({ id }) => id), ['later', 'budget']);
});

test('the unchanged legacy bakery sample scores 41 and can be scored repeatedly without mutation', () => {
  const { brief: bakery } = JSON.parse(readFileSync(new URL('../../../contract/sample.json', import.meta.url), 'utf8'));
  assert.ok(!Object.hasOwn(bakery, 'sources') && !Object.hasOwn(bakery, 'outputLanguage'));
  const original = structuredClone(bakery);
  const result = calculate(bakery);
  assert.equal(result.score, 41);
  assert.equal(result.level, 'notReady');
  assert.deepEqual(calculate(bakery), result);
  assert.deepEqual(bakery, original);
});
