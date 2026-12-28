import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { analysisInput, briefText, checklistText, evidenceDocuments, questionsText, quoteRange, requestDraft } from '../src/brief.ts';
import { translator } from '../src/i18n.ts';

function sample(name) {
  return JSON.parse(readFileSync(new URL(`../../contract/${name}.json`, import.meta.url), 'utf8'));
}

test('source and contradiction offsets use code points and case-sensitive source IDs', () => {
  const { brief } = sample('sample-multisource');
  const point = brief.points.find(point => point.sourceId === 'chat-1');
  const source = brief.sources.find(source => source.id === point.sourceId);
  const range = quoteRange(brief, point);
  assert.ok(range?.quote === point.quote && range.before + range.quote + range.after === source.text);
  assert.ok(source.text.includes('👋') && source.text.slice(point.quoteStart, point.quoteEnd) !== point.quote);
  assert.equal(quoteRange(brief, { ...point, sourceId: 'CHAT-1' }), null);
  assert.equal(quoteRange(brief, { ...point, replyIndex: 0 }), null);
  const conflict = brief.contradictions[0];
  assert.ok(conflict.quoteReferences.every((ref, i) =>
    quoteRange(brief, { ...ref, quote: conflict.quotes[i] })?.key === `source:${ref.sourceId}`));
  assert.ok(briefText({ brief }).includes(`[${source.name}]`));
  assert.ok(requestDraft(brief) === '');
  const withRequest = { ...brief, points: [...brief.points, { ...point, quoteSource: 'request', sourceId: null }] };
  assert.ok(requestDraft(withRequest) === brief.originalRequest);
});

test('legacy analysis and saved versions use original request and reply evidence', () => {
  const legacy = sample('sample');
  const { brief } = sample('sample-projects').openedProject.currentBrief;
  assert.ok(legacy.brief.originalRequest === brief.originalRequest);
  assert.deepEqual(evidenceDocuments(brief).map(source => source.key), ['request']);
  assert.ok(requestDraft(brief) === brief.originalRequest);
  assert.ok(brief.points.every(point => point.quote === null || quoteRange(brief, point)?.quote === point.quote));
  assert.ok(!briefText(legacy).includes('[Original request]'));
  const reply = '🙂 Friday';
  const updated = { ...brief, replies: [reply] };
  const evidence = { quoteSource: 'reply', replyIndex: 0, quote: 'Friday', quoteStart: 2, quoteEnd: 8 };
  assert.ok(quoteRange(updated, evidence)?.quote === evidence.quote);
  assert.equal(quoteRange(updated, { ...evidence, replyIndex: 1 }), null);
  assert.deepEqual(evidenceDocuments(updated).map(source => source.key), ['request', 'reply:0']);
  assert.ok(!Object.hasOwn(brief, 'sources') && !Object.hasOwn(brief, 'outputLanguage'));
});

test('analysis limits count Unicode code points without changing the payload', () => {
  const request = '🙂'.repeat(5000);
  const sources = ['a', 'b'].map(id => ({ id, name: id, kind: 'text', text: '🙂'.repeat(10000) }));
  const input = analysisInput(request, sources);
  assert.equal(input.requestCount, 5000);
  assert.deepEqual(input.sourceCounts, [10000, 10000]);
  assert.equal(input.total, 25000);
  assert.equal(input.tooLong, false);
  assert.ok(input.payload.request === request && input.payload.sources === sources);
  assert.ok(analysisInput(request + '\n', []).tooLong);
  assert.ok(analysisInput('', [{ ...sources[0], text: 'x' + sources[0].text }]).tooLong);
  assert.ok(analysisInput(request, [...sources, { ...sources[0], id: 'c', text: 'x' }]).tooLong);
  assert.ok(analysisInput('', Array.from({ length: 6 }, (_, i) => ({ ...sources[0], id: String(i), text: 'x' }))).tooLong);

  const blankRequest = analysisInput(' \n ', sources);
  assert.equal(blankRequest.total, 20000);
  assert.ok(!Object.hasOwn(blankRequest.payload, 'request') && blankRequest.hasInput);
  assert.ok(!analysisInput(' \n ', []).hasInput);
  assert.ok(!analysisInput('', [{ ...sources[0], name: ' ' }]).validSources);
  assert.deepEqual(analysisInput(' client request ', []).payload, { request: ' client request ' });
});

test('clipboard uses the saved brief language and preserves user and source text', () => {
  const { brief } = sample('sample-multisource');
  const point = brief.points[0];
  const name = brief.sources[0].name;
  const title = point.title;
  const manual = 'User edit 👋';
  const otherPoint = brief.points.find(point => point.status === 'unclear');
  for (const language of ['en', 'hi', 'mr']) {
    const t = translator(language);
    const result = { brief: { ...brief, outputLanguage: language, points: [{ ...point, editedByUser: true, value: manual }, otherPoint] } };
    const copied = briefText(result);
    assert.ok(copied.startsWith(t('Project brief')) && copied.includes(t('To be confirmed')));
    assert.ok(copied.includes(manual) && copied.includes(title) && copied.includes(name));
    assert.ok(checklistText(result, [], [], []).startsWith(t('Deliverables checklist')));
    assert.ok(questionsText(result, []).startsWith(t('Client questions')));
    assert.ok(t('Edit {title}', { title }).includes(title));
    assert.equal(otherPoint.value, 'To be confirmed');
  }
  assert.notEqual(translator('hi')('Project brief'), translator('mr')('Project brief'));
});
