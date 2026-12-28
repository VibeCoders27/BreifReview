import { useLanguage } from './language';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, MouseEvent, ReactNode } from 'react';
import {
  analysisInput, briefText, displayPointValue, evidenceDocuments, pointValue, quoteDocument, quoteRange,
  requestDraft, REQUEST_LIMIT, sameSources, SAMPLE_UPLOAD_ID, SOURCE_LIMIT,
} from './brief';
import type { AnalysisResult, Brief, Point, PointStatus, QuoteReference, Source } from './brief';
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
import { SourceIntake } from './SourceIntake';
import { LanguageMenu } from './LanguageMenu';
import { useConfirmation } from './Confirmation';
import { errorNotice, isLanguage, translator } from './i18n';
import type { MessageKey, Notice } from './i18n';
import { calculateReadiness } from './readiness/calculate';
import { EmptyReadiness, ReadinessDashboard, ReadinessSummary } from './readiness/Readiness';
import type { ReadinessTarget } from './readiness/Readiness';

type ResultsView = 'brief' | 'action-plan' | 'readiness';
type Screen = 'request' | ResultsView;
type Drafts = Record<PendingEdit['kind'], PendingEdit | null>;
type IntakeDraft = { request: string; sources: Source[]; paste: string };

function screenFromLocation(): Screen {
  if (window.location.hash === '#brief') return 'brief';
  if (window.location.hash === '#action-plan') return 'action-plan';
  if (window.location.hash === '#readiness') return 'readiness';
  return 'request';
}

function screenUrl(screen: Screen): string {
  return window.location.pathname + window.location.search + (screen === 'request' ? '' : `#${screen}`);
}

const STATUS_GROUPS: { status: PointStatus; label: MessageKey; symbol: string; description: MessageKey }[] = [
  { status: 'confirmed', label: 'Confirmed', symbol: '✓', description: "Supported by the client's words" },
  { status: 'unclear', label: 'Unclear', symbol: '?', description: 'Needs clarification' },
  { status: 'missing', label: 'Missing', symbol: '–', description: 'Details still needed' },
];

function Brand() {
  return (
    <img className="brand" src={import.meta.env.BASE_URL + 'briefready-logo.png'} alt="BriefReady"
      width={2092} height={752} />
  );
}

function PointRow({ point, sourceName, selected, onSelect, edit, busy, onEdit, onEditChange, onSave, onCancel }: {
  point: Point;
  sourceName?: string;
  selected: boolean;
  onSelect: () => void;
  edit: PendingEdit | null;
  busy: boolean;
  onEdit: (edit: PendingEdit) => void;
  onEditChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const { t } = useLanguage();
  const isEditing = edit?.kind === 'point' && edit.id === point.id;
  const resolved = point.editedByUser || point.status === 'confirmed';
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
          {point.isVagueTerm && <span className="vague-label">{t("Vague term")}</span>}
          {point.editedByUser && <span className="edited-label">{t("Edited by you")}</span>}
        </span>
        <span className="point-value">{displayPointValue(point, t)}</span>
        <span className="point-quote">
          {point.quote !== null ? <>{point.editedByUser && `${t('Original evidence')}: `}
            {sourceName && `${sourceName}: `}“{point.quote}”</>
            : t('No client quote')}
        </span>
      </span>
      {point.quoteSource !== null && point.quote !== null &&
        <span className="source-arrow" aria-hidden="true">↖</span>}
    </button>
    {!isEditing && <button type="button" className="text-button point-edit-button" disabled={!!edit || busy}
      aria-label={t('Edit {title}', { title: point.title })}
      onClick={() => onEdit({ kind: 'point', id: point.id, value: resolved ? point.value : '' })}>{t("Edit")}</button>}
    {isEditing && <InlineEditor label={t('Value for {title}', { title: point.title })} value={edit.value}
      placeholder={resolved ? undefined : t('To be confirmed')}
      onChange={onEditChange} onSave={onSave} onCancel={onCancel} />}
    </div>
  );
}

function Results({ result, view, onNavigate, actionState, busy, replyPanel, onToggle, onBriefChange,
  onQuestionChange, drafts, onDraftChange, onBack, readinessDelta, readOnly = false }: {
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
  readinessDelta?: number;
}) {
  const { t, language } = useLanguage();
  const { brief } = result;
  const [selection, setSelection] = useState<{ pointId: string; focus?: boolean } | (QuoteReference & { quote: string }) | null>(null);
  const [actionTarget, setActionTarget] = useState<ReadinessTarget | null>(null);
  const [activeDocument, setActiveDocument] = useState('request');
  const markRef = useRef<HTMLElement>(null);
  const sourceRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const savedPointId = useRef<string | null>(null);
  const selectedId = selection && 'pointId' in selection ? selection.pointId : null;
  const selected = brief.points.find((point) => point.id === selectedId);
  const selectedQuote = selection && 'quote' in selection ? selection : undefined;
  const range = quoteRange(brief, selectedQuote ?? selected, t);
  const hasSources = !!brief.sources?.length;
  const briefLanguage = brief.outputLanguage ?? 'en';
  const readinessLanguage = isLanguage(briefLanguage) ? briefLanguage : 'en';
  const readinessT = translator(readinessLanguage);
  const readiness = useMemo(() => calculateReadiness(brief, actionState), [brief, actionState]);
  const names = { en: 'English', hi: 'Hindi', mr: 'Marathi' } as const;
  const documents = evidenceDocuments(brief, t);
  const displayed = documents.find(document => document.key === (range?.key ?? activeDocument)) ?? documents[0];
  const groups = [
    ...STATUS_GROUPS.map(group => ({
      ...group,
      points: brief.points.filter(point => !point.editedByUser && point.status === group.status),
    })),
    {
      status: 'edited', label: 'Edited by you' as const, symbol: '✎', description: 'Your manual input' as const,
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
    if (view === 'readiness') headingRef.current?.focus({ preventScroll: true });
    if (view !== 'action-plan' || !actionTarget) return;
    const target = document.getElementById(actionTarget.kind === 'questions' ? 'questions' : `${actionTarget.kind}-${actionTarget.id}`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'center', behavior: 'instant' });
    setActionTarget(null);
  }, [actionTarget, view]);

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
    if (!selection || view !== 'brief') return;
    if (selectedQuote) (markRef.current ?? sourceRef.current)?.focus({ preventScroll: true });
    if ('pointId' in selection && selection.focus) {
      const target = markRef.current ?? document.getElementById(`point-${selection.pointId}`)?.querySelector('button');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'center', behavior: 'instant' });
      return;
    }
    scrollToEvidence();
  }, [selection]);

  function selectPoint(id: string) {
    if (id === selectedId) scrollToEvidence();
    else setSelection({ pointId: id });
  }

  function selectQuote(quote: string, reference: QuoteReference) {
    setSelection({ ...reference, quote });
    onNavigate('brief');
  }

  function selectDocument(key: string) {
    setSelection(null);
    setActiveDocument(key);
  }

  function openReadinessTarget(target: ReadinessTarget) {
    if (target.kind === 'point') {
      setSelection({ pointId: target.id, focus: true });
      onNavigate('brief');
    } else {
      setActionTarget(target);
      onNavigate('action-plan');
    }
  }

  function evidenceText(text: string, key: string) {
    return range && range.key === key
      ? <>{range.before}<mark ref={markRef}
        tabIndex={selectedQuote || (selection && 'pointId' in selection && selection.focus) ? -1 : undefined}>{range.quote}</mark>{range.after}</>
      : text;
  }

  const sourceStatus = selected && range
    ? t('Showing evidence for “{title}” in {source}.', { title: selected.title, source: range.name })
    : selected ? t('No client quote for “{title}”.', { title: selected.title })
      : selectedQuote && range ? t('Showing the conflicting quote in {source}.', { source: range.name })
        : t('Select a point to see its evidence.');

  return (
    <>
    <nav className="results-navigation" aria-label={t("Results views")}>
      <div className="page-shell results-tabs">
        <a href="#brief" aria-current={view === 'brief' ? 'page' : undefined}
          onClick={event => followTab(event, 'brief')}>{t("Brief")}</a>
        <a href="#action-plan" aria-current={view === 'action-plan' ? 'page' : undefined}
          onClick={event => followTab(event, 'action-plan')}>{t("Action plan")}</a>
        <a href="#readiness" lang={readinessLanguage} aria-current={view === 'readiness' ? 'page' : undefined}
          onClick={event => followTab(event, 'readiness')}>{readinessT('Readiness')}</a>
      </div>
    </nav>
    <main className="results page-shell">
      <button type="button" className="back-button" onClick={onBack}>← {t(readOnly ? 'Back to history' : 'Back to request')}</button>
      <div className="results-heading">
        <div>
          <h1 ref={headingRef} tabIndex={-1} lang={view === 'readiness' ? readinessLanguage : undefined}>
            {view === 'readiness' ? readinessT('Project readiness') : t(view === 'brief' ? 'Your brief, in focus.' : 'Your action plan.')}
          </h1>
          <p lang={view === 'readiness' ? readinessLanguage : undefined}>{view === 'readiness'
            ? readinessT('See what is confirmed, what could block work, and what to ask next.')
            : t(view === 'brief' ? "Review each point and trace the details back to the client's words."
              : 'Track deliverables, prepare questions and review contradictions.')}</p>
        </div>
        {view === 'brief' && <span className="total-points">{t(brief.points.length === 1 ? '{count} point' : '{count} points', { count: brief.points.length })}</span>}
      </div>
      {sampleMode && brief.sources?.some(source => source.id === SAMPLE_UPLOAD_ID) &&
        <p className="sample-brief-note">{t('Sample data · This brief uses a sample file.')}</p>}
      {language !== briefLanguage && <p className="sample-brief-note" role="status">{isLanguage(briefLanguage)
        ? t('This brief stays in its original language ({language}).', { language: t(names[briefLanguage]) })
        : t('This brief stays in its original language.')}</p>}

      <div hidden={view !== 'brief'}>
      <ReadinessSummary data={readiness} language={readinessLanguage} onClick={event => followTab(event, 'readiness')} />
      {brief.contradictions.length > 0 && (
        <a className="action-plan-link" href="#action-plan"
          onClick={event => followTab(event, 'action-plan')}>{t('Action plan')} →</a>
      )}
      <div className="results-grid">
        <aside className="source-panel" ref={sourceRef} aria-labelledby="source-heading" tabIndex={hasSources ? -1 : undefined}>
          <div className="source-header">
            <h2 id="source-heading">{t(hasSources ? 'Evidence sources' : 'Original request')}</h2>
            <span>{t("Client's words")}</span>
          </div>
          {hasSources && <div className="evidence-switcher" role="group" aria-label={t("Select evidence source")}>
            {documents.map(document => <button type="button" className="small-button" key={document.key}
              aria-pressed={displayed.key === document.key} aria-controls="evidence-paper"
              onClick={() => selectDocument(document.key)}>{document.name}</button>)}
          </div>}
          <div className="source-paper" id={hasSources ? 'evidence-paper' : undefined}>
            {hasSources && <h3 className="evidence-name">{displayed.name}</h3>}
            <span className="quotation-mark" aria-hidden="true">“</span>
            <p className="original-text" dir={hasSources ? 'auto' : undefined}>
              {hasSources ? evidenceText(displayed.text, displayed.key) : evidenceText(brief.originalRequest, 'request')}
            </p>
          </div>
          {!hasSources && brief.replies.map((reply, index) => (
            <div className="reply-source" key={index}>
              <h3>{t('Client reply {number}', { number: index + 1 })}</h3>
              <div className="source-paper">
                <p className="original-text">{evidenceText(reply, `reply:${index}`)}</p>
              </div>
            </div>
          ))}
          <p className="source-hint" aria-live="polite">
            <span aria-hidden="true">↳</span> {sourceStatus}
          </p>
        </aside>

        <section className="points-panel" aria-label={t("Brief points")}>
          <header className="brief-actions">
            <div>
              <h2>{t(readOnly ? 'Saved brief' : 'Editable brief')}</h2>
              <p>{t(readOnly ? 'Select a point to see its evidence.' : 'Select a point for evidence or edit its value.')}</p>
            </div>
            <CopyButton label={t("Copy brief")} text={briefText(result)} />
          </header>
          {groups.filter(group => group.status !== 'edited' || group.points.length > 0).map((group) => {
            const { points } = group;
            return (
              <section className={`point-group ${group.status}`} key={group.status}
                aria-labelledby={`${group.status}-heading`}>
                <header className="group-header">
                  <span className="status-symbol" aria-hidden="true">{group.symbol}</span>
                  <div>
                    <h2 id={`${group.status}-heading`}>{t(group.label)}</h2>
                    <p>{t(group.description)}</p>
                  </div>
                  <span className="group-count">{points.length}</span>
                </header>
                {points.length === 0 ? <p className="empty-group">{t("No points in this group.")}</p>
                  : points.map((point) => (
                    <PointRow key={point.id} point={point} selected={selectedId === point.id} busy={busy}
                      sourceName={hasSources || point.quoteSource === 'reply' ? quoteDocument(brief, point, t)?.name : undefined}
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
        onRemoveQuestion={id => onQuestionChange(id, null)} onSelectQuote={selectQuote} />
      </div>
      {view === 'readiness' ? <ReadinessDashboard brief={brief} data={readiness} language={readinessLanguage}
        delta={readinessDelta} onOpen={openReadinessTarget} /> : replyPanel}
    </main>
    </>
  );
}

export default function App() {
  const { t } = useLanguage();
  const [user, setUser] = useState<Account | null>(null);
  const [generation, setGeneration] = useState(0);
  const previous = useRef<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => observeAccount(account => {
    if (previous.current && previous.current !== account?.id) setGeneration(n => n + 1);
    previous.current = account?.id ?? null;
    setUser(account); setReady(true);
  }), []);
  return ready ? <Workspace key={generation} user={user} /> : <p className="page-shell">{t("Opening BriefReady…")}</p>;
}

function Workspace({ user }: { user: Account | null }) {
  const { t, language } = useLanguage();
  const languageRef = useRef(language);
  useLayoutEffect(() => { languageRef.current = language; }, [language]);
  const { confirm, dialog } = useConfirmation();
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [panel, setPanel] = useState<'auth' | 'projects' | 'history' | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [expired, setExpired] = useState(false);
  const [project, setProject] = useState<Project | null>(null);
  const [preview, setPreview] = useState<Version | null>(null);
  const [baseline, setBaseline] = useState('');
  const [conflict, setConflict] = useState<{ newest: OpenProject; data: Snapshot } | null>(null);
  const [task, setTask] = useState<MessageKey | ''>('');
  const [failure, setFailure] = useState<Notice | ''>('');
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
  const [sources, setSources] = useState<Source[]>([]);
  const [paste, setPaste] = useState('');
  const [sourceErrors, setSourceErrors] = useState<{ name?: string; notice: Notice }[]>([]);
  const [reading, setReading] = useState(false);
  const readingRef = useRef(false);
  const nextSourceId = useRef(1);
  const [intakeBaseline, setIntakeBaseline] = useState<Pick<IntakeDraft, 'request' | 'sources'>>({ request: '', sources: [] });
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [screen, setScreen] = useState<Screen>(() => screenFromLocation() === 'readiness' ? 'readiness' : 'request');
  const [actionState, setActionState] = useState<ActionState>(emptyActionState);
  const [drafts, setDrafts] = useState<Drafts>({ point: null, question: null });
  const [hasEdits, setHasEdits] = useState(false);
  const [operation, setOperation] = useState<'analyze' | 'update' | null>(null);
  const operationRef = useRef(false);
  const busy = operation !== null || !!task || reading;
  const [error, setError] = useState<Notice | ''>('');
  const [reply, setReply] = useState('');
  const [replyError, setReplyError] = useState<Notice | ''>('');
  const [summary, setSummary] = useState<UpdateSummary | null>(null);
  const dirty = !!result && JSON.stringify(snapshot(result.brief, actionState)) !== baseline;
  const input = analysisInput(request, sources);
  const canAnalyze = input.hasInput && input.validSources && !input.tooLong && !paste.trim();
  const outstanding = dirty || !!drafts.point || !!drafts.question || !!reply.trim() ||
    (!!request.trim() && request !== intakeBaseline.request) || !sameSources(sources, intakeBaseline.sources) || !!paste.trim();
  useEffect(() => {
    if (!outstanding) return;
    function warn(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = ''; }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [outstanding]);
  function mayLeave() {
    return !outstanding || confirm('Leave this workspace and discard your unsaved changes?');
  }
  function load(opened: OpenProject, pending?: IntakeDraft) {
    const v = opened.currentBrief;
    const savedIntake = { request: v ? requestDraft(v.brief) : '', sources: v?.brief.sources ?? [] };
    setResult(v ? { brief: v.brief } : null);
    setRequest(pending?.request ?? savedIntake.request); setSources(pending?.sources ?? savedIntake.sources);
    setPaste(pending?.paste ?? ''); setIntakeBaseline(savedIntake);
    if (!pending) setSourceErrors([]);
    setActionState(v?.actionState ?? emptyActionState);
    setDrafts({ point: null, question: null }); setReply(''); setSummary(null);
    setError(''); setReplyError(''); setHasEdits(false); setConflict(null); setPreview(null);
    setProject(opened.project); setBaseline(v ? JSON.stringify(snapshot(v.brief, v.actionState)) : '');
    setPanel(null); navigate(v && !pending?.sources.length && !pending?.paste.trim() ? 'brief' : 'request');
  }
  async function work(label: MessageKey, run: () => Promise<void>) {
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
      if (alive.current) load(opened, input.hasInput || paste.trim() ? { request, sources, paste } : undefined);
    });
  }
  async function projectsHome() {
    if (project && !await mayLeave()) return;
    if (project) {
      setProject(null); setResult(null); setRequest(''); setPreview(null); setReply('');
      setSources([]); setPaste(''); setSourceErrors([]); setIntakeBaseline({ request: '', sources: [] });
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
  async function restore() {
    if (!preview || !project || !await mayLeave()) return;
    void work('Saving…', async () => {
      const newest = await (await projectApi()).open(project.id);
      if (alive.current) await persist(newest.project, snapshot(preview.brief, preview.actionState), true);
    });
  }
  function clearFailedTask() { setFailure(''); retry.current = null; }

  function addSources(additions: Omit<Source, 'id'>[]) {
    const used = new Set(sources.map(source => source.id));
    const incoming = additions.map(source => {
      let id: string;
      do { id = `src-${nextSourceId.current++}`; } while (used.has(id));
      return { ...source, id };
    });
    setSources([...sources, ...incoming]);
    setError('');
  }

  async function readFiles(files: File[]) {
    if (!files.length || readingRef.current || operationRef.current || taskLock.current) return;
    readingRef.current = true;
    setReading(true); setSourceErrors([]);
    try {
      const { readSourceFile } = await import('./sourceFiles');
      const available = SOURCE_LIMIT - sources.length;
      const additions: Omit<Source, 'id'>[] = [];
      const errors: typeof sourceErrors = [];
      for (const [i, file] of files.entries()) {
        if (!alive.current) return;
        if (additions.length >= available) {
          errors.push({ notice: { key: '{count} selected files could not be added. The brief can have up to 5 sources.', values: { count: files.length - i } } });
          break;
        }
        try { additions.push(await readSourceFile(file)); }
        catch (error) { errors.push({ name: file.name, notice: errorNotice(error, 'This file could not be read.') }); }
      }
      if (alive.current) {
        if (additions.length) addSources(additions);
        setSourceErrors(errors);
      }
    } catch {
      if (alive.current) setSourceErrors([{ notice: 'The document reader could not start. Try selecting the files again.' }]);
    } finally {
      readingRef.current = false;
      if (alive.current) setReading(false);
    }
  }

  useEffect(() => {
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    // Readiness has an empty view. The other result tabs require an open brief.
    if (screenFromLocation() !== 'request' && screenFromLocation() !== 'readiness') {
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

  async function runAnalysis() {
    if (!canAnalyze || readingRef.current || operationRef.current || taskLock.current) return;
    if (!user) { setNeedsLogin(true); setPanel('auth'); return; }
    if (!project) { setPanel('projects'); return; }
    if ((hasEdits || (user && dirty) || drafts.point || drafts.question || reply.trim()) &&
        !await confirm('A new analysis will erase the current brief, edits, checklist ticks, question changes, and any unsent reply. Continue?')) return;
    operationRef.current = true;
    clearFailedTask();
    setOperation('analyze');
    setError('');
    try {
      const analyzed = await analyzeRequest(request, sources, languageRef.current);
      if (!alive.current) return;
      setResult(analyzed);
      setIntakeBaseline({ request, sources });
      setActionState(emptyActionState);
      setDrafts({ point: null, question: null });
      setReply('');
      setReplyError('');
      setSummary(null);
      setHasEdits(false);
      navigate('brief');
    } catch (err) {
      setError(errorNotice(err, 'Could not analyze the request. Try again.'));
    } finally {
      operationRef.current = false;
      setOperation(null);
    }
  }

  async function runUpdate() {
    if (!user || !project || !result || readingRef.current || operationRef.current || taskLock.current || drafts.point || drafts.question || !reply.trim()) return;
    operationRef.current = true;
    clearFailedTask();
    setOperation('update');
    setReplyError('');
    try {
      const updated = await updateRequest(result.brief, reply);
      if (!alive.current) return;
      const reconciled = reconcileActionPlan(result.brief, updated.brief, actionState);
      const beforeScore = calculateReadiness(result.brief, actionState).score;
      const afterScore = calculateReadiness(reconciled.brief, reconciled.state).score;
      setResult({ brief: reconciled.brief });
      setActionState(reconciled.state);
      setSummary({
        changes: updated.changes,
        readinessDelta: beforeScore !== null && afterScore !== null ? afterScore - beforeScore : undefined,
        addedPointIds: updated.brief.points.filter(point => !result.brief.points.some(old => old.id === point.id))
          .map(point => point.id),
      });
      setReply('');
      setHasEdits(true);
      await work('Saving…', () => persist(project, snapshot(reconciled.brief, reconciled.state)));
    } catch (err) {
      setReplyError(errorNotice(err, 'Could not update the brief. Try again.'));
    } finally {
      operationRef.current = false;
      setOperation(null);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runAnalysis();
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
              aria-label={user.name ? t('Edit profile for {name}', { name: user.name }) : t('Edit profile')}
              aria-haspopup="dialog" onClick={() => { setProfileSaved(false); setEditingProfile(true); }}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.75" />
                <path d="M4 21v-1a8 8 0 0 1 16 0v1" /></svg>
              <span className="account-name">{user.name || t('Your account')}</span>
              <span className="account-tip" aria-hidden="true">{t("Edit profile")}</span>
            </button>
            <button type="button" className="account-action" disabled={busy} onClick={projectsHome}>{t("Projects")}</button>
            <LanguageMenu />
            <button type="button" className="account-action power-action" aria-label={t("Sign out")} disabled={busy}
              onClick={async () => { if (await mayLeave()) void work('Signing out…', signOut); }}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v10m-5.2-8a9 9 0 1 0 10.4 0" /></svg>
              <span className="account-tip" aria-hidden="true">{t("Sign out")}</span>
            </button>
          </div> : <div className="guest-actions">
            <button className="small-button" disabled={busy} onClick={() => setPanel('auth')}>{t("Sign in")}</button>
            <LanguageMenu />
          </div>}
        </div>
      </header>
      {dialog}
      {editingProfile && user && <EditProfile account={user} onClose={saved => { setEditingProfile(false); setProfileSaved(saved); }} />}
      <div role="status" className="page-shell profile-notice">{profileSaved && t('Profile saved.')}</div>

      {sampleMode && <p className="mode-note">{t("Development sample mode · Accounts and projects reset on refresh.")}</p>}
      {failure && <div role="alert" className="page-shell workspace-tools">{t(failure)}
        <button disabled={busy} className="text-button" onClick={() => retry.current?.()}>{t("Retry")}</button></div>}
      {task && <p role="status" className="page-shell workspace-note">{t(task)}</p>}
      {panel === 'auth' ? <AuthForm needsLogin={needsLogin} hasSources={sources.length > 0} expired={expired} allowAccount={email => !user || email.toLowerCase() === user.email?.toLowerCase() || mayLeave()} onClose={() => { setExpired(false); setNeedsLogin(false); setPanel(null); }} />
       : user && (!project || panel === 'projects') ? <Projects busy={busy} pendingRequest={request} pendingSourceCount={sources.length} choose={choose} confirm={confirm} />
       : panel === 'history' && project ? <History project={project} busy={busy} open={openVersion} close={() => { setPreview(null); setPanel(null); }} />
       : <>
      {user && <div className="page-shell workspace-tools">
        <strong>{project?.name ?? t('Workspace')}</strong>
        {preview ? <><span>{t('Version {number}', { number: preview.versionNumber })} · {dateLabel(preview.createdAt, language)} · {t('Read-only')}</span>
          <button className="small-button" disabled={busy || !!conflict} onClick={restore}>{t("Restore this version")}</button>
          <button className="text-button" disabled={busy} onClick={() => { setPreview(null); setConflict(null); navigate(result ? 'brief' : 'request'); }}>{t("Return to current work")}</button></>
        : <>{result && <><span role="status">{t(task === 'Saving…' ? task : dirty || drafts.point || drafts.question ? 'Unsaved changes' : 'Saved')}</span>
          <button className="small-button save-button" disabled={busy || !dirty || !!conflict || !!drafts.point || !!drafts.question} onClick={save}>{t("Save brief")}</button></>}
          {project && <button className="text-button" disabled={busy} onClick={() => setPanel('history')}>{t("Version history")}</button>}</>}
      </div>}
      {conflict && <section className="page-shell conflict" role="alert"><h2>{t("A newer version was saved")}</h2>
        <p>{t("Your work is still here. Open the latest save, or keep your changes as the next version.")}</p>
        <button disabled={busy} className="small-button" onClick={async () => { if (await mayLeave()) load(conflict.newest); }}>{t("Use latest save")}</button>{' '}
        <button disabled={busy} className="small-button" onClick={() => void work('Saving…', () =>
          persist(conflict.newest.project, conflict.data, !!preview))}>{t("Save my version")}</button>
      </section>}
      {(preview || result) && (screen !== 'request' || preview) ? <Results result={preview ? { brief: preview.brief } : result!}
        readOnly={!!preview} view={screen === 'request' ? 'brief' : screen} onNavigate={navigate}
        readinessDelta={preview ? undefined : summary?.readinessDelta}
        actionState={preview?.actionState ?? actionState} busy={busy || !!preview || !!conflict} onToggle={toggleChecklist} onBriefChange={updateBrief}
        onQuestionChange={changeQuestion}
        replyPanel={preview || conflict ? null : <ReplyForm result={result!} reply={reply} onChange={value => { setReply(value); setReplyError(''); }}
          onSubmit={() => void runUpdate()} busy={busy} hasDrafts={!!(drafts.point || drafts.question)}
          error={replyError} summary={summary} />}
        drafts={preview ? { point: null, question: null } : drafts} onDraftChange={changeDraft} onBack={() => preview ? setPanel('history') : navigate('request')} />
        : screen === 'readiness' ? <EmptyReadiness onBack={() => navigate('request')} /> : (
        <main className="intake page-shell">
          <div className="intro">
            <div className="intro-rule" aria-hidden="true" />
            <h1>{t('From client request')}<br className="wide-break" />{' '}<em>{t('to clear brief.')}</em></h1>
            <p>{t("Paste your client's message or add documents to see what's confirmed, what needs clarification, and what's still missing.")}</p>
            <ul className="status-key" aria-label={t("Brief point statuses")}>
              {STATUS_GROUPS.map((group) => (
                <li key={group.status} className={group.status}>
                  <span className="key-symbol" aria-hidden="true">{group.symbol}</span>
                  {t(group.label)}
                </li>
              ))}
            </ul>
          </div>

          <form className="request-form" onSubmit={handleSubmit}>
            <div className="form-heading">
              <label htmlFor="request">{t("Client request")}</label>
            </div>
            <div className="textarea-frame">
              <textarea id="request" value={request}
                placeholder={t("Paste the client's project request here…")}
                aria-describedby="request-count" disabled={busy}
                aria-invalid={!!input.payload.request && input.requestCount > REQUEST_LIMIT || undefined}
                onChange={(event) => { setRequest(event.target.value); setError(''); }}
                rows={8} />
              <div className="textarea-footer">
                <span id="request-count" className={input.requestCount >= REQUEST_LIMIT ? 'at-limit' : ''}>
                  {t('{count} / {limit} characters', { count: input.requestCount, limit: REQUEST_LIMIT })}
                  {!!input.payload.request && input.requestCount > REQUEST_LIMIT && ` · ${t('Request is too long')}`}
                </span>
              </div>
            </div>
            <SourceIntake sources={sources} counts={input.sourceCounts} total={input.total} reading={reading}
              disabled={busy} errors={sourceErrors} paste={paste} onPaste={setPaste} onRead={files => void readFiles(files)}
              onAdd={source => { addSources([source]); setPaste(''); }}
              onRename={(id, name) => {
                setSources(current => current.map(source => source.id === id ? { ...source, name } : source)); setError('');
              }}
              onRemove={id => { setSources(current => current.filter(source => source.id !== id)); setError(''); }} />
            {!!paste.trim() && <p className="form-note">{t("Add the pasted source or cancel it before analyzing.")}</p>}
            {error && <p className="error-message" role="alert">{t(error)}</p>}
            <div className="form-actions">
              <button className="primary-button" type="submit" aria-describedby="combined-count" disabled={!canAnalyze || busy}>
                {t(operation === 'analyze' ? 'Analyzing…' : error ? 'Retry analysis' : 'Analyze')} <span aria-hidden="true">→</span>
              </button>
              {!result && <button type="button" className="small-button readiness-intake-link" disabled={busy}
                onClick={() => navigate('readiness')}>{t('Readiness')}</button>}
            </div>
            {result && <button type="button" className="back-button resume-button" disabled={reading}
              onClick={() => navigate('brief')}>{t('Return to current brief')} →</button>}
            {operation === 'analyze' && <p className="form-note" role="status">{t("Analyzing your request. This may take a moment.")}</p>}
          </form>
        </main>
      )}</>}
    </>
  );
}
