import { refreshProjectTaskPage } from "@/lib/project-task-batch";
import {
  createAppToast,
  getErrorMessage,
  type ToastLike,
} from '@gitiempo/web-shared';
import { useQueryClient, type QueryKey } from '@tanstack/vue-query';
import { computed, nextTick, ref, shallowRef, type ComputedRef } from 'vue';

import { useUpdateTimeEntryMutation } from '@/composables/query';
import { userProjectsKeys, type UserServerStateScope } from '@/lib/query-keys';
import {
  isGitHubIssueSelectedTaskContext,
  isGitHubProjectIssueSelectedTaskContext,
  type SelectedTaskContext,
} from '@/lib/top-bar-timer-helpers';
import type { TimeEntriesClient } from '@/services/time-entries-client';

import type { TopBarTaskOptions } from './useTopBarTaskOptions';
import type { TopBarTaskPicker } from './useTopBarTaskPicker';
import type { TopBarTimerSummary } from './useTopBarTimerSummary';

interface UseTopBarTimerSelectionUpdateOptions {
  client: TimeEntriesClient;
  picker: TopBarTaskPicker;
  scope: ComputedRef<UserServerStateScope>;
  summary: TopBarTimerSummary;
  taskOptions: TopBarTaskOptions;
  toast: ToastLike;
}

export function useTopBarTimerSelectionUpdate({
  client,
  picker,
  scope,
  summary,
  taskOptions,
  toast,
}: UseTopBarTimerSelectionUpdateOptions) {
  const appToast = createAppToast(toast);
  const selectionUpdateErrorMessage = ref<string | null>(null);
  const queryClient = useQueryClient();
  const currentAction = shallowRef<(() => boolean) | null>(null);
  const isUpdatingSelection = computed(() => currentAction.value?.() ?? false);
  const updateTimeEntryMutation = useUpdateTimeEntryMutation({
    client,
    scope,
  });

  function clearSelectionUpdateError(): void {
    selectionUpdateErrorMessage.value = null;
  }

  async function ensureLocalSelectedContext(
    context: ReturnType<typeof picker.getSelectedTaskContext>,
    onMaterialized: (projectId: string) => Promise<void>,
  ): Promise<SelectedTaskContext | null> {
    if (!context) {
      return null;
    }

    if (isGitHubProjectIssueSelectedTaskContext(context)) {
      if (summary.currentTimer.value) {
        selectionUpdateErrorMessage.value =
          'Stop the running timer before starting one from a GitHub project issue.';
        return null;
      }

      return context;
    }

    if (!isGitHubIssueSelectedTaskContext(context)) {
      return context;
    }

    const isCurrentSelection = taskOptions.captureTaskSelectionContext();
    try {
      const task = await client.ensureGitHubIssueTask({
        projectId: context.projectId,
        issueNumber: context.githubIssue.issueNumber,
      });
      // This write succeeds independently of the subsequent timer action or
      // the picker staying open. Reconcile its raw task cache either way.
      await onMaterialized(context.projectId);
      if (!isCurrentSelection()) return null;

      const cachedTasks =
        taskOptions.getCachedTaskOptions(context.projectId) ?? picker.tasks.value;
      const nextTasks = replaceGitHubIssueOptionWithTask(
        cachedTasks,
        context.taskId,
        task,
      );

      taskOptions.setCachedTaskOptions(context.projectId, nextTasks);
      picker.setTasks(nextTasks);
      picker.setSelectedTaskId(task.id);

      return {
        githubIssue: task.githubIssue,
        projectId: context.projectId,
        projectName: context.projectName,
        source: 'local',
        taskId: task.id,
        taskTitle: task.title,
      };
    } catch (error) {
      if (!isCurrentSelection()) return null;
      const message = getErrorMessage(error);

      selectionUpdateErrorMessage.value = message;
      appToast.showErrorToast({
        detail: 'Choose another task or try again.',
        error,
        logContext: {
          action: 'materialize-github-task',
          feature: 'top-bar-timer',
        },
        summary: 'Could not prepare GitHub issue',
      });
      return null;
    }
  }

  function hasOriginalTimer(expectedTimerId: string | null): boolean {
    if ((summary.currentTimer.value?.id ?? null) === expectedTimerId &&
        !summary.isCrossWorkspaceTimer.value) return true;
    appToast.showInfoToast(
      'Timer status refreshed',
      summary.currentTimer.value
        ? 'The running timer changed. Please stop the current timer first.'
        : 'The running timer changed. Please try again.',
    );
    return false;
  }

  async function applySelectedTaskContext(
    expectedTimerId: string | null,
    startSelectedTimer?: () => Promise<boolean>,
  ): Promise<boolean> {
    if (isUpdatingSelection.value || taskOptions.isLoadingTasks.value ||
        !hasOriginalTimer(expectedTimerId)) return false;

    const isCurrentDialog = taskOptions.captureDialogContext();
    const isCurrentScope = taskOptions.captureScopeContext();
    const requestScope = scope.value;
    const description = picker.getNormalizedDescription();
    let materializedTaskKey: QueryKey | null = null;
    let materializedProjectId: string | null = null;
    currentAction.value = isCurrentScope;

    try {
      const context = await ensureLocalSelectedContext(picker.getSelectedTaskContext(), async (projectId) => {
        if (!isCurrentScope()) return;
        materializedProjectId = projectId;
        materializedTaskKey = userProjectsKeys.projectTasksAll(requestScope, projectId);
        await queryClient.cancelQueries({ queryKey: materializedTaskKey });
        if (!isCurrentScope()) return;
        await queryClient.invalidateQueries({ queryKey: materializedTaskKey, refetchType: 'none' });
      });
      const currentContext = picker.getSelectedTaskContext();
      if (!isCurrentDialog() || taskOptions.isLoadingTasks.value || !context || !currentContext ||
          context.taskId !== currentContext.taskId ||
          description !== picker.getNormalizedDescription() ||
          (isGitHubProjectIssueSelectedTaskContext(context)
            ? !isGitHubProjectIssueSelectedTaskContext(currentContext) || currentContext.githubProjectId !== context.githubProjectId
            : isGitHubProjectIssueSelectedTaskContext(currentContext) || currentContext.projectId !== context.projectId)) {
        return false;
      }

      if (!hasOriginalTimer(expectedTimerId)) return false;
      selectionUpdateErrorMessage.value = null;

      if (expectedTimerId === null) {
        summary.setIdleSelection(context, description);
        // This continuation is the original Start, never a newly observed
        // timer's Stop. No await separates the intent check from dispatch.
        return startSelectedTimer ? await startSelectedTimer() : true;
      }

      const currentTimer = summary.currentTimer.value;
      if (!currentTimer) return false;
      if (currentTimer.task.id === context.taskId &&
          (currentTimer.description ?? null) === description) return true;

      try {
        await updateTimeEntryMutation.mutateAsync({
          entryId: expectedTimerId,
          input: { description, taskId: context.taskId },
        });

        await nextTick();
        if (!isCurrentDialog()) return false;
        picker.setSelectedDescription(summary.selectedDescription.value ?? '');
        return true;
      } catch (error) {
        if (!isCurrentDialog()) return false;
        selectionUpdateErrorMessage.value = getErrorMessage(error);
        appToast.showErrorToast({
          detail: 'Please try again.',
          error,
          logContext: { action: 'update-running-timer', feature: 'top-bar-timer' },
          summary: 'Could not update the timer',
        });
        await summary.refreshSummaryAfterConflict(error);
        return false;
      }
    } finally {
      try {
        if (materializedTaskKey && isCurrentScope()) {
          // A successful Start/Change already refetches active task queries.
          // A failed or abandoned action must still reconcile those left stale.
          await queryClient.refetchQueries({
            queryKey: materializedTaskKey,
            type: 'active',
            predicate: (query) => query.state.isInvalidated,
          }, { cancelRefetch: false });
          if (materializedProjectId) await refreshProjectTaskPage(queryClient, requestScope, [materializedProjectId]);
        }
      } finally {
        if (currentAction.value === isCurrentScope) currentAction.value = null;
      }
    }
  }

  return {
    applySelectedTaskContext,
    clearSelectionUpdateError,
    isUpdatingSelection,
    selectionUpdateErrorMessage,
  };
}

function replaceGitHubIssueOptionWithTask<TTask extends { id: string }>(
  tasks: TTask[],
  optionId: string,
  task: TTask,
): TTask[] {
  const existingTaskIndex = tasks.findIndex((candidate) => candidate.id === task.id);

  if (existingTaskIndex >= 0) {
    return tasks.filter((candidate) => candidate.id !== optionId);
  }

  const optionIndex = tasks.findIndex((candidate) => candidate.id === optionId);

  if (optionIndex < 0) {
    return [...tasks, task];
  }

  return tasks.map((candidate, index) => (index === optionIndex ? task : candidate));
}

export type TopBarTimerSelectionUpdate = ReturnType<
  typeof useTopBarTimerSelectionUpdate
>;
