import { useLanguage } from './language';
import { useEffect, useRef, useState } from 'react';
import { checklistText, needsReview, orderedQuestions, questionsText, quoteDocument, REQUEST_LIMIT } from './brief';
import type { AnalysisResult, Change, QuoteReference } from './brief';
import type { ActionState } from './actionState';
import type { Notice, Translate } from './i18n';

export type PendingEdit = { kind: 'point' | 'question'; id: string; value: string };

export function CopyButton({ label, text, ariaLabel, translate }: {
  label: string; text: string; ariaLabel?: string; translate?: Translate;
}) {
  const { t: interfaceText } = useLanguage();
  const t = translate ?? interfaceText;
  const [feedback, setFeedback] = useState<Notice | ''>('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  async function copy() {
    if (timer.current) clearTimeout(timer.current);
    try {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const field = document.createElement('textarea');
        field.value = text;
        field.style.position = 'fixed';
        field.style.opacity = '0';
        document.body.appendChild(field);
        field.select();
        try {
          if (!document.execCommand('copy')) throw new Error('Clipboard unavailable');
        } finally {
          field.remove();
        }
      }
      setFeedback('Copied!');
    } catch {
      setFeedback('Unable to copy');
    }
    timer.current = setTimeout(() => setFeedback(''), 2500);
  }

  return (
    <div className="copy-control">
      <button className="small-button" type="button" aria-label={ariaLabel} onClick={() => void copy()}>
        {label}
      </button>
      <span className="copy-feedback" role="status">{feedback && t(feedback)}</span>
    </div>
  );
}

export function InlineEditor({ value, label, placeholder, onChange, onSave, onCancel }: {
  value: string;
  label: string;
  placeholder?: string;
  onChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const { t } = useLanguage();
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { field.current?.focus(); }, []);

  return (
    <form className="inline-editor" onSubmit={event => {
      event.preventDefault();
      if (value.trim()) onSave();
    }}>
      <label className="editor-label">
        {label}
        <textarea ref={field} value={value} placeholder={placeholder} rows={3} onChange={event => onChange(event.target.value)} />
      </label>
      <div className="inline-actions">
        <button type="submit" className="small-button save-button" disabled={!value.trim()}>{t("Save")}</button>
        <button type="button" className="small-button" onClick={onCancel}>{t("Cancel")}</button>
      </div>
    </form>
  );
}

export function ReviewLabel() {
  const { t } = useLanguage();
  return <span className="review-label">{t("Please review")}</span>;
}

export function ResultSections({ result, actionState, busy, onToggle, edit, onEdit, onEditChange,
  onSave, onCancel, onRemoveQuestion, onSelectQuote }: {
  result: AnalysisResult;
  actionState: ActionState;
  busy: boolean;
  onToggle: (id: string) => void;
  edit: PendingEdit | null;
  onEdit: (edit: PendingEdit) => void;
  onEditChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
  onRemoveQuestion: (id: string) => void;
  onSelectQuote: (quote: string, reference: QuoteReference) => void;
}) {
  const { t } = useLanguage();
  const { brief } = result;
  const { checkedIds, checklistReviewIds, previousItems, questionReviewIds } = actionState;
  const questions = orderedQuestions(brief);
  return (
    <div className="supplementary-grid">
      <section id="checklist" className="work-section" aria-labelledby="checklist-title">
        <header className="work-heading">
          <div>
            <h2 id="checklist-title">{t("Deliverables checklist")}</h2>
            <p>{t('{checked} of {total} ticked', { checked: checkedIds.length, total: brief.checklist.length })}</p>
          </div>
          <CopyButton label={t("Copy checklist")} text={checklistText(result, checkedIds, checklistReviewIds, previousItems)} />
        </header>
        <div className="work-list">
          {brief.checklist.length === 0 && <p className="empty-group">{t("No checklist items.")}</p>}
          {brief.checklist.map(item => {
            const review = needsReview(brief, item.pointId, checklistReviewIds, item.id);
            const checked = checkedIds.includes(item.id);
            return (
              <label key={item.id} className={`checklist-row${review ? ' needs-review' : ''}`}>
                <input type="checkbox" checked={checked} disabled={busy} onChange={() => onToggle(item.id)} />
                <span className="checklist-content">
                  <span className={checked ? 'checked-text' : ''}>{item.text}</span>
                  {review && <ReviewLabel />}
                </span>
              </label>
            );
          })}
          {previousItems.map(item => (
            <div className="checklist-row previous-item needs-review" key={`${item.pointId}:${item.text}`}>
              <span className="checklist-content">
                <span>{item.text}</span>
                <span className="previous-item-note">{t("Previously ticked · removed or replaced by the update")}</span>
                <ReviewLabel />
              </span>
            </div>
          ))}
        </div>
      </section>

      <section id="questions" className="work-section readiness-jump-target" aria-labelledby="questions-title" tabIndex={-1}>
        <header className="work-heading">
          <div>
            <h2 id="questions-title">{t("Client questions")}</h2>
            <p>{t("Highest priority first")}</p>
          </div>
          <CopyButton label={t("Copy questions")} text={questionsText(result, questionReviewIds)} />
        </header>
        <div className="work-list">
          {questions.length === 0 && <p className="empty-group">{t("No client questions.")}</p>}
          {questions.map(question => {
            const isEditing = edit?.kind === 'question' && edit.id === question.id;
            return (
              <article key={question.id} id={`question-${question.id}`} className="question-row readiness-jump-target" tabIndex={-1}>
                <div className="question-meta">
                  <span className="priority-label">{t('Priority {number}', { number: question.priority })}</span>
                  {needsReview(brief, question.pointId, questionReviewIds, question.id) && <ReviewLabel />}
                </div>
                {isEditing ? (
                  <InlineEditor label={t("Question wording")} value={edit.value} onChange={onEditChange}
                    onSave={onSave} onCancel={onCancel} />
                ) : (
                  <>
                    <p className="question-text">{question.text}</p>
                    <div className="inline-actions">
                      <button className="text-button" type="button" disabled={!!edit || busy}
                        aria-label={t('Edit question: {text}', { text: question.text })}
                        onClick={() => onEdit({ kind: 'question', id: question.id, value: question.text })}>{t("Edit")}</button>
                      <button className="text-button remove-button" type="button" disabled={busy}
                        aria-label={t('Remove question: {text}', { text: question.text })}
                        onClick={() => onRemoveQuestion(question.id)}>{t("Remove")}</button>
                    </div>
                  </>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <section id="contradictions" className="work-section contradiction-section" aria-labelledby="contradictions-title">
        <header className="work-heading">
          <div>
            <h2 id="contradictions-title">{t("Contradictions")}</h2>
            <p>{t(brief.contradictions.length === 1 ? '{count} conflicting requirement' : '{count} conflicting requirements', { count: brief.contradictions.length })}</p>
          </div>
        </header>
        <div className="work-list">
          {brief.contradictions.length === 0 && <p className="empty-group">{t("No contradictions found.")}</p>}
          {brief.contradictions.map(contradiction => (
            <article className="contradiction-row" key={contradiction.id}>
              <p className="contradiction-explanation">{contradiction.explanation}</p>
              {contradiction.pointIds.some(id => needsReview(brief, id)) && <ReviewLabel />}
              <div className="conflicting-quotes">
                {contradiction.quotes.map((quote, index) => {
                  const reference = contradiction.quoteReferences?.[index];
                  const source = reference && quoteDocument(brief, reference, t);
                  return reference && source
                    ? <blockquote className="referenced-quote" key={index}>
                      <button type="button" onClick={() => onSelectQuote(quote, reference)}>
                        <strong>{source.name} <span aria-hidden="true">↖</span></strong>
                        <span dir="auto">“{quote}”</span>
                      </button>
                    </blockquote>
                    : <blockquote key={index}>“{quote}”</blockquote>;
                })}
              </div>
              <div className="contradiction-question readiness-jump-target" id={`contradiction-${contradiction.id}`} tabIndex={-1}>
                <strong>{t("Question to ask")}</strong>
                <p>{contradiction.question}</p>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

export interface UpdateSummary {
  changes: Change[];
  addedPointIds: string[];
  readinessDelta?: number;
}

export function ReplyForm({ result, reply, onChange, onSubmit, busy, hasDrafts, error, summary }: {
  result: AnalysisResult;
  reply: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  busy: boolean;
  hasDrafts: boolean;
  error: Notice | '';
  summary: UpdateSummary | null;
}) {
  const { t } = useLanguage();
  const count = Array.from(reply).length;
  const pointTitle = (id: string) => result.brief.points.find(point => point.id === id)?.title ?? id;

  return (
    <section className="reply-section" aria-labelledby="reply-heading">
      <form onSubmit={event => { event.preventDefault(); onSubmit(); }}>
        <div className="reply-heading">
          <div>
            <h2 id="reply-heading">{t("Client reply")}</h2>
            <p>{t("Add the client's answers to update your brief and action plan.")}</p>
          </div>
          <span>{t(result.brief.replies.length === 1 ? '{count} reply added' : '{count} replies added', { count: result.brief.replies.length })}</span>
        </div>
        <div className="textarea-frame reply-input">
          <textarea id="client-reply" aria-label={t("Client reply")} aria-describedby="reply-count"
            rows={3} value={reply} disabled={busy} placeholder={t("Paste the client's answer here…")}
            onChange={event => onChange(event.target.value)} />
          <div className="textarea-footer">
            <span id="reply-count" className={count >= REQUEST_LIMIT ? 'at-limit' : ''}>
              {t('{count} / {limit} characters', { count, limit: REQUEST_LIMIT })}
              {count > REQUEST_LIMIT && ` · ${t('Reply is too long')}`}
            </span>
          </div>
        </div>
        {hasDrafts && <p className="form-note">{t("Save or cancel your open edits before updating the brief.")}</p>}
        {error && <p className="error-message" role="alert">{t(error)}</p>}
        <div className="reply-actions">
          <button type="submit" className="primary-button" disabled={busy || hasDrafts || !reply.trim() || count > REQUEST_LIMIT}>
            {t(busy ? 'Updating…' : error ? 'Retry update' : 'Update brief')} <span aria-hidden="true">→</span>
          </button>
          {busy && <span role="status" className="form-note">{t("Updating your brief. This may take a moment.")}</span>}
        </div>
      </form>
      {summary && <div className="update-summary" role="status">
        <h3>{t("What changed")}</h3>
        {summary.changes.length === 0 && summary.addedPointIds.length === 0
          ? <p>{t("Reply added. No point values changed.")}</p>
          : <ul>
            {summary.changes.map(change => <li key={change.pointId}>
              <strong>{pointTitle(change.pointId)}</strong>
              <span>{t('Before: {value}', { value: change.oldValue === 'To be confirmed' ? t('To be confirmed') : change.oldValue })}</span>
              <span>{t('After: {value}', { value: change.newValue === 'To be confirmed' ? t('To be confirmed') : change.newValue })}</span>
            </li>)}
            {summary.addedPointIds.map(id => <li key={id}><strong>{pointTitle(id)}</strong><span>{t("New point added")}</span></li>)}
          </ul>}
      </div>}
    </section>
  );
}
