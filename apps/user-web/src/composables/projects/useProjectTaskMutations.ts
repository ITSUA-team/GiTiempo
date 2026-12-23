import type { TaskResponse } from "@gitiempo/shared";
import {
  createAppToast,
  getErrorMessage,
  type ToastLike,
} from "@gitiempo/web-shared";
import {
  useCreateTaskMutation,
  useDeleteTaskMutation,
  useUpdateTaskMutation,
} from "@/composables/query";
import { ref, type ComputedRef } from "vue";
import { useQueryClient } from "@tanstack/vue-query";

import { getScopeKey, userProjectsKeys, type UserServerStateScope } from "@/lib/query-keys";
import type { TimeEntriesClient } from "@/services/time-entries-client";

import type { ValidProjectTaskDialogInput } from "./useProjectTaskDialog";

interface UseProjectTaskMutationsOptions {
  client: TimeEntriesClient;
  onTaskDeleted(task: TaskResponse): void;
  onTaskSaved(task: TaskResponse): void;
  scope: ComputedRef<UserServerStateScope>;
  toast: ToastLike;
}

export function useProjectTaskMutations({
  client,
  onTaskDeleted,
  onTaskSaved,
  scope,
  toast,
}: UseProjectTaskMutationsOptions) {
  const appToast = createAppToast(toast);
  const queryClient = useQueryClient();
  function captureScope() {
    const requestScope = scope.value;
    const key = userProjectsKeys.visibleProjects(requestScope);
    const visible = queryClient.getQueryCache().find({ exact: true, queryKey: key });
    return () => getScopeKey(scope.value) === getScopeKey(requestScope) &&
      (!visible || queryClient.getQueryCache().find({ exact: true, queryKey: key }) === visible);
  }
  const isSavingDialog = ref(false);
  const isDeletingTaskId = ref<string | null>(null);
  const lastMutationErrorMessage = ref<string | null>(null);
  const createTaskMutation = useCreateTaskMutation({
    client,
    scope,
  });
  const updateTaskMutation = useUpdateTaskMutation({
    client,
    scope,
  });
  const deleteTaskMutation = useDeleteTaskMutation({
    client,
    scope,
  });

  async function saveTask(
    validInput: ValidProjectTaskDialogInput,
    editingTask: TaskResponse | null,
  ): Promise<string | null> {
    const isCurrent = captureScope();
    isSavingDialog.value = true;
    lastMutationErrorMessage.value = null;

    try {
      if (validInput.mode === "edit") {
        if (!editingTask) {
          throw new Error("The selected task could not be found.");
        }

        const updatedTask = await updateTaskMutation.mutateAsync({
          input: validInput.input,
          projectId: validInput.projectId,
          taskId: editingTask.id,
        });

        if (isCurrent()) onTaskSaved(updatedTask);
      } else {
        const createdTask = await createTaskMutation.mutateAsync({
          input: validInput.input,
          projectId: validInput.projectId,
        });

        if (isCurrent()) onTaskSaved(createdTask);
      }

      return null;
    } catch (error) {
      const message = getErrorMessage(error);

      lastMutationErrorMessage.value = message;
      appToast.showErrorToast({
        detail: "Please review the dialog values and try again.",
        error,
        logContext: {
          action: validInput.mode === "edit" ? "update-task" : "create-task",
          feature: "projects-page",
        },
        summary:
          validInput.mode === "edit"
            ? "Could not update task"
            : "Could not create task",
      });
      return message;
    } finally {
      isSavingDialog.value = false;
    }
  }

  async function deleteTask(task: TaskResponse): Promise<boolean> {
    const isCurrent = captureScope();
    isDeletingTaskId.value = task.id;
    lastMutationErrorMessage.value = null;

    try {
      await deleteTaskMutation.mutateAsync({
        projectId: task.projectId,
        taskId: task.id,
      });
      if (isCurrent()) onTaskDeleted(task);
      return true;
    } catch (error) {
      const message = getErrorMessage(error);

      lastMutationErrorMessage.value = message;
      appToast.showErrorToast({
        detail: message,
        error,
        logContext: { action: "delete-task", feature: "projects-page" },
        summary: "Could not delete task",
      });
      return false;
    } finally {
      isDeletingTaskId.value = null;
    }
  }

  return {
    deleteTask,
    isDeletingTaskId,
    isSavingDialog,
    lastMutationErrorMessage,
    saveTask,
  };
}
