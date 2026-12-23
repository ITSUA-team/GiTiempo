import type {
  CurrentTimeEntryResponse,
  ProjectResponse,
  TaskResponse,
  TimeEntryResponse,
} from '@gitiempo/shared';
import type { QueryClient } from '@tanstack/vue-query';
import { isApiErrorStatus } from '@gitiempo/web-shared/http';

import { getAuthoritativeRead, getAuthoritativeWaveRead } from '@/lib/authoritative-query-read';
import { joinInitialProjectTaskBatch, joinInitialProjectsVisibility, readScopedProjectTasks, readTaskVisibleProjects } from '@/lib/project-task-batch';
import {
  timeEntriesKeys,
  timerKeys,
  userProjectsKeys,
  type EligibleLastEntryRefreshWave,
  type UserServerStateScope,
} from '@/lib/query-keys';
import type { TimeEntriesClient } from '@/services/time-entries-client';

import type { SelectedTaskContext } from './top-bar-timer-helpers';

interface ResolveEligibleLastTrackedContextInput {
  entry: TimeEntryResponse | null;
  projectTasks: TaskResponse[];
  visibleProjects: ProjectResponse[];
}

type LastTrackedContextClient = Pick<
  TimeEntriesClient,
  'listOwnEntries' | 'listProjectTasks' | 'listVisibleProjects'
>;

interface LoadEligibleLastTrackedContextOptions {
  client: LastTrackedContextClient;
  explicitSelection?: SelectedTaskContext | null;
  queryClient: QueryClient;
  signal?: AbortSignal;
  scope: UserServerStateScope;
}

interface IdleTimerContexts {
  lastTrackedContext: SelectedTaskContext | null;
  explicitSelectionEligible: boolean | null;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  }
}

function getExactQuery(queryClient: QueryClient, queryKey: readonly unknown[]) {
  return queryClient.getQueryCache().find({ exact: true, queryKey });
}

function isCurrentWave(
  queryClient: QueryClient,
  scope: UserServerStateScope,
  wave: EligibleLastEntryRefreshWave | null,
): boolean {
  if (!wave) {
    return false;
  }

  const currentQuery = getExactQuery(queryClient, timerKeys.currentRaw(scope));

  return (
    queryClient.getQueryData<EligibleLastEntryRefreshWave>(timerKeys.eligibleLastEntryWave(scope))?.waveId === wave.waveId &&
    currentQuery?.state.isInvalidated === false &&
    // Only the corresponding authoritative current-timer read may satisfy
    // this wave. A later update could represent focus or another mutation.
    currentQuery.state.dataUpdateCount === wave.currentRawDataUpdateCount + 1 &&
    getAuthoritativeRead(queryClient, currentQuery)?.type === 'success'
  );
}

async function fetchAuthoritativeResource<T>({
  queryClient,
  queryFn,
  queryKey,
  scope,
  signal,
  wave,
}: {
  queryClient: QueryClient;
  queryFn(): Promise<T>;
  queryKey: readonly unknown[];
  scope: UserServerStateScope;
  signal?: AbortSignal;
  wave: EligibleLastEntryRefreshWave | null;
}): Promise<T> {
  throwIfAborted(signal);
  let query = getExactQuery(queryClient, queryKey);
  const currentWaveRead = () => query && wave && isCurrentWave(queryClient, scope, wave)
    ? getAuthoritativeWaveRead(queryClient, query, wave)
    : null;
  const preexistingFetch = query && wave?.preexistingFetches?.[query.queryHash];
  const predatesCheck = Boolean(preexistingFetch && query?.promise === preexistingFetch);

  // A read predating the check cannot satisfy it, but a replacement read
  // started by another consumer during the wave can be shared.
  if (predatesCheck && query?.state.fetchStatus !== 'idle') {
    await queryClient.cancelQueries({ exact: true, queryKey });
    throwIfAborted(signal);
    query = getExactQuery(queryClient, queryKey);
  }

  const result = currentWaveRead();
  if (query && result === 'error') throw query.state.error;
  if (query && result === 'success') return query.state.data as T;

  if (typeof query?.options.queryFn === 'function') {
    return query.fetch() as Promise<T>;
  }

  return queryClient.fetchQuery({ queryKey, queryFn, staleTime: 0 });
}

export function resolveEligibleLastTrackedContext({
  entry,
  projectTasks,
  visibleProjects,
}: ResolveEligibleLastTrackedContextInput): SelectedTaskContext | null {
  if (!entry) {
    return null;
  }

  const project = visibleProjects.find(
    (candidate) => candidate.id === entry.project.id && candidate.isActive,
  );

  if (!project) {
    return null;
  }

  const task = projectTasks.find(
    (candidate) =>
      candidate.id === entry.task.id &&
      candidate.isActive &&
      candidate.status === 'open',
  );

  if (!task) {
    return null;
  }

  return {
    githubIssue: task.githubIssue,
    projectId: project.id,
    projectName: project.name,
    source: 'local',
    taskId: task.id,
    taskTitle: task.title,
  };
}

export async function loadIdleTimerContexts({
  client,
  explicitSelection,
  queryClient,
  scope,
  signal,
}: LoadEligibleLastTrackedContextOptions): Promise<IdleTimerContexts> {
  // Keep one freshness boundary across the initial timer and Projects reads.
  const startedAt = Date.now();
  const emptyResult: IdleTimerContexts = {
    lastTrackedContext: null,
    explicitSelectionEligible: null,
  };
  // Focus may also refresh visible projects before the idle timer check
  // completes. Wait for the same current-timer read before reusing that wave.
  const currentQuery = getExactQuery(queryClient, timerKeys.currentRaw(scope));
  if (currentQuery?.state.fetchStatus === 'fetching') {
    await currentQuery.fetch();
    throwIfAborted(signal);
  }
  const current = currentQuery?.state.data as CurrentTimeEntryResponse | undefined;
  if (current?.timeEntry) {
    return emptyResult;
  }

  const waveKey = timerKeys.eligibleLastEntryWave(scope);
  const wave =
    queryClient.getQueryData<EligibleLastEntryRefreshWave>(waveKey) ?? null;
  const response = await fetchAuthoritativeResource({
    queryClient,
    queryKey: timeEntriesKeys.list(scope, { limit: 1 }),
    queryFn: () => client.listOwnEntries({ limit: 1 }),
    scope,
    signal,
    wave,
  });
  throwIfAborted(signal);
  const entry = response.items[0] ?? null;
  // GitHub board drafts have no local project/task identity. Their access is
  // verified by the server on start, not by the local visibility collection.
  const localSelection =
    explicitSelection?.source === 'github-project-issue' ? null : explicitSelection;

  if (!entry && !localSelection) {
    return emptyResult;
  }

  const initialPageRead = !wave && (!currentQuery || currentQuery.state.dataUpdateCount <= 1);
  const visibleProjects = (initialPageRead ? await joinInitialProjectsVisibility(queryClient, scope, startedAt) : undefined) ?? await fetchAuthoritativeResource({
    queryClient,
    queryKey: userProjectsKeys.visibleProjects(scope),
    queryFn: () => readTaskVisibleProjects(queryClient, scope, () => client.listVisibleProjects()),
    scope,
    signal,
    wave,
  });
  throwIfAborted(signal);
  const findActiveProject = (projectId: string) =>
    visibleProjects.find(
      (candidate) => candidate.id === projectId && candidate.isActive,
    );

  const tasksByProject = new Map<string, Promise<TaskResponse[]>>();
  const getProjectTasks = (project: ProjectResponse) => {
    let tasks = tasksByProject.get(project.id);
    if (!tasks) {
      tasks = (async () => {
        const key = userProjectsKeys.projectTasks(scope, project.id, project.accessScope);
        const shared = initialPageRead || isCurrentWave(queryClient, scope, wave)
          ? await joinInitialProjectTaskBatch(queryClient, key, wave, startedAt) : undefined;
        throwIfAborted(signal);
        if (shared !== undefined) return shared;
        return fetchAuthoritativeResource({
          queryClient,
          queryKey: key,
          queryFn: () => readScopedProjectTasks(() => client.listProjectTasks(project.id), key),
          scope,
          signal,
          wave,
        });
      })().catch((error: unknown) => {
        if (isApiErrorStatus(error, [403, 404])) {
          return [];
        }
        throw error;
      });
      tasksByProject.set(project.id, tasks);
    }
    return tasks;
  };

  let explicitSelectionEligible: boolean | null = null;
  if (localSelection) {
    const project = findActiveProject(localSelection.projectId);
    if (!project) {
      explicitSelectionEligible = false;
    } else if (localSelection.source === 'github-issue') {
      explicitSelectionEligible = project.accessScope === 'project';
    } else {
      const tasks = await getProjectTasks(project);
      throwIfAborted(signal);
      explicitSelectionEligible = tasks.some(
        (task) => task.id === localSelection.taskId && task.isActive && task.status === 'open',
      );
    }
  }

  let lastTrackedContext: SelectedTaskContext | null = null;
  const lastProject = entry ? findActiveProject(entry.project.id) : undefined;
  if (entry && lastProject) {
    const projectTasks = await getProjectTasks(lastProject);
    throwIfAborted(signal);
    lastTrackedContext = resolveEligibleLastTrackedContext({
      entry,
      projectTasks,
      visibleProjects,
    });
  }

  return { lastTrackedContext, explicitSelectionEligible };
}
