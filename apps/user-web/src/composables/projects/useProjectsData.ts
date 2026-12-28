import type { ProjectResponse, TaskResponse } from "@gitiempo/shared";
import { getErrorMessage } from "@gitiempo/web-shared";
import { focusManager, useQueries, useQuery, useQueryClient, type Query } from "@tanstack/vue-query";
import { computed, nextTick, onScopeDispose, shallowRef, watch, type ComputedRef } from "vue";

import { captureAuthoritativeReadRevision, getAuthoritativeRead } from "@/lib/authoritative-query-read";
import { blockedTaskProjects, ProjectTaskAccessChangedError, ProjectTaskBatchError, readScopedProjectTasks, readTaskVisibleProjects, registerProjectTaskPage, runProjectTaskBatch, updateTaskProjectBlocks } from "@/lib/project-task-batch";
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
  freshAtFocus?: WeakSet<Query>;
  manual: boolean;
  corrective: boolean;
  focus: boolean;
  discovering: boolean;
  correctionIds: Set<string>;
  visibilityRetry?: Set<string>;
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
  const blocked = shallowRef(blockedTaskProjects(queryClient, scope.value));
  const batchError = shallowRef<string | null>(blocked.value.size ? "Project task access changed. Please retry." : null);
  const projectsQuery = useQuery({
    queryKey: computed(() => userProjectsKeys.visibleProjects(scope.value)),
    enabled,
    queryFn: () => readTaskVisibleProjects(queryClient, scope.value, () => client.listVisibleProjects()),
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
  let discoveryRevision = 0;
  let suppressManualVisibility = false;
  let cycle: RefreshCycle | null = projectsQuery.isFetching.value ? beginCycle() : null;
  let manualRefreshPromise: Promise<void> | null = null;
  let completeManual: (() => void) | null = null;
  let pendingInvalidations = new Set<string>();
  let invalidationScheduled = false;

  function beginCycle(manual = false, corrective = false, focus = false): RefreshCycle {
    const queries = queryClient.getQueryCache().findAll({ queryKey: userProjectsKeys.all(scope.value) });
    return {
      revision: captureAuthoritativeReadRevision(queryClient),
      freshAtFocus: focus ? new WeakSet(queries.filter((query) =>
        readProjectTasksQueryKey(query.queryKey)?.accessScope === "project" &&
        !query.isStaleByTime(USER_LIST_QUERY_POLICY.staleTime))) : undefined,
      preexisting: new Map(queries
        .filter((query) => query.state.fetchStatus !== "idle" && query.promise)
        .map((query) => [query, query.promise!])),
      manual,
      corrective,
      focus,
      discovering: true,
      correctionIds: new Set(),
    };
  }

  function setCycle(refresh: RefreshCycle | null) {
    cycle = refresh;
    page.setVisibilityRetry(refresh?.visibilityRetry);
  }

  function cancelPreexistingReads(refresh: RefreshCycle, includeVisibility = false) {
    for (const query of refresh.preexisting.keys()) {
      const task = readProjectTasksQueryKey(query.queryKey);
      if (refresh.freshAtFocus?.has(query) && !refresh.manual && !page.ownsPending(query)) {
        refresh.preexisting.delete(query);
        continue;
      }
      if (task || (includeVisibility && readVisibleProjectsQueryKey(query.queryKey))) {
        void queryClient.cancelQueries({ exact: true, queryKey: query.queryKey });
      }
    }
  }

  function finishManual() {
    completeManual?.();
    completeManual = null;
    manualRefreshPromise = null;
  }

  const unsubscribeFocus = focusManager.subscribe((focused) => {
    if (!focused || !enabled.value) return;
    const next = beginCycle(manualRefreshPromise !== null, cycle?.corrective ?? false, true);
    if (cycle?.discovering) {
      next.visibilityRetry = cycle.visibilityRetry;
      next.correctionIds = cycle.correctionIds;
    }
    setCycle(next);
    cancelPreexistingReads(next, true);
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
    updateTaskProjectBlocks(queryClient, scope.value, ids, true);
    blocked.value = new Set([...blocked.value, ...ids]);
    // Remove the denied visibility from the shared cache as well. A failed
    // corrective discovery must never restore this project's picker options.
    suppressManualVisibility = true;
    try {
      page.excludeDeniedProjects(ids);
    } finally {
      suppressManualVisibility = false;
    }
  }

  function startCorrection(ids: Set<string>) {
    const next = beginCycle(cycle?.manual, true, cycle?.focus);
    // Unchanged sibling reads still belong to the same visibility wave.
    next.preexisting = cycle?.preexisting ?? new Map();
    next.freshAtFocus = cycle?.freshAtFocus;
    next.revision = cycle?.revision ?? next.revision;
    next.visibilityRetry = ids;
    setCycle(next);
    const startedGeneration = generation;
    // Let all slices of a single batch establish their verdict before discovery.
    setTimeout(() => {
      if (startedGeneration !== generation || cycle !== next || !enabled.value) return;
      void projectsQuery.refetch({ cancelRefetch: false });
    }, 0);
  }

  function handleAccessChange(projectId: string, error: ProjectTaskAccessChangedError) {
    hideDeniedProjects([projectId]);
    batchError.value = "Project task access changed. Please retry.";
    // A corrective request can outlive the page instance that started it.
    if (error.corrective) return;
    if (cycle?.discovering) {
      if (cycle.corrective) {
        cycle.visibilityRetry?.add(projectId);
      } else {
        cycle.correctionIds.add(projectId);
      }
      return;
    }
    if (!cycle?.corrective) startCorrection(new Set([projectId]));
  }

  async function schedule(refresh: RefreshCycle | null, onlyIds?: Set<string>): Promise<void> {
    const requestScope = scope.value;
    const requestGeneration = generation;
    const requestRevision = discoveryRevision;
    const isCurrent = () => requestGeneration === generation && requestRevision === discoveryRevision && enabled.value;
    const projects = discoveredProjects.value.filter((project) => !blocked.value.has(project.id));
    reconcileProjects(discoveredProjects.value);
    const required: ProjectResponse[] = [];
    const reads: { project: ProjectResponse; promise: Promise<unknown> }[] = [];
    for (const project of projects) {
      if (onlyIds && !onlyIds.has(project.id)) continue;
      const query = findTaskQuery(project, requestScope);
      const previous = refresh && query && refresh.preexisting.get(query);
      const settled = query && refresh && getAuthoritativeRead(queryClient, query);
      const fresh = query && !query.isStaleByTime(USER_LIST_QUERY_POLICY.staleTime);
      const force = Boolean(refresh?.manual || (refresh?.focus && (!query || !refresh.freshAtFocus?.has(query))));
      if (settled && settled.revision > refresh!.revision && (!previous || settled.promise !== previous) &&
          !(refresh?.corrective && query!.state.error instanceof ProjectTaskAccessChangedError)) continue;
      if (query?.state.fetchStatus !== "idle" && query?.promise) {
        if (!previous || previous !== query.promise) {
          reads.push({ project, promise: query.promise });
          continue;
        }
        void queryClient.cancelQueries({ exact: true, queryKey: query.queryKey });
      }
      if (!force && fresh) continue;
      required.push(project);
    }
    const batch = runProjectTaskBatch(queryClient, client, requestScope, required, refresh?.corrective);
    required.forEach((project, index) => reads.push({ project, promise: batch[index]! }));
    page.ready();
    await Promise.allSettled(reads.map((read) => read.promise));
    if (!isCurrent() || (refresh && cycle !== refresh)) return;
    if (refresh && cycle === refresh) {
      // Join a queued or active invalidation replacement, never restart a
      // replacement whose server result (including failure) already settled.
      const queued = new Set(reads.map(({ project }) => project.id).filter((id) => pendingInvalidations.delete(id)));
      if (queued.size) await schedule(null, queued);
      await Promise.allSettled(reads.flatMap(({ project }) => {
        const query = findTaskQuery(project, requestScope);
        return query?.state.fetchStatus !== "idle" && query?.promise ? [query.promise] : [];
      }));
      if (cycle !== refresh || !isCurrent()) return;
      setCycle(null);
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
      if (projectsQuery.isFetching.value || cycle?.discovering) return;
      const ids = pendingInvalidations;
      pendingInvalidations = new Set();
      if (ids.size) void schedule(null, ids);
    }, 0);
  }

  function bindPageRefresh() {
    page.setRefresh(async (ids) => {
      if (projectsQuery.isFetching.value || cycle?.discovering) return;
      ids.forEach((id) => pendingInvalidations.delete(id));
      await schedule(null, ids);
    });
  }
  bindPageRefresh();

  const unsubscribeProjects = queryClient.getQueryCache().subscribe((event) => {
    const task = readProjectTasksQueryKey(event.query.queryKey);
    if (task && getScopeKey(task.scope) === scopeKey.value && event.type === "updated") {
      if (event.action.type === "invalidate") {
        cycle?.freshAtFocus?.delete(event.query);
        if (event.query.state.fetchStatus !== "idle") {
          void queryClient.cancelQueries({ exact: true, queryKey: event.query.queryKey });
          // Cancellation reverts the fetch snapshot, which predates this invalidation.
          event.query.setState({ isInvalidated: true });
        }
        scheduleInvalidation(task.projectId);
      }
      if (event.action.type === "error" && enabled.value &&
          queryClient.getQueryData<ProjectResponse[]>(userProjectsKeys.visibleProjects(scope.value))?.some((project) =>
            project.id === task.projectId && project.accessScope === task.accessScope && project.isActive)) {
        if (event.action.error instanceof ProjectTaskAccessChangedError) handleAccessChange(task.projectId, event.action.error);
        if (event.action.error instanceof ProjectTaskBatchError && event.action.error.denied) {
          blocked.value = new Set([...blocked.value, task.projectId]);
          batchError.value = "Could not load project tasks. Please retry.";
        }
      }
      return;
    }
    const requestScope = readVisibleProjectsQueryKey(event.query.queryKey);
    if (!requestScope || getScopeKey(requestScope) !== scopeKey.value) return;
    if (event.type === "removed") {
      generation++;
      setCycle(null);
      blocked.value = blockedTaskProjects(queryClient, scope.value);
      batchError.value = blocked.value.size ? "Project task access changed. Please retry." : null;
      projectAccessScopes.clear();
      pendingInvalidations.clear();
      page.dispose(true);
      page = registerProjectTaskPage(queryClient, scope.value);
      bindPageRefresh();
      finishManual();
      return;
    }
    if (event.type !== "updated") return;
    if (event.action.type === "invalidate" || (event.action.type === "error" && !cycle?.corrective)) {
      page.clearFilteredVisibility();
    }
    if (event.action.type === "fetch" && !cycle) {
      setCycle(beginCycle());
      return;
    }
    if (event.action.type === "error") {
      setCycle(null);
      page.ready();
      finishManual();
      return;
    }
    if (event.action.type !== "success" || (event.action.manual && suppressManualVisibility)) return;
    const manual = event.action.manual;
    // Cache patches cannot replace discovery, but can change the groups of an active batch.
    if (manual && cycle?.discovering) return;
    const refresh = cycle ?? (manual ? null : beginCycle());
    if (refresh && !manual) {
      refresh.discovering = false;
      if (refresh.visibilityRetry) {
        updateTaskProjectBlocks(queryClient, scope.value,
          refresh.visibilityRetry, false);
        refresh.visibilityRetry = undefined;
      }
      blocked.value = blockedTaskProjects(queryClient, scope.value);
      batchError.value = blocked.value.size ? "Project task access changed. Please retry." : null;
      if (refresh.correctionIds.size) {
        startCorrection(refresh.correctionIds);
        return;
      }
      setCycle(refresh);
      pendingInvalidations.clear();
    }
    const startedGeneration = generation;
    const revision = ++discoveryRevision;
    void nextTick().then(() => {
      if (generation !== startedGeneration || (refresh && cycle !== refresh) || !enabled.value ||
          discoveryRevision !== revision) return;
      void schedule(refresh);
    });
  });

  watch(scopeKey, () => {
    generation++;
    setCycle(null);
    blocked.value = blockedTaskProjects(queryClient, scope.value);
    batchError.value = blocked.value.size ? "Project task access changed. Please retry." : null;
    page.dispose(true);
    page = registerProjectTaskPage(queryClient, scope.value);
    bindPageRefresh();
    projectAccessScopes.clear();
    pendingInvalidations.clear();
    finishManual();
  }, { flush: "sync" });
  onScopeDispose(() => {
    generation++;
    setCycle(null);
    page.dispose();
    finishManual();
    unsubscribeFocus();
    unsubscribeProjects();
  });
  // Fresh visibility can be reused without a success event on mount or a scope change.
  watch([scopeKey, enabled], () => {
    const startedGeneration = generation;
    const revision = discoveryRevision;
    void nextTick().then(() => {
      if (generation !== startedGeneration || revision !== discoveryRevision || cycle || !enabled.value) return;
      if (projectsQuery.data.value !== undefined && !projectsQuery.isFetching.value) void schedule(null);
    });
  }, { immediate: true, flush: "post" });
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
    const next = beginCycle(true);
    next.visibilityRetry = blockedTaskProjects(queryClient, scope.value);
    setCycle(next);
    cancelPreexistingReads(next);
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
