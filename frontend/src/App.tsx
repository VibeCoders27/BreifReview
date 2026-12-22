import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, MouseEvent, ReactNode } from 'react';
import {
  briefText, pointValue, quoteRange, REQUEST_LIMIT,
} from './brief';
import type { AnalysisResult, Brief, Point, PointStatus } from './brief';
import { analyzeRequest, updateRequest } from './api';
import { emptyActionState, reconcileActionPlan, rememberQuestion } from './actionState';
import type { ActionState } from './actionState';
import { CopyButton, InlineEditor, ReplyForm, ResultSections } from './ResultSections';
import type { PendingEdit, UpdateSummary } from './ResultSections';

import { observeAccount, sampleMode, signOut } from './auth';
import type { Account } from './auth';
import { ApiError } from './http';
import { projectApi, snapshot } from './projects';
import type { OpenProject, Project, Snapshot, Version } from './projects';
import { AuthForm } from './AuthForm';
import { EditProfile } from './ProfileForm';
import { Projects, History, friendly, dateLabel } from './ProjectScreens';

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
  { status: 'confirmed', label: 'Confirmed', symbol: '✓', description: "Supported by the client's words" },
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

function PointRow({ point, selected, onSelect, edit, busy, onEdit, onEditChange, onSave, onCancel }: {
  point: Point;
  selected: boolean;
  onSelect: () => void;
  edit: PendingEdit | null;
  busy: boolean;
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
          {point.quote !== null ? <>{point.editedByUser && 'Original evidence: '}
            {point.quoteSource === 'reply' && point.replyIndex !== null && `Reply ${point.replyIndex + 1}: `}“{point.quote}”</>
            : 'No client quote'}
        </span>
      </span>
      {point.quoteSource !== null && point.quote !== null &&
        <span className="source-arrow" aria-hidden="true">↖</span>}
    </button>
    {!isEditing && <button type="button" className="text-button point-edit-button" disabled={!!edit || busy}
      aria-label={`Edit ${point.title}`}
      onClick={() => onEdit({ kind: 'point', id: point.id, value: pointValue(point) })}>Edit</button>}
    {isEditing && <InlineEditor label={`Value for ${point.title}`} value={edit.value}
      onChange={onEditChange} onSave={onSave} onCancel={onCancel} />}
    </div>
  );
}

function Results({ result, view, onNavigate, actionState, busy, replyPanel, onToggle, onBriefChange,
  onQuestionChange, drafts, onDraftChange, onBack, readOnly = false }: {
  readOnly?: boolean;
  result: AnalysisResult;
  view: ResultsView;
  onNavigate: (view: ResultsView) => void;
  actionState: ActionState;
  busy: boolean;
  replyPanel: ReactNode;
  onToggle: (id: string) => void;
  onBriefChange: (brief: Brief) => void;
  onQuestionChange: (id: string, text: string | null) => void;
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
  const range = quoteRange(brief, selected);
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
    if (busy || !edit || !edit.value.trim()) return;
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
        onQuestionChange(question.id, value);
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

  function scrollToEvidence() {
    if (window.matchMedia('(max-width: 760px)').matches) {
      (markRef.current ?? sourceRef.current)?.scrollIntoView({ block: 'center', behavior: 'instant' });
    } else {
      markRef.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
  }

  useEffect(() => {
    if (selectedId) scrollToEvidence();
  }, [selectedId]);

  function selectPoint(id: string) {
    if (id === selectedId) scrollToEvidence();
    else setSelectedId(id);
  }

  function evidenceText(text: string, replyIndex: number | null) {
    return range && range.replyIndex === replyIndex
      ? <>{range.before}<mark ref={markRef}>{range.quote}</mark>{range.after}</>
      : text;
  }

  const sourceStatus = !selected
    ? 'Select a point to see its evidence.'
    : range
      ? `Showing evidence for ${selected.title} in ${range.replyIndex === null ? 'the original request' : `client reply ${range.replyIndex + 1}`}.`
      : `No client quote for ${selected.title}.`;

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
      <button type="button" className="back-button" onClick={onBack}>{readOnly ? '← Back to history' : '← Back to request'}</button>
      <div className="results-heading">
        <div>
          <h1 ref={headingRef} tabIndex={-1}>{view === 'brief' ? 'Your brief, in focus.' : 'Your action plan.'}</h1>
          <p>{view === 'brief' ? 'Review each point and trace the details back to the client\'s words.'
            : 'Track deliverables, prepare questions and review contradictions.'}</p>
        </div>
        {view === 'brief' && <span className="total-points">{brief.points.length} points</span>}
      </div>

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
              {evidenceText(brief.originalRequest, null)}
            </p>
          </div>
          {brief.replies.map((reply, index) => (
            <div className="reply-source" key={index}>
              <h3>Client reply {index + 1}</h3>
              <div className="source-paper">
                <p className="original-text">{evidenceText(reply, index)}</p>
              </div>
            </div>
          ))}
          <p className="source-hint" aria-live="polite">
            <span aria-hidden="true">↳</span> {sourceStatus}
          </p>
        </aside>

        <section className="points-panel" aria-label="Brief points">
          <header className="brief-actions">
            <div>
              <h2>{readOnly ? 'Saved brief' : 'Editable brief'}</h2>
              <p>{readOnly ? 'Select a point to see its evidence.' : 'Select a point for evidence or edit its value.'}</p>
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
                    <PointRow key={point.id} point={point} selected={selectedId === point.id} busy={busy}
                      onSelect={() => selectPoint(point.id)} edit={drafts.point}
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
      <ResultSections result={result} actionState={actionState} busy={busy} onToggle={onToggle}
        edit={drafts.question} onEdit={edit => onDraftChange('question', edit)}
        onEditChange={value => changeEdit('question', value)}
        onSave={() => saveEdit('question')} onCancel={() => onDraftChange('question', null)}
        onRemoveQuestion={id => onQuestionChange(id, null)} />
      </div>
      {replyPanel}
    </main>
    </>
  );
}

export default function App() {
  const [user, setUser] = useState<Account | null>(null);
  const [generation, setGeneration] = useState(0);
  const previous = useRef<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => observeAccount(account => {
    if (previous.current && previous.current !== account?.id) setGeneration(n => n + 1);
    previous.current = account?.id ?? null;
    setUser(account); setReady(true);
  }), []);
  return ready ? <Workspace key={generation} user={user} /> : <p className="page-shell">Opening BriefReady…</p>;
}

function Workspace({ user }: { user: Account | null }) {
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [panel, setPanel] = useState<'auth' | 'projects' | 'history' | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [expired, setExpired] = useState(false);
  const [project, setProject] = useState<Project | null>(null);
  const [preview, setPreview] = useState<Version | null>(null);
  const [baseline, setBaseline] = useState('');
  const [conflict, setConflict] = useState<{ newest: OpenProject; data: Snapshot } | null>(null);
  const [task, setTask] = useState('');
  const [failure, setFailure] = useState('');
  const retry = useRef<(() => void) | null>(null);
  const alive = useRef(false);
  const taskLock = useRef(false);
  useEffect(() => {
    alive.current = true;
    function reauth() { setExpired(true); setPanel('auth'); }
    window.addEventListener('briefready:reauth', reauth);
    return () => { alive.current = false; window.removeEventListener('briefready:reauth', reauth); };
  }, []);

  const [request, setRequest] = useState('');
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [screen, setScreen] = useState<Screen>('request');
  const [actionState, setActionState] = useState<ActionState>(emptyActionState);
  const [drafts, setDrafts] = useState<Drafts>({ point: null, question: null });
  const [hasEdits, setHasEdits] = useState(false);
  const [operation, setOperation] = useState<'analyze' | 'update' | null>(null);
  const operationRef = useRef(false);
  const busy = operation !== null || !!task;
  const [error, setError] = useState('');
  const [reply, setReply] = useState('');
  const [replyError, setReplyError] = useState('');
  const [summary, setSummary] = useState<UpdateSummary | null>(null);
  const dirty = !!result && JSON.stringify(snapshot(result.brief, actionState)) !== baseline;
  const outstanding = dirty || !!drafts.point || !!drafts.question || !!reply.trim() ||
    (!!request.trim() && request !== result?.brief.originalRequest);
  useEffect(() => {
    if (!outstanding) return;
    function warn(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = ''; }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [outstanding]);
  function mayLeave() {
    return !outstanding || window.confirm('Leave this workspace and discard your unsaved changes?');
  }
  function load(opened: OpenProject, initialRequest = '') {
    const v = opened.currentBrief;
    setResult(v ? { brief: v.brief } : null);
    setRequest(initialRequest || v?.brief.originalRequest || ''); setActionState(v?.actionState ?? emptyActionState);
    setDrafts({ point: null, question: null }); setReply(''); setSummary(null);
    setError(''); setReplyError(''); setHasEdits(false); setConflict(null); setPreview(null);
    setProject(opened.project); setBaseline(v ? JSON.stringify(snapshot(v.brief, v.actionState)) : '');
    setPanel(null); navigate(v ? 'brief' : 'request');
  }
  async function work(label: string, run: () => Promise<void>) {
    if (!alive.current || taskLock.current) return;
    taskLock.current = true; setTask(label); setFailure(''); retry.current = null;
    try { await run(); }
    catch (err) {
      if (alive.current) {
        setFailure(friendly(err));
        retry.current = () => void work(label, run);
      }
    } finally { taskLock.current = false; if (alive.current) setTask(''); }
  }
  async function persist(target: Project, data: Snapshot, replace = false) {
    const api = await projectApi();
    try {
      const saved = await api.save(target.id, target.currentVersionId, data);
      if (!alive.current) return;
      if (replace) load(saved);
      else {
        setProject(saved.project); setBaseline(JSON.stringify(data));
        setPanel(null); setConflict(null); setHasEdits(false);
      }
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 409) throw err;
      const newest = await api.open(target.id);
      if (alive.current) { setConflict({ newest, data }); setPanel(null); }
    }
  }
  function save() {
    if (!result) return;
    if (!user) { setPanel('auth'); return; }
    if (!project) return;
    void work('Saving…', () => persist(project, snapshot(result.brief, actionState)));
  }
  function choose(p: Project) {
    void work('Opening project…', async () => {
      const opened = await (await projectApi()).open(p.id);
      if (alive.current) load(opened, request);
    });
  }
  function projectsHome() {
    if (project && !mayLeave()) return;
    if (project) {
      setProject(null); setResult(null); setRequest(''); setPreview(null); setReply('');
      setDrafts({ point: null, question: null }); setActionState(emptyActionState);
      setSummary(null); setBaseline(''); setConflict(null); setHasEdits(false);
    }
    clearFailedTask(); setPanel('projects'); navigate('request');
  }
  function openVersion(id: string) {
    if (!project) return;
    void work('Opening version…', async () => {
      const { version } = await (await projectApi()).version(project.id, id);
      if (alive.current) { setPreview(version); setPanel(null); navigate('brief'); }
    });
  }
  function restore() {
    if (!preview || !project || !mayLeave()) return;
    void work('Saving…', async () => {
      const newest = await (await projectApi()).open(project.id);
      if (alive.current) await persist(newest.project, snapshot(preview.brief, preview.actionState), true);
    });
  }
  function clearFailedTask() { setFailure(''); retry.current = null; }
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
  }, [screen, panel, project?.id]);

  function navigate(next: Screen) {
    if (next !== screenFromLocation()) window.history.pushState(null, '', screenUrl(next));
    setScreen(next);
  }

  async function runAnalysis(text: string) {
    if (operationRef.current || taskLock.current) return;
    if (!user) { setNeedsLogin(true); setPanel('auth'); return; }
    if (!project) { setPanel('projects'); return; }
    if ((hasEdits || (user && dirty) || drafts.point || drafts.question || reply.trim()) &&
        !window.confirm('A new analysis will erase the current brief, edits, checklist ticks, question changes, and any unsent reply. Continue?')) return;
    operationRef.current = true;
    clearFailedTask();
    setOperation('analyze');
    setError('');
    try {
      const analyzed = await analyzeRequest(text);
      if (!alive.current) return;
      setResult(analyzed);
      setActionState(emptyActionState);
      setDrafts({ point: null, question: null });
      setReply('');
      setReplyError('');
      setSummary(null);
      setHasEdits(false);
      navigate('brief');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not analyze the request. Try again.');
    } finally {
      operationRef.current = false;
      setOperation(null);
    }
  }

  async function runUpdate() {
    if (!user || !project || !result || operationRef.current || taskLock.current || drafts.point || drafts.question || !reply.trim()) return;
    operationRef.current = true;
    clearFailedTask();
    setOperation('update');
    setReplyError('');
    try {
      const updated = await updateRequest(result.brief, reply);
      if (!alive.current) return;
      const reconciled = reconcileActionPlan(result.brief, updated.brief, actionState);
      setResult({ brief: reconciled.brief });
      setActionState(reconciled.state);
      setSummary({
        changes: updated.changes,
        addedPointIds: updated.brief.points.filter(point => !result.brief.points.some(old => old.id === point.id))
          .map(point => point.id),
      });
      setReply('');
      setHasEdits(true);
      await work('Saving…', () => persist(project, snapshot(reconciled.brief, reconciled.state)));
    } catch (err) {
      setReplyError(err instanceof Error ? err.message : 'Could not update the brief. Try again.');
    } finally {
      operationRef.current = false;
      setOperation(null);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runAnalysis(request);
  }

  function updateBrief(brief: Brief) {
    if (operationRef.current) return;
    clearFailedTask();
    setResult(current => current ? { ...current, brief } : current);
    setHasEdits(true);
  }

  function toggleChecklist(id: string) {
    if (operationRef.current) return;
    clearFailedTask();
    setActionState(current => ({
      ...current,
      checkedIds: current.checkedIds.includes(id) ? current.checkedIds.filter(item => item !== id) : [...current.checkedIds, id],
    }));
    setHasEdits(true);
  }

  function changeQuestion(id: string, text: string | null) {
    if (!result || operationRef.current) return;
    const question = result.brief.questions.find(item => item.id === id);
    if (!question) return;
    setActionState(current => rememberQuestion(current, question, text));
    updateBrief({
      ...result.brief,
      questions: text === null ? result.brief.questions.filter(item => item.id !== id)
        : result.brief.questions.map(item => item.id === id ? { ...item, text } : item),
    });
  }

  function changeDraft(kind: PendingEdit['kind'], edit: PendingEdit | null) {
    if (operationRef.current) return;
    clearFailedTask();
    setDrafts(current => ({ ...current, [kind]: edit }));
  }

  return (
    <>
      <header className="site-header">
        <div className="page-shell header-inner">
          <Brand />
          {user ? <div className="account-actions">
            <button type="button" className="account-action profile-link" disabled={busy || expired}
              aria-label={`Edit profile for ${user.name || 'your account'}`}
              aria-haspopup="dialog" onClick={() => { setProfileSaved(false); setEditingProfile(true); }}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.75" />
                <path d="M4 21v-1a8 8 0 0 1 16 0v1" /></svg>
              <span className="account-name">{user.name || 'Your account'}</span>
              <span className="account-tip" aria-hidden="true">Edit profile</span>
            </button>
            <button type="button" className="account-action" disabled={busy} onClick={projectsHome}>Projects</button>
            <button type="button" className="account-action power-action" aria-label="Sign out" disabled={busy}
              onClick={() => { if (mayLeave()) void work('Signing out…', signOut); }}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v10m-5.2-8a9 9 0 1 0 10.4 0" /></svg>
              <span className="account-tip" aria-hidden="true">Sign out</span>
            </button>
          </div> : <button className="small-button" disabled={busy} onClick={() => setPanel('auth')}>Sign in</button>}
        </div>
      </header>
      {editingProfile && user && <EditProfile account={user} onClose={saved => { setEditingProfile(false); setProfileSaved(saved); }} />}
      <div role="status" className="page-shell profile-notice">{profileSaved && 'Profile saved.'}</div>

      {sampleMode && <p className="mode-note">Development sample mode · Accounts and projects reset on refresh.</p>}
      {failure && <div role="alert" className="page-shell workspace-tools">{failure}
        <button disabled={busy} className="text-button" onClick={() => retry.current?.()}>Retry</button></div>}
      {task && <p role="status" className="page-shell workspace-note">{task}</p>}
      {panel === 'auth' ? <AuthForm needsLogin={needsLogin} expired={expired} allowAccount={email => !user || email.toLowerCase() === user.email?.toLowerCase() || mayLeave()} onClose={() => { setExpired(false); setNeedsLogin(false); setPanel(null); }} />
       : user && (!project || panel === 'projects') ? <Projects busy={busy} pendingRequest={request} choose={choose} />
       : panel === 'history' && project ? <History project={project} busy={busy} open={openVersion} close={() => { setPreview(null); setPanel(null); }} />
       : <>
      {user && <div className="page-shell workspace-tools">
        <strong>{project?.name ?? 'Workspace'}</strong>
        {preview ? <><span>Version {preview.versionNumber} · {dateLabel(preview.createdAt)} · Read-only</span>
          <button className="small-button" disabled={busy || !!conflict} onClick={restore}>Restore this version</button>
          <button className="text-button" disabled={busy} onClick={() => { setPreview(null); setConflict(null); navigate(result ? 'brief' : 'request'); }}>Return to current work</button></>
        : <>{result && <><span role="status">{task === 'Saving…' ? task : dirty || drafts.point || drafts.question ? 'Unsaved changes' : 'Saved'}</span>
          <button className="small-button save-button" disabled={busy || !dirty || !!conflict || !!drafts.point || !!drafts.question} onClick={save}>Save brief</button></>}
          {project && <button className="text-button" disabled={busy} onClick={() => setPanel('history')}>Version history</button>}</>}
      </div>}
      {conflict && <section className="page-shell conflict" role="alert"><h2>A newer version was saved</h2>
        <p>Your work is still here. Open the latest save, or keep your changes as the next version.</p>
        <button disabled={busy} className="small-button" onClick={() => { if (mayLeave()) load(conflict.newest); }}>Use latest save</button>{' '}
        <button disabled={busy} className="small-button" onClick={() => void work('Saving…', () =>
          persist(conflict.newest.project, conflict.data, !!preview))}>Save my version</button>
      </section>}
      {(preview || result) && (screen !== 'request' || preview) ? <Results result={preview ? { brief: preview.brief } : result!}
        readOnly={!!preview} view={screen === 'action-plan' ? screen : 'brief'} onNavigate={navigate}
        actionState={preview?.actionState ?? actionState} busy={busy || !!preview || !!conflict} onToggle={toggleChecklist} onBriefChange={updateBrief}
        onQuestionChange={changeQuestion}
        replyPanel={preview || conflict ? null : <ReplyForm result={result!} reply={reply} onChange={value => { setReply(value); setReplyError(''); }}
          onSubmit={() => void runUpdate()} busy={busy} hasDrafts={!!(drafts.point || drafts.question)}
          error={replyError} summary={summary} />}
        drafts={preview ? { point: null, question: null } : drafts} onDraftChange={changeDraft} onBack={() => preview ? setPanel('history') : navigate('request')} /> : (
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
                aria-describedby="request-count" disabled={busy}
                onChange={(event) => { setRequest(Array.from(event.target.value).slice(0, REQUEST_LIMIT).join('')); setError(''); }}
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
                {operation === 'analyze' ? 'Analyzing…' : error ? 'Retry analysis' : 'Analyze'} <span aria-hidden="true">→</span>
              </button>
            </div>
            {result && <button type="button" className="back-button resume-button"
              onClick={() => navigate('brief')}>Return to current brief →</button>}
            {operation === 'analyze' && <p className="form-note" role="status">Analyzing your request. This may take a moment.</p>}
          </form>
        </main>
      )}</>}
    </>
  );
}
