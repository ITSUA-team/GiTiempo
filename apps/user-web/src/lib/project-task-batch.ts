import type { ProjectResponse, TaskResponse } from "@gitiempo/shared";
import { getErrorMessage } from "@gitiempo/web-shared";
import { ApiError, isApiErrorStatus } from "@gitiempo/web-shared/http";
import { type Query, type QueryClient, type QueryKey } from "@tanstack/vue-query";

import { getAuthoritativeRead, getAuthoritativeWaveRead } from "./authoritative-query-read";
import { getScopeKey, readProjectTasksQueryKey, userProjectsKeys, type UserServerStateScope, type EligibleLastEntryRefreshWave } from "./query-keys";
import { USER_LIST_QUERY_POLICY } from "./query-policy";
import type { TaskLookupAccess } from "./task-lookup-access";
import type { TimeEntriesClient } from "@/services/time-entries-client";

export class ProjectTaskAccessChangedError extends ApiError {
  constructor(readonly batch = false, readonly corrective = false) {
    super("Project task access has changed. Please retry.", { status: 404 });
  }
}

export class ProjectTaskBatchError extends Error {
  constructor(error: unknown, readonly denied: boolean) {
    super(getErrorMessage(error), { cause: error });
  }
}

export function isProjectTaskCollectionDenied(error: unknown): boolean {
  return isApiErrorStatus(error, [403, 404]) || error instanceof ProjectTaskBatchError && error.denied;
}

interface Read {
  query: Query | undefined;
  promise: Promise<TaskResponse[]> | undefined;
  pending: boolean;
  queryPromise: Promise<unknown> | undefined;
  acceptedVersion?: number;
  outcome?: "success" | "error";
}

interface PageLoad {
  ready: Promise<void>;
  finish: () => void;
  reads: WeakMap<Query, Read>;
  refresh?: (ids: Set<string>) => Promise<void>;
  visibilityRetry?: ReadonlySet<string>;
  filteredVisibility?: { version: number; confirmedAt: number; failure: number };
}

const pages = new WeakMap<QueryClient, Map<string, PageLoad>>();
function getPages(client: QueryClient) {
  let byScope = pages.get(client);
  if (!byScope) pages.set(client, byScope = new Map());
  return byScope;
}

function getPage(client: QueryClient, scope: UserServerStateScope) {
  return getPages(client).get(getScopeKey(scope));
}

export function registerProjectTaskPage(client: QueryClient, scope: UserServerStateScope) {
  let finish!: () => void;
  const ready = new Promise<void>((resolve) => { finish = resolve; });
  const page: PageLoad = { ready, finish, reads: new WeakMap<Query, Read>() };
  const key = getScopeKey(scope);
  const byScope = getPages(client);
  byScope.get(key)?.finish();
  byScope.set(key, page);
  return {
    ready: finish,
    clearFilteredVisibility() { page.filteredVisibility = undefined; },
    excludeDeniedProjects(ids: string[]) {
      const key = userProjectsKeys.visibleProjects(scope);
      const query = client.getQueryCache().find({ exact: true, queryKey: key });
      if (!query) return;
      // Only our own removals preserve proof of access for the remaining rows.
      const previous = page.filteredVisibility;
      const confirmedAt = getAuthoritativeRead(client, query)?.type === "success"
        ? query.state.dataUpdatedAt
        : previous?.version === query.state.dataUpdateCount ? previous.confirmedAt : undefined;
      client.setQueryData<ProjectResponse[]>(key, (projects) =>
        projects?.filter((project) => !ids.includes(project.id)),
      );
      page.filteredVisibility = confirmedAt === undefined ? undefined : {
        version: query.state.dataUpdateCount,
        confirmedAt,
        failure: query.state.errorUpdateCount + 1,
      };
    },
    ownsPending(query: Query) {
      const read = page.reads.get(query);
      return read?.pending && read.queryPromise === query.promise;
    },
    setRefresh(refresh: PageLoad["refresh"]) { page.refresh = refresh; },
    setVisibilityRetry(ids: PageLoad["visibilityRetry"]) { page.visibilityRetry = ids; },
    dispose(cancelPending = false) {
      if (cancelPending) {
        for (const query of client.getQueryCache().findAll({ queryKey: userProjectsKeys.all(scope) })) {
          const read = page.reads.get(query);
          if (read?.pending && query.promise === read.queryPromise) {
            void query.cancel({ revert: true, silent: true });
          }
        }
      }
      page.finish();
      if (byScope.get(key) === page) byScope.delete(key);
    },
  };
}

export function blockedTaskProjects(client: QueryClient, scope: UserServerStateScope): Set<string> {
  return new Set(Object.keys(client.getQueryData<TaskLookupAccess>(userProjectsKeys.taskLookupAccess(scope))?.blockedProjects ?? {}));
}

export function updateTaskProjectBlocks(
  client: QueryClient,
  scope: UserServerStateScope,
  ids: Iterable<string>,
  block: boolean,
): void {
  const key = userProjectsKeys.taskLookupAccess(scope);
  const previous = client.getQueryData<TaskLookupAccess>(key);
  const blocked = { ...previous?.blockedProjects };
  for (const id of ids) {
    if (block) blocked[id] = true;
    else delete blocked[id];
  }
  if (!previous && !Object.keys(blocked).length) return;
  const next: TaskLookupAccess = { projects: {}, deniedTaskIds: {}, ...previous, blockedProjects: blocked };
  if (!Object.keys(blocked).length) delete next.blockedProjects;
  client.setQueryData(key, next);
}

export async function readTaskVisibleProjects(
  client: QueryClient,
  scope: UserServerStateScope,
  fetch: () => Promise<ProjectResponse[]>,
): Promise<ProjectResponse[]> {
  const projects = await fetch();
  const retry = getPage(client, scope)?.visibilityRetry;
  const blocked = blockedTaskProjects(client, scope);
  return blocked.size ? projects.filter((project) => !blocked.has(project.id) || retry?.has(project.id)) : projects;
}

export async function readScopedProjectTasks(
  fetch: () => Promise<TaskResponse[]>, key: QueryKey,
): Promise<TaskResponse[]> {
  const tasks = await fetch();
  const target = readProjectTasksQueryKey(key);
  if (!target) return tasks;
  const ids = new Set<string>();
  for (const task of tasks) {
    if (task.projectId.toLowerCase() !== target.projectId.toLowerCase() ||
        (target.scope.workspaceId && task.workspaceId.toLowerCase() !== target.scope.workspaceId.toLowerCase()) ||
        ids.has(task.id.toLowerCase())) {
      throw new Error("Invalid task collection for project.");
    }
    if (target.accessScope && task.accessScope !== target.accessScope) throw new ProjectTaskAccessChangedError();
    ids.add(task.id.toLowerCase());
  }
  return tasks;
}

function getRead(client: QueryClient, key: QueryKey, completed = false): Read | undefined {
  const parsed = readProjectTasksQueryKey(key);
  if (!parsed) return undefined;
  const query = client.getQueryCache().find({ exact: true, queryKey: key });
  if (!query) return undefined;
  const read = getPage(client, parsed.scope)?.reads.get(query);
  if (!read) return undefined;
  if (read.pending) return query.promise === read.queryPromise ? read : undefined;
  const result = completed && getAuthoritativeRead(client, query);
  if (!result || read.outcome !== result.type || read.acceptedVersion !== result.version) return undefined;
  return read;
}

export function pendingProjectTaskBatch(client: QueryClient, key: QueryKey): Promise<TaskResponse[]> | undefined {
  const pending = getRead(client, key)?.promise;
  if (pending) return pending;
  const query = client.getQueryCache().find({ exact: true, queryKey: key });
  return query?.state.fetchStatus !== "idle" ? query?.promise as Promise<TaskResponse[]> | undefined : undefined;
}

export async function joinInitialProjectTaskBatch(client: QueryClient, key: QueryKey, wave?: EligibleLastEntryRefreshWave | null, startedAt = Date.now()): Promise<TaskResponse[] | undefined> {
  const parsed = readProjectTasksQueryKey(key);
  if (!parsed) return undefined;
  const page = getPage(client, parsed.scope);
  if (!page) return undefined;
  await page.ready;
  if (getPage(client, parsed.scope) !== page) return undefined;
  const read = getRead(client, key, true);
  if (!read) return undefined;
  const query = read.query!;
  const previous = wave?.preexistingFetches?.[query.queryHash];
  if (previous && read.pending && previous === read.queryPromise) return undefined;
  if (wave && !read.pending && !getAuthoritativeWaveRead(client, query, wave)) return undefined;
  if (!wave && !read.pending && startedAt - (read.outcome === "error" ? query.state.errorUpdatedAt : query.state.dataUpdatedAt) >= USER_LIST_QUERY_POLICY.staleTime) return undefined;
  if (read.pending) return read.promise;
  if (read.outcome === "error") throw read.query!.state.error;
  return read.query!.state.data as TaskResponse[];
}

export async function joinInitialProjectsVisibility(client: QueryClient, scope: UserServerStateScope, startedAt = Date.now()): Promise<ProjectResponse[] | undefined> {
  const page = getPage(client, scope);
  if (!page) return undefined;
  await page.ready;
  if (getPage(client, scope) !== page) return undefined;
  const query = client.getQueryCache().find({ exact: true, queryKey: userProjectsKeys.visibleProjects(scope) });
  if (query?.state.status === "error") {
    const filtered = page.filteredVisibility;
    if (filtered?.version === query.state.dataUpdateCount && filtered.failure === query.state.errorUpdateCount &&
        !isApiErrorStatus(query.state.error, [401, 403, 404]) &&
        startedAt - filtered.confirmedAt < USER_LIST_QUERY_POLICY.staleTime) {
      return query.state.data as ProjectResponse[] | undefined;
    }
    throw query.state.error;
  }
  if (!query || getAuthoritativeRead(client, query)?.type !== "success" ||
      startedAt - query.state.dataUpdatedAt >= USER_LIST_QUERY_POLICY.staleTime) return undefined;
  return query.state.data as ProjectResponse[] | undefined;
}

export async function refreshProjectTaskPage(client: QueryClient, scope: UserServerStateScope, ids: readonly string[]): Promise<void> {
  await getPage(client, scope)?.refresh?.(new Set(ids));
}

export function runProjectTaskBatch(
  client: QueryClient,
  api: TimeEntriesClient,
  scope: UserServerStateScope,
  projects: ProjectResponse[],
  corrective = false,
): Promise<TaskResponse[]>[] {
  if (projects.length === 0) return [];
  const page = getPage(client, scope);
  const resultsById = Promise.resolve()
    .then(() => api.listProjectTasksBatch(projects.map((project) => project.id), scope.workspaceId ?? ""))
    .then(({ results }) => new Map(results.map((result) => [result.projectId.toLowerCase(), result])))
    .catch((error: unknown) => {
      throw new ProjectTaskBatchError(error, error instanceof ApiError && [403, 404].includes(error.status));
    });
  return projects.map((project) => {
    const key = userProjectsKeys.projectTasks(scope, project.id, project.accessScope);
    const slice = resultsById.then((results) => {
      const result = results.get(project.id.toLowerCase());
      if (!result || "unavailable" in result || result.accessScope !== project.accessScope) {
        throw new ProjectTaskAccessChangedError(true, corrective);
      }
      return result.tasks;
    });
    const queryFn = () => slice;
    const promise = client.fetchQuery({ ...USER_LIST_QUERY_POLICY, queryKey: key, queryFn, staleTime: 0 });
    const query = client.getQueryCache().find({ exact: true, queryKey: key });
    const read: Read = { query, promise, pending: true, queryPromise: query?.promise };
    if (query) page?.reads.set(query, read);
    void promise.then(() => {
      read.acceptedVersion = query?.state.dataUpdateCount;
      read.outcome = "success";
    }, () => {
      read.acceptedVersion = query?.state.errorUpdateCount;
      read.outcome = "error";
    }).finally(() => {
      read.pending = false;
      read.promise = undefined;
      read.queryPromise = undefined;
      // Future reads use the individual endpoint unless a new batch owns the key.
      if (query && query.options.queryFn === queryFn) {
        query.setOptions({ ...query.options, queryFn: () => readScopedProjectTasks(() => api.listProjectTasks(project.id), key) });
      }
    }).catch(() => undefined);
    return promise;
  });
}
