import { useEffect, useRef } from 'react';
import type { MouseEvent, ReactNode } from 'react';
import type { Brief, Point } from '../brief';
import { translator } from '../i18n';
import type { Language, MessageKey, Translate } from '../i18n';
import { CopyButton } from '../ResultSections';
import type { Readiness } from './calculate';
import { CATEGORIES, CATEGORY_RULES, LEVELS, POINT_VALUES, SCORE_RULES, VALUE_SCALE } from './rules';
import type { ReadinessGroup } from './rules';
import './readiness.css';

const groupLabels: Record<ReadinessGroup, MessageKey> = {
  scope: 'Scope', timeline: 'Timeline', budget: 'Budget', approval: 'Approval', peopleContent: 'People and content', other: 'Other',
};
const categoryLabels: Record<Point['category'], MessageKey> = {
  deliverable: 'Deliverable', date: 'Date', budget: 'Budget', approval: 'Approval', feature: 'Feature',
  responsibility: 'Responsibility', content: 'Content', constraint: 'Constraint', other: 'Other',
};
const stateLabels: Record<keyof typeof POINT_VALUES, MessageKey> = {
  confirmed: 'Confirmed', edited: 'Edited by you, not confirmed by the client', unclear: 'Unclear',
  vague: 'Unclear, with vague wording', missing: 'Missing',
};
const levels: Record<NonNullable<Readiness['level']>, { label: MessageKey; icon: string }> = {
  ready: { label: 'Ready to start', icon: '✓' }, almost: { label: 'Almost ready', icon: '◐' },
  notReady: { label: 'Not ready', icon: '!' },
};

export type ReadinessTarget = { kind: 'point' | 'question' | 'contradiction'; id: string } | { kind: 'questions' };

function Score({ data, t }: { data: Readiness; t: Translate }) {
  if (data.score === null || data.level === null) return <p>{t('There is nothing to score in this brief yet.')}</p>;
  const { label, icon } = levels[data.level];
  return <div className="readiness-score-line" data-level={data.level}>
    <strong className="readiness-number">{t('{score} out of {maximum}', { score: data.score, maximum: SCORE_RULES.maximum })}</strong>
    <span className="readiness-level"><span aria-hidden="true">{icon}</span> {t(label)}</span>
  </div>;
}

export function ReadinessSummary({ data, language, onClick }: {
  data: Readiness; language: Language; onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const t = translator(language);
  return <section className="readiness-summary" lang={language} aria-labelledby="readiness-summary-title">
    <div>
      <h2 id="readiness-summary-title">{t('Project readiness')}</h2>
      <Score data={data} t={t} />
    </div>
    <a className="small-button readiness-summary-link" href="#readiness" onClick={onClick}>{t('See readiness')} →</a>
  </section>;
}

export function EmptyReadiness({ onBack }: { onBack: () => void }) {
  const t = translator('en');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  return <main className="page-shell results" lang="en">
    <button type="button" className="back-button" onClick={onBack}>← {t('Back to request')}</button>
    <div className="results-heading"><h1 ref={heading} tabIndex={-1}>{t('Project readiness')}</h1></div>
    <section className="readiness-panel"><p>{t('Analyze a request or open a saved brief to see project readiness.')}</p></section>
  </main>;
}

function RuleTable({ title, valueLabel, rows }: {
  title: string; valueLabel: string; rows: { name: string; value: ReactNode }[];
}) {
  return <table className="readiness-rule-table">
    <thead><tr><th scope="col">{title}</th><th scope="col">{valueLabel}</th></tr></thead>
    <tbody>{rows.map(({ name, value }) => <tr key={name}><th scope="row">{name}</th><td>{value}</td></tr>)}</tbody>
  </table>;
}

function CalculationDetails({ t, language }: { t: Translate; language: Language }) {
  const format = new Intl.NumberFormat(language);
  return <details className="readiness-panel readiness-method">
    <summary>{t('How is this calculated?')}</summary>
    <p>{t('Multiply each point’s weight by its value. Divide the total earned weight by the total possible weight, then multiply by {maximum}.', { maximum: SCORE_RULES.maximum })}</p>
    <p>{t('Round the weighted score. Subtract {penalty} for each unresolved contradiction, up to {maximum}. Cap the score at {cap} if a critical point is unresolved.', {
      penalty: SCORE_RULES.contradictionPenalty, maximum: SCORE_RULES.maximumContradictionPenalty, cap: SCORE_RULES.unresolvedCriticalCap,
    })}</p>
    <p>{t('Uncovered topics are flagged without adding points. Questions and checklist ticks do not change the score.')}</p>
    <p>{t('Each estimate resolves just that conflict or confirms its linked point from the current brief.')}</p>
    <div className="readiness-rule-grid">
      <RuleTable title={t('Category weights')} valueLabel={t('Weight')} rows={CATEGORIES.map(category => ({
        name: t(categoryLabels[category]) + (CATEGORY_RULES[category].critical ? ` · ${t('Critical')}` : ''),
        value: format.format(CATEGORY_RULES[category].weight),
      }))} />
      <RuleTable title={t('Point values')} valueLabel={t('Value')} rows={(Object.keys(POINT_VALUES) as (keyof typeof POINT_VALUES)[]).map(state => ({
        name: t(stateLabels[state]), value: format.format(POINT_VALUES[state] / VALUE_SCALE),
      }))} />
      <RuleTable title={t('Readiness levels')} valueLabel={t('Score range')} rows={LEVELS.map(({ code, minimum }, i) => ({
        name: t(levels[code].label),
        value: `${format.format(minimum)}–${format.format(i === 0 ? SCORE_RULES.maximum : LEVELS[i - 1].minimum - 1)}`,
      }))} />
    </div>
  </details>;
}

export function ReadinessDashboard({ brief, data, language, delta, onOpen }: {
  brief: Brief; data: Readiness; language: Language; delta?: number; onOpen: (target: ReadinessTarget) => void;
}) {
  const t = translator(language);
  const points = new Map(brief.points.map(point => [point.id, point]));
  const questions = new Map(brief.questions.map(question => [question.id, question]));
  const contradictions = new Map(brief.contradictions.map(conflict => [conflict.id, conflict]));
  const actions = data.actions.map(action => {
    if (action.code === 'question') {
      const question = questions.get(action.id)!;
      return { ...action, text: question.text, priority: question.priority, review: action.review };
    }
    const text = action.code === 'contradiction' ? contradictions.get(action.id)!.question
      : t('Can you confirm “{title}”?', { title: points.get(action.id)!.title });
    return { ...action, text, priority: undefined, review: false };
  });

  return <div className="readiness-dashboard" lang={language}>
    <div className="readiness-overview">
      <section className="readiness-panel readiness-main-score" aria-labelledby="readiness-score-heading"
        data-level={data.level ?? undefined}>
        <h2 id="readiness-score-heading">{t('Readiness score')}</h2>
        <Score data={data} t={t} />
        {data.score !== null && <div className="readiness-meter" role="meter" aria-label={t('Readiness score')}
          aria-valuemin={SCORE_RULES.minimum} aria-valuemax={SCORE_RULES.maximum} aria-valuenow={data.score}>
          <span style={{ width: `${data.score / SCORE_RULES.maximum * 100}%` }} />
        </div>}
        {data.score !== null && delta !== undefined && <p className="readiness-delta">
          {t('{sign}{count} since the last reply', { sign: delta < 0 ? '−' : '+', count: Math.abs(delta) })}
        </p>}
        <p className="readiness-note">{t('Based on fixed rules, not AI. A guide, not a guarantee.')}</p>
      </section>
      <section className="readiness-panel" aria-labelledby="readiness-breakdown-heading">
        <h2 id="readiness-breakdown-heading">{t('Readiness breakdown')}</h2>
        <dl className="readiness-groups">{data.breakdown.map(({ group, confirmed, total }) => <div key={group}>
          <dt>{t(groupLabels[group])}</dt><dd>{t('{confirmed} of {total} confirmed', { confirmed, total })}</dd>
        </div>)}</dl>
      </section>
    </div>

    <div className="readiness-issues">
      <section className="readiness-panel readiness-blockers" aria-labelledby="readiness-blockers-heading">
        <h2 id="readiness-blockers-heading">{t('Blockers')}</h2>
        {!data.blockers.length ? <p>{t('No blockers found.')}</p> : <ul className="readiness-list">
          {data.blockers.map(blocker => {
            if (blocker.code === 'uncovered') return <li key={`uncovered:${blocker.category}`}>
              <span>{t('Not covered in this brief')}</span>
              <button className="readiness-detail-link" type="button" onClick={() => onOpen({ kind: 'questions' })}>
                {t(categoryLabels[blocker.category])} <span aria-hidden="true">↗</span>
              </button>
            </li>;
            const conflict = blocker.code === 'contradiction';
            return <li key={`${blocker.code}:${blocker.id}`}>
              <span>{conflict ? t('Unresolved contradiction') : t(stateLabels[blocker.state])}</span>
              <button className="readiness-detail-link" type="button"
                onClick={() => onOpen({ kind: conflict ? 'contradiction' : 'point', id: blocker.id })}>
                {conflict ? contradictions.get(blocker.id)!.question : points.get(blocker.id)!.title} <span aria-hidden="true">↗</span>
              </button>
            </li>;
          })}
        </ul>}
      </section>
      <section className="readiness-panel readiness-risks" aria-labelledby="readiness-risks-heading">
        <h2 id="readiness-risks-heading">{t('Risks')}</h2>
        {!data.risks.length ? <p>{t('No risks found.')}</p> : <ul className="readiness-list">{data.risks.map(risk =>
          <li key={`${risk.code}:${risk.id}`}>
            <span>{risk.code === 'vague' ? t('Vague wording') : t(stateLabels.edited)}</span>
            <button className="readiness-detail-link" type="button" onClick={() => onOpen({ kind: 'point', id: risk.id })}>
              {points.get(risk.id)!.title} <span aria-hidden="true">↗</span>
            </button>
          </li>)}</ul>}
      </section>
    </div>

    <section className="readiness-panel" aria-labelledby="readiness-actions-heading">
      <header className="readiness-actions-heading">
        <h2 id="readiness-actions-heading">{t('Next actions')}</h2>
        {actions.length > 0 && <CopyButton label={t('Copy these questions')} translate={t}
          text={[t('Client questions'), ...actions.map((action, i) => `${(i + 1).toLocaleString(language)}. ${action.text}`)].join('\n')} />}
      </header>
      {!actions.length ? <p>{t('No follow-up actions found.')}</p> : <ol className="readiness-actions">{actions.map(action =>
        <li key={`${action.code}:${action.id}`}>
          <button className="readiness-detail-link" type="button" onClick={() => onOpen({ kind: action.code, id: action.id })}>
            {action.text} <span aria-hidden="true">↗</span>
          </button>
          <div className="readiness-action-meta">
            {action.priority !== undefined && <span>{t('Priority {number}', { number: action.priority })}</span>}
            {action.review && <span className="review-label">{t('Please review')}</span>}
            {data.score !== null && <span>{t('Would raise the score by about {count}', { count: action.gain })}</span>}
          </div>
        </li>)}</ol>}
    </section>
    <CalculationDetails t={t} language={language} />
  </div>;
}
