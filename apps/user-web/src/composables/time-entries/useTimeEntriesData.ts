import type {
  ProjectResponse,
  TimeEntryListQuery,
} from "@gitiempo/shared";
import { getErrorMessage } from "@gitiempo/web-shared";
import { skipToken, useQuery } from "@tanstack/vue-query";
import {
  useOwnTimeEntriesQuery,
  useVisibleProjectsQuery,
} from "@/composables/query";
import { computed, nextTick, type ComputedRef } from "vue";

import { timeEntriesKeys, userProjectsKeys, type UserServerStateScope } from "@/lib/query-keys";
import type { TimeEntriesClient } from "@/services/time-entries-client";
import type { ProjectVisibilityHistory } from "@/lib/project-visibility-cache";

interface UseTimeEntriesDataOptions {
  client: TimeEntriesClient;
  enabled: ComputedRef<boolean>;
  entryListQuery: ComputedRef<Partial<TimeEntryListQuery>>;
  scope: ComputedRef<UserServerStateScope>;
}

export function useTimeEntriesData({
  client,
  enabled,
  entryListQuery,
  scope,
}: UseTimeEntriesDataOptions) {
  const visibleProjectsQuery = useVisibleProjectsQuery({
    client,
    enabled,
    queryKey: computed(() => userProjectsKeys.visibleProjects(scope.value)),
    scope,
  });
  const visibilityHistory = useQuery<ProjectVisibilityHistory>({
    queryKey: computed(() => userProjectsKeys.visibilityHistory(scope.value)),
    queryFn: skipToken,
  });
  const timeEntriesQuery = useOwnTimeEntriesQuery({
    client,
    enabled,
    query: entryListQuery,
    queryKey: computed(() => timeEntriesKeys.list(scope.value, entryListQuery.value)),
    scope,
    visibilityHistory: visibilityHistory.data,
  });

  const projects = computed(() => visibleProjectsQuery.data.value ?? []);
  const hasSafeEntries = computed(
    () =>
      timeEntriesQuery.isDataForCurrentScope.value &&
      timeEntriesQuery.data.value !== undefined,
  );
  const entries = computed(() =>
    hasSafeEntries.value ? timeEntriesQuery.data.value?.items ?? [] : [],
  );
  const entriesError = computed(() => timeEntriesQuery.error.value ?? null);
  const entriesMeta = computed(() =>
    hasSafeEntries.value ? timeEntriesQuery.data.value?.meta ?? null : null,
  );
  const projectsError = computed(() => visibleProjectsQuery.error.value ?? null);
  const totalRecords = computed(() => entriesMeta.value?.total ?? 0);
  const totalPages = computed(() => entriesMeta.value?.totalPages ?? 0);
  const isFetchingEntries = computed(() => timeEntriesQuery.isFetching.value);
  const isAwaitingReconciliation = computed(
    () => timeEntriesQuery.isPlaceholderData.value &&
      entries.value.length === 0 &&
      totalRecords.value > 0,
  );
  const isLoadingEntries = computed(
    () => (timeEntriesQuery.isPending.value && !timeEntriesQuery.isDataForCurrentScope.value) ||
      (isFetchingEntries.value && isAwaitingReconciliation.value),
  );
  const hasLoadedEntries = computed(() => hasSafeEntries.value && !isAwaitingReconciliation.value);
  const isRefreshingEntries = computed(
    () => timeEntriesQuery.isFetching.value && hasLoadedEntries.value,
  );
  const isShowingPreviousEntries = computed(
    () => hasSafeEntries.value && timeEntriesQuery.isPlaceholderData.value,
  );
  const isLoadingProjects = computed(() => visibleProjectsQuery.isFetching.value);
  const isInitialLoadingProjects = computed(
    () => isLoadingProjects.value && visibleProjectsQuery.data.value === undefined,
  );
  const requestErrorMessage = computed(() =>
    timeEntriesQuery.error.value ? getErrorMessage(timeEntriesQuery.error.value) : null,
  );
  const projectsErrorMessage = computed(() =>
    visibleProjectsQuery.error.value
      ? getErrorMessage(visibleProjectsQuery.error.value)
      : null,
  );
  const visibleProjects = computed(() => projects.value.filter((project) => project.isActive));

  async function ensureProjectsLoaded(force = false): Promise<ProjectResponse[]> {
    if (!force && visibleProjectsQuery.data.value !== undefined) {
      return projects.value;
    }

    const result = await visibleProjectsQuery.refetch({
      cancelRefetch: false,
      throwOnError: true,
    });

    if (!result.data) {
      throw result.error ?? new Error("Could not load visible projects.");
    }

    return result.data;
  }

  async function loadEntries(): Promise<void> {
    try {
      await nextTick();
      const result = await timeEntriesQuery.refetch({
        cancelRefetch: false,
        throwOnError: true,
      });

      if (!result.data) {
        throw result.error ?? new Error("Could not load time entries.");
      }
    } catch {
      // Query error state drives the visible error and toast watcher.
    }
  }

  return {
    ensureProjectsLoaded,
    entries,
    entriesError,
    entriesMeta,
    hasLoadedEntries,
    isFetchingEntries,
    isLoadingEntries,
    isLoadingProjects,
    isInitialLoadingProjects,
    isRefreshingEntries,
    isShowingPreviousEntries,
    loadEntries,
    projectsError,
    projectsErrorMessage,
    requestErrorMessage,
    totalPages,
    totalRecords,
    visibleProjects,
  };
}
