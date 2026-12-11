import { computed, nextTick, ref, type ComputedRef, type Ref } from 'vue';
import {
  useAdminProjectsQuery,
  useWorkspaceMembersQuery,
} from '@/composables/query';

import {
  adminProjectsClient,
  type AdminProjectsClient,
} from '@/services/admin-projects-client';
import {
  adminReportsClient,
  type AdminReportsClient,
} from '@/services/admin-reports-client';
import {
  adminMembersClient,
  type AdminMembersClient,
} from '@/services/admin-members-client';
import type { AdminServerStateScope } from '@/lib/query-keys';
import type { DateRangeValue } from '@gitiempo/web-shared';

import { useReportExport } from './useReportExport';
import { useReportFilters } from './useReportFilters';
import { useReportLoadErrorNotifications } from './useReportLoadErrorNotifications';
import { useReportOptions } from './useReportOptions';
import { useReportRefresh } from './useReportRefresh';
import { useReportRowsData } from './useReportRowsData';

interface UseReportsDataOptions {
  enabled: Ref<boolean> | ComputedRef<boolean>;
  membersClient?: Pick<AdminMembersClient, 'listMembers'>;
  projectsClient?: Pick<AdminProjectsClient, 'listProjects'>;
  reportsClient?: AdminReportsClient;
  onError?: (message: string, error: unknown, action: string) => void;
  scope: Ref<AdminServerStateScope> | ComputedRef<AdminServerStateScope>;
  /** Reads the table's project filter selection for the fetch scope. */
  selectedProjectIds?: () => string[] | null;
}

function hasChangedDateRange(
  currentDateRange: DateRangeValue,
  appliedDateRange: DateRangeValue,
): boolean {
  return JSON.stringify(currentDateRange?.map((date) => date?.getTime()) ?? null) !==
    JSON.stringify(appliedDateRange?.map((date) => date?.getTime()) ?? null);
}

export function useReportsData({
  enabled,
  membersClient = adminMembersClient,
  projectsClient = adminProjectsClient,
  reportsClient = adminReportsClient,
  onError,
  scope,
  selectedProjectIds,
}: UseReportsDataOptions) {
  const currentAction = ref('load-reports');
  const filters = useReportFilters({ selectedProjectIds });
  const projectsQuery = useAdminProjectsQuery({
    client: projectsClient,
    enabled,
    scope,
  });
  const isAdminScope = computed(() => scope.value.role === 'admin');
  const membersQuery = useWorkspaceMembersQuery({
    client: membersClient,
    enabled: computed(() => enabled.value && isAdminScope.value),
    gcTime: 5 * 60_000,
    scope,
    staleTime: 30_000,
  });
  const reportOptions = useReportOptions({
    isAdminScope,
    members: computed(() => membersQuery.data.value ?? []),
    projects: computed(() => projectsQuery.data.value ?? []),
  });
  const membersLoaded = computed(
    () => !isAdminScope.value || membersQuery.data.value !== undefined,
  );
  const rowsData = useReportRowsData({
    appliedFilters: filters.appliedFilters,
    enabled,
    isAdminScope,
    memberOptions: reportOptions.memberOptions,
    membersLoaded,
    membersQuery,
    projectOptions: reportOptions.projectOptions,
    projects: reportOptions.projects,
    projectsQuery,
    reportsClient,
    scope,
  });
  const reportExport = useReportExport({
    enabled,
    reportsClient,
  });
  const isDateRangeChangePending = computed(() =>
    hasChangedDateRange(
      filters.dateRange.value,
      filters.appliedFilters.value.dateRange,
    ),
  );

  useReportRefresh({
    applyCurrentFilters: filters.applyCurrentFilters,
    dateRange: filters.dateRange,
    initialLoaded: rowsData.initialLoaded,
    onRefreshScheduled() {
      currentAction.value = 'refresh-reports';
    },
    selectedProjectIds,
  });

  useReportLoadErrorNotifications({
    currentAction,
    isAdminScope,
    membersError: membersQuery.error,
    onError,
    projectsError: projectsQuery.error,
    rowsError: rowsData.rowsError,
  });

  async function refresh(): Promise<void> {
    if (!enabled.value) {
      return;
    }

    currentAction.value = rowsData.initialLoaded.value ? 'refresh-reports' : 'load-reports';
    const keyBeforeDependencies = JSON.stringify(rowsData.key.value);
    const fetchBeforeDependencies = rowsData.lastStartedFetch.value;
    await Promise.all([
      projectsQuery.refetch(),
      isAdminScope.value ? membersQuery.refetch() : Promise.resolve(),
    ]);
    await nextTick();
    const currentKey = JSON.stringify(rowsData.key.value);
    const fetchAfterDependencies = rowsData.lastStartedFetch.value;
    // A completed automatic read still satisfies this wave; an idle warm cache does not.
    if (
      currentKey === keyBeforeDependencies ||
      fetchAfterDependencies === fetchBeforeDependencies ||
      fetchAfterDependencies?.key !== currentKey
    ) {
      await rowsData.refetchRows();
    }
  }

  return {
    dateRange: filters.dateRange,
    // CSV is built client-side; only the PDF renders through the backend, from
    // the on-screen document the view builds.
    exportReportPdf: reportExport.exportReportPdf,
    grouping: filters.grouping,
    hasRetainedRows: rowsData.hasRetainedRows,
    initialLoaded: rowsData.initialLoaded,
    isEmpty: rowsData.isEmpty,
    isInitialLoading: rowsData.isInitialLoading,
    isDateRangeChangePending,
    isShowingPreviousRows: rowsData.isShowingPreviousRows,
    loadError: rowsData.loadError,
    loading: rowsData.loading,
    memberOptions: reportOptions.memberOptions,
    projectOptions: reportOptions.projectOptions,
    projects: reportOptions.projects,
    refresh,
    rows: rowsData.rows,
    summary: rowsData.summary,
  };
}
