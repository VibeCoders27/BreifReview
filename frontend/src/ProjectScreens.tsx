import { useEffect, useState } from 'react';

import { projectApi } from './projects';
import type { Names, Project, VersionSummary } from './projects';

export function friendly(error: unknown) {
  return error instanceof Error ? error.message : 'Could not complete the request. Please try again.';
}
export function dateLabel(date: string) {
  return new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
export function Projects({ pendingRequest, busy, choose }: {
  pendingRequest: string; busy: boolean; choose: (p: Project) => void;
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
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
  return <main className="account-page page-shell"><fieldset disabled={working || busy}><legend className="sr-only">Projects</legend>
    <div className="projects-heading"><h1>Your projects</h1>
      <button className="small-button save-button" onClick={() => form('new')}>New project</button></div>
    {pendingRequest.trim() && <details className="pending-request"><summary>Your request is ready. Choose a project to continue.</summary><p>{pendingRequest}</p></details>}
    {editing && <form className="project-form" onSubmit={e => { e.preventDefault(); saveNames(); }}>
      <label>Project name<input autoFocus required maxLength={120} value={name} onChange={e => setName(e.target.value)} /></label>
      <label>Client name (optional)<input maxLength={120} value={clientName} onChange={e => setClientName(e.target.value)} /></label>
      <div className="tools"><button className="small-button save-button" disabled={!name.trim()}>{editing === 'new' ? 'Create' : 'Save names'}</button>
      <button type="button" className="text-button" onClick={() => setEditing(null)}>Cancel</button></div></form>}
    {error && <p role="alert">{error} <button className="text-button" onClick={() => setReload(n => n + 1)}>Reload list</button></p>}
    {loading ? <p role="status">Loading projects…</p> : !projects.length && !error ? <p>You have no saved projects yet.</p> :
      <div className="folder-grid">{projects.map(p => <article className="project-folder" key={p.id}><div>
        <button className="project-title" onClick={() => choose(p)}>{p.name}</button>
        <p>{p.clientName || 'No client name'}</p>
        <small>Updated <time dateTime={p.updatedAt}>{dateLabel(p.updatedAt)}</time></small>
        {!p.currentVersionId && <p className="empty-file">No brief saved yet</p>}</div>
        <div className="tools"><button className="text-button" onClick={() => form(p)}>Rename</button>
        <button className="text-button remove-button" onClick={() => {
          if (window.confirm('Permanently delete “' + p.name + '” and all its saved versions? This cannot be undone.'))
            void modify(async () => { await (await projectApi()).remove(p.id); });
        }}>Delete</button></div></article>)}</div>}
  </fieldset></main>;
}

export function History({ project, busy, open, close }: { project: Project; busy: boolean;
  open: (id: string) => void; close: () => void }) {
  const [versions, setVersions] = useState<VersionSummary[] | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError(''); setVersions(null);
    projectApi().then(api => api.history(project.id)).then(data => {
      if (active) { setVersions(data.versions); setCurrent(data.currentVersionId); }
    }).catch(err => { if (active) setError(friendly(err)); });
    return () => { active = false; };
  }, [project.id, attempt]);
  return <main className="account-page page-shell"><button className="back-button" onClick={close} disabled={busy}>← Back to workspace</button>
    <h1>Version history</h1><p>{project.name}</p>
    {error ? <p role="alert">{error} <button className="text-button" onClick={() => setAttempt(n => n + 1)}>Retry</button></p>
      : !versions ? <p role="status">Loading history…</p> : !versions.length ? <p>No saved versions yet.</p> :
      versions.map(v => <article className="project-row" key={v.id}><button disabled={busy} className="project-title" onClick={() => open(v.id)}>
        Version {v.versionNumber}</button><span>{v.id === current && 'Current · '}{dateLabel(v.createdAt)}</span></article>)}
  </main>;
}
