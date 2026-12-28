import type { TimeEntryResponse } from "@gitiempo/shared";
import {
  createAppToast,
  getErrorMessage,
  type ToastLike,
} from "@gitiempo/web-shared";
import { isApiErrorStatus } from "@gitiempo/web-shared/http";
import { focusManager, useQuery, useQueryClient } from "@tanstack/vue-query";
import {
  computed,
  nextTick,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
} from "vue";

import { createEligibleLastEntryRefreshWave, useCurrentTimerQuery } from "@/composables/query";
import {
  toSelectedTaskContext,
  type SelectedTaskContext,
  isGitHubProjectIssueSelectedTaskContext,
} from "@/lib/top-bar-timer-helpers";
import { readTaskVisibleProjects } from "@/lib/project-task-batch";
import { loadIdleTimerContexts } from "@/lib/top-bar-timer-last-context";
import { getScopeKey, timeEntriesKeys, timerKeys, userProjectsKeys, type UserServerStateScope } from "@/lib/query-keys";
import type { TimeEntriesClient } from "@/services/time-entries-client";

interface UseTopBarTimerSummaryOptions {
  client: TimeEntriesClient;
  enabled: ComputedRef<boolean>;
  isPickerOpen?: Readonly<Ref<boolean>>;
  scope: ComputedRef<UserServerStateScope>;
  toast: ToastLike;
}

export function useTopBarTimerSummary({
  client,
  enabled,
  isPickerOpen,
  scope,
  toast,
}: UseTopBarTimerSummaryOptions) {
  const appToast = createAppToast(toast);
  const queryClient = useQueryClient();
  const currentTimer = shallowRef<TimeEntryResponse | null>(null);
  const selectedContext = shallowRef<SelectedTaskContext | null>(null);
  const selectedDescription = ref<string | null>(null);
  const hasExplicitIdleSelection = ref(false);

  const isCrossWorkspaceTimer = computed(() => {
    const timer = currentTimer.value;
    const activeWorkspaceId = scope.value.workspaceId;

    return (
      timer !== null &&
      timer.endedAt === null &&
      typeof activeWorkspaceId === "string" &&
      timer.workspaceId !== activeWorkspaceId
    );
  });
  const currentTimerWorkspaceLabel = computed(
    () => currentTimer.value?.workspace.name ?? null,
  );

  function setSelectedContextFromTimer(timer: TimeEntryResponse): void {
    hasExplicitIdleSelection.value = false;
    selectedContext.value = toSelectedTaskContext(timer);
  }

  function setSelectedDescriptionFromTimer(timer: TimeEntryResponse): void {
    hasExplicitIdleSelection.value = false;
    selectedDescription.value = timer.description ?? null;
  }

  function setIdleSelection(
    context: SelectedTaskContext,
    description: string | null,
  ): void {
    hasExplicitIdleSelection.value = true;
    selectedContext.value = context;
    selectedDescription.value = description;
  }

  function clearSelectedDescription(): void {
    hasExplicitIdleSelection.value = false;
    selectedDescription.value = null;
  }

  function getDialogSelectionFromCurrentState(): {
    githubIssue: TimeEntryResponse["githubIssue"];
    projectId: string;
    taskId: string;
    description: string;
  } | null {
    return currentTimer.value
      ? {
          description: currentTimer.value.description ?? "",
          githubIssue: currentTimer.value.githubIssue,
          projectId: currentTimer.value.project.id,
          taskId: currentTimer.value.task.id,
        }
      : selectedContext.value &&
          !isGitHubProjectIssueSelectedTaskContext(selectedContext.value)
        ? {
            description: selectedDescription.value ?? "",
            githubIssue: selectedContext.value.githubIssue,
            projectId: selectedContext.value.projectId,
            taskId: selectedContext.value.taskId,
          }
        : null;
  }

  const currentTimerQuery = useCurrentTimerQuery({ client, enabled, scope });

  const isCurrentTimerIdle = computed(
    () => enabled.value && currentTimerQuery.data.value?.timeEntry === null,
  );
  const eligibleLastContextQuery = useQuery({
    queryKey: computed(() =>
      timerKeys.eligibleLastEntry(scope.value, { limit: 1 }),
    ),
    enabled: isCurrentTimerIdle,
    queryFn: async ({ signal }) => {
      const requestScope = scope.value;
      const explicitSelection = hasExplicitIdleSelection.value ? selectedContext.value : null;
      const result = await loadIdleTimerContexts({
        client,
        explicitSelection,
        queryClient,
        signal,
        scope: requestScope,
      });
      if (
        result.explicitSelectionEligible === false &&
        !signal.aborted &&
        enabled.value &&
        getScopeKey(scope.value) === getScopeKey(requestScope) &&
        currentTimerQuery.data.value?.timeEntry === null &&
        hasExplicitIdleSelection.value &&
        selectedContext.value === explicitSelection
      ) {
        hasExplicitIdleSelection.value = false;
        selectedContext.value = result.lastTrackedContext;
        selectedDescription.value = null;
      }
      return result.lastTrackedContext;
    },
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });
  const unsubscribeFocus = focusManager.subscribe((focused) => {
    if (!focused || !enabled.value) return;

    const requestScope = scope.value;
    const wave = createEligibleLastEntryRefreshWave(queryClient, requestScope, [
      timeEntriesKeys.all(requestScope),
      userProjectsKeys.all(requestScope),
    ], { captureAllDependencies: true, excludePending: true });
    if (!wave) return;

    // Snapshot before QueryClient's focus listener resumes paused mutations
    // and starts its refetches, independent of query cache insertion order.
    const projectsKey = userProjectsKeys.visibleProjects(requestScope);
    const projectsQuery = queryClient.getQueryCache().find({ queryKey: projectsKey, exact: true });
    const hasProjectsObserver = projectsQuery?.isActive() === true;
    const refreshPickerProjects = isPickerOpen?.value && !isCrossWorkspaceTimer.value;

    for (const queryKey of [
      timerKeys.currentRaw(requestScope),
      timerKeys.eligibleLastEntry(requestScope, { limit: 1 }),
      ...(refreshPickerProjects || hasProjectsObserver || isCurrentTimerIdle.value ? [projectsKey] : []),
    ]) {
      if (queryClient.getQueryState(queryKey)?.fetchStatus !== "idle") {
        void queryClient.cancelQueries({ queryKey, exact: true });
      }
    }
    queryClient.setQueryData(timerKeys.eligibleLastEntryWave(requestScope), wave);

    // Profile and similar routes have no visible-project observer. Give an
    // open picker the same focus check, using the shared eligibility wave.
    // On routes with an active observer, its always-focus read owns this key.
    if (refreshPickerProjects && !hasProjectsObserver) {
      void queryClient.fetchQuery({
        queryKey: projectsKey,
        queryFn: () => readTaskVisibleProjects(queryClient, requestScope, () => client.listVisibleProjects()),
        staleTime: 0,
      }).catch(() => undefined);
    }
  });
  onScopeDispose(unsubscribeFocus);
  const isLoadingSummary = computed(
    () =>
      currentTimerQuery.isFetching.value ||
      eligibleLastContextQuery.isFetching.value,
  );
  const summaryErrorMessage = computed(() =>
    currentTimerQuery.error.value
      ? getErrorMessage(currentTimerQuery.error.value)
      : isCurrentTimerIdle.value && eligibleLastContextQuery.error.value
        ? getErrorMessage(eligibleLastContextQuery.error.value)
        : null,
  );

  async function refreshSummary(): Promise<void> {
    const requestScope = scope.value;
    const scopeKey = getScopeKey(requestScope);
    const isCurrentScope = () => enabled.value && getScopeKey(scope.value) === scopeKey;
    const eligibleKey = timerKeys.eligibleLastEntry(requestScope, { limit: 1 });
    const eligibleQuery = queryClient.getQueryCache().find({
      exact: true,
      queryKey: eligibleKey,
    });
    const eligibleDataUpdateCount = eligibleQuery?.state.dataUpdateCount ?? 0;

    // A post-action read must supersede a focus request that started before
    // the server action, even when that request already has a cached result.
    await Promise.all([
      queryClient.cancelQueries({ queryKey: timerKeys.currentRaw(requestScope), exact: true }),
      queryClient.cancelQueries({ queryKey: eligibleKey, exact: true }),
    ]);
    if (!isCurrentScope()) {
      return;
    }

    const wave = createEligibleLastEntryRefreshWave(queryClient, requestScope, [
      timeEntriesKeys.all(requestScope),
      userProjectsKeys.all(requestScope),
    ], { captureAllDependencies: true, excludePending: true });
    if (wave) {
      queryClient.setQueryData(timerKeys.eligibleLastEntryWave(requestScope), wave);
    }

    const result = await currentTimerQuery.refetch();

    if (isCurrentScope() && result.data?.timeEntry === null) {
      await nextTick();
      if (!isCurrentScope()) {
        return;
      }
      const latestEligibleQuery = queryClient.getQueryCache().find({
        exact: true,
        queryKey: eligibleKey,
      });

      if (
        latestEligibleQuery?.state.fetchStatus === "fetching" ||
        (latestEligibleQuery?.state.dataUpdateCount ?? 0) <=
          eligibleDataUpdateCount
      ) {
        await eligibleLastContextQuery.refetch({ cancelRefetch: false });
      }
    }
  }

  async function refreshSummaryAfterConflict(error: unknown): Promise<void> {
    if (!isApiErrorStatus(error, [403, 404, 409, 422])) {
      return;
    }

    await refreshSummary();
  }

  watch(
    [
      currentTimerQuery.data,
      currentTimerQuery.error,
      eligibleLastContextQuery.data,
      eligibleLastContextQuery.error,
    ],
    ([currentData, currentError, eligibleLastContext]) => {
      if (!enabled.value || currentError || !currentData) return;

      const timer = currentData.timeEntry;
      currentTimer.value = timer;

      if (timer) {
        queryClient.removeQueries({
          exact: true,
          queryKey: timerKeys.eligibleLastEntryWave(scope.value),
        });
        if (isCrossWorkspaceTimer.value && hasExplicitIdleSelection.value) {
          return;
        }

        hasExplicitIdleSelection.value = false;
        selectedContext.value = toSelectedTaskContext(timer);
        selectedDescription.value = timer.description ?? null;
        return;
      }

      if (hasExplicitIdleSelection.value) {
        return;
      }

      selectedContext.value = eligibleLastContext ?? null;
      selectedDescription.value = null;
    },
    { immediate: true },
  );

  function clearSummaryState(): void {
    currentTimer.value = null;
    selectedContext.value = null;
    selectedDescription.value = null;
    hasExplicitIdleSelection.value = false;
  }

  watch(
    [enabled, scope],
    ([isEnabled, nextScope], [wasEnabled, previousScope]) => {
      if (
        !isEnabled ||
        !wasEnabled ||
        getScopeKey(previousScope) !== getScopeKey(nextScope)
      ) {
        clearSummaryState();
        queryClient.removeQueries({
          exact: true,
          queryKey: timerKeys.eligibleLastEntryWave(previousScope),
        });
      }
    },
    { flush: "sync" },
  );

  watch(
    [isCurrentTimerIdle, eligibleLastContextQuery.fetchStatus],
    ([isIdle, fetchStatus], [wasIdle, previousFetchStatus]) => {
      if (!isIdle) {
        queryClient.removeQueries({
          exact: true,
          queryKey: timerKeys.eligibleLastEntryWave(scope.value),
        });
        return;
      }

      if (
        wasIdle &&
        previousFetchStatus === "fetching" &&
        fetchStatus === "idle"
      ) {
        queryClient.removeQueries({
          exact: true,
          queryKey: timerKeys.eligibleLastEntryWave(scope.value),
        });
      }
    },
    { flush: "sync" },
  );

  watch(
    [currentTimerQuery.error, eligibleLastContextQuery.error],
    ([currentError, eligibleError]) => {
      if (currentError) {
        queryClient.removeQueries({
          exact: true,
          queryKey: timerKeys.eligibleLastEntryWave(scope.value),
        });
      }
      const error =
        currentError ?? (isCurrentTimerIdle.value ? eligibleError : null);
      if (!error) return;

      clearSummaryState();
      appToast.showErrorToast({
        detail: "Refresh and try again.",
        error,
        logContext: { action: "load-top-bar-timer", feature: "top-bar-timer" },
        summary: "Could not load the timer summary",
      });
    },
  );

  return {
    currentTimer,
    currentTimerWorkspaceLabel,
    clearSelectedDescription,
    getDialogSelectionFromCurrentState,
    isCrossWorkspaceTimer,
    isLoadingSummary,
    refreshSummary,
    refreshSummaryAfterConflict,
    selectedContext,
    selectedDescription,
    setIdleSelection,
    setSelectedDescriptionFromTimer,
    setSelectedContextFromTimer,
    summaryErrorMessage,
  };
}

export type TopBarTimerSummary = ReturnType<typeof useTopBarTimerSummary>;
