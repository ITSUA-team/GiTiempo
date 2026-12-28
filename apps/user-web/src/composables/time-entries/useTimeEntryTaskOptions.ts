import type { ProjectResponse, TaskResponse } from "@gitiempo/shared";
import { getErrorMessage } from "@gitiempo/web-shared";
import { SessionContextChangedError } from "@gitiempo/web-shared/auth";
import { isApiErrorStatus } from "@gitiempo/web-shared/http";
import { focusManager, isCancelledError, useQueryClient, type Query, type QueryKey } from "@tanstack/vue-query";
import { onScopeDispose, ref, shallowRef, watch, type ComputedRef } from "vue";

import { captureAuthoritativeReadRevision, getAuthoritativeRead } from "@/lib/authoritative-query-read";
import { pendingProjectTaskBatch, readScopedProjectTasks } from "@/lib/project-task-batch";
import {
  appendUnsyncedProjectGitHubIssueOptions,
  fetchCachedProjectGitHubIssuePage,
  type ProjectGitHubIssuePageFetcher,
} from "@/lib/project-github-issues";
import {
  getScopeKey,
  readProjectTasksQueryKey,
  readVisibleProjectsQueryKey,
  userProjectsKeys,
  type UserServerStateScope,
} from "@/lib/query-keys";
import { TIMER_OPTIONS_STALE_TIME } from "@/lib/timer-options-cache";
import type { TimeEntriesClient } from "@/services/time-entries-client";

import {
  toGitHubIssueTaskLookupOption,
  toTaskLookupOption,
  type TaskLookupOption,
} from "./time-entry-task-lookup";

interface UseTimeEntryTaskOptionsOptions {
  client: TimeEntriesClient;
  getProjectById(projectId: string): ProjectResponse | null;
  scope: ComputedRef<UserServerStateScope>;
}

interface LoadTaskOptionsOptions {
  trackableOnly?: boolean;
  authoritativeOwnTime?: boolean;
}

interface LoadedTaskOptionsResult {
  errorMessage: string | null;
  taskOptions: TaskLookupOption[];
}

interface TaskOptionsTarget {
  beginTaskRequest(): number;
  isCurrentTaskRequest(requestId: number): boolean;
  setTaskOptions(options: TaskLookupOption[]): void;
  setTasksError(message: string | null): void;
  setTasksLoading(isLoading: boolean): void;
}

interface CachedProjectTaskOptions {
  metadataKey: string;
  githubIssueOptions: TaskLookupOption[];
  localTasks: TaskResponse[];
}

interface VisibilityWave {
  revision: number;
  preexistingReads: Map<Query, Promise<unknown>>;
  reads: Map<string, Promise<TaskResponse[]>>;
}

interface ProjectTaskCacheContext {
  cacheKey: string;
  metadataKey: string;
  project: ProjectResponse | null;
  queryKey: QueryKey;
  requestScope: UserServerStateScope;
}

export function useTimeEntryTaskOptions({
  client,
  getProjectById,
  scope,
}: UseTimeEntryTaskOptionsOptions) {
  const queryClient = useQueryClient();
  const taskCache = new Map<string, CachedProjectTaskOptions>();
  let scopeGeneration = 0;
  const authoritativeProjectsRevision = ref(0);
  const isVisibilityPending = ref(false);
  const pendingOwnTimeChecks = shallowRef(new Map<string, VisibilityWave>());
  let focusWave: VisibilityWave | null = null;
  let pendingVisibilityWave: VisibilityWave | null = null;
  let acceptedVisibilityWave: VisibilityWave | null = null;

  function captureVisibilityWave(): VisibilityWave {
    const preexistingReads = new Map<Query, Promise<unknown>>();
    for (const query of queryClient.getQueryCache().findAll({ queryKey: userProjectsKeys.all(scope.value) })) {
      if (readProjectTasksQueryKey(query.queryKey)?.accessScope === "own-time" &&
          query.state.fetchStatus !== "idle" && query.promise) preexistingReads.set(query, query.promise);
    }
    return { revision: captureAuthoritativeReadRevision(queryClient), preexistingReads, reads: new Map() };
  }

  const unsubscribeFocus = focusManager.subscribe((focused) => {
    if (focused) focusWave = captureVisibilityWave();
  });

  function resetScope(): void {
    scopeGeneration++;
    taskCache.clear();
    focusWave = null;
    pendingVisibilityWave = null;
    acceptedVisibilityWave = null;
    isVisibilityPending.value = false;
    pendingOwnTimeChecks.value = new Map();
  }

  watch(() => getScopeKey(scope.value), resetScope, { flush: "sync" });
  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    const projectsScope = readVisibleProjectsQueryKey(event.query.queryKey);
    if (projectsScope && getScopeKey(projectsScope) === getScopeKey(scope.value)) {
      if (event.type === "removed") resetScope();
      if (event.type !== "updated") return;
      if (event.action.type === "fetch") {
        pendingVisibilityWave = focusWave ?? captureVisibilityWave();
        isVisibilityPending.value = true;
      } else if (event.action.type === "success" && !event.action.manual) {
        acceptedVisibilityWave = focusWave ?? pendingVisibilityWave ?? captureVisibilityWave();
        focusWave = null;
        pendingVisibilityWave = null;
        authoritativeProjectsRevision.value++;
        isVisibilityPending.value = false;
      } else if (event.action.type === "error") {
        focusWave = null;
        pendingVisibilityWave = null;
        isVisibilityPending.value = false;
      }
      return;
    }
  });
  onScopeDispose(() => {
    resetScope();
    unsubscribeFocus();
    unsubscribe();
  });

  async function refreshOwnTimeProjectTasks(projectId: string): Promise<TaskResponse[]> {
    const wave = acceptedVisibilityWave;
    const context = getProjectTaskCacheContext(projectId);
    if (!wave || context.project?.accessScope !== "own-time") throw new SessionContextChangedError();
    const existing = wave.reads.get(context.cacheKey);
    if (existing) return existing;
    const isCurrentScope = captureScopeContext();
    const isCurrent = () => isCurrentScope() && acceptedVisibilityWave === wave &&
      isCurrentProjectTaskCacheContext(projectId, context);

    const read = async () => {
      if (!isCurrent()) throw new SessionContextChangedError();
      const findQuery = () => queryClient.getQueryCache().find({ exact: true, queryKey: context.queryKey });
      const currentRead = (query: Query) => {
        const result = getAuthoritativeRead(queryClient, query);
        return result && result.revision > wave.revision &&
          (!wave.preexistingReads.has(query) || result.promise !== wave.preexistingReads.get(query)) ? result : null;
      };
      while (isCurrent()) {
        const query = findQuery();
        if (query) {
          const result = currentRead(query);
          if (result?.type === "success") return query.state.data as TaskResponse[];
          if (result?.type === "error") throw query.state.error;
          const previous = wave.preexistingReads.get(query);
          if (previous && previous === query.promise && query.state.fetchStatus !== "idle") {
            await queryClient.cancelQueries({ exact: true, queryKey: context.queryKey });
            continue;
          }
        }
        try {
          const tasks = await queryClient.fetchQuery({
            queryKey: context.queryKey,
            queryFn: () => readScopedProjectTasks(() => client.listProjectTasks(projectId), context.queryKey),
            staleTime: 0,
          });
          if (!isCurrent()) throw new SessionContextChangedError();
          return tasks;
        } catch (error) {
          // A concurrent observer may replace a pending pre-wave read.
          if (!isCancelledError(error)) throw error;
        }
      }
      throw new SessionContextChangedError();
    };
    pendingOwnTimeChecks.value = new Map(pendingOwnTimeChecks.value).set(projectId, wave);
    const promise = read().finally(() => {
      wave.reads.delete(context.cacheKey);
      if (pendingOwnTimeChecks.value.get(projectId) === wave) {
        const remaining = new Map(pendingOwnTimeChecks.value);
        remaining.delete(projectId);
        pendingOwnTimeChecks.value = remaining;
      }
    });
    wave.reads.set(context.cacheKey, promise);
    return promise;
  }

  function captureScopeContext(): () => boolean {
    const generation = scopeGeneration;
    const scopeKey = getScopeKey(scope.value);
    return () => generation === scopeGeneration && scopeKey === getScopeKey(scope.value);
  }

  function getProjectTaskCacheContext(projectId: string): ProjectTaskCacheContext {
    const currentScope = scope.value;
    const project = getProjectById(projectId);
    const accessScope = project?.accessScope ?? null;
    const queryKey = userProjectsKeys.projectTasks(
      currentScope,
      projectId,
      accessScope,
    );

    return {
      cacheKey: JSON.stringify(queryKey),
      metadataKey: JSON.stringify([
        project?.source,
        project?.referenceProvenance,
        project?.defaultBillableForTasks,
        project?.capabilities.canManageTasks,
      ]),
      project,
      queryKey,
      requestScope: currentScope,
    };
  }

  function isQueryDataCurrent(queryKey: QueryKey): boolean {
    const queryState = queryClient.getQueryState(queryKey);

    return queryState?.status === "success" && queryState.fetchStatus === "idle" &&
      !queryState.isInvalidated &&
      queryState.dataUpdatedAt > 0 &&
      Date.now() - queryState.dataUpdatedAt < TIMER_OPTIONS_STALE_TIME;
  }

  function getCurrentProjectTasks(queryKey: QueryKey): TaskResponse[] | null {
    return isQueryDataCurrent(queryKey)
      ? queryClient.getQueryData<TaskResponse[]>(queryKey) ?? null
      : null;
  }

  function isCurrentProjectTaskCacheContext(
    projectId: string,
    context: ProjectTaskCacheContext,
  ): boolean {
    const current = getProjectTaskCacheContext(projectId);
    return current.cacheKey === context.cacheKey && current.metadataKey === context.metadataKey;
  }

  function createProjectGitHubIssuePageFetcherForScope(
    requestScope: UserServerStateScope,
    assertCurrent: () => void,
  ): ProjectGitHubIssuePageFetcher {
    return async (page) => {
      assertCurrent();
      const response = await fetchCachedProjectGitHubIssuePage({
        client,
        page,
        queryClient,
        scope: requestScope,
      });
      assertCurrent();
      return response;
    };
  }

  async function loadProjectTaskOptions(
    projectId: string,
    options: LoadTaskOptionsOptions = {},
    isCurrentTarget: () => boolean = () => true,
  ): Promise<LoadedTaskOptionsResult> {
    const isCurrentScope = captureScopeContext();
    let cancelledRead: { cacheKey: string; dataUpdateCount: number } | null = null;

    function assertVisibleProject(): void {
      if (!isCurrentScope() || !isCurrentTarget()) throw new SessionContextChangedError();
      if (!getProjectById(projectId)) throw new Error("Project is no longer available.");
    }

    if (options.authoritativeOwnTime) {
      assertVisibleProject();
      const tasks = await refreshOwnTimeProjectTasks(projectId);
      assertVisibleProject();
      return { errorMessage: null, taskOptions: buildLocalTaskOptions(tasks, options.trackableOnly) };
    }

    // A changed access level within the same visible project may require a new
    // read. A replaced session or a removed project must never restart.
    while (true) {
      assertVisibleProject();
      const context = getProjectTaskCacheContext(projectId);
      const cached = taskCache.get(context.cacheKey);
      const queryState = queryClient.getQueryState(context.queryKey);
      const dataUpdateCount = queryState?.dataUpdateCount ?? 0;
      const needsReplacement = cancelledRead?.cacheKey === context.cacheKey &&
        (dataUpdateCount <= cancelledRead.dataUpdateCount || queryState?.isInvalidated !== false);
      const isCurrent = () => isCurrentProjectTaskCacheContext(projectId, context);
      const assertCurrent = () => {
        assertVisibleProject();
        if (!isCurrent()) throw new SessionContextChangedError();
      };

      const batchRead = pendingProjectTaskBatch(queryClient, context.queryKey);
      if (!batchRead && !needsReplacement && cached?.metadataKey === context.metadataKey &&
          cached.localTasks === getCurrentProjectTasks(context.queryKey)) {
        return {
          errorMessage: null,
          taskOptions: buildTaskOptions(
            cached.localTasks,
            cached.githubIssueOptions,
            options.trackableOnly,
          ),
        };
      }

      try {
        const localTasks = await (batchRead ?? queryClient.fetchQuery({
          queryKey: context.queryKey,
          // Other consumers may refetch this scoped query after the dialog
          // closes, so keep its query function independent of the opener.
          queryFn: () => readScopedProjectTasks(() => client.listProjectTasks(projectId), context.queryKey),
          staleTime: needsReplacement ? 0 : TIMER_OPTIONS_STALE_TIME,
        }));
        assertCurrent();
        cancelledRead = null;

        const currentTasks = queryClient.getQueryData<TaskResponse[]>(context.queryKey) ?? localTasks;
        function isCurrentTaskSnapshot(): boolean {
          const state = queryClient.getQueryState<TaskResponse[]>(context.queryKey);
          if (isApiErrorStatus(state?.error, [403, 404])) throw state?.error;
          return state?.data === currentTasks && !state.isInvalidated;
        }
        function assertCurrentTaskSnapshot(): void {
          assertCurrent();
          if (!isCurrentTaskSnapshot()) throw new Error("The selected project's tasks changed.");
        }

        const result = await appendGitHubIssueOptions(
          buildLocalTaskOptions(currentTasks, options.trackableOnly),
          currentTasks,
          context.project,
          context.requestScope,
          assertCurrentTaskSnapshot,
        );
        assertCurrent();
        // A shared task query may have completed while the GitHub page was
        // pending. Rebuild from its current result and reuse cached pages.
        if (!isCurrentTaskSnapshot()) continue;

        if (result.errorMessage === null) {
          taskCache.set(context.cacheKey, {
            metadataKey: context.metadataKey,
            githubIssueOptions: result.taskOptions.filter(
              (task) => task.isGitHubIssueOption === true,
            ),
            localTasks: currentTasks,
          });
        }

        return result;
      } catch (error) {
        assertVisibleProject();
        if (isCancelledError(error)) {
          // A later focus wave can cancel an older task request. Keep the
          // current dialog load pending and join the replacement read.
          cancelledRead = { cacheKey: context.cacheKey, dataUpdateCount };
          continue;
        }
        if (isCurrent()) throw error;
      }
    }
  }

  function upsertProjectTask(
    task: TaskResponse,
    options: LoadTaskOptionsOptions = {},
  ): TaskLookupOption[] {
    const context = getProjectTaskCacheContext(task.projectId);
    const currentLocalTasks = getCurrentProjectTasks(context.queryKey);
    const cached = taskCache.get(context.cacheKey);
    const cachedTasksAreCurrent =
      currentLocalTasks !== null && cached?.metadataKey === context.metadataKey &&
      cached.localTasks === currentLocalTasks;
    const localTasks = cachedTasksAreCurrent
      ? cached.localTasks
      : currentLocalTasks ?? [];
    const githubIssueOptions = cachedTasksAreCurrent
      ? cached.githubIssueOptions
      : [];
    let nextLocalTasks = localTasks.some((cachedTask) => cachedTask.id === task.id)
      ? localTasks.map((cachedTask) => cachedTask.id === task.id ? task : cachedTask)
      : [...localTasks, task];

    if (currentLocalTasks !== null) {
      if (JSON.stringify(nextLocalTasks) === JSON.stringify(currentLocalTasks)) {
        nextLocalTasks = currentLocalTasks;
      } else {
        nextLocalTasks = queryClient.setQueryData<TaskResponse[]>(context.queryKey, nextLocalTasks, {
          updatedAt: queryClient.getQueryState(context.queryKey)?.dataUpdatedAt,
        }) ?? nextLocalTasks;
      }
    }

    taskCache.set(context.cacheKey, {
      metadataKey: context.metadataKey,
      githubIssueOptions,
      localTasks: nextLocalTasks,
    });
    return buildTaskOptions(
      nextLocalTasks,
      githubIssueOptions,
      options.trackableOnly,
    );
  }

  async function loadTargetProjectTaskOptions(
    projectId: string,
    target: TaskOptionsTarget,
    options: LoadTaskOptionsOptions = {},
  ): Promise<TaskLookupOption[]> {
    const requestId = target.beginTaskRequest();
    const isCurrentScope = captureScopeContext();
    const isCurrent = () => isCurrentScope() && target.isCurrentTaskRequest(requestId);

    target.setTasksLoading(true);
    target.setTasksError(null);

    try {
      const { errorMessage, taskOptions } = await loadProjectTaskOptions(
        projectId,
        options,
        isCurrent,
      );

      if (isCurrent()) {
        target.setTaskOptions(taskOptions);
        target.setTasksError(errorMessage);
      }

      return taskOptions;
    } catch (error) {
      if (isCurrent()) {
        target.setTaskOptions([]);
        target.setTasksError(getErrorMessage(error));
      }

      throw error;
    } finally {
      if (isCurrent()) {
        target.setTasksLoading(false);
      }
    }
  }

  function invalidateProjectTaskOptions(projectId: string): void {
    const context = getProjectTaskCacheContext(projectId);
    taskCache.delete(context.cacheKey);
    void queryClient.invalidateQueries(
      {
        refetchType: "none",
        queryKey: context.queryKey,
        exact: true,
      },
    );
  }

  function isOwnTimeAccessPending(projectId: string): boolean {
    return getProjectById(projectId)?.accessScope === "own-time" &&
      (isVisibilityPending.value || pendingOwnTimeChecks.value.has(projectId));
  }

  return {
    authoritativeProjectsRevision,
    isVisibilityPending,
    isOwnTimeAccessPending,
    refreshOwnTimeProjectTasks,
    invalidateProjectTaskOptions,
    loadProjectTaskOptions,
    loadTargetProjectTaskOptions,
    upsertProjectTask,
  };

  function buildLocalTaskOptions(
    tasks: TaskResponse[],
    trackableOnly = false,
  ): TaskLookupOption[] {
    return tasks
      .filter(
        (task) => task.isActive && (!trackableOnly || task.status === "open"),
      )
      .map(toTaskLookupOption);
  }

  function buildTaskOptions(
    localTasks: TaskResponse[],
    githubIssueOptions: TaskLookupOption[],
    trackableOnly = false,
  ): TaskLookupOption[] {
    return [
      ...buildLocalTaskOptions(localTasks, trackableOnly),
      ...githubIssueOptions,
    ];
  }

  async function appendGitHubIssueOptions(
    localTaskOptions: TaskLookupOption[],
    localTasks: TaskResponse[],
    project: ProjectResponse | null,
    requestScope: UserServerStateScope,
    assertCurrent: () => void,
  ): Promise<LoadedTaskOptionsResult> {
    return appendUnsyncedProjectGitHubIssueOptions({
      client,
      fetchPage: createProjectGitHubIssuePageFetcherForScope(requestScope, assertCurrent),
      localTaskOptions,
      localTasks,
      mapGitHubIssue(issue) {
        if (!project) {
          throw new Error("GitHub issue options require a visible project.");
        }

        return toGitHubIssueTaskLookupOption({
          defaultBillableForTimeEntries: project.defaultBillableForTasks,
          githubIssue: issue.githubIssue,
          issueTitle: issue.issueTitle,
          projectId: issue.projectId,
        });
      },
      project,
    });
  }
}
