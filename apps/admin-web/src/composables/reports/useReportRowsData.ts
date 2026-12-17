import type { ProjectListResponse } from '@gitiempo/shared';
import { useQuery } from '@tanstack/vue-query';
import {
  computed,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
} from 'vue';

import {
  deriveReportSummaryView,
  isReportDateRangeValid,
  toReportTableRows,
  toTimeReportQuery,
  type ReportFilterOption,
  type ReportSetupFilters,
  type ReportTableRow,
} from '@/lib/report-view-model';
import { reportsKeys, type AdminServerStateScope } from '@/lib/query-keys';
import type { AdminReportsClient } from '@/services/admin-reports-client';

import {
  getReportErrorMessage,
  reportPageLimit,
} from './report-data-helpers';

interface QueryStateRefs {
  error: Ref<unknown> | ComputedRef<unknown>;
  isFetching: Ref<boolean> | ComputedRef<boolean>;
  isSuccess: Ref<boolean> | ComputedRef<boolean>;
}

interface UseReportRowsDataOptions {
  appliedFilters: Ref<ReportSetupFilters> | ComputedRef<ReportSetupFilters>;
  enabled: Ref<boolean> | ComputedRef<boolean>;
  isAdminScope: ComputedRef<boolean>;
  memberOptions: ComputedRef<ReportFilterOption[]>;
  membersLoaded: ComputedRef<boolean>;
  membersQuery: QueryStateRefs;
  projectOptions: ComputedRef<ReportFilterOption[]>;
  projects: ComputedRef<ProjectListResponse>;
  projectsQuery: QueryStateRefs;
  reportsClient: AdminReportsClient;
  scope: Ref<AdminServerStateScope> | ComputedRef<AdminServerStateScope>;
}

const REPORT_ROWS_STALE_TIME_MS = 30_000;
const REPORT_ROWS_GC_TIME_MS = 5 * 60_000;

function hasSameReportVisibilityScope(
  previousKey: readonly unknown[],
  nextScope: AdminServerStateScope,
  nextProjectIds: readonly string[],
  nextOrganizationIds: readonly string[],
): boolean {
  const visibilityKey = reportsKeys.visibility(
    nextScope,
    nextProjectIds,
    nextOrganizationIds,
  );
  return JSON.stringify(previousKey.slice(0, visibilityKey.length)) === JSON.stringify(visibilityKey);
}

export function useReportRowsData({
  appliedFilters,
  enabled,
  isAdminScope,
  memberOptions,
  membersLoaded,
  membersQuery,
  projectOptions,
  projects,
  projectsQuery,
  reportsClient,
  scope,
}: UseReportRowsDataOptions) {
  /**
   * One paginated request covers the applied project scope: the selection
   * reaches the API as projectIds, and with no selection the backend's
   * workspace/PM-scope conditions limit the single response on their own, so
   * no client-side per-project scoping happens here.
   */
  async function fetchReportRowsForScope(
    filters: ReportSetupFilters,
  ): Promise<ReportTableRow[]> {
    const nextRows: ReportTableRow[] = [];
    let page = 1;
    let totalPages = 1;

    while (page <= totalPages) {
      const response = await reportsClient.getTimeReport(
        toTimeReportQuery(filters, page, reportPageLimit),
      );

      nextRows.push(...toReportTableRows(response, {
        memberOptions: memberOptions.value,
        projectOptions: projectOptions.value,
        selectedMemberId: null,
        selectedProjectIds: filters.projectIds,
      }));
      totalPages = Math.max(1, response.meta.totalPages);
      page += 1;
    }

    return nextRows;
  }

  /**
   * Bounds which projects rows can come from for reuse and retention: the
   * applied selection intersected with the authoritative workspace project
   * list, or every fetched in-scope project when the request was unscoped.
   * Keying on the intersection — not on the raw selection — means a selected
   * project that loses visibility changes the key, so cached and retained
   * rows can no longer survive the revocation under the old scope.
   */
  const allVisibleProjectIds = computed(() =>
    projects.value.map((project) => project.id),
  );
  const visibleProjectIds = computed(() => {
    const selected = appliedFilters.value.projectIds;

    if (selected === null) {
      return allVisibleProjectIds.value;
    }

    const visibleIdSet = new Set(allVisibleProjectIds.value);
    return selected.filter((id) => visibleIdSet.has(id));
  });
  const appliedOrganizationIds = computed(
    () => appliedFilters.value.organizationIds ?? [],
  );
  const reportRowsKey = computed(() =>
    reportsKeys.time(
      scope.value,
      toTimeReportQuery(appliedFilters.value, 1, reportPageLimit),
      visibleProjectIds.value,
      appliedOrganizationIds.value,
    ),
  );
  const lastStartedFetch = shallowRef<
    { key: string; queryKey: readonly unknown[] } | null
  >(null);
  const reportRowsQuery = useQuery({
    queryKey: reportRowsKey,
    gcTime: REPORT_ROWS_GC_TIME_MS,
    staleTime: REPORT_ROWS_STALE_TIME_MS,
    enabled: computed(
      () =>
        enabled.value &&
        projectsQuery.isSuccess.value &&
        isReportDateRangeValid(appliedFilters.value.dateRange),
    ),
    queryFn: ({ queryKey }) => {
      lastStartedFetch.value = { key: JSON.stringify(queryKey), queryKey };
      return fetchReportRowsForScope(appliedFilters.value);
    },
    placeholderData: (previousData, previousQuery) =>
      previousQuery && hasSameReportVisibilityScope(
        previousQuery.queryKey,
        scope.value,
        visibleProjectIds.value,
        appliedOrganizationIds.value,
      )
        ? previousData
        : undefined,
  });
  const lastCommittedRows = shallowRef<ReportTableRow[] | undefined>(undefined);
  const lastCommittedSourceQueryKey = shallowRef<readonly unknown[] | null>(
    null,
  );
  const hasEverLoaded = shallowRef(false);

  /**
   * Rows are committed with the key of the fetch that produced them as
   * provenance. Watching the current scope key here alongside data straddles a
   * scheduler round where the key changed but TanStack's observed data still
   * belongs to the previous query, which files previous-scope rows under the
   * new scope; the gate also skips commits whose data materialized without a
   * fetch for the active key (cache re-entry), keeping the previous honest
   * commit standing instead.
   */
  watch(
    [
      () => reportRowsQuery.data.value,
      () => reportRowsQuery.isPlaceholderData.value,
    ],
    ([data, isPlaceholderData]) => {
      if (data === undefined || isPlaceholderData) {
        return;
      }

      hasEverLoaded.value = true;
      const startedFetch = lastStartedFetch.value;

      if (startedFetch?.key === JSON.stringify(reportRowsKey.value)) {
        lastCommittedRows.value = data;
        lastCommittedSourceQueryKey.value = startedFetch.queryKey;
      }
    },
    { immediate: true },
  );

  const hasCommittedRowsForVisibilityScope = computed(
    () => {
      const sourceQueryKey = lastCommittedSourceQueryKey.value;

      return (
        lastCommittedRows.value !== undefined &&
        sourceQueryKey !== null &&
        hasSameReportVisibilityScope(
          sourceQueryKey,
          scope.value,
          visibleProjectIds.value,
          appliedOrganizationIds.value,
        )
      );
    },
  );
  const isUsingCommittedRowsFallback = computed(
    () =>
      reportRowsQuery.data.value === undefined &&
      hasCommittedRowsForVisibilityScope.value &&
      (reportRowsQuery.isFetching.value || reportRowsQuery.error.value !== null),
  );
  // Grouping is presentation over the loaded leaf rows: the table folds these
  // into the configured tree, so changing the path never refetches.
  const rows = computed(
    () =>
      reportRowsQuery.data.value ??
      (hasCommittedRowsForVisibilityScope.value ? lastCommittedRows.value : []) ??
      [],
  );
  const hasRetainedRows = computed(
    () =>
      hasCommittedRowsForVisibilityScope.value ||
      reportRowsQuery.data.value !== undefined,
  );
  const isShowingPreviousRows = computed(
    () =>
      reportRowsQuery.isPlaceholderData.value ||
      isUsingCommittedRowsFallback.value,
  );
  const summary = computed(() => deriveReportSummaryView(rows.value));
  const loading = computed(
    () =>
      projectsQuery.isFetching.value ||
      reportRowsQuery.isFetching.value ||
      (isAdminScope.value && membersQuery.isFetching.value),
  );
  /**
   * Stays true once the first response has committed, so filter promotions
   * (and refresh action naming) keep working through scope-change refetches
   * whose retained window has not been resolved yet, while the empty-state
   * control below keeps requiring rows that actually match the scope.
   */
  const initialLoaded = computed(
    () =>
      (hasRetainedRows.value || hasEverLoaded.value) &&
      membersLoaded.value,
  );
  const loadError = computed(() => {
    const error = projectsQuery.error.value ??
      (isAdminScope.value ? membersQuery.error.value : null) ??
      reportRowsQuery.error.value;

    return error ? getReportErrorMessage(error) : null;
  });
  // The full-page skeleton covers only the very first load: once a response
  // has committed, later refetches — including scope changes — must keep the
  // page controls mounted instead of flashing the skeleton back on.
  const isInitialLoading = computed(() => loading.value && !hasEverLoaded.value);
  const isEmpty = computed(
    () =>
      initialLoaded.value &&
      !loading.value &&
      loadError.value === null &&
      rows.value.length === 0,
  );

  async function refetchRows(): Promise<void> {
    await reportRowsQuery.refetch({ cancelRefetch: false });
  }

  return {
    initialLoaded,
    hasRetainedRows,
    isShowingPreviousRows,
    key: reportRowsKey,
    lastStartedFetch,
    isEmpty,
    isInitialLoading,
    loadError,
    loading,
    refetchRows,
    rows,
    rowsError: reportRowsQuery.error,
    summary,
  };
}
