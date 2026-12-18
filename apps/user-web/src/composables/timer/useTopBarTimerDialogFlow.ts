import { createAppToast, type ToastLike } from '@gitiempo/web-shared';
import { type ComputedRef } from 'vue';

import type { useTopBarTaskCreation } from './useTopBarTaskCreation';
import type { useTopBarTaskOptions } from './useTopBarTaskOptions';
import type { TopBarTaskPicker } from './useTopBarTaskPicker';
import type { useTopBarTimerActions } from './useTopBarTimerActions';
import type { TopBarTimerSelectionUpdate } from './useTopBarTimerSelectionUpdate';
import type { TopBarTimerSummary } from './useTopBarTimerSummary';

interface UseTopBarTimerDialogFlowOptions {
  hasRunningTimerChanges: ComputedRef<boolean>;
  isNewTaskSelected: ComputedRef<boolean>;
  isTimerRunning: ComputedRef<boolean>;
  picker: TopBarTaskPicker;
  selectionUpdate: TopBarTimerSelectionUpdate;
  summary: TopBarTimerSummary;
  taskCreation: ReturnType<typeof useTopBarTaskCreation>;
  taskOptions: ReturnType<typeof useTopBarTaskOptions>;
  timerActions: ReturnType<typeof useTopBarTimerActions>;
  toast: ToastLike;
}

export function useTopBarTimerDialogFlow({
  hasRunningTimerChanges,
  isNewTaskSelected,
  isTimerRunning,
  picker,
  selectionUpdate,
  summary,
  taskCreation,
  taskOptions,
  timerActions,
  toast,
}: UseTopBarTimerDialogFlowOptions) {
  const appToast = createAppToast(toast);

  function clearDialogActionErrors(): void {
    selectionUpdate.clearSelectionUpdateError();
    timerActions.clearTimerActionError();
  }

  async function loadTasksIntoPicker(projectId: string): Promise<void> {
    const isCurrentDialog = taskOptions.captureDialogContext();
    try {
      await taskOptions.loadTasksForProject(projectId);
    } catch (error) {
      if (!isCurrentDialog() || picker.selectedProjectId.value !== projectId) return;
      appToast.showErrorToast({
        detail: 'Refresh and try again.',
        error,
        logContext: { action: 'load-project-tasks', feature: 'top-bar-timer' },
        summary: 'Could not load tasks',
      });
    }
  }

  async function openDialog(): Promise<void> {
    clearDialogActionErrors();
    picker.openTaskPicker(summary.getDialogSelectionFromCurrentState());
    taskOptions.beginDialogContext();
    const isCurrentDialog = taskOptions.captureDialogContext();
    const initialProjectId = picker.selectedProjectId.value;

    if (summary.isCrossWorkspaceTimer.value) {
      picker.setTasks([]);
      return;
    }

    try {
      const [projects, githubProjectsLoaded] = await Promise.all([
        taskOptions.ensureProjectsLoaded(),
        taskOptions.ensureGitHubProjectsLoaded(),
      ]);
      if (!isCurrentDialog() || projects === null || !githubProjectsLoaded ||
          picker.selectedProjectId.value !== initialProjectId || picker.selectedGitHubProjectId.value !== null) return;

      if (initialProjectId) {
        await taskOptions.loadTasksForProject(initialProjectId);
      } else {
        picker.setTasks([]);
      }
    } catch (error) {
      if (!isCurrentDialog()) return;
      appToast.showErrorToast({
        detail: 'Refresh and try again.',
        error,
        logContext: { action: 'open-task-picker', feature: 'top-bar-timer' },
        summary: 'Could not load timer task options',
      });
    }
  }

  function closeDialog(): void {
    clearDialogActionErrors();
    picker.closeDialog();
  }

  function setSelectedGitHubProjectId(githubProjectId: string | null): void {
    if (summary.isCrossWorkspaceTimer.value) {
      return;
    }

    clearDialogActionErrors();
    picker.setSelectedTaskId(null);
    picker.setSelectedGitHubProjectId(githubProjectId);

    if (githubProjectId === null) {
      picker.setTasks([]);
      return;
    }

    const isCurrentDialog = taskOptions.captureDialogContext();
    void taskOptions
      .loadIssuesForGitHubProject(githubProjectId)
      .catch((error: unknown) => {
        if (!isCurrentDialog() || picker.selectedGitHubProjectId.value !== githubProjectId) return;
        appToast.showErrorToast({
          detail: 'Refresh and try again.',
          error,
          logContext: {
            action: 'load-github-project-issues',
            feature: 'top-bar-timer',
          },
          summary: 'Could not load GitHub project issues',
        });
      });
  }

  function setSelectedProjectId(projectId: string | null): void {
    if (summary.isCrossWorkspaceTimer.value) {
      return;
    }

    if (projectId !== null && !picker.activeProjects.value.some((project) => project.id === projectId)) {
      return;
    }

    clearDialogActionErrors();
    const shouldClearSelectedTask =
      picker.selectedProjectId.value !== projectId;

    picker.setSelectedProjectId(projectId);

    if (shouldClearSelectedTask) {
      picker.setSelectedTaskId(null);
    }

    if (projectId === null) {
      picker.setTasks([]);
      picker.setTasksError(null);
      return;
    }

    void loadTasksIntoPicker(projectId);
  }

  function setSelectedTaskId(taskId: string | null): void {
    if (summary.isCrossWorkspaceTimer.value) {
      return;
    }

    clearDialogActionErrors();
    picker.setSelectedTaskId(taskId);
  }

  function setSelectedDescription(description: string): void {
    if (summary.isCrossWorkspaceTimer.value) {
      return;
    }

    clearDialogActionErrors();
    picker.setSelectedDescription(description);
  }

  async function confirmSelectedTask(): Promise<void> {
    if (summary.isCrossWorkspaceTimer.value || taskOptions.isLoadingTasks.value ||
        selectionUpdate.isUpdatingSelection.value || timerActions.isPrimaryActionPending.value) {
      return;
    }

    const expectedTimerId = summary.currentTimer.value?.id ?? null;
    const isCurrentDialog = taskOptions.captureDialogContext();
    const wasTimerRunning = isTimerRunning.value;

    if (wasTimerRunning && !hasRunningTimerChanges.value) {
      return;
    }

    if (isNewTaskSelected.value) {
      const didCreateTask = await taskCreation.createTaskFromDialog();

      if (!didCreateTask || !wasTimerRunning || !isCurrentDialog()) {
        return;
      }
    }

    const didApplySelection = await selectionUpdate.applySelectedTaskContext(expectedTimerId);

    if (didApplySelection && isCurrentDialog()) {
      closeDialog();
    }
  }

  async function handleDialogPrimaryAction(): Promise<void> {
    if (selectionUpdate.isUpdatingSelection.value || timerActions.isPrimaryActionPending.value) {
      return;
    }

    selectionUpdate.clearSelectionUpdateError();
    const expectedTimerId = summary.currentTimer.value?.id ?? null;
    const wasCrossWorkspaceTimer = summary.isCrossWorkspaceTimer.value;
    const isCurrentDialog = taskOptions.captureDialogContext();

    if (expectedTimerId === null) {
      if (taskOptions.isLoadingTasks.value) return;

      if (isNewTaskSelected.value) {
        await taskCreation.createTaskFromDialog();
        return;
      }

      const didStartTimer = await selectionUpdate.applySelectedTaskContext(
        expectedTimerId,
        () => timerActions.handlePrimaryAction(expectedTimerId),
      );
      if (didStartTimer && isCurrentDialog()) closeDialog();
      return;
    }

    const didMutateTimer = await timerActions.handlePrimaryAction(expectedTimerId);
    if (!isCurrentDialog()) return;
    if (didMutateTimer) {
      if (wasCrossWorkspaceTimer) {
        await openDialog();
        return;
      }

      closeDialog();
    }
  }

  async function startTimerFromDialog(): Promise<void> {
    if (isTimerRunning.value) {
      return;
    }

    await handleDialogPrimaryAction();
  }

  async function stopTimerFromDialog(): Promise<void> {
    if (!isTimerRunning.value) {
      return;
    }

    await handleDialogPrimaryAction();
  }

  return {
    closeDialog,
    confirmSelectedTask,
    handleDialogPrimaryAction,
    openDialog,
    setSelectedDescription,
    setSelectedGitHubProjectId,
    setSelectedProjectId,
    setSelectedTaskId,
    startTimerFromDialog,
    stopTimerFromDialog,
  };
}
