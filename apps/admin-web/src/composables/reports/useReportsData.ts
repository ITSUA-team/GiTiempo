import { computed, nextTick, ref, watch, type ComputedRef, type Ref } from 'vue';
import {
  useAdminOrganizationsQuery,
  useAdminProjectsQuery,
  useWorkspaceMembersQuery,
} from '@/composables/query';

import {
  adminOrganizationsClient,
  type AdminOrganizationsClient,
} from '@/services/admin-organizations-client';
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

import { getReportErrorMessage } from './report-data-helpers';
import { useReportExport } from './useReportExport';
import { useReportFilters } from './useReportFilters';
import { useReportLoadErrorNotifications } from './useReportLoadErrorNotifications';
import { useReportOptions } from './useReportOptions';
import { useReportRefresh } from './useReportRefresh';
import { useReportRowsData } from './useReportRowsData';

interface UseReportsDataOptions {
  enabled: Ref<boolean> | ComputedRef<boolean>;
  membersClient?: Pick<AdminMembersClient, 'listMembers'>;
  organizationsClient?: Pick<AdminOrganizationsClient, 'listOrganizations'>;
  projectsClient?: Pick<AdminProjectsClient, 'listProjects'>;
  reportsClient?: AdminReportsClient;
  onError?: (message: string, error: unknown, action: string) => void;
  scope: Ref<AdminServerStateScope> | ComputedRef<AdminServerStateScope>;
  /** Reads the table's organization filter selection for the fetch scope. */
  selectedOrganizationIds?: () => string[] | null;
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
  organizationsClient = adminOrganizationsClient,
  projectsClient = adminProjectsClient,
  reportsClient = adminReportsClient,
  onError,
  scope,
  selectedOrganizationIds,
  selectedProjectIds,
}: UseReportsDataOptions) {
  const currentAction = ref('load-reports');
  const filters = useReportFilters({
    selectedOrganizationIds,
    selectedProjectIds,
  });
  const isAdminScope = computed(() => scope.value.role === 'admin');
  // GET /organizations is admin-only (WorkspaceAdminGuard), so PM scopes never
  // fetch it; their presets are reconciled without organization availability.
  const organizationsQuery = useAdminOrganizationsQuery({
    client: organizationsClient,
    enabled: computed(() => enabled.value && isAdminScope.value),
    scope,
  });
  const projectsQuery = useAdminProjectsQuery({
    client: projectsClient,
    enabled,
    scope,
  });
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
    organizations: computed(() => organizationsQuery.data.value ?? { data: [] }),
    projects: computed(() => projectsQuery.data.value ?? []),
    selectedOrganizationIds,
  });
  // Saved-report availability checks distinguish "not yet loaded" (undefined)
  // from "loaded but empty" so a preset click before the options resolve does
  // not falsely report identities as unavailable.
  const organizationsLoaded = computed(
    () => organizationsQuery.data.value !== undefined,
  );
  const projectsLoaded = computed(() => projectsQuery.data.value !== undefined);
  // Member options ride different waves per scope: admins read the workspace
  // member list, PMs derive theirs from the visible projects. The member
  // readiness flag therefore gates on the wave that actually carries them,
  // so preset member checks wait for the members themselves — not for an
  // unrelated list that happens to resolve first.
  const membersLoaded = computed(() =>
    isAdminScope.value
      ? membersQuery.data.value !== undefined
      : projectsLoaded.value,
  );
  const rowsData = useReportRowsData({
    appliedFilters: filters.appliedFilters,
    enabled,
    isAdminScope,
    memberOptions: reportOptions.memberOptions,
    membersLoaded,
    membersQuery,
    // Row labels fall back to the workspace-wide project list, not the
    // organization-narrowed dropdown options.
    projectOptions: reportOptions.allProjectOptions,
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

  let requestRevision = 0;
  watch(
    () => JSON.stringify([
      enabled.value,
      scope.value.workspaceId,
      scope.value.userId,
      scope.value.role,
      filters.dateRange.value?.map((date) => date?.getTime()) ?? null,
      selectedOrganizationIds?.() ?? [],
      selectedProjectIds?.() ?? [],
    ]),
    () => { requestRevision++; },
    { flush: 'sync' },
  );

  useReportRefresh({
    applyCurrentFilters: filters.applyCurrentFilters,
    dateRange: filters.dateRange,
    initialLoaded: rowsData.initialLoaded,
    onRefreshScheduled() {
      currentAction.value = 'refresh-reports';
    },
    selectedOrganizationIds,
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

  // The organization list is filter chrome, not report data: a failed fetch is
  // surfaced as a notification while rows keep loading normally.
  watch(organizationsQuery.error, (error) => {
    if (error) {
      onError?.(getReportErrorMessage(error), error, currentAction.value);
    }
  });

  async function refresh(): Promise<void> {
    if (!enabled.value) {
      return;
    }

    currentAction.value = rowsData.initialLoaded.value ? 'refresh-reports' : 'load-reports';
    const revisionBeforeDependencies = requestRevision;
    const keyBeforeDependencies = JSON.stringify(rowsData.key.value);
    const fetchBeforeDependencies = rowsData.lastStartedFetch.value;
    await Promise.all([
      projectsQuery.refetch(),
      isAdminScope.value ? membersQuery.refetch() : Promise.resolve(),
      isAdminScope.value ? organizationsQuery.refetch() : Promise.resolve(),
    ]);
    await nextTick();
    // A newer selection owns the read even when its query is already warm.
    if (requestRevision !== revisionBeforeDependencies) return;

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
    allProjectOptions: reportOptions.allProjectOptions,
    dateRange: filters.dateRange,
    // CSV is built client-side; only the PDF renders through the backend, from
    // the on-screen document the view builds.
    exportReportPdf: reportExport.exportReportPdf,
    grouping: filters.grouping,
    hasRetainedResultsAfterReportError: computed(() =>
      rowsData.rowsError.value !== null && rowsData.rows.value.length > 0,
    ),
    hasRetainedRows: rowsData.hasRetainedRows,
    initialLoaded: rowsData.initialLoaded,
    isEmpty: rowsData.isEmpty,
    isInitialLoading: rowsData.isInitialLoading,
    isDateRangeChangePending,
    isShowingPreviousRows: rowsData.isShowingPreviousRows,
    loadError: rowsData.loadError,
    loading: rowsData.loading,
    memberOptions: reportOptions.memberOptions,
    membersLoaded,
    organizationOptions: reportOptions.organizationOptions,
    organizationsLoaded,
    projectOptions: reportOptions.projectOptions,
    projectOrganizationById: reportOptions.projectOrganizationById,
    projects: reportOptions.projects,
    projectsLoaded,
    refresh,
    rows: rowsData.rows,
    summary: rowsData.summary,
  };
}
