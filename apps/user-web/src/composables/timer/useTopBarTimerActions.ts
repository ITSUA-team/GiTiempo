import { createAppToast, getErrorMessage, type ToastLike } from "@gitiempo/web-shared";
import { ApiError, isApiErrorStatus } from "@gitiempo/web-shared/http";
import {
  githubTrackingErrorCodeSchema,
  githubTrackingErrorMessages,
  type GitHubTrackingErrorCode,
  type StartTimerInput,
} from "@gitiempo/shared";
import { isGitHubProjectIssueSelectedTaskContext } from "@/lib/top-bar-timer-helpers";
import {
  useStartTimerFromGitHubMutation,
  useStartTimerMutation,
  useStopTimerMutation,
} from "@/composables/query";
import { computed, ref, type ComputedRef } from "vue";
import type { UserServerStateScope } from "@/lib/query-keys";
import type { TimeEntriesClient } from "@/services/time-entries-client";

import type { TopBarTimerSummary } from "./useTopBarTimerSummary";

interface UseTopBarTimerActionsOptions {
  client: TimeEntriesClient;
  isTimerRunning: ComputedRef<boolean>;
  scope: ComputedRef<UserServerStateScope>;
  summary: TopBarTimerSummary;
  toast: ToastLike;
}

export function useTopBarTimerActions({
  client,
  isTimerRunning,
  scope,
  summary,
  toast,
}: UseTopBarTimerActionsOptions) {
  const appToast = createAppToast(toast);
  const timerActionErrorMessage = ref<string | null>(null);
  const startTimerMutation = useStartTimerMutation({
    client,
    scope,
  });
  const startTimerFromGitHubMutation = useStartTimerFromGitHubMutation({
    client,
    scope,
  });
  const stopTimerMutation = useStopTimerMutation({
    client,
    scope,
  });
  const isStartingTimer = computed(
    () =>
      startTimerMutation.isPending.value ||
      startTimerFromGitHubMutation.isPending.value,
  );
  const isStoppingTimer = computed(() => stopTimerMutation.isPending.value);
  const isPrimaryActionPending = computed(
    () => isStartingTimer.value || isStoppingTimer.value,
  );

  function clearTimerActionError(): void {
    timerActionErrorMessage.value = null;
  }

  async function handlePrimaryAction(
    expectedTimerId = isTimerRunning.value ? summary.currentTimer.value?.id ?? null : null,
  ): Promise<boolean> {
    timerActionErrorMessage.value = null;

    if ((summary.currentTimer.value?.id ?? null) !== expectedTimerId) {
      appToast.showInfoToast(
        "Timer status refreshed",
        summary.currentTimer.value
          ? "The running timer changed. Please stop the current timer first."
          : "The running timer changed. Please try again.",
      );
      return false;
    }

    if (expectedTimerId !== null) {
      const wasCrossWorkspaceTimer = summary.isCrossWorkspaceTimer.value;

      try {
        const stoppedTimer = await stopTimerMutation.mutateAsync({ expectedTimerId });

        summary.currentTimer.value = null;
        if (wasCrossWorkspaceTimer) {
          await summary.refreshSummary();
        } else {
          summary.setSelectedContextFromTimer(stoppedTimer);
          summary.clearSelectedDescription();
        }
        return true;
      } catch (error) {
        const message = getErrorMessage(error);

        if (isApiErrorStatus(error, [404, 409])) {
          await summary.refreshSummaryAfterConflict(error);
          timerActionErrorMessage.value = null;

          if (summary.currentTimer.value !== null) {
            appToast.showInfoToast(
              "Timer status refreshed",
              "The running timer changed. Please stop the current timer first.",
            );
            return false;
          }

          return true;
        }

        timerActionErrorMessage.value = message;
        appToast.showErrorToast({
          detail: "Please try again.",
          error,
          logContext: { action: "stop-timer", feature: "top-bar-timer" },
          summary: "Could not stop the timer",
        });
        return false;
      }
    }

    const draftContext = summary.selectedContext.value;
    const draftDescription = summary.selectedDescription.value;

    if (!draftContext) {
      return false;
    }

    try {
      if (isGitHubProjectIssueSelectedTaskContext(draftContext)) {
        summary.currentTimer.value =
          await startTimerFromGitHubMutation.mutateAsync({
          githubProjectId: draftContext.githubProjectId,
          githubRepo: draftContext.githubIssue.githubRepo,
          issueNumber: draftContext.githubIssue.issueNumber,
        });
      } else {
        const input: StartTimerInput = {
          taskId: draftContext.taskId,
        };

        if (draftDescription !== null) {
          input.description = draftDescription;
        }

        summary.currentTimer.value = await startTimerMutation.mutateAsync(input);
      }
      if (summary.currentTimer.value) {
        summary.setSelectedContextFromTimer(summary.currentTimer.value);
        summary.setSelectedDescriptionFromTimer(summary.currentTimer.value);
      }
      return true;
    } catch (error) {
      const message = getErrorMessage(error);
      const toastCopy = isGitHubProjectIssueSelectedTaskContext(draftContext)
        ? getGitHubProjectStartErrorToastCopy(error, message)
        : getStartTimerErrorToastCopy(error, message);

      timerActionErrorMessage.value = message;
      appToast.showErrorToast({
        detail: toastCopy.detail,
        error,
        logContext: { action: "start-timer", feature: "top-bar-timer" },
        summary: toastCopy.summary,
      });
      await summary.refreshSummaryAfterConflict(error);
      if (summary.isCrossWorkspaceTimer.value) {
        summary.setIdleSelection(draftContext, draftDescription);
      }
      return false;
    }
  }

  function getGitHubProjectStartErrorToastCopy(
    error: unknown,
    message: string,
  ): { detail: string; summary: string } {
    const trackingErrorCode = getGitHubTrackingErrorCode(error);

    if (trackingErrorCode) {
      return {
        detail: githubTrackingErrorMessages[trackingErrorCode],
        summary: getGitHubTrackingErrorSummary(trackingErrorCode),
      };
    }

    if (isApiErrorStatus(error, [403])) {
      return {
        detail:
          "This repository belongs to an organization your workspace has not approved.",
        summary: "Organization not allowed",
      };
    }

    if (isApiErrorStatus(error, [404])) {
      return {
        detail:
          "Connect GitHub, or check that you can still open this repository on GitHub.",
        summary: "Repository unavailable",
      };
    }

    if (isApiErrorStatus(error, [422])) {
      return {
        detail: "The project tracking this repository is no longer active.",
        summary: "Project is inactive",
      };
    }

    return { detail: message, summary: "Could not start the timer" };
  }

  return {
    clearTimerActionError,
    handlePrimaryAction,
    isPrimaryActionPending,
    isStartingTimer,
    isStoppingTimer,
    timerActionErrorMessage,
  };
}

function getGitHubTrackingErrorCode(error: unknown) {
  if (!(error instanceof ApiError)) {
    return null;
  }

  const parsed = githubTrackingErrorCodeSchema.safeParse(error.code);
  return parsed.success ? parsed.data : null;
}

function getGitHubTrackingErrorSummary(
  code: GitHubTrackingErrorCode,
): string {
  const summaries = {
    project_assignment_required: "Project assignment required",
    github_installation_required: "GitHub App setup required",
    github_installation_unavailable: "GitHub App unavailable",
    github_installation_permissions_required: "GitHub App permissions required",
    github_organization_not_allowed: "Organization not allowed",
    github_resource_unavailable: "GitHub issue unavailable",
    github_project_mapping_required: "Project setup required",
    github_project_mapping_ambiguous: "Project mapping needs attention",
    github_provider_unavailable: "GitHub is temporarily unavailable",
  } as const;

  return summaries[code];
}

function getStartTimerErrorToastCopy(error: unknown, message: string): {
  detail: string;
  summary: string;
} {
  if (getGitHubTrackingErrorCode(error) === "project_assignment_required") {
    return {
      detail: githubTrackingErrorMessages.project_assignment_required,
      summary: "Project assignment required",
    };
  }

  if (message.toLowerCase().includes("task is closed")) {
    return {
      detail: "Choose an open task to start tracking time.",
      summary: "Couldn't track closed task",
    };
  }

  return {
    detail: "Please try again.",
    summary: "Could not start the timer",
  };
}
