import { isProjectTaskCollectionDenied } from "@/lib/project-task-batch";
import {
  createManualTimeEntrySchema,
  type ProjectResponse,
  type TaskResponse,
  type TimeEntryResponse,
} from "@gitiempo/shared";
import { getErrorMessage, type ConfirmLike, type ToastLike } from "@gitiempo/web-shared";
import { isApiErrorStatus } from "@gitiempo/web-shared/http";
import { useQueryClient } from "@tanstack/vue-query";
import { computed, onScopeDispose, ref, watch, type ComputedRef, type Ref } from "vue";

import { getScopeKey, readProjectTasksQueryKey, readVisibleProjectsQueryKey, type UserServerStateScope } from "@/lib/query-keys";
import type { TimeEntriesClient } from "@/services/time-entries-client";

import {
  isGitHubIssueTaskLookupOption,
  isNewTaskLookupOption,
  isTaskLookupOption,
  toEntryTaskOption,
  toTaskLookupOption,
  type TaskLookupValue,
} from "./time-entry-task-lookup";
import type {
  useTimeEntryDialog,
  ValidatedTimeEntryDialogInput,
} from "./useTimeEntryDialog";
import { useTimeEntryDeleteConfirmation } from "./useTimeEntryDeleteConfirmation";
import { useTimeEntryDialogTaskCreation } from "./useTimeEntryDialogTaskCreation";
import type { useTimeEntryMutations } from "./useTimeEntryMutations";
import type { useTimeEntryTaskOptions } from "./useTimeEntryTaskOptions";

interface UseTimeEntryDialogWorkflowOptions {
  client: TimeEntriesClient;
  confirm: ConfirmLike;
  dialog: ReturnType<typeof useTimeEntryDialog>;
  ensureProjectsLoaded(force?: boolean): Promise<ProjectResponse[]>;
  mutations: ReturnType<typeof useTimeEntryMutations>;
  projectsError: Ref<unknown>;
  scope: ComputedRef<UserServerStateScope>;
  taskOptions: ReturnType<typeof useTimeEntryTaskOptions>;
  toast: ToastLike;
  visibleProjects: ComputedRef<ProjectResponse[]>;
}

export function useTimeEntryDialogWorkflow({
  client,
  confirm,
  dialog,
  ensureProjectsLoaded,
  mutations,
  projectsError,
  scope,
  taskOptions,
  toast,
  visibleProjects,
}: UseTimeEntryDialogWorkflowOptions) {
  const taskCreation = useTimeEntryDialogTaskCreation({
    client,
    dialog,
    scope,
    taskOptions,
    toast,
    visibleProjects,
  });
  const deleteConfirmation = useTimeEntryDeleteConfirmation({
    confirm,
    dialog,
    mutations,
  });
  const isSavingDialogFlow = computed(
    () => mutations.isSavingDialog.value || taskCreation.isCreatingTask.value,
  );
  const queryClient = useQueryClient();
  const isReconcilingTaskTarget = ref(false);
  const isOwnTimeVisibilityPending = computed(() => {
    const project = visibleProjects.value.find(({ id }) => id === dialog.dialogProjectId.value);
    return dialog.isDialogOpen.value && project?.accessScope === "own-time" && taskOptions.isVisibilityPending.value;
  });
  const isReconcilingDialogTarget = computed(() => isReconcilingTaskTarget.value || isOwnTimeVisibilityPending.value);
  const requiresTargetVerification = ref(false);
  let dialogScopeRefreshId = 0;
  watch(
    [dialog.isDialogOpen, dialog.dialogMode, dialog.dialogProjectId,
      () => dialog.editingEntry.value?.id, () => getScopeKey(scope.value)],
    () => {
      dialogScopeRefreshId += 1;
      isReconcilingTaskTarget.value = false;
      requiresTargetVerification.value = false;
    },
    { flush: "sync" },
  );
  watch(() => getScopeKey(scope.value), () => {
    if (dialog.isDialogOpen.value) dialog.closeDialog();
  }, { flush: "sync" });
  const canCreateDialogTask = computed(() => {
    const projectId = dialog.dialogProjectId.value;

    return visibleProjects.value.some(
      (project) =>
        project.id === projectId && project.capabilities.canManageTasks,
    );
  });

  function refreshDialogTaskSuggestions(query = ""): void {
    const entry = dialog.editingEntry.value;
    const ownTime = visibleProjects.value.some(({ id, accessScope }) => id === dialog.dialogProjectId.value && accessScope === "own-time");
    const options = ownTime && requiresTargetVerification.value ? [] : dialog.dialogTaskOptions.value;
    const suggestions = entry && entry.projectId === dialog.dialogProjectId.value &&
      !isProjectCollectionDenied() && !options.some((task) => task.id === entry.taskId)
      ? [...options, toEntryTaskOption(entry)]
      : options;
    dialog.updateTaskSuggestions(
      query,
      suggestions,
      canCreateDialogTask.value,
    );
  }

  watch(isOwnTimeVisibilityPending, (pending) => {
    if (pending) {
      requiresTargetVerification.value = true;
      refreshDialogTaskSuggestions();
    }
  }, { flush: "sync" });

  function clearUnauthorizedNewTaskSelection(): void {
    if (canCreateDialogTask.value || !isNewTaskLookupOption(dialog.dialogTaskValue.value)) {
      return;
    }

    dialog.setTaskValue(null);
    dialog.setNewTaskTitle("");
  }

  function isOriginalEntryTask(task: TaskLookupValue): boolean {
    const entry = dialog.editingEntry.value;
    return entry !== null && dialog.dialogMode.value === "edit" &&
      entry.projectId === dialog.dialogProjectId.value &&
      isTaskLookupOption(task) && task.id === entry.taskId;
  }

  function isProjectCollectionDenied(): boolean {
    return isApiErrorStatus(projectsError.value, [403, 404]);
  }
  watch([projectsError, dialog.isDialogOpen], () => {
    if (dialog.isDialogOpen.value && isProjectCollectionDenied()) dialog.setProjectId(null);
  });

  async function reconcileDialogTargetAfterProjectRefresh(
    nextProjects: ProjectResponse[],
    previousProjects: ProjectResponse[],
    refreshed: boolean,
  ): Promise<void> {
    const projectId = dialog.dialogProjectId.value;

    if (!dialog.isDialogOpen.value || !projectId) {
      return;
    }
    if (isProjectCollectionDenied()) {
      dialog.setProjectId(null);
      return;
    }

    const previousProject = previousProjects.find((project) => project.id === projectId);
    const nextProject = nextProjects.find((project) => project.id === projectId);

    // Only clear a current selection after an authoritative visible-projects
    // update removes it. This keeps edit/create state during an ordinary
    // refetch while preventing a dialog from retaining a target after access
    // to its workspace or project is revoked.
    if (previousProject && !nextProject) {
      if (dialog.dialogMode.value === "create") {
        dialog.setProjectId(null);
        return;
      }

      const refreshId = ++dialogScopeRefreshId;
      isReconcilingTaskTarget.value = true;
      try {
        const projects = await ensureProjectsLoaded();

        if (
          refreshId === dialogScopeRefreshId &&
          dialog.isDialogOpen.value &&
          dialog.dialogProjectId.value === projectId &&
          !projects.some((project) => project.id === projectId)
        ) {
          dialog.setProjectId(null);
        }
      } catch {
        // Do not clear an existing entry while its authoritative access check failed.
      } finally {
        if (refreshId === dialogScopeRefreshId) {
          isReconcilingTaskTarget.value = false;
        }
      }
      return;
    }

    if (!previousProject || !nextProject) return;
    const accessChanged = previousProject.accessScope !== nextProject.accessScope ||
      previousProject.capabilities.canManageTasks !== nextProject.capabilities.canManageTasks;
    const ownTimeRefresh = refreshed && nextProject.accessScope === "own-time";
    const targetChanged = previousProject !== nextProject;
    if (!targetChanged && !(refreshed && requiresTargetVerification.value) && !ownTimeRefresh) return;
    if (isReconcilingTaskTarget.value && !accessChanged && !ownTimeRefresh) return;

    const refreshId = ++dialogScopeRefreshId;
    isReconcilingTaskTarget.value = true;
    requiresTargetVerification.value = true;
    if (accessChanged || ownTimeRefresh) {
      dialog.setTaskOptions([]);
      refreshDialogTaskSuggestions();
    }
    if (!ownTimeRefresh) taskOptions.invalidateProjectTaskOptions(projectId);

    try {
      const options = await loadDialogProjectTasks(projectId, ownTimeRefresh);
      const selectedTask = dialog.dialogTaskValue.value;

      if (
        refreshId === dialogScopeRefreshId &&
        !isOwnTimeVisibilityPending.value &&
        dialog.isDialogOpen.value &&
        dialog.dialogProjectId.value === projectId &&
        visibleProjects.value.some((project) => project.id === projectId) &&
        isTaskLookupOption(selectedTask) &&
        !isOriginalEntryTask(selectedTask) &&
        !options.some((task) => task.id === selectedTask.id)
      ) {
        dialog.setTaskValue(null);
      }
      if (refreshId === dialogScopeRefreshId && !isOwnTimeVisibilityPending.value && dialog.isDialogOpen.value &&
          dialog.dialogProjectId.value === projectId) {
        requiresTargetVerification.value = false;
        refreshDialogTaskSuggestions();
      }
    } catch (error) {
      if (
        isApiErrorStatus(error, [403, 404]) &&
        !isOwnTimeVisibilityPending.value &&
        refreshId === dialogScopeRefreshId &&
        dialog.isDialogOpen.value &&
        dialog.dialogProjectId.value === projectId
      ) {
        if (!isOriginalEntryTask(dialog.dialogTaskValue.value)) dialog.setTaskValue(null);
        dialog.setNewTaskTitle("");
        refreshDialogTaskSuggestions();
      }
      if (refreshId === dialogScopeRefreshId && dialog.isDialogOpen.value &&
          dialog.dialogProjectId.value === projectId) {
        // Keep the draft on a transient error, but don't offer old suggestions
        // or let a replacement be saved without a successful task lookup.
        refreshDialogTaskSuggestions();
      }
    } finally {
      if (refreshId === dialogScopeRefreshId) {
        isReconcilingTaskTarget.value = false;
      }
    }
  }

  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    const projectsScope = readVisibleProjectsQueryKey(event.query.queryKey);
    if (event.type === "removed" && projectsScope &&
        getScopeKey(projectsScope) === getScopeKey(scope.value)) {
      if (dialog.isDialogOpen.value) dialog.closeDialog();
      return;
    }
    if (event.type !== "updated") return;
    if (projectsScope && event.action.type === "success" &&
        getScopeKey(projectsScope) === getScopeKey(scope.value)) {
      return;
    }

    const projectKey = readProjectTasksQueryKey(event.query.queryKey);
    const project = visibleProjects.value.find(({ id }) => id === dialog.dialogProjectId.value);
    if (!projectKey || !project || !dialog.isDialogOpen.value ||
        dialog.isLoadingDialogTasks.value || isReconcilingDialogTarget.value ||
        getScopeKey(projectKey.scope) !== getScopeKey(scope.value) ||
        projectKey.projectId !== project.id || projectKey.accessScope !== project.accessScope) {
      return;
    }

    if (event.action.type === "error" && isProjectTaskCollectionDenied(event.action.error)) {
      dialog.setTaskOptions([]);
      dialog.setTasksError(getErrorMessage(event.action.error));
      if (!isOriginalEntryTask(dialog.dialogTaskValue.value)) dialog.setTaskValue(null);
      refreshDialogTaskSuggestions();
      return;
    }
    if (event.action.type !== "success" || event.action.manual || !Array.isArray(event.query.state.data)) return;

    const tasks = event.query.state.data as TaskResponse[];
    const options = tasks.filter((task) => task.isActive && task.status === "open").map(toTaskLookupOption);
    const githubOptions = project.accessScope === "project"
      ? dialog.dialogTaskOptions.value.filter((option) => isGitHubIssueTaskLookupOption(option) &&
          !tasks.some((task) => task.githubIssue &&
            task.githubIssue.githubRepo.toLowerCase() === option.githubIssue.githubRepo.toLowerCase() &&
            task.githubIssue.issueNumber === option.githubIssue.issueNumber))
      : [];
    const nextOptions = [...options, ...githubOptions];
    dialog.setTaskOptions(nextOptions);
    const selectedTask = dialog.dialogTaskValue.value;
    if (isTaskLookupOption(selectedTask) && !isNewTaskLookupOption(selectedTask) &&
        !isOriginalEntryTask(selectedTask) && !nextOptions.some(({ id }) => id === selectedTask.id)) {
      dialog.setTaskValue(null);
    }
    requiresTargetVerification.value = false;
    dialog.setTasksError(null);
    refreshDialogTaskSuggestions();
  });
  onScopeDispose(unsubscribe);

  watch([visibleProjects, taskOptions.authoritativeProjectsRevision], ([nextProjects, revision], [previousProjects, previousRevision]) => {
    void reconcileDialogTargetAfterProjectRefresh(nextProjects, previousProjects, revision !== previousRevision);
  });

  watch(
    [() => dialog.dialogProjectId.value, canCreateDialogTask],
    () => {
      clearUnauthorizedNewTaskSelection();

      if (dialog.dialogProjectId.value) {
        refreshDialogTaskSuggestions();
      }
    },
  );

  async function loadDialogProjectTasks(projectId: string, authoritativeOwnTime = false) {
    return taskOptions.loadTargetProjectTaskOptions(projectId, dialog, {
      trackableOnly: true,
      authoritativeOwnTime,
    });
  }

  async function setDialogProjectId(projectId: string | null): Promise<void> {
    dialog.setProjectId(projectId);

    if (!projectId) {
      return;
    }

    const refreshId = ++dialogScopeRefreshId;
    isReconcilingTaskTarget.value = false;
    requiresTargetVerification.value = true;
    try {
      await loadDialogProjectTasks(projectId);

      if (refreshId === dialogScopeRefreshId && !isOwnTimeVisibilityPending.value && dialog.dialogProjectId.value === projectId) {
        requiresTargetVerification.value = false;
        refreshDialogTaskSuggestions();
      }
    } catch {
      // Dialog keeps the request error visible for retryable correction.
    }
  }

  function isUnverifiedOwnTimeTask(value: TaskLookupValue): boolean {
    const project = visibleProjects.value.find(({ id }) => id === dialog.dialogProjectId.value);
    return project?.accessScope === "own-time" && isTaskLookupOption(value) && !isOriginalEntryTask(value) &&
      (isOwnTimeVisibilityPending.value || requiresTargetVerification.value || !dialog.dialogTaskOptions.value.some(({ id }) => id === value.id));
  }

  function setDialogTaskValue(value: TaskLookupValue): void {
    if (isUnverifiedOwnTimeTask(value)) return;
    if (isNewTaskLookupOption(value) && !canCreateDialogTask.value) {
      dialog.setTaskValue(null);
      dialog.setNewTaskTitle("");
      refreshDialogTaskSuggestions();
      return;
    }

    dialog.setTaskValue(value);

    if (dialog.dialogMode.value === "create" && isNewTaskLookupOption(value)) {
      dialog.setIsBillable(
        taskCreation.getProjectDefaultBillable(dialog.dialogProjectId.value),
      );
    }
  }

  function handleDialogTaskSearch(query: string): void {
    refreshDialogTaskSuggestions(query);
  }

  async function openCreateDialog(day: string | null = null): Promise<void> {
    dialog.openCreateDialogState(day);

    try {
      await ensureProjectsLoaded();
    } catch {
      // Create mode can still open with the visible request error state.
    }
  }

  async function openEditDialog(entry: TimeEntryResponse): Promise<void> {
    dialog.openEditDialogState(entry);
    let refreshId = dialogScopeRefreshId;

    try {
      const projects = await ensureProjectsLoaded();

      if (!dialog.isDialogOpen.value || dialog.editingEntry.value?.id !== entry.id ||
          dialog.dialogProjectId.value !== entry.projectId) {
        return;
      }

      if (!projects.some((project) => project.id === entry.projectId)) {
        dialog.setProjectId(null);
        return;
      }

      refreshId = dialogScopeRefreshId;
      dialog.setTaskFromEntryFallback(entry);
      const options = await loadDialogProjectTasks(entry.projectId);

      if (
        refreshId === dialogScopeRefreshId && dialog.editingEntry.value?.id === entry.id &&
        dialog.dialogProjectId.value === entry.projectId &&
        isOriginalEntryTask(dialog.dialogTaskValue.value)
      ) {
        dialog.setTaskValue(
          options.find((task) => task.id === entry.taskId) ?? {
            id: entry.task.id,
            isActive: true,
            projectId: entry.projectId,
            title: entry.task.title,
          },
        );
        refreshDialogTaskSuggestions();
      }
    } catch {
      if (
        refreshId === dialogScopeRefreshId && dialog.editingEntry.value?.id === entry.id &&
        dialog.dialogProjectId.value === entry.projectId &&
        (dialog.dialogTaskValue.value === null || isOriginalEntryTask(dialog.dialogTaskValue.value))
      ) {
        dialog.setTaskFromEntryFallback(entry);
      }
    }
  }

  async function saveDialog(): Promise<void> {
    if (isReconcilingDialogTarget.value || dialog.isLoadingDialogTasks.value) {
      return;
    }

    if (isUnverifiedOwnTimeTask(dialog.dialogTaskValue.value) ||
        (requiresTargetVerification.value && isTaskLookupOption(dialog.dialogTaskValue.value) &&
          !isOriginalEntryTask(dialog.dialogTaskValue.value) &&
          !isNewTaskLookupOption(dialog.dialogTaskValue.value))) {
      dialog.setRequestError("Task access could not be verified. Refresh projects or select the project again.");
      return;
    }

    const validationResult = dialog.validateDialog();

    if (!validationResult) {
      return;
    }

    if (isProjectCollectionDenied() ||
      (!isOriginalEntryTask(dialog.dialogTaskValue.value) &&
        !visibleProjects.value.some((project) => project.id === dialog.dialogProjectId.value))) {
      dialog.setProjectId(null);
      return;
    }

    dialog.setRequestError(null);
    let validInput: ValidatedTimeEntryDialogInput;

    if (validationResult.kind === "new-task") {
      const createdTask = await taskCreation.createDialogTaskFromSelection(
        validationResult.taskTitle,
      );

      if (!createdTask) {
        return;
      }

      const parsedEntryInput = createManualTimeEntrySchema.safeParse({
        ...validationResult.draftInput,
        taskId: createdTask.id,
      });

      if (!parsedEntryInput.success) {
        dialog.setRequestError("Time entry values are invalid.");
        return;
      }

      validInput = {
        ...parsedEntryInput.data,
        isBillable: validationResult.draftInput.isBillable,
      };
    } else {
      validInput = validationResult.input;
    }

    const result = await mutations.saveDialogEntry({
      editingEntry: dialog.editingEntry.value,
      input: validInput,
      mode: dialog.dialogMode.value,
      selectedTask: dialog.activeDialogTask.value,
    });

    if (result.materializedTask) {
      taskOptions.invalidateProjectTaskOptions(result.materializedTask.projectId);

      if (isGitHubIssueTaskLookupOption(dialog.activeDialogTask.value)) {
        dialog.setTaskValue(toTaskLookupOption(result.materializedTask));
      }
    }

    if (result.errorMessage) {
      dialog.setRequestError(result.errorMessage);
      return;
    }

    dialog.closeDialog();
  }

  return {
    handleDialogTaskSearch,
    canCreateDialogTask,
    isDeletingDialogEntry: deleteConfirmation.isDeletingDialogEntry,
    isReconcilingDialogTarget,
    isSavingDialogFlow,
    openCreateDialog,
    openEditDialog,
    requestDeleteDialogEntry: deleteConfirmation.requestDeleteDialogEntry,
    requestDeleteEntry: deleteConfirmation.requestDeleteEntry,
    saveDialog,
    setDialogProjectId,
    setDialogTaskValue,
  };
}
