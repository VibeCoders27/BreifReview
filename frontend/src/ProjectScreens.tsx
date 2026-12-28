import { useLanguage } from './language';
import { useEffect, useState } from 'react';

import { projectApi } from './projects';
import type { Names, Project, VersionSummary } from './projects';
import { errorNotice } from './i18n';
import type { Language, Notice } from './i18n';
import type { AskConfirmation } from './Confirmation';

export function friendly(error: unknown) {
  return errorNotice(error, 'Could not complete the request. Please retry.');
}
export function dateLabel(date: string, language: Language) {
  return new Date(date).toLocaleString(language, {
    dateStyle: 'medium', timeStyle: 'short', hourCycle: language === 'en' ? undefined : 'h23',
  });
}
export function Projects({ pendingRequest, pendingSourceCount, busy, choose, confirm }: {
  pendingRequest: string; pendingSourceCount: number; busy: boolean; choose: (p: Project) => void; confirm: AskConfirmation;
}) {
  const { t, language } = useLanguage();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<Notice | ''>('');
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<Project | 'new' | null>(null);
  const [name, setName] = useState('');
  const [clientName, setClientName] = useState('');
  useEffect(() => {
    let current = true;
    setLoading(true); setError('');
    projectApi().then(api => api.list()).then(data => { if (current) setProjects(data.projects); })
      .catch(err => { if (current) setError(friendly(err)); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [reload]);
  function form(p: Project | 'new') {
    setEditing(p); setName(p === 'new' ? '' : p.name); setClientName(p === 'new' ? '' : p.clientName ?? '');
  }
  async function modify(action: () => Promise<void>) {
    setWorking(true); setError('');
    try { await action(); setEditing(null); setReload(n => n + 1); }
    catch (err) { setError(friendly(err)); }
    finally { setWorking(false); }
  }
  function saveNames() {
    const names: Names = { name: name.trim(), clientName: clientName.trim() || null };
    void modify(async () => {
      const api = await projectApi();
      if (editing === 'new') {
        const { project } = await api.create(names);
        choose(project);
      } else if (editing) await api.rename(editing.id, names);
    });
  }
  return <main className="account-page page-shell"><fieldset disabled={working || busy}><legend className="sr-only">{t("Projects")}</legend>
    <div className="projects-heading"><h1>{t("Your projects")}</h1>
      <button className="small-button save-button" onClick={() => form('new')}>{t("New project")}</button></div>
    {pendingRequest.trim() && <details className="pending-request"><summary>{t("Your request is ready. Choose a project to continue.")}</summary><p>{pendingRequest}</p></details>}
    {pendingSourceCount > 0 && <p className="pending-request">{t(pendingSourceCount === 1 ? '{count} source is ready. Choose a project to continue.' : '{count} sources are ready. Choose a project to continue.', { count: pendingSourceCount })}</p>}
    {editing && <form className="project-form" onSubmit={e => { e.preventDefault(); saveNames(); }}>
      <label>{t("Project name")}<input autoFocus required maxLength={120} value={name} onChange={e => setName(e.target.value)} /></label>
      <label>{t("Client name (optional)")}<input maxLength={120} value={clientName} onChange={e => setClientName(e.target.value)} /></label>
      <div className="tools"><button className="small-button save-button" disabled={!name.trim()}>{t(editing === 'new' ? 'Create' : 'Save names')}</button>
      <button type="button" className="text-button" onClick={() => setEditing(null)}>{t("Cancel")}</button></div></form>}
    {error && <p role="alert">{t(error)} <button className="text-button" onClick={() => setReload(n => n + 1)}>{t("Reload list")}</button></p>}
    {loading ? <p role="status">{t("Loading projects…")}</p> : !projects.length && !error ? <p>{t("You have no saved projects yet.")}</p> :
      <div className="folder-grid">{projects.map(p => <article className="project-folder" key={p.id}><div>
        <button className="project-title" onClick={() => choose(p)}>{p.name}</button>
        <p>{p.clientName || t('No client name')}</p>
        <small>{t("Updated")} <time dateTime={p.updatedAt}>{dateLabel(p.updatedAt, language)}</time></small>
        {!p.currentVersionId && <p className="empty-file">{t("No brief saved yet")}</p>}</div>
        <div className="tools"><button className="text-button" onClick={() => form(p)}>{t("Rename")}</button>
        <button className="text-button remove-button" onClick={async () => {
          if (await confirm({ key: 'Permanently delete “{name}” and all its saved versions? This cannot be undone.', values: { name: p.name } }, 'Delete'))
            void modify(async () => { await (await projectApi()).remove(p.id); });
        }}>{t("Delete")}</button></div></article>)}</div>}
  </fieldset></main>;
}

export function History({ project, busy, open, close }: { project: Project; busy: boolean;
  open: (id: string) => void; close: () => void }) {
  const { t, language } = useLanguage();
  const [versions, setVersions] = useState<VersionSummary[] | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [error, setError] = useState<Notice | ''>('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError(''); setVersions(null);
    projectApi().then(api => api.history(project.id)).then(data => {
      if (active) { setVersions(data.versions); setCurrent(data.currentVersionId); }
    }).catch(err => { if (active) setError(friendly(err)); });
    return () => { active = false; };
  }, [project.id, attempt]);
  return <main className="account-page page-shell"><button className="back-button" onClick={close} disabled={busy}>← {t('Back to workspace')}</button>
    <h1>{t("Version history")}</h1><p>{project.name}</p>
    {error ? <p role="alert">{t(error)} <button className="text-button" onClick={() => setAttempt(n => n + 1)}>{t("Retry")}</button></p>
      : !versions ? <p role="status">{t("Loading history…")}</p> : !versions.length ? <p>{t("No saved versions yet.")}</p> :
      versions.map(v => <article className="project-row" key={v.id}><button disabled={busy} className="project-title" onClick={() => open(v.id)}>
        {t('Version {number}', { number: v.versionNumber })}</button><span>{v.id === current && `${t('Current')} · `}{dateLabel(v.createdAt, language)}</span></article>)}
  </main>;
}
