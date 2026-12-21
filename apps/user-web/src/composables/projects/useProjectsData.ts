import type { ProjectResponse, TaskResponse } from "@gitiempo/shared";
import { getErrorMessage } from "@gitiempo/web-shared";
import { focusManager, useQueries, useQuery, useQueryClient, type Query } from "@tanstack/vue-query";
import { computed, nextTick, onScopeDispose, watch, type ComputedRef } from "vue";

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

interface FocusTaskSnapshot {
  query: Query;
  promise: Promise<unknown> | undefined;
  refreshResult: "success" | "error" | null;
}

interface FocusRefresh {
  tasks: Map<string, FocusTaskSnapshot>;
  projectVersion: number | null;
}

export function useProjectsData({
  client,
  enabled,
  onLoadProjectsError,
  onLoadTasksError,
  scope,
}: UseProjectsDataOptions) {
  const queryClient = useQueryClient();
  const projectsQuery = useQuery({
    queryKey: computed(() => userProjectsKeys.visibleProjects(scope.value)),
    enabled,
    queryFn: () => client.listVisibleProjects(),
    refetchOnWindowFocus: "always",
  });
  const visibleProjects = computed(() =>
    (projectsQuery.data.value ?? []).filter((project) => project.isActive),
  );
  const projectAccessScopes = new Map<string, ProjectResponse["accessScope"]>();
  const taskQueries = useQueries({
    queries: computed(() =>
      visibleProjects.value.map((project) => ({
        queryKey: userProjectsKeys.projectTasks(
          scope.value,
          project.id,
          project.accessScope,
        ),
        enabled: enabled.value,
        queryFn: () => client.listProjectTasks(project.id),
        refetchOnWindowFocus: false,
        ...USER_LIST_QUERY_POLICY,
        select: (tasks: TaskResponse[]): ProjectTasksSelection => ({
          projectId: project.id,
          tasks,
        }),
      })),
    ),
  });
  let isManualVisibilityRefresh = false;
  let manualProjectVersion: number | null = null;
  let manualRefreshPromise: Promise<void> | null = null;
  let scopeGeneration = 0;
  let focusRefresh: FocusRefresh | null = null;
  const scopeKey = computed(() => getScopeKey(scope.value));

  // Ownership of individual tasks can change without any change to the
  // visible project metadata. Capture the current task reads before focus.
  const unsubscribeFocus = focusManager.subscribe((focused) => {
    if (!focused || !enabled.value) return;

    focusRefresh = { tasks: new Map(), projectVersion: null };
    for (const project of visibleProjects.value) {
      if (project.accessScope !== "own-time") continue;
      const query = queryClient.getQueryCache().find({
        exact: true,
        queryKey: userProjectsKeys.projectTasks(scope.value, project.id, project.accessScope),
      });
      if (!query) continue;
      focusRefresh.tasks.set(project.id, {
        query,
        promise: query.promise,
        refreshResult: null,
      });
    }
  });

  const unsubscribeProjects = queryClient.getQueryCache().subscribe(async (event) => {
    if (event.type !== "updated") return;
    const taskScope = readProjectTasksQueryKey(event.query.queryKey);
    const snapshot = taskScope && focusRefresh?.tasks.get(taskScope.projectId);
    if (snapshot && event.query === snapshot.query) {
      if (event.action.type === "fetch" || event.action.type === "invalidate") snapshot.refreshResult = null;
      else if (snapshot.promise !== event.query.promise && (
        (event.action.type === "success" && !event.action.manual) || event.action.type === "error"
      )) snapshot.refreshResult = event.action.type;
    }
    const requestScope = readVisibleProjectsQueryKey(event.query.queryKey);
    if (!requestScope || getScopeKey(requestScope) !== scopeKey.value) return;
    if (event.action.type === "error") {
      focusRefresh = null;
      return;
    }
    if (event.action.type !== "success" || event.action.manual) return;

    const refresh = focusRefresh;
    const generation = scopeGeneration;
    const version = event.query.state.dataUpdateCount;
    if (refresh) refresh.projectVersion = version;
    if (isManualVisibilityRefresh) {
      manualProjectVersion = version;
      return;
    }
    if (version < 2) {
      focusRefresh = null;
      return;
    }

    await nextTick();
    if (isManualVisibilityRefresh) return;
    if (focusRefresh === refresh) focusRefresh = null;
    if (
      generation !== scopeGeneration || !enabled.value ||
      queryClient.getQueryCache().find({ exact: true, queryKey: event.query.queryKey }) !== event.query ||
      version !== event.query.state.dataUpdateCount
    ) return;

    await Promise.all(taskQueries.value.flatMap((taskQuery, index) => {
      const project = visibleProjects.value[index];
      if (!project) return [];
      const snapshot = project.accessScope === "own-time" ? refresh?.tasks.get(project.id) : undefined;
      if (!snapshot && !taskQuery.isStale) return [];
      return [refreshTaskQuery(taskQuery, project, requestScope, generation, snapshot, taskQuery.isStale)];
    }));
  });

  async function refreshTaskQuery(
    taskQuery: typeof taskQueries.value[number],
    project: ProjectResponse,
    requestScope: UserServerStateScope,
    generation: number,
    snapshot: FocusTaskSnapshot | undefined,
    forceRead: boolean,
  ): Promise<void> {
    const query = snapshot && queryClient.getQueryCache().find({
      exact: true,
      queryKey: userProjectsKeys.projectTasks(requestScope, project.id, project.accessScope),
    });
    if (snapshot && query === snapshot.query) {
      // Reuse a real same-wave GET, including a structurally shared result,
      // but never let a manual cache write stand in for authorization.
      if (query.state.fetchStatus === "idle" && (
        (snapshot.refreshResult === "success" && !query.state.isInvalidated) ||
        (snapshot.refreshResult === "error" && query.state.status === "error")
      )) return;

      if (snapshot.promise && query.state.fetchStatus !== "idle" && query.promise === snapshot.promise) {
        await queryClient.cancelQueries({ exact: true, queryKey: query.queryKey });
        if (generation !== scopeGeneration || !enabled.value || isManualVisibilityRefresh ||
            queryClient.getQueryCache().find({ exact: true, queryKey: query.queryKey }) !== query ||
            !visibleProjects.value.some((candidate) => candidate.id === project.id && candidate.accessScope === project.accessScope)) return;
      }
      forceRead = true;
    }
    if (forceRead) await taskQuery.refetch({ cancelRefetch: false });
  }

  watch(scopeKey, () => {
    scopeGeneration += 1;
    focusRefresh = null;
    isManualVisibilityRefresh = false;
    manualProjectVersion = null;
    manualRefreshPromise = null;
    projectAccessScopes.clear();
  }, { flush: "sync" });
  onScopeDispose(() => {
    scopeGeneration += 1;
    focusRefresh = null;
    unsubscribeFocus();
    unsubscribeProjects();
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
    taskQueries.value.length === 0 ||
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
      : firstTaskError.value,
  );

  async function loadPage(): Promise<void> {
    if (manualRefreshPromise) {
      return manualRefreshPromise;
    }

    isManualVisibilityRefresh = true;
    manualProjectVersion = null;
    const refreshGeneration = scopeGeneration;
    manualRefreshPromise = (async () => {
      try {
        const refreshScope = scope.value;
        const projectsKey = userProjectsKeys.visibleProjects(refreshScope);
        const projectsVersion = queryClient.getQueryState(projectsKey)?.dataUpdateCount ?? 0;
        const taskQueryKeysBeforeRefresh = new Set(
          visibleProjects.value.map((project) =>
            JSON.stringify(
              userProjectsKeys.projectTasks(
                refreshScope,
                project.id,
                project.accessScope,
              ),
            ),
          ),
        );
        let currentVersion: number;
        while (true) {
          await projectsQuery.refetch({ cancelRefetch: false });
          await nextTick();
          if (refreshGeneration !== scopeGeneration || !enabled.value) return;
          const state = queryClient.getQueryState(projectsKey);
          if (!state) return;
          // A concurrent focus check can supersede this manual visibility GET.
          if (state.fetchStatus !== "idle") continue;
          if (state.status !== "success" || state.isInvalidated ||
              state.dataUpdateCount <= projectsVersion || state.dataUpdateCount !== manualProjectVersion) return;
          currentVersion = state.dataUpdateCount;
          break;
        }

        const refresh = focusRefresh?.projectVersion === currentVersion ? focusRefresh : null;
        if (refresh) focusRefresh = null;
        isManualVisibilityRefresh = false;
        await Promise.all(taskQueries.value.flatMap((taskQuery, index) => {
          const project = visibleProjects.value[index];

          return project && taskQueryKeysBeforeRefresh.has(
            JSON.stringify(
              userProjectsKeys.projectTasks(
                refreshScope,
                project.id,
                project.accessScope,
              ),
            ),
          )
            ? [refreshTaskQuery(taskQuery, project, refreshScope, refreshGeneration, project.accessScope === "own-time" ? refresh?.tasks.get(project.id) : undefined, true)]
            : [];
        }));
      } finally {
        if (refreshGeneration === scopeGeneration) {
          isManualVisibilityRefresh = false;
          manualProjectVersion = null;
          manualRefreshPromise = null;
        }
      }
    })();

    return manualRefreshPromise;
  }

  function updateCachedProjectTasks(
    task: TaskResponse,
    updateTasks: (tasks: TaskResponse[]) => TaskResponse[],
  ): void {
    queryClient.setQueryData<TaskResponse[]>(
      userProjectsKeys.projectTasks(
        scope.value,
        task.projectId,
        task.accessScope,
      ),
      (currentTasks) => (currentTasks ? updateTasks(currentTasks) : currentTasks),
    );
  }

  function upsertTask(task: TaskResponse): void {
    updateCachedProjectTasks(task, (tasks) => [
      ...tasks.filter((currentTask) => currentTask.id !== task.id),
      task,
    ]);
  }

  function removeTask(task: TaskResponse): void {
    updateCachedProjectTasks(task, (tasks) =>
      tasks.filter((currentTask) => currentTask.id !== task.id),
    );
  }

  watch(visibleProjects, (projects) => {
    const nextAccessScopes = new Map(
      projects.map((project) => [project.id, project.accessScope]),
    );

    for (const [projectId, previousAccessScope] of projectAccessScopes) {
      const nextAccessScope = nextAccessScopes.get(projectId);

      if (!nextAccessScope) {
        queryClient.removeQueries({
          queryKey: userProjectsKeys.projectTasksAll(scope.value, projectId),
        });
      } else if (nextAccessScope !== previousAccessScope) {
        queryClient.removeQueries({
          queryKey: userProjectsKeys.projectTasks(
            scope.value,
            projectId,
            previousAccessScope,
          ),
        });
      }
    }

    projectAccessScopes.clear();
    nextAccessScopes.forEach((accessScope, projectId) => {
      projectAccessScopes.set(projectId, accessScope);
    });
  });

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
