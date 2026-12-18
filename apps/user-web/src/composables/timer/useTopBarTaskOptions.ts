import type { ProjectResponse, TaskResponse } from "@gitiempo/shared";
import { getErrorMessage } from "@gitiempo/web-shared";
import { isApiErrorStatus } from "@gitiempo/web-shared/http";
import { isCancelledError, replaceEqualDeep, useQueryClient, type QueryKey } from "@tanstack/vue-query";
import { onScopeDispose, ref, watch, type ComputedRef } from "vue";

import { isInlineNewTaskId } from "@/lib/inline-new-task";
import {
  appendUnsyncedProjectGitHubIssueOptions,
  fetchCachedProjectGitHubIssuePage,
} from "@/lib/project-github-issues";
import {
  loadGitHubProjectIssues,
  loadOrganizationGitHubProjects,
} from "@/lib/timer-github-projects";
import {
  getGitHubIssueTaskOptionId,
  getGitHubProjectIssueTaskOptionId,
} from "@/lib/top-bar-timer-helpers";
import {
  getScopeKey,
  readProjectTasksQueryKey,
  timerGithubKeys,
  timerKeys,
  userProjectsKeys,
  type UserServerStateScope,
} from "@/lib/query-keys";
import { TIMER_OPTIONS_STALE_TIME } from "@/lib/timer-options-cache";
import { USER_LIST_QUERY_POLICY } from "@/lib/query-policy";
import type { TimeEntriesClient } from "@/services/time-entries-client";

import {
  isTopBarGitHubIssueTaskOption,
  type GitHubIssueTaskOption,
  type TopBarTaskOption,
  type TopBarTaskPicker,
} from "./useTopBarTaskPicker";

interface UseTopBarTaskOptionsOptions {
  client: TimeEntriesClient;
  enabled: ComputedRef<boolean>;
  picker: TopBarTaskPicker;
  scope: ComputedRef<UserServerStateScope>;
}

interface LoadedTopBarTaskOptions {
  errorMessage: string | null;
  taskOptions: TopBarTaskOption[];
}

export function useTopBarTaskOptions({
  client,
  enabled,
  picker,
  scope,
}: UseTopBarTaskOptionsOptions) {
  const queryClient = useQueryClient();
  const isLoadingProjects = ref(false);
  const isLoadingGitHubProjects = ref(false);
  const isLoadingTasks = ref(false);
  let scopeGeneration = 0;
  const dialogGeneration = ref(0);
  const selectionGeneration = ref(0);
  let projectsRequestId = 0;
  let githubProjectsRequestId = 0;
  let taskRequestId = 0;
  let hasLocalTaskError = false;

  function containsSameGitHubIssue(left: TaskResponse, right: TaskResponse): boolean {
    return left.githubIssue !== null && right.githubIssue !== null &&
      left.githubIssue.githubRepo.toLowerCase() === right.githubIssue.githubRepo.toLowerCase() &&
      left.githubIssue.issueNumber === right.githubIssue.issueNumber;
  }

  function taskOptionsMatchLocalTasks(options: TopBarTaskOption[], tasks: TaskResponse[]): boolean {
    const localOptions = options.filter((option) => !isTopBarGitHubIssueTaskOption(option));
    return replaceEqualDeep(localOptions, tasks) === localOptions;
  }

  function applyPickerTasks(tasks: TopBarTaskOption[], preserveUnknownSelection = false): void {
    const selectedId = picker.selectedTaskId.value;
    const previousTask = picker.tasks.value.find((task) => task.id === selectedId);
    picker.setTasks(tasks);
    if (
      !selectedId || isInlineNewTaskId(selectedId) ||
      tasks.some((task) => task.id === selectedId && task.isActive && task.status === "open")
    ) return;

    const materializedTask = previousTask && isTopBarGitHubIssueTaskOption(previousTask)
      ? tasks.find((task) => task.isActive && task.status === "open" &&
        containsSameGitHubIssue(task, previousTask))
      : undefined;
    if (materializedTask || previousTask || !preserveUnknownSelection) {
      picker.setSelectedTaskId(materializedTask?.id ?? null);
    }
  }

  function captureScopeContext(): () => boolean {
    const generation = scopeGeneration;
    const scopeKey = getScopeKey(scope.value);
    return () => generation === scopeGeneration && enabled.value && scopeKey === getScopeKey(scope.value);
  }

  function captureDialogContext(): () => boolean {
    const generation = dialogGeneration.value;
    return () => generation === dialogGeneration.value && enabled.value && picker.isDialogOpen.value;
  }

  function captureTaskSelectionContext(): () => boolean {
    const isCurrentDialog = captureDialogContext();
    const generation = selectionGeneration.value;
    return () => isCurrentDialog() && generation === selectionGeneration.value;
  }

  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated") return;
    if (event.action.type === "error" && enabled.value &&
        event.query === queryClient.getQueryCache().find({
          queryKey: userProjectsKeys.visibleProjects(scope.value), exact: true,
        }) && isApiErrorStatus(event.action.error, [403, 404])) {
      picker.setProjects([]);
      if (picker.selectedProjectId.value !== null) {
        invalidateTaskRequests();
        picker.setSelectedProjectId(null);
        picker.setSelectedTaskId(null);
        picker.setTasks([]);
        picker.setCreateTaskTitle("");
      }
      picker.setProjectsError(getErrorMessage(event.action.error));
      return;
    }
    const project = readProjectTasksQueryKey(event.query.queryKey);
    if (!project) return;
    const accessScope = event.query.queryKey[5];
    if (accessScope !== "project" && accessScope !== "own-time" && accessScope !== null) return;
    const isSelectedProject = enabled.value &&
      getScopeKey(project.scope) === getScopeKey(scope.value) &&
      project.projectId === picker.selectedProjectId.value &&
      (picker.selectedProject.value?.accessScope ?? null) === accessScope;
    if (event.action.type === "error" && isSelectedProject &&
        isApiErrorStatus(event.action.error, [403, 404])) {
      // A pending GitHub append may still hold the previously authorized tasks.
      taskRequestId++;
      picker.setTasks([]);
      picker.setSelectedTaskId(null);
      picker.setTasksError(getErrorMessage(event.action.error));
      hasLocalTaskError = true;
      isLoadingTasks.value = false;
    } else if (event.action.type === "success" && Array.isArray(event.query.state.data)) {
      const tasks = event.query.state.data as TaskResponse[];
      const optionsKey = timerKeys.projectTaskOptions(project.scope, project.projectId, accessScope);
      const cached = queryClient.getQueryData<LoadedTopBarTaskOptions>(optionsKey);
      if (cached && !taskOptionsMatchLocalTasks(cached.taskOptions, tasks)) {
        queryClient.removeQueries({ queryKey: optionsKey, exact: true });
      }
      if (isSelectedProject) {
        const githubOptions = picker.tasks.value.filter((option) =>
          isTopBarGitHubIssueTaskOption(option) && option.projectId === project.projectId &&
          !tasks.some((task) => containsSameGitHubIssue(task, option)),
        );
        applyPickerTasks([...tasks, ...githubOptions], true);
        if (hasLocalTaskError) {
          picker.setTasksError(null);
          hasLocalTaskError = false;
        }
      }
    }
  });
  function invalidateTaskRequests(): void {
    taskRequestId++;
    isLoadingTasks.value = false;
    hasLocalTaskError = false;
  }

  function invalidateDialogRequests(): void {
    dialogGeneration.value++;
    projectsRequestId++;
    githubProjectsRequestId++;
    isLoadingProjects.value = false;
    isLoadingGitHubProjects.value = false;
    invalidateTaskRequests();
  }

  watch([enabled, () => getScopeKey(scope.value)], () => {
    scopeGeneration++;
    invalidateDialogRequests();
    picker.setProjects([]);
    picker.setGitHubProjects([]);
    picker.setGitHubProjectAvailability("available");
    picker.setGitHubProjectsTruncated(false);
    picker.setGitHubProjectDraftCount(0);
    picker.setProjectsError(null);
    picker.setGitHubProjectsError(null);
    picker.setTasksError(null);
    picker.setTasks([]);
    picker.setSelectedProjectId(null);
    picker.setSelectedGitHubProjectId(null);
    picker.setSelectedTaskId(null);
    picker.setSelectedDescription("");
    picker.setCreateTaskTitle("");
  }, { flush: "sync" });
  watch(picker.isDialogOpen, invalidateDialogRequests, { flush: "sync" });
  watch([
    picker.selectedProjectId,
    picker.selectedGitHubProjectId,
    () => picker.selectedProject.value?.accessScope,
  ], invalidateTaskRequests, { flush: "sync" });
  watch([
    picker.selectedProjectId,
    picker.selectedGitHubProjectId,
    picker.selectedTaskId,
    () => picker.selectedProject.value?.accessScope,
  ], () => { selectionGeneration.value++; }, { flush: "sync" });
  onScopeDispose(() => {
    invalidateDialogRequests();
    unsubscribe();
  });

  function isQueryDataCurrent(queryKey: QueryKey): boolean {
    const queryState = queryClient.getQueryState(queryKey);

    return queryState?.status === "success" && queryState.fetchStatus === "idle" &&
      queryState.data !== undefined && !queryState.isInvalidated &&
      Date.now() - queryState.dataUpdatedAt < USER_LIST_QUERY_POLICY.staleTime;
  }

  function getTaskOptionsQueryKey(projectId: string): QueryKey {
    const project = picker.projects.value.find((project) => project.id === projectId);
    return timerKeys.projectTaskOptions(scope.value, projectId, project?.accessScope);
  }

  function getCachedTaskOptions(projectId: string): TopBarTaskOption[] | undefined {
    return queryClient.getQueryData<LoadedTopBarTaskOptions>(
      getTaskOptionsQueryKey(projectId),
    )?.taskOptions;
  }

  function setCachedTaskOptions(
    projectId: string,
    taskOptions: TopBarTaskOption[],
  ): void {
    queryClient.setQueryData<LoadedTopBarTaskOptions>(
      getTaskOptionsQueryKey(projectId),
      { errorMessage: null, taskOptions },
    );
  }

  async function ensureProjectsLoaded(): Promise<ProjectResponse[] | null> {
    if (!enabled.value) {
      throw new Error("Authentication is required to load visible projects.");
    }

    const requestId = ++projectsRequestId;
    const isCurrentDialog = captureDialogContext();
    const isCurrentRequest = () => requestId === projectsRequestId && isCurrentDialog();
    const requestScope = scope.value;
    isLoadingProjects.value = true;
    picker.setProjectsError(null);

    try {
      const previousProjectsById = new Map(
        picker.projects.value.map((project) => [project.id, project]),
      );
      const projects = await queryClient.fetchQuery({
        queryKey: userProjectsKeys.visibleProjects(requestScope),
        queryFn: () => client.listVisibleProjects(),
        staleTime: TIMER_OPTIONS_STALE_TIME,
      });

      if (!isCurrentRequest()) return null;

      for (const project of projects) {
        const previousProject = previousProjectsById.get(project.id);

        if (previousProject && (
          previousProject.source !== project.source ||
          previousProject.accessScope !== project.accessScope
        )) {
          queryClient.removeQueries({
            queryKey: getTaskOptionsQueryKey(project.id),
          });
        }
      }

      picker.setProjects(projects);
      return picker.projects.value;
    } catch (error) {
      if (!isCurrentRequest() || isCancelledError(error)) return null;
      picker.setProjectsError(getErrorMessage(error));
      throw error;
    } finally {
      if (isCurrentRequest()) isLoadingProjects.value = false;
    }
  }

  async function ensureGitHubProjectsLoaded(): Promise<boolean> {
    if (!enabled.value) {
      return false;
    }

    const requestId = ++githubProjectsRequestId;
    const isCurrentScope = captureScopeContext();
    const isCurrentDialog = captureDialogContext();
    const isCurrentRequest = () => requestId === githubProjectsRequestId && isCurrentDialog();
    const requestScope = scope.value;
    isLoadingGitHubProjects.value = true;
    picker.setGitHubProjectsError(null);

    try {
      const result = await queryClient.fetchQuery({
        queryKey: timerGithubKeys.boards(requestScope),
        queryFn: ({ signal }) => loadOrganizationGitHubProjects({ client, signal, isCurrentScope }),
        staleTime: TIMER_OPTIONS_STALE_TIME,
      });

      if (!isCurrentRequest()) return false;

      picker.setGitHubProjectAvailability(result.availability);
      picker.setGitHubProjectsError(result.errorMessage);
      picker.setGitHubProjectsTruncated(result.isTruncated);
      picker.setGitHubProjects(
        result.projects.map((project) => ({
          ...project,
          isGitHubProjectOption: true as const,
        })),
      );
      return true;
    } catch (error) {
      if (!isCurrentRequest() || isCancelledError(error)) return false;
      picker.setGitHubProjects([]);
      picker.setGitHubProjectsError(getErrorMessage(error));
      return true;
    } finally {
      if (isCurrentRequest()) isLoadingGitHubProjects.value = false;
    }
  }

  async function loadIssuesForGitHubProject(
    githubProjectId: string,
  ): Promise<TopBarTaskOption[]> {
    const requestId = ++taskRequestId;
    const isCurrentScope = captureScopeContext();
    const isCurrentDialog = captureDialogContext();
    const isCurrentRequest = () => requestId === taskRequestId && isCurrentDialog() &&
      picker.selectedGitHubProjectId.value === githubProjectId;
    const requestScope = scope.value;
    if (!isCurrentRequest()) return [];

    isLoadingTasks.value = true;
    picker.setTasksError(null);
    hasLocalTaskError = false;

    try {
      const result = await queryClient.fetchQuery({
        queryKey: timerGithubKeys.boardIssues(requestScope, githubProjectId),
        queryFn: ({ signal }) => loadGitHubProjectIssues({ client, githubProjectId, signal, isCurrentScope }),
        staleTime: TIMER_OPTIONS_STALE_TIME,
      });

      if (!isCurrentRequest()) {
        return picker.tasks.value;
      }

      const options: TopBarTaskOption[] = result.issues.map((issue) => ({
        accessScope: "project",
        capabilities: { canManageTasks: true },
        createdAt: issue.updatedAt,
        defaultBillableForTimeEntries: true,
        githubIssue: issue.githubIssue,
        id: getGitHubProjectIssueTaskOptionId(issue.githubIssue),
        isActive: true,
        isGitHubProjectIssueOption: true as const,
        issueTitle: issue.issueTitle,
        projectId: "",
        status: "open",
        title: issue.issueTitle,
        updatedAt: issue.updatedAt,
        workspaceId: "",
      }));

      picker.setGitHubProjectDraftCount(result.draftCount);
      picker.setTasks(options);
      picker.setTasksError(result.errorMessage);
      return options;
    } catch (error) {
      if (!isCurrentRequest() || isCancelledError(error)) return picker.tasks.value;
      picker.setTasks([]);
      picker.setTasksError(getErrorMessage(error));
      throw error;
    } finally {
      if (isCurrentRequest()) isLoadingTasks.value = false;
    }
  }

  async function loadTasksForProject(projectId: string): Promise<TopBarTaskOption[]> {
    const requestId = ++taskRequestId;

    if (!enabled.value) {
      throw new Error("Authentication is required to load project tasks.");
    }

    isLoadingTasks.value = true;
    picker.setTasksError(null);
    hasLocalTaskError = false;

    const requestScope = scope.value;
    const isCurrentScope = captureScopeContext();
    const isCurrentDialog = captureDialogContext();
    const project = picker.projects.value.find((project) => project.id === projectId);
    const isCurrentRequest = () => requestId === taskRequestId && isCurrentDialog() &&
      picker.selectedProjectId.value === projectId &&
      picker.projects.value.find((candidate) => candidate.id === projectId)?.accessScope === project?.accessScope;

    try {
      const hasProjectMetadata = project !== undefined;
      const optionsKey = timerKeys.projectTaskOptions(requestScope, projectId, project?.accessScope);
      const rawKey = userProjectsKeys.projectTasks(requestScope, projectId, project?.accessScope);
      const cachedLocalTasks = queryClient.getQueryData<TaskResponse[]>(rawKey);
      const cachedTaskOptions = isQueryDataCurrent(optionsKey) && isQueryDataCurrent(rawKey)
        ? queryClient.getQueryData<LoadedTopBarTaskOptions>(optionsKey)?.taskOptions
        : undefined;

      if (cachedTaskOptions && hasProjectMetadata && cachedLocalTasks &&
          taskOptionsMatchLocalTasks(cachedTaskOptions, cachedLocalTasks)) {
        picker.setTasksError(null);
        applyPickerTasks(cachedTaskOptions);
        return cachedTaskOptions;
      }

      const fetchLocalTasks = async (): Promise<TaskResponse[] | undefined> => {
        await queryClient.fetchQuery({
          queryKey: rawKey,
          queryFn: () => client.listProjectTasks(projectId),
          staleTime: isQueryDataCurrent(rawKey) ? USER_LIST_QUERY_POLICY.staleTime : 0,
        });
        if (!isCurrentRequest()) return undefined;
        // The successful response may be structurally shared with previous query data.
        const state = queryClient.getQueryState<TaskResponse[]>(rawKey);
        if (state?.status === "error") throw state.error;
        return state?.data;
      };

      let localTasks = await fetchLocalTasks();
      while (isCurrentRequest() && localTasks !== undefined) {
        const { errorMessage, taskOptions } = await appendGitHubIssueOptions(
          projectId, localTasks, requestScope, isCurrentScope,
        );
        if (!isCurrentRequest()) break;

        // A newer shared task read can settle while GitHub pages are loading.
        // Rebuild against that read rather than publishing the older local list.
        const latestState = queryClient.getQueryState<TaskResponse[]>(rawKey);
        if (!latestState) break;
        if (latestState.fetchStatus !== "idle" || latestState.isInvalidated) {
          localTasks = await fetchLocalTasks();
          continue;
        }
        if (latestState.status === "error") throw latestState.error;
        if (latestState.data !== localTasks) {
          if (!latestState.data) break;
          localTasks = latestState.data;
          continue;
        }
        if (errorMessage === null && hasProjectMetadata) {
          queryClient.setQueryData<LoadedTopBarTaskOptions>(optionsKey, { errorMessage, taskOptions });
        }
        applyPickerTasks(taskOptions);
        picker.setTasksError(errorMessage);
        return taskOptions;
      }
      return picker.tasks.value;
    } catch (error) {
      if (!isCurrentRequest() || isCancelledError(error)) return picker.tasks.value;
      picker.setTasks([]);
      picker.setTasksError(getErrorMessage(error));
      hasLocalTaskError = true;
      throw error;
    } finally {
      if (isCurrentRequest()) isLoadingTasks.value = false;
    }
  }

  async function appendGitHubIssueOptions(
    projectId: string,
    localTasks: TaskResponse[],
    requestScope: UserServerStateScope,
    isCurrentScope: () => boolean,
  ): Promise<LoadedTopBarTaskOptions> {
    const project =
      picker.projects.value.find((candidate) => candidate.id === projectId) ??
      null;
    const selectedContextGitHubIssue =
      picker.selectedProjectId.value === projectId
        ? picker.selectedContextGitHubIssue.value
        : null;

    return appendUnsyncedProjectGitHubIssueOptions({
      client,
      fetchPage: (page) => {
        if (!isCurrentScope()) throw new DOMException("The authenticated scope changed.", "AbortError");
        return fetchCachedProjectGitHubIssuePage({ client, page, queryClient, scope: requestScope });
      },
      hasKnownGitHubIssueSource: selectedContextGitHubIssue !== null,
      knownSyncedGitHubIssues: selectedContextGitHubIssue
        ? [selectedContextGitHubIssue]
        : [],
      localTaskOptions: localTasks,
      localTasks,
      mapGitHubIssue(issue): GitHubIssueTaskOption {
        if (!project) {
          throw new Error("GitHub issue options require a visible project.");
        }

        return {
          accessScope: project.accessScope,
          capabilities: project.capabilities,
          createdAt: issue.updatedAt,
          defaultBillableForTimeEntries: project.defaultBillableForTasks,
          githubIssue: issue.githubIssue,
          id: getGitHubIssueTaskOptionId(issue.githubIssue),
          isActive: true,
          isGitHubIssueOption: true,
          issueTitle: issue.issueTitle,
          projectId: issue.projectId,
          status: "open",
          title: issue.issueTitle,
          updatedAt: issue.updatedAt,
          workspaceId: project.workspaceId,
        };
      },
      project,
    });
  }

  return {
    beginDialogContext: invalidateDialogRequests,
    captureDialogContext,
    captureScopeContext,
    captureTaskSelectionContext,
    ensureGitHubProjectsLoaded,
    ensureProjectsLoaded,
    getCachedTaskOptions,
    isLoadingGitHubProjects,
    isLoadingProjects,
    isLoadingTasks,
    loadIssuesForGitHubProject,
    loadTasksForProject,
    setCachedTaskOptions,
  };
}

export type TopBarTaskOptions = ReturnType<typeof useTopBarTaskOptions>;
