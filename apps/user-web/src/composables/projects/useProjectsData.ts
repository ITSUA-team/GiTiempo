import type { ProjectResponse, TaskResponse } from "@gitiempo/shared";
import { getErrorMessage } from "@gitiempo/web-shared";
import { focusManager, isCancelledError, useQueries, useQuery, useQueryClient, type Query } from "@tanstack/vue-query";
import { computed, nextTick, onScopeDispose, shallowRef, watch, type ComputedRef } from "vue";

import { captureAuthoritativeReadRevision, getAuthoritativeRead } from "@/lib/authoritative-query-read";
import { ProjectTaskAccessChangedError, ProjectTaskBatchError, readScopedProjectTasks, registerProjectTaskPage, runProjectTaskBatch } from "@/lib/project-task-batch";
import { getScopeKey, readProjectTasksQueryKey, readVisibleProjectsQueryKey, userProjectsKeys, type UserServerStateScope } from "@/lib/query-keys";
import { USER_LIST_QUERY_POLICY } from "@/lib/query-policy";
import { sortProjectTasks } from "@/lib/projects-page-helpers";
import type { TimeEntriesClient } from "@/services/time-entries-client";

interface UseProjectsDataOptions {
  client: TimeEntriesClient;
  enabled: ComputedRef<boolean>;
  onLoadProjectsError(error: unknown): void;
  onLoadTasksError(message: string): void;
  scope: ComputedRef<UserServerStateScope>;
}

interface ProjectTasksSelection {
  projectId: string;
  tasks: TaskResponse[];
}

interface RefreshCycle {
  revision: number;
  preexisting: Map<Query, Promise<unknown>>;
  manual: boolean;
  corrective: boolean;
  focus: boolean;
}

export function useProjectsData({
  client,
  enabled,
  onLoadProjectsError,
  onLoadTasksError,
  scope,
}: UseProjectsDataOptions) {
  const queryClient = useQueryClient();
  const scopeKey = computed(() => getScopeKey(scope.value));
  let page = registerProjectTaskPage(queryClient, scope.value);
  const blocked = shallowRef(new Set<string>());
  const batchError = shallowRef<string | null>(null);
  const projectsQuery = useQuery({
    queryKey: computed(() => userProjectsKeys.visibleProjects(scope.value)),
    enabled,
    queryFn: () => client.listVisibleProjects(),
    refetchOnWindowFocus: "always",
  });
  const discoveredProjects = computed(() =>
    (projectsQuery.data.value ?? []).filter((project) => project.isActive),
  );
  const visibleProjects = computed(() => discoveredProjects.value.filter((project) => !blocked.value.has(project.id)));
  const projectAccessScopes = new Map<string, ProjectResponse["accessScope"]>();
  const taskQueries = useQueries({
    queries: computed(() => visibleProjects.value.map((project) => ({
      queryKey: userProjectsKeys.projectTasks(scope.value, project.id, project.accessScope),
      enabled: false,
      queryFn: () => readScopedProjectTasks(() => client.listProjectTasks(project.id), userProjectsKeys.projectTasks(scope.value, project.id, project.accessScope)),
      refetchOnWindowFocus: false,
      ...USER_LIST_QUERY_POLICY,
      select: (tasks: TaskResponse[]): ProjectTasksSelection => ({ projectId: project.id, tasks }),
    }))),
  });
  let generation = 0;
  let suppressManualVisibility = false;
  let cycle: RefreshCycle | null = null;
  let manualRefreshPromise: Promise<void> | null = null;
  let completeManual: (() => void) | null = null;
  let pendingInvalidations = new Set<string>();
  let invalidationScheduled = false;

  function beginCycle(manual = false, corrective = false, focus = false): RefreshCycle {
    return {
      revision: captureAuthoritativeReadRevision(queryClient),
      preexisting: new Map(queryClient.getQueryCache().findAll({ queryKey: userProjectsKeys.all(scope.value) })
        .filter((query) => query.state.fetchStatus !== "idle" && query.promise)
        .map((query) => [query, query.promise!])),
      manual,
      corrective,
      focus,
    };
  }

  function finishManual() {
    completeManual?.();
    completeManual = null;
    manualRefreshPromise = null;
  }

  const unsubscribeFocus = focusManager.subscribe((focused) => {
    if (!focused || !enabled.value) return;
    cycle = beginCycle(manualRefreshPromise !== null, false, true);
  });

  function findTaskQuery(project: ProjectResponse, requestScope = scope.value) {
    return queryClient.getQueryCache().find({ exact: true, queryKey: userProjectsKeys.projectTasks(requestScope, project.id, project.accessScope) });
  }

  function reconcileProjects(projects: ProjectResponse[]) {
    const nextAccessScopes = new Map(projects.map((project) => [project.id, project.accessScope]));
    for (const [id, previousAccess] of projectAccessScopes) {
      if (nextAccessScopes.get(id) === previousAccess) continue;
      queryClient.removeQueries({ queryKey: userProjectsKeys.projectTasks(scope.value, id, previousAccess) });
    }
    projectAccessScopes.clear();
    nextAccessScopes.forEach((accessScope, id) => projectAccessScopes.set(id, accessScope));
  }

  function hideDeniedProjects(ids: string[]) {
    blocked.value = new Set([...blocked.value, ...ids]);
    // Remove the denied visibility from the shared cache as well. A failed
    // corrective discovery must never restore this project's picker options.
    suppressManualVisibility = true;
    queryClient.setQueryData<ProjectResponse[]>(userProjectsKeys.visibleProjects(scope.value), (projects) =>
      projects?.filter((project) => !ids.includes(project.id)),
    );
    suppressManualVisibility = false;
  }

  async function schedule(refresh: RefreshCycle | null, onlyIds?: Set<string>): Promise<void> {
    const requestScope = scope.value;
    const requestGeneration = generation;
    const isCurrent = () => requestGeneration === generation && enabled.value;
    const projects = discoveredProjects.value;
    reconcileProjects(projects);
    const required: ProjectResponse[] = [];
    const reads: { project: ProjectResponse; promise: Promise<unknown> }[] = [];
    for (const project of projects) {
      if (onlyIds && !onlyIds.has(project.id)) continue;
      const query = findTaskQuery(project, requestScope);
      const previous = refresh && query && refresh.preexisting.get(query);
      const settled = query && refresh && getAuthoritativeRead(queryClient, query);
      const fresh = query && !query.isStaleByTime(USER_LIST_QUERY_POLICY.staleTime);
      const force = Boolean(refresh?.manual || (refresh?.focus && project.accessScope === "own-time"));
      if (settled && settled.revision > refresh!.revision && (!previous || settled.promise !== previous)) {
        if (settled.type === "error" && query!.state.error instanceof ProjectTaskAccessChangedError) {
          reads.push({ project, promise: Promise.reject(query!.state.error) });
        }
        continue;
      }
      if (!force && fresh) continue;
      if (query?.state.fetchStatus !== "idle" && query?.promise) {
        if (!previous || previous !== query.promise) {
          reads.push({ project, promise: query.promise });
          continue;
        }
        void queryClient.cancelQueries({ exact: true, queryKey: query.queryKey });
      }
      required.push(project);
    }
    const batch = runProjectTaskBatch(queryClient, client, requestScope, required);
    required.forEach((project, index) => reads.push({ project, promise: batch[index]! }));
    page.ready();
    const results = await Promise.allSettled(reads.map((read) => read.promise));
    if (!isCurrent() || (refresh && cycle !== refresh)) return;
    const denied: string[] = [];
    const authorizationFailed: string[] = [];
    results.forEach((result, index) => {
      if (result.status !== "rejected" || isCancelledError(result.reason)) return;
      const project = reads[index]!.project;
      if (findTaskQuery(project, requestScope)?.state.error !== result.reason) return;
      if (result.reason instanceof ProjectTaskAccessChangedError) denied.push(project.id);
      if (result.reason instanceof ProjectTaskBatchError && result.reason.denied) authorizationFailed.push(project.id);
    });
    if (authorizationFailed.length) {
      batchError.value = "Could not load project tasks. Please retry.";
      blocked.value = new Set([...blocked.value, ...authorizationFailed]);
    }
    if (denied.length) {
      hideDeniedProjects(denied);
      if (!refresh?.corrective) {
        const next = beginCycle(false, true);
        cycle = next;
        await projectsQuery.refetch({ cancelRefetch: false });
        return;
      }
      batchError.value = "Project task access changed. Please retry.";
    }
    if (refresh && cycle === refresh) {
      // An invalidation can replace just one slice while the manual refresh
      // is still waiting on another slice. Join its current owner before
      // resolving the refresh's caller.
      const replaced = reads.filter((read, index) => {
        const result = results[index];
        return result?.status === "rejected" && isCancelledError(result.reason);
      }).map(({ project }) => project.id);
      if (replaced.length) await schedule(null, new Set(replaced));
      if (cycle !== refresh || !isCurrent()) return;
      cycle = null;
      finishManual();
    }
  }

  function scheduleInvalidation(projectId: string) {
    pendingInvalidations.add(projectId);
    if (invalidationScheduled) return;
    invalidationScheduled = true;
    const startedGeneration = generation;
    setTimeout(() => {
      invalidationScheduled = false;
      if (startedGeneration !== generation || !enabled.value) return;
      const ids = pendingInvalidations;
      pendingInvalidations = new Set();
      if (projectsQuery.isFetching.value) return;
      void schedule(null, ids);
    }, 0);
  }

  function bindPageRefresh() {
    page.setRefresh(async (ids) => {
      ids.forEach((id) => pendingInvalidations.delete(id));
      if (projectsQuery.isFetching.value) return;
      await schedule(null, ids);
    });
  }
  bindPageRefresh();

  const unsubscribeProjects = queryClient.getQueryCache().subscribe((event) => {
    const task = readProjectTasksQueryKey(event.query.queryKey);
    if (task && getScopeKey(task.scope) === scopeKey.value && event.type === "updated" && event.action.type === "invalidate") {
      if (event.query.state.fetchStatus !== "idle") {
        void queryClient.cancelQueries({ exact: true, queryKey: event.query.queryKey });
        // Cancellation reverts the fetch snapshot, which predates this invalidation.
        event.query.setState({ isInvalidated: true });
      }
      scheduleInvalidation(task.projectId);
      return;
    }
    const requestScope = readVisibleProjectsQueryKey(event.query.queryKey);
    if (!requestScope || getScopeKey(requestScope) !== scopeKey.value) return;
    if (event.type === "removed") {
      generation++;
      cycle = null;
      blocked.value = new Set();
      batchError.value = null;
      projectAccessScopes.clear();
      pendingInvalidations.clear();
      page.dispose(true);
      page = registerProjectTaskPage(queryClient, scope.value);
      bindPageRefresh();
      finishManual();
      return;
    }
    if (event.type !== "updated") return;
    if (event.action.type === "error") {
      cycle = null;
      page.ready();
      finishManual();
      return;
    }
    if (event.action.type !== "success" || (event.action.manual && suppressManualVisibility)) return;
    const manual = event.action.manual;
    const refresh = cycle ?? beginCycle();
    cycle = refresh;
    const startedGeneration = generation;
    const version = event.query.state.dataUpdateCount;
    void nextTick().then(() => {
      if (generation !== startedGeneration || cycle !== refresh || !enabled.value ||
          event.query.state.dataUpdateCount !== version) return;
      if (!manual) {
        blocked.value = new Set();
        batchError.value = null;
      }
      void schedule(refresh);
    });
  });

  watch(scopeKey, () => {
    generation++;
    cycle = null;
    blocked.value = new Set();
    batchError.value = null;
    page.dispose(true);
    page = registerProjectTaskPage(queryClient, scope.value);
    bindPageRefresh();
    projectAccessScopes.clear();
    pendingInvalidations.clear();
    finishManual();
  }, { flush: "sync" });
  onScopeDispose(() => {
    generation++;
    cycle = null;
    page.dispose();
    finishManual();
    unsubscribeFocus();
    unsubscribeProjects();
  });
  // Cached route returns do not necessarily emit a visibility success.
  void nextTick().then(() => {
    if (!cycle && enabled.value && projectsQuery.data.value !== undefined && !projectsQuery.isFetching.value) {
      void schedule(null);
    }
  });
  const tasksByProjectId = computed(() => {
    const nextTasksByProjectId: Record<string, TaskResponse[]> = {};

    for (const taskQuery of taskQueries.value) {
      const selection = taskQuery.data;

      if (selection) {
        nextTasksByProjectId[selection.projectId] = sortProjectTasks(
          selection.tasks.filter((task) => task.isActive),
        );
      }
    }

    return nextTasksByProjectId;
  });
  const taskLoadErrors = computed(() => {
    const nextTaskLoadErrors: Record<string, string> = {};
    const projects = visibleProjects.value;
    const queries = taskQueries.value;

    if (projects.length !== queries.length) {
      return nextTaskLoadErrors;
    }

    projects.forEach((project, index) => {
      const error = queries[index]?.error;

      if (error) {
        nextTaskLoadErrors[project.id] = getErrorMessage(error);
      }
    });

    return nextTaskLoadErrors;
  });
  const firstTaskError = computed(
    () => Object.values(taskLoadErrors.value)[0] ?? null,
  );
  const hasLoadedProjects = computed(() => projectsQuery.data.value !== undefined);
  const hasLoadedTaskContent = computed(() =>
    (taskQueries.value.length === 0 && discoveredProjects.value.length === 0 && !batchError.value) ||
    taskQueries.value.some((taskQuery) => taskQuery.data !== undefined),
  );
  const hasLoadedContent = computed(
    () => hasLoadedProjects.value && hasLoadedTaskContent.value,
  );
  const isLoadingProjects = computed(
    () => projectsQuery.isPending.value && !hasLoadedProjects.value,
  );
  const isLoadingTasks = computed(
    () =>
      !hasLoadedTaskContent.value &&
      taskQueries.value.some((taskQuery) => taskQuery.isPending),
  );
  const isRefreshing = computed(
    () => projectsQuery.isFetching.value || taskQueries.value.some((taskQuery) => taskQuery.isFetching),
  );
  const requestErrorMessage = computed(() =>
    projectsQuery.error.value
      ? getErrorMessage(projectsQuery.error.value)
      : firstTaskError.value ?? batchError.value,
  );

  function loadPage(): Promise<void> {
    if (manualRefreshPromise) return manualRefreshPromise;
    cycle = beginCycle(true);
    manualRefreshPromise = new Promise<void>((resolve) => { completeManual = resolve; });
    const promise = manualRefreshPromise;
    void projectsQuery.refetch({ cancelRefetch: false });
    return promise;
  }

  function updateCachedProjectTasks(
    task: TaskResponse,
    updateTasks: (tasks: TaskResponse[]) => TaskResponse[],
  ): void {
    if (!visibleProjects.value.some((project) => project.id === task.projectId && project.accessScope === task.accessScope)) return;
    const key = userProjectsKeys.projectTasks(scope.value, task.projectId, task.accessScope);
    const state = queryClient.getQueryState<TaskResponse[]>(key);
    if (!state?.data || blocked.value.has(task.projectId)) return;
    const next = updateTasks(state.data);
    if (JSON.stringify(next) === JSON.stringify(state.data)) return;
    queryClient.setQueryData<TaskResponse[]>(key, next, { updatedAt: state.dataUpdatedAt });
  }

  function upsertTask(task: TaskResponse): void {
    updateCachedProjectTasks(task, (tasks) => {
      if (!task.isActive) return tasks.filter((current) => current.id !== task.id);
      return tasks.some((current) => current.id === task.id)
        ? tasks.map((current) => current.id === task.id ? task : current)
        : [...tasks, task];
    });
  }

  function removeTask(task: TaskResponse): void {
    updateCachedProjectTasks(task, (tasks) =>
      tasks.filter((currentTask) => currentTask.id !== task.id),
    );
  }

  watch(projectsQuery.error, (error) => {
    if (error) {
      onLoadProjectsError(error);
    }
  });

  watch(firstTaskError, (message) => {
    if (message) {
      onLoadTasksError(message);
    }
  });

  return {
    hasLoadedContent,
    hasLoadedProjects,
    isLoadingProjects,
    isLoadingTasks,
    isRefreshing,
    loadPage,
    removeTask,
    requestErrorMessage,
    taskLoadErrors,
    tasksByProjectId,
    upsertTask,
    visibleProjects,
  };
}
