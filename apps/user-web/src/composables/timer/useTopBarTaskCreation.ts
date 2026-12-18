import { createAppToast, getErrorMessage, type ToastLike } from "@gitiempo/web-shared";
import { useCreateTaskMutation } from "@/composables/query";
import { computed, ref, shallowRef, watch, type ComputedRef } from "vue";

import type { UserServerStateScope } from "@/lib/query-keys";
import type { TimeEntriesClient } from "@/services/time-entries-client";

import type { TopBarTaskOptions } from "./useTopBarTaskOptions";
import type { TopBarTaskPicker } from "./useTopBarTaskPicker";

interface UseTopBarTaskCreationOptions {
  client: TimeEntriesClient;
  picker: TopBarTaskPicker;
  scope: ComputedRef<UserServerStateScope>;
  taskOptions: TopBarTaskOptions;
  toast: ToastLike;
}

export function useTopBarTaskCreation({
  client,
  picker,
  scope,
  taskOptions,
  toast,
}: UseTopBarTaskCreationOptions) {
  const appToast = createAppToast(toast);
  const createTaskMutation = useCreateTaskMutation({
    client,
    scope,
  });
  const currentCreation = shallowRef<(() => boolean) | null>(null);
  const draftGeneration = ref(0);
  watch([picker.createTaskTitle, picker.canCreateTask], () => {
    draftGeneration.value++;
  }, { flush: "sync" });
  const isCreatingTask = computed(() => currentCreation.value?.() ?? false);

  async function createTaskFromDialog(): Promise<boolean> {
    const projectId = picker.selectedProjectId.value;

    if (!projectId || isCreatingTask.value) {
      return false;
    }

    if (!picker.canCreateTask.value) {
      picker.setCreateTaskError(
        "You do not have permission to create tasks in this project.",
      );
      return false;
    }

    if (taskOptions.isLoadingTasks.value) return false;

    const parsed = picker.validateCreateTaskInput();

    if (!parsed) {
      return false;
    }

    const isCurrentSelection = taskOptions.captureTaskSelectionContext();
    const generation = draftGeneration.value;
    const isCurrentCreation = () => isCurrentSelection() && generation === draftGeneration.value;
    if (!isCurrentCreation()) return false;
    currentCreation.value = isCurrentCreation;

    try {
      const task = await createTaskMutation.mutateAsync({
        input: parsed,
        projectId,
      });
      if (!isCurrentCreation()) return false;

      const cachedTasks = taskOptions.getCachedTaskOptions(projectId) ??
        picker.tasks.value.filter((candidate) => candidate.projectId === projectId);
      const nextTasks = [...cachedTasks.filter((candidate) => candidate.id !== task.id), task];

      taskOptions.setCachedTaskOptions(projectId, nextTasks);
      picker.setTasks(nextTasks);
      picker.setSelectedTaskId(task.id);
      picker.setCreateTaskTitle("");
      return true;
    } catch (error) {
      if (!isCurrentCreation()) return false;
      picker.setCreateTaskError(getErrorMessage(error));
      appToast.showErrorToast({
        detail: "Please review the task title and try again.",
        error,
        logContext: { action: "create-task", feature: "top-bar-timer" },
        summary: "Could not create the task",
      });
      return false;
    } finally {
      if (currentCreation.value === isCurrentCreation) currentCreation.value = null;
    }
  }

  return {
    createTaskFromDialog,
    isCreatingTask,
  };
}
