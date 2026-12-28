import assert from 'node:assert/strict';
import test from 'node:test';
import { translations, translator } from '../i18n.ts';

test('the shared catalog provides English, Hindi and Marathi for all interface labels', () => {
  // The compiler checks every readiness t() key against this catalog. Checking
  // all entries also covers shared labels such as Read-only and Copied!.
  const formatNames = new Set(['PDF', 'Word']);
  const placeholders = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();

  for (const key of Object.keys(translations)) {
    const english = translator('en')(key);
    assert.ok(english.trim(), 'English label must not be blank');
    for (const language of ['hi', 'mr']) {
      const localized = translator(language)(key);
      assert.ok(localized?.trim(), `${language} label missing for ${key}`);
      if (!formatNames.has(key)) {
        assert.notEqual(localized.trim(), english.trim(), `${language} label still in English for ${key}`);
        assert.match(localized, /\p{Script=Devanagari}/u, `${language} label has no Devanagari for ${key}`);
      }
      assert.deepEqual(placeholders(localized), placeholders(english), `${language} placeholders changed for ${key}`);
    }
  }
});
