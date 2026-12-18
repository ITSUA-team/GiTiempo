import {
  createManualTimeEntrySchema,
  type ProjectResponse,
  type TimeEntryResponse,
} from "@gitiempo/shared";
import type { ConfirmLike, ToastLike } from "@gitiempo/web-shared";
import { isApiErrorStatus } from "@gitiempo/web-shared/http";
import { computed, ref, watch, type ComputedRef, type Ref } from "vue";

import { getScopeKey, type UserServerStateScope } from "@/lib/query-keys";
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
  const isReconcilingDialogTarget = ref(false);
  let dialogScopeRefreshId = 0;
  watch(
    [dialog.isDialogOpen, dialog.dialogMode, dialog.dialogProjectId,
      () => dialog.editingEntry.value?.id, () => getScopeKey(scope.value)],
    () => {
      dialogScopeRefreshId += 1;
      isReconcilingDialogTarget.value = false;
    },
    { flush: "sync" },
  );
  const canCreateDialogTask = computed(() => {
    const projectId = dialog.dialogProjectId.value;

    return visibleProjects.value.some(
      (project) =>
        project.id === projectId && project.capabilities.canManageTasks,
    );
  });

  function refreshDialogTaskSuggestions(query = ""): void {
    const entry = dialog.editingEntry.value;
    const options = dialog.dialogTaskOptions.value;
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
  ): Promise<void> {
    const refreshId = ++dialogScopeRefreshId;
    isReconcilingDialogTarget.value = false;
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

      isReconcilingDialogTarget.value = true;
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
          isReconcilingDialogTarget.value = false;
        }
      }
      return;
    }

    if (!previousProject || !nextProject ||
        (dialog.dialogMode.value === "edit" && previousProject === nextProject)) {
      return;
    }

    // A project can remain visible while one formerly owned task stops being
    // eligible. Refresh both create and edit targets; the original owned entry
    // can still be edited without replacing its historical task.
    isReconcilingDialogTarget.value = true;
    taskOptions.invalidateProjectTaskOptions(projectId);

    try {
      const options = await loadDialogProjectTasks(projectId);
      const selectedTask = dialog.dialogTaskValue.value;

      if (
        refreshId === dialogScopeRefreshId &&
        dialog.isDialogOpen.value &&
        dialog.dialogProjectId.value === projectId &&
        visibleProjects.value.some((project) => project.id === projectId) &&
        isTaskLookupOption(selectedTask) &&
        !isOriginalEntryTask(selectedTask) &&
        !options.some((task) => task.id === selectedTask.id)
      ) {
        dialog.setTaskValue(null);
      }
      if (refreshId === dialogScopeRefreshId && dialog.isDialogOpen.value &&
          dialog.dialogProjectId.value === projectId) {
        refreshDialogTaskSuggestions();
      }
    } catch (error) {
      if (
        isApiErrorStatus(error, [403, 404]) &&
        refreshId === dialogScopeRefreshId &&
        dialog.isDialogOpen.value &&
        dialog.dialogProjectId.value === projectId
      ) {
        if (!isOriginalEntryTask(dialog.dialogTaskValue.value)) dialog.setTaskValue(null);
        dialog.setNewTaskTitle("");
        refreshDialogTaskSuggestions();
      }
      // Transient failures do not prove that an existing selection is unauthorized.
    } finally {
      if (refreshId === dialogScopeRefreshId) {
        isReconcilingDialogTarget.value = false;
      }
    }
  }

  watch(visibleProjects, (nextProjects, previousProjects) => {
    void reconcileDialogTargetAfterProjectRefresh(nextProjects, previousProjects);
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

  async function loadDialogProjectTasks(projectId: string) {
    return taskOptions.loadTargetProjectTaskOptions(projectId, dialog, {
      trackableOnly: true,
    });
  }

  async function setDialogProjectId(projectId: string | null): Promise<void> {
    dialog.setProjectId(projectId);

    if (!projectId) {
      return;
    }

    const refreshId = dialogScopeRefreshId;
    try {
      await loadDialogProjectTasks(projectId);

      if (refreshId === dialogScopeRefreshId && dialog.dialogProjectId.value === projectId) {
        refreshDialogTaskSuggestions();
      }
    } catch {
      // Dialog keeps the request error visible for retryable correction.
    }
  }

  function setDialogTaskValue(value: TaskLookupValue): void {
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
      const options = await loadDialogProjectTasks(entry.projectId);

      if (
        refreshId === dialogScopeRefreshId && dialog.editingEntry.value?.id === entry.id &&
        dialog.dialogProjectId.value === entry.projectId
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
        dialog.dialogProjectId.value === entry.projectId
      ) {
        dialog.setTaskFromEntryFallback(entry);
      }
    }
  }

  async function saveDialog(): Promise<void> {
    if (isReconcilingDialogTarget.value || dialog.isLoadingDialogTasks.value) {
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
