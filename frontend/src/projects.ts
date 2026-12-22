import type { Brief } from './brief';
import type { ActionState } from './actionState';
import { sampleMode } from './auth';
import { apiRequest } from './http';

export interface Project {
  id: string; name: string; clientName: string | null;
  createdAt: string; updatedAt: string; currentVersionId: string | null;
}
export interface VersionSummary { id: string; versionNumber: number; createdAt: string }
export interface Snapshot { brief: Brief; actionState: ActionState }
export interface Version extends VersionSummary, Snapshot {}
export interface OpenProject { project: Project; currentBrief: Version | null }
export interface SavedProject extends OpenProject { currentBrief: Version }
export type Names = Pick<Project, 'name' | 'clientName'>;

const path = (id: string) => '/projects/' + encodeURIComponent(id);
const live = {
  list: () => apiRequest<{ projects: Project[] }>('/projects', 'GET'),
  create: (names: Names) => apiRequest<{ project: Project }>('/projects', 'POST', names),
  rename: (id: string, names: Names) => apiRequest<{ project: Project }>(path(id), 'PATCH', names),
  remove: (id: string) => apiRequest<void>(path(id), 'DELETE'),
  open: (id: string) => apiRequest<OpenProject>(path(id), 'GET'),
  save: (id: string, baseVersionId: string | null, snapshot: Snapshot) =>
    apiRequest<SavedProject>(path(id) + '/brief', 'PUT', { baseVersionId, ...snapshot }),
  history: (id: string) => apiRequest<{ currentVersionId: string | null; versions: VersionSummary[] }>(path(id) + '/versions', 'GET'),
  version: (id: string, versionId: string) =>
    apiRequest<{ version: Version }>(path(id) + '/versions/' + encodeURIComponent(versionId), 'GET'),
};

export type ProjectApi = typeof live;
export async function projectApi(): Promise<ProjectApi> {
  return sampleMode ? (await import('./sampleProjects')).sampleProjects : live;
}

export function snapshot(brief: Brief, actions: ActionState): Snapshot {
  const pointExists = (id: string) => brief.points.some(point => point.id === id);
  return { brief, actionState: {
    ...actions,
    checkedIds: actions.checkedIds.filter(id => brief.checklist.some(item => item.id === id)),
    checklistReviewIds: actions.checklistReviewIds.filter(id => brief.checklist.some(item => item.id === id)),
    questionReviewIds: actions.questionReviewIds.filter(id => brief.questions.some(item => item.id === id)),
    previousItems: actions.previousItems.filter(item => pointExists(item.pointId)),
    questionPreferences: actions.questionPreferences.filter(item => pointExists(item.source.pointId)),
  } };
}
