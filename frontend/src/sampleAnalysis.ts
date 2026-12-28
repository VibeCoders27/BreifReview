import example from '../../contract/sample-multisource.json';
import { SAMPLE_UPLOAD_ID } from './brief';
import type { Brief } from './brief';
import { translator } from './i18n';
import type { Language } from './i18n';

export function sampleAnalysis(language: Language): Brief {
  const fixture = example.brief as Brief;
  const t = translator(language);
  const [upload] = fixture.sources!;
  const [website, launch, , , budget] = fixture.points;
  return {
    ...fixture,
    sources: [{ ...upload, id: SAMPLE_UPLOAD_ID, name: 'Uploaded file' }],
    outputLanguage: language,
    points: [
      { ...website, sourceId: SAMPLE_UPLOAD_ID, title: t('Bakery website'), value: t('A website for the bakery') },
      { ...launch, sourceId: SAMPLE_UPLOAD_ID, title: t('Launch date'), value: t('12 June'), status: 'confirmed' },
      { ...budget, title: t('Project budget') },
    ],
    checklist: [{ ...fixture.checklist[0], text: t('Build a website for the bakery.') }],
    questions: [{ ...fixture.questions[1], text: t('What is your budget for the website?') }],
    contradictions: [],
  };
}
