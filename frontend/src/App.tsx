import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, MouseEvent } from 'react';
import {
  analyzeRequest, briefText, pointValue, requestQuoteRange, REQUEST_LIMIT, SAMPLE_REQUEST,
} from './brief';
import type { AnalysisResult, Brief, Point, PointStatus } from './brief';
import { CopyButton, InlineEditor, ResultSections } from './ResultSections';
import type { PendingEdit } from './ResultSections';

type ResultsView = 'brief' | 'action-plan';
type Screen = 'request' | ResultsView;
type Drafts = Record<PendingEdit['kind'], PendingEdit | null>;

function screenFromLocation(): Screen {
  if (window.location.hash === '#brief') return 'brief';
  if (window.location.hash === '#action-plan') return 'action-plan';
  return 'request';
}

function screenUrl(screen: Screen): string {
  return window.location.pathname + window.location.search + (screen === 'request' ? '' : `#${screen}`);
}

const STATUS_GROUPS: { status: PointStatus; label: string; symbol: string; description: string }[] = [
  { status: 'confirmed', label: 'Confirmed', symbol: '✓', description: 'Supported by the request' },
  { status: 'unclear', label: 'Unclear', symbol: '?', description: 'Needs clarification' },
  { status: 'missing', label: 'Missing', symbol: '–', description: 'Details still needed' },
];

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
      <span>Brief<span className="brand-accent">Ready</span></span>
    </div>
  );
}

function PointRow({ point, selected, onSelect, edit, onEdit, onEditChange, onSave, onCancel }: {
  point: Point;
  selected: boolean;
  onSelect: () => void;
  edit: PendingEdit | null;
  onEdit: (edit: PendingEdit) => void;
  onEditChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const isEditing = edit?.kind === 'point' && edit.id === point.id;
  return (
    <div id={`point-${point.id}`} className={`point-entry${selected ? ' is-selected' : ''}`}>
    <button
      type="button"
      className="point-row"
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className="point-content">
        <span className="point-top">
          <span className="point-title">{point.title}</span>
          {point.isVagueTerm && <span className="vague-label">Vague term</span>}
          {point.editedByUser && <span className="edited-label">Edited by you</span>}
        </span>
        <span className="point-value">{pointValue(point)}</span>
        <span className="point-quote">
          {point.quote !== null ? <>{point.editedByUser && 'Original evidence: '}“{point.quote}”</> : 'No quote in the request'}
        </span>
      </span>
      {point.quoteSource === 'request' && point.quote !== null &&
        <span className="source-arrow" aria-hidden="true">↖</span>}
    </button>
    {!isEditing && <button type="button" className="text-button point-edit-button" disabled={!!edit}
      aria-label={`Edit ${point.title}`}
      onClick={() => onEdit({ kind: 'point', id: point.id, value: pointValue(point) })}>Edit</button>}
    {isEditing && <InlineEditor label={`Value for ${point.title}`} value={edit.value}
      onChange={onEditChange} onSave={onSave} onCancel={onCancel} />}
    </div>
  );
}

function Results({ result, view, onNavigate, checkedIds, onToggle, onBriefChange,
  drafts, onDraftChange, onBack }: {
  result: AnalysisResult;
  view: ResultsView;
  onNavigate: (view: ResultsView) => void;
  checkedIds: string[];
  onToggle: (id: string) => void;
  onBriefChange: (brief: Brief) => void;
  drafts: Drafts;
  onDraftChange: (kind: PendingEdit['kind'], edit: PendingEdit | null) => void;
  onBack: () => void;
}) {
  const { brief } = result;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const markRef = useRef<HTMLElement>(null);
  const sourceRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const savedPointId = useRef<string | null>(null);
  const selected = brief.points.find((point) => point.id === selectedId);
  const range = requestQuoteRange(brief.originalRequest, selected);
  const groups = [
    ...STATUS_GROUPS.map(group => ({
      ...group,
      points: brief.points.filter(point => !point.editedByUser && point.status === group.status),
    })),
    {
      status: 'edited', label: 'Edited by you', symbol: '✎', description: 'Your manual input',
      points: brief.points.filter(point => point.editedByUser),
    },
  ];

  function changeEdit(kind: PendingEdit['kind'], value: string) {
    const edit = drafts[kind];
    if (edit) onDraftChange(kind, { ...edit, value });
  }

  function saveEdit(kind: PendingEdit['kind']) {
    const edit = drafts[kind];
    if (!edit || !edit.value.trim()) return;
    const value = edit.value.trim();
    if (edit.kind === 'point') {
      const point = brief.points.find(point => point.id === edit.id);
      if (point && value !== pointValue(point)) {
        savedPointId.current = point.id;
        onBriefChange({
          ...brief,
          points: brief.points.map(item => item.id === edit.id ? { ...item, value, editedByUser: true } : item),
        });
      }
    } else {
      const question = brief.questions.find(question => question.id === edit.id);
      if (question && value !== question.text) {
        onBriefChange({
          ...brief,
          questions: brief.questions.map(item => item.id === edit.id ? { ...item, text: value } : item),
        });
      }
    }
    onDraftChange(kind, null);
  }

  function followTab(event: MouseEvent<HTMLAnchorElement>, target: ResultsView) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onNavigate(target);
  }

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (savedPointId.current) {
      document.getElementById(`point-${savedPointId.current}`)?.querySelector('button')?.focus();
      savedPointId.current = null;
    }
  }, [brief.points]);

  useEffect(() => {
    if (selectedId && window.matchMedia('(max-width: 760px)').matches) {
      (markRef.current ?? sourceRef.current)?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, [selectedId]);

  const sourceStatus = !selected
    ? 'Select a point to see its evidence.'
    : range
      ? `Showing evidence for ${selected.title}.`
      : `No quote in the original request for ${selected.title}.`;

  return (
    <>
    <nav className="results-navigation" aria-label="Results views">
      <div className="page-shell results-tabs">
        <a href="#brief" aria-current={view === 'brief' ? 'page' : undefined}
          onClick={event => followTab(event, 'brief')}>Brief</a>
        <a href="#action-plan" aria-current={view === 'action-plan' ? 'page' : undefined}
          onClick={event => followTab(event, 'action-plan')}>Action plan</a>
      </div>
    </nav>
    <main className="results page-shell">
      <button type="button" className="back-button" onClick={onBack}>← Back to request</button>
      <div className="results-heading">
        <div>
          <h1 ref={headingRef} tabIndex={-1}>{view === 'brief' ? 'Your brief, in focus.' : 'Your action plan.'}</h1>
          <p>{view === 'brief' ? 'Review each point and trace the details back to the client\'s words.'
            : 'Track deliverables, prepare questions and review contradictions.'}</p>
        </div>
        {view === 'brief' && <span className="total-points">{brief.points.length} points</span>}
      </div>

      {result.isSample && (
        <div className="sample-notice" role="status">
          <strong>Sample data</strong>
          <span>This preview uses the bakery example for every request.</span>
        </div>
      )}

      <div hidden={view !== 'brief'}>
      {brief.contradictions.length > 0 && (
        <a className="action-plan-link" href="#action-plan"
          onClick={event => followTab(event, 'action-plan')}>Action plan →</a>
      )}
      <div className="results-grid">
        <aside className="source-panel" ref={sourceRef} aria-labelledby="source-heading">
          <div className="source-header">
            <h2 id="source-heading">Original request</h2>
            <span>Client's words</span>
          </div>
          <div className="source-paper">
            <span className="quotation-mark" aria-hidden="true">“</span>
            <p className="original-text">
              {range ? <>{range.before}<mark ref={markRef}>{range.quote}</mark>{range.after}</>
                : brief.originalRequest}
            </p>
          </div>
          <p className="source-hint" aria-live="polite">
            <span aria-hidden="true">↳</span> {sourceStatus}
          </p>
        </aside>

        <section className="points-panel" aria-label="Brief points">
          <header className="brief-actions">
            <div>
              <h2>Editable brief</h2>
              <p>Select a point for evidence or edit its value.</p>
            </div>
            <CopyButton label="Copy brief" text={briefText(result)} />
          </header>
          {groups.filter(group => group.status !== 'edited' || group.points.length > 0).map((group) => {
            const { points } = group;
            return (
              <section className={`point-group ${group.status}`} key={group.status}
                aria-labelledby={`${group.status}-heading`}>
                <header className="group-header">
                  <span className="status-symbol" aria-hidden="true">{group.symbol}</span>
                  <div>
                    <h2 id={`${group.status}-heading`}>{group.label}</h2>
                    <p>{group.description}</p>
                  </div>
                  <span className="group-count">{points.length}</span>
                </header>
                {points.length === 0 ? <p className="empty-group">No points in this group.</p>
                  : points.map((point) => (
                    <PointRow key={point.id} point={point} selected={selectedId === point.id}
                      onSelect={() => setSelectedId(point.id)} edit={drafts.point}
                      onEdit={edit => onDraftChange('point', edit)}
                      onEditChange={value => changeEdit('point', value)}
                      onSave={() => saveEdit('point')} onCancel={() => onDraftChange('point', null)} />
                  ))}
              </section>
            );
          })}
        </section>
      </div>
      </div>
      <div hidden={view !== 'action-plan'}>
      <ResultSections result={result} checkedIds={checkedIds} onToggle={onToggle}
        edit={drafts.question} onEdit={edit => onDraftChange('question', edit)}
        onEditChange={value => changeEdit('question', value)}
        onSave={() => saveEdit('question')} onCancel={() => onDraftChange('question', null)}
        onRemoveQuestion={id => onBriefChange({ ...brief, questions: brief.questions.filter(q => q.id !== id) })} />
      </div>
    </main>
    </>
  );
}

export default function App() {
  const [request, setRequest] = useState('');
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [screen, setScreen] = useState<Screen>('request');
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<Drafts>({ point: null, question: null });
  const [hasEdits, setHasEdits] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const count = Array.from(request).length;

  useEffect(() => {
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    // A refreshed page starts at the request screen until a brief is analyzed.
    if (screenFromLocation() !== 'request') {
      window.history.replaceState(null, '', screenUrl('request'));
    }
    function handlePopState() {
      setScreen(screenFromLocation());
    }
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.history.scrollRestoration = previous;
    };
  }, []);

  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [screen]);

  function navigate(next: Screen) {
    if (next === screen) return;
    window.history.pushState(null, '', screenUrl(next));
    setScreen(next);
  }

  async function runAnalysis(text: string, useSample = false) {
    if ((hasEdits || drafts.point || drafts.question) &&
        !window.confirm('A new analysis will erase your current edits, checklist ticks, and question changes. Continue?')) return;
    if (useSample) setRequest(text);
    setBusy(true);
    setError('');
    try {
      setResult(await analyzeRequest(text));
      setCheckedIds([]);
      setDrafts({ point: null, question: null });
      setHasEdits(false);
      navigate('brief');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not analyze the request. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runAnalysis(request);
  }

  function updateBrief(brief: Brief) {
    setResult(current => current ? { ...current, brief } : current);
    setHasEdits(true);
  }

  function toggleChecklist(id: string) {
    setCheckedIds(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
    setHasEdits(true);
  }

  function changeDraft(kind: PendingEdit['kind'], edit: PendingEdit | null) {
    setDrafts(current => ({ ...current, [kind]: edit }));
  }

  return (
    <>
      <header className="site-header">
        <div className="page-shell header-inner">
          <Brand />
          <span className="header-note"><span className="preview-dot" /> Preview mode</span>
        </div>
      </header>

      {result && screen !== 'request' ? <Results result={result} view={screen} onNavigate={navigate}
        checkedIds={checkedIds} onToggle={toggleChecklist} onBriefChange={updateBrief}
        drafts={drafts} onDraftChange={changeDraft} onBack={() => navigate('request')} /> : (
        <main className="intake page-shell">
          <div className="intro">
            <div className="intro-rule" aria-hidden="true" />
            <h1>From client request<br className="wide-break" /> to <em>clear brief.</em></h1>
            <p>Paste your client's message to see what's confirmed, what needs clarification, and what's still missing.</p>
            <ul className="status-key" aria-label="Brief point statuses">
              {STATUS_GROUPS.map((group) => (
                <li key={group.status} className={group.status}>
                  <span className="key-symbol" aria-hidden="true">{group.symbol}</span>
                  {group.label}
                </li>
              ))}
            </ul>
          </div>

          <form className="request-form" onSubmit={handleSubmit}>
            <div className="form-heading">
              <label htmlFor="request">Client request</label>
            </div>
            <div className="textarea-frame">
              <textarea id="request" value={request}
                placeholder="Paste the client's project request here…"
                aria-describedby="request-count sample-info"
                onChange={(event) => setRequest(Array.from(event.target.value).slice(0, REQUEST_LIMIT).join(''))}
                rows={8} />
              <div className="textarea-footer">
                <span id="request-count" className={count === REQUEST_LIMIT ? 'at-limit' : ''}>
                  {count.toLocaleString('en-US')} / 5,000 characters
                </span>
              </div>
            </div>
            {error && <p className="error-message" role="alert">{error}</p>}
            <div className="form-actions">
              <button className="primary-button" type="submit" disabled={!request.trim() || busy}>
                {busy ? 'Analyzing…' : 'Analyze'} <span aria-hidden="true">→</span>
              </button>
              <button type="button" className="sample-button" disabled={busy}
                onClick={() => { void runAnalysis(SAMPLE_REQUEST, true); }}>
                Try a sample <span aria-hidden="true">↗</span>
              </button>
            </div>
            {result && <button type="button" className="back-button resume-button"
              onClick={() => navigate('brief')}>Return to current brief →</button>}
            <p className="preview-info" id="sample-info">Preview mode uses sample data for every analysis.</p>
          </form>
        </main>
      )}
    </>
  );
}
