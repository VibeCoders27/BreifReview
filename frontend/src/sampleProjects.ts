import examples from '../../contract/sample-projects.json';
import { demoEmail, sampleAccountId } from './auth';
import { ApiError } from './http';
import type { Project, Version, ProjectApi, Snapshot } from './projects';

type Entry = { project: Project; versions: Version[] };
const stores = new Map<string, Map<string, Entry>>();
function store() {
  const id = sampleAccountId();
  let entries = stores.get(id);
  if (!entries) {
    entries = new Map();
    if (id === demoEmail) {
      for (const project of examples.projectList.projects) {
        const versions = project.currentVersionId ? examples.versionList.versions.map(summary => {
          const version = structuredClone(examples.openedProject.currentBrief) as Version;
          if (summary.id !== project.currentVersionId) version.actionState.checkedIds = [];
          return { ...version, ...summary };
        }) : [];
        entries.set(project.id, { project: structuredClone(project), versions });
      }
    }
    stores.set(id, entries);
  }
  return entries;
}
function entry(id: string) {
  const result = store().get(id);
  if (!result) throw new ApiError(404, 'This project is unavailable.');
  return result;
}
function contents(version: Snapshot) { return { brief: version.brief, actionState: version.actionState }; }
export const sampleProjects: ProjectApi = {
  async list() {
    return { projects: structuredClone([...store().values()].map(e => e.project)
      .sort((a,b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))) };
  },
  async create(names) {
    const date = new Date().toISOString();
    const project = { ...names, id: crypto.randomUUID(), createdAt: date, updatedAt: date, currentVersionId: null };
    store().set(project.id, { project, versions: [] });
    return { project: structuredClone(project) };
  },
  async rename(id, names) {
    const e = entry(id);
    if (e.project.name !== names.name || e.project.clientName !== names.clientName)
      e.project = { ...e.project, ...names, updatedAt: new Date().toISOString() };
    return { project: structuredClone(e.project) };
  },
  async remove(id) { entry(id); store().delete(id); },
  async open(id) {
    const { project, versions } = entry(id);
    return structuredClone({ project, currentBrief: versions[0] ?? null });
  },
  async save(id, base, data) {
    const e = entry(id);
    let version = e.versions[0];
    if (!version || JSON.stringify(contents(version)) !== JSON.stringify(data)) {
      if (base !== e.project.currentVersionId) throw new ApiError(409, 'A newer version has been saved.');
      version = { ...structuredClone(data), id: crypto.randomUUID(), versionNumber: e.versions.length + 1,
        createdAt: new Date().toISOString() };
      e.versions.unshift(version);
      e.project = { ...e.project, currentVersionId: version.id, updatedAt: version.createdAt };
    }
    return structuredClone({ project: e.project, currentBrief: version });
  },
  async history(id) {
    const { project, versions } = entry(id);
    return { currentVersionId: project.currentVersionId, versions: versions.map(({id,versionNumber,createdAt}) =>
      ({ id, versionNumber, createdAt })) };
  },
  async version(id, versionId) {
    const version = entry(id).versions.find(item => item.id === versionId);
    if (!version) throw new ApiError(404, 'This version is unavailable.');
    return { version: structuredClone(version) };
  },
};
