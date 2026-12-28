import { useEffect, useRef, useState } from 'react';
import { checklistText, needsReview, orderedQuestions, questionsText, REQUEST_LIMIT } from './brief';
import type { AnalysisResult, Change } from './brief';
import type { ActionState } from './actionState';

export type PendingEdit = { kind: 'point' | 'question'; id: string; value: string };

export function CopyButton({ label, text, ariaLabel }: { label: string; text: string; ariaLabel?: string }) {
  const [feedback, setFeedback] = useState('');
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
      <span className="copy-feedback" role="status">{feedback}</span>
    </div>
  );
}

export function InlineEditor({ value, label, onChange, onSave, onCancel }: {
  value: string;
  label: string;
  onChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { field.current?.focus(); }, []);

  return (
    <form className="inline-editor" onSubmit={event => {
      event.preventDefault();
      if (value.trim()) onSave();
    }}>
      <label className="editor-label">
        {label}
        <textarea ref={field} value={value} rows={3} onChange={event => onChange(event.target.value)} />
      </label>
      <div className="inline-actions">
        <button type="submit" className="small-button save-button" disabled={!value.trim()}>Save</button>
        <button type="button" className="small-button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export function ReviewLabel() {
  return <span className="review-label">Please review</span>;
}

export function ResultSections({ result, actionState, busy, onToggle, edit, onEdit, onEditChange,
  onSave, onCancel, onRemoveQuestion }: {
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
}) {
  const { brief } = result;
  const { checkedIds, checklistReviewIds, previousItems, questionReviewIds } = actionState;
  const questions = orderedQuestions(brief);
  return (
    <div className="supplementary-grid">
      <section id="checklist" className="work-section" aria-labelledby="checklist-title">
        <header className="work-heading">
          <div>
            <h2 id="checklist-title">Deliverables checklist</h2>
            <p>{checkedIds.length} of {brief.checklist.length} ticked</p>
          </div>
          <CopyButton label="Copy checklist" text={checklistText(result, checkedIds, checklistReviewIds, previousItems)} />
        </header>
        <div className="work-list">
          {brief.checklist.length === 0 && <p className="empty-group">No checklist items.</p>}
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
                <span className="previous-item-note">Previously ticked · removed or replaced by the update</span>
                <ReviewLabel />
              </span>
            </div>
          ))}
        </div>
      </section>

      <section id="questions" className="work-section" aria-labelledby="questions-title">
        <header className="work-heading">
          <div>
            <h2 id="questions-title">Client questions</h2>
            <p>Highest priority first</p>
          </div>
          <CopyButton label="Copy questions" text={questionsText(result, questionReviewIds)} />
        </header>
        <div className="work-list">
          {questions.length === 0 && <p className="empty-group">No client questions.</p>}
          {questions.map(question => {
            const isEditing = edit?.kind === 'question' && edit.id === question.id;
            return (
              <article key={question.id} className="question-row">
                <div className="question-meta">
                  <span className="priority-label">Priority {question.priority}</span>
                  {needsReview(brief, question.pointId, questionReviewIds, question.id) && <ReviewLabel />}
                </div>
                {isEditing ? (
                  <InlineEditor label="Question wording" value={edit.value} onChange={onEditChange}
                    onSave={onSave} onCancel={onCancel} />
                ) : (
                  <>
                    <p className="question-text">{question.text}</p>
                    <div className="inline-actions">
                      <button className="text-button" type="button" disabled={!!edit || busy}
                        aria-label={`Edit question: ${question.text}`}
                        onClick={() => onEdit({ kind: 'question', id: question.id, value: question.text })}>Edit</button>
                      <button className="text-button remove-button" type="button" disabled={busy}
                        aria-label={`Remove question: ${question.text}`}
                        onClick={() => onRemoveQuestion(question.id)}>Remove</button>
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
            <h2 id="contradictions-title">Contradictions</h2>
            <p>{brief.contradictions.length} conflicting {brief.contradictions.length === 1 ? 'requirement' : 'requirements'}</p>
          </div>
        </header>
        <div className="work-list">
          {brief.contradictions.length === 0 && <p className="empty-group">No contradictions found.</p>}
          {brief.contradictions.map(contradiction => (
            <article className="contradiction-row" key={contradiction.id}>
              <p className="contradiction-explanation">{contradiction.explanation}</p>
              {contradiction.pointIds.some(id => needsReview(brief, id)) && <ReviewLabel />}
              <div className="conflicting-quotes">
                {contradiction.quotes.map((quote, index) => <blockquote key={index}>“{quote}”</blockquote>)}
              </div>
              <div className="contradiction-question">
                <strong>Question to ask</strong>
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
}

export function ReplyForm({ result, reply, onChange, onSubmit, busy, hasDrafts, error, summary }: {
  result: AnalysisResult;
  reply: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  busy: boolean;
  hasDrafts: boolean;
  error: string;
  summary: UpdateSummary | null;
}) {
  const count = Array.from(reply).length;
  const pointTitle = (id: string) => result.brief.points.find(point => point.id === id)?.title ?? id;

  return (
    <section className="reply-section" aria-labelledby="reply-heading">
      <form onSubmit={event => { event.preventDefault(); onSubmit(); }}>
        <div className="reply-heading">
          <div>
            <h2 id="reply-heading">Client reply</h2>
            <p>Add the client's answers to update your brief and action plan.</p>
          </div>
          <span>{result.brief.replies.length} {result.brief.replies.length === 1 ? 'reply' : 'replies'} added</span>
        </div>
        <div className="textarea-frame reply-input">
          <textarea id="client-reply" aria-label="Client reply" aria-describedby="reply-count"
            rows={3} value={reply} disabled={busy} placeholder="Paste the client's answer here…"
            onChange={event => onChange(Array.from(event.target.value).slice(0, REQUEST_LIMIT).join(''))} />
          <div className="textarea-footer">
            <span id="reply-count" className={count === REQUEST_LIMIT ? 'at-limit' : ''}>
              {count.toLocaleString('en-US')} / 5,000 characters
            </span>
          </div>
        </div>
        {hasDrafts && <p className="form-note">Save or cancel your open edits before updating the brief.</p>}
        {error && <p className="error-message" role="alert">{error}</p>}
        <div className="reply-actions">
          <button type="submit" className="primary-button" disabled={busy || hasDrafts || !reply.trim()}>
            {busy ? 'Updating…' : error ? 'Retry update' : 'Update brief'} <span aria-hidden="true">→</span>
          </button>
          {busy && <span role="status" className="form-note">Updating your brief. This may take a moment.</span>}
        </div>
      </form>
      {summary && <div className="update-summary" role="status">
        <h3>What changed</h3>
        {summary.changes.length === 0 && summary.addedPointIds.length === 0
          ? <p>Reply added. No point values changed.</p>
          : <ul>
            {summary.changes.map(change => <li key={change.pointId}>
              <strong>{pointTitle(change.pointId)}</strong>
              <span>Before: {change.oldValue}</span>
              <span>After: {change.newValue}</span>
            </li>)}
            {summary.addedPointIds.map(id => <li key={id}><strong>{pointTitle(id)}</strong><span>New point added</span></li>)}
          </ul>}
      </div>}
    </section>
  );
}
