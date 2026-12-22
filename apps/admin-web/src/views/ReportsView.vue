<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue';
import type { TimeReportExportFormat } from '@gitiempo/shared';
import { StatCard, SurfaceCard } from '@gitiempo/web-shared';
import { formatPaddedHoursMinutesDuration } from '@gitiempo/web-shared/time';
import Button from 'primevue/button';
import Menu from 'primevue/menu';
import Message from 'primevue/message';

import ManagementPageSkeleton from '@/components/loading/ManagementPageSkeleton.vue';
import RequestErrorCard from '@/components/RequestErrorCard.vue';
import ReportsTable from '@/components/reports/ReportsTable.vue';
import SavedReportsBar from '@/components/reports/SavedReportsBar.vue';
import { useToasts } from '@/composables/feedback/useToasts';
import { useReportsData } from '@/composables/reports/useReportsData';
import { useSavedReports } from '@/composables/reports/useSavedReports';
import {
  buildConfigFromState,
  describeSavedReportConfig,
  reconcileIdentityFilters,
  type ApplyConfigOptions,
  type SavedReportFallback,
} from '@/lib/saved-report-config';
import { downloadReportExport } from '@/lib/report-download';
import type { ReportTableFilters } from '@/validation/report-view-model';
import {
  buildReportTree,
  createDefaultReportTableFilters,
  defaultReportGrouping,
  filterReportRows,
  filterReportTreeGroups,
  flattenReportTree,
  formatReportPercent,
  getReportDateRangeError,
  sumReportTreeTotals,
} from '@/lib/report-view-model';
import { buildReportCsv } from '@/lib/report-csv';
import { buildReportPdfDocument } from '@/lib/report-pdf-document';
import { getAdminServerStateScope } from '@/lib/server-state-scope';
import { useAuthStore } from '@/stores/auth';

const authStore = useAuthStore();
const { errorToast, successToast } = useToasts();
const isAuthenticated = computed(() => Boolean(authStore.accessToken));
const scope = computed(() => getAdminServerStateScope(authStore.accessToken));
const canAccessReports = computed(() =>
  Boolean(authStore.accessToken && scope.value.workspaceId && scope.value.userId) &&
  (scope.value.role === 'admin' || scope.value.role === 'pm'),
);
const isAdminScope = computed(() => scope.value.role === 'admin');

// Must precede useReportsData: the selectedProjectIds getter is read during its setup.
const tableFilters = ref(createDefaultReportTableFilters());
const {
  allProjectOptions,
  dateRange,
  exportReportPdf,
  grouping,
  hasRetainedResultsAfterReportError,
  hasRetainedRows,
  initialLoaded,
  isInitialLoading,
  isDateRangeChangePending,
  isShowingPreviousRows,
  loadError,
  loading,
  memberOptions,
  membersLoaded,
  organizationOptions,
  organizationsLoaded,
  projectOptions,
  projectOrganizationById,
  projectsLoaded,
  refresh,
  rows,
  summary,
} = useReportsData({
  enabled: canAccessReports,
  onError(message, error, action) {
    errorToast(message, {
      error,
      logContext: { action, feature: 'reports' },
    });
  },
  scope,
  selectedOrganizationIds: () => tableFilters.value.organizationIds,
  selectedProjectIds: () => tableFilters.value.projectIds,
});

const exporting = ref(false);

const currentSavedReportConfig = computed(() =>
  buildConfigFromState({
    dateRange: dateRange.value,
    filters: tableFilters.value,
    grouping: grouping.value,
  }),
);

const savedReportSummary = computed(() =>
  describeSavedReportConfig(currentSavedReportConfig.value),
);

// A preset applied while identity option lists are still pending cannot run
// their availability checks; this remembers that gap so the watch below can
// reconcile the applied identities once the lists arrive.
// `organizationsDeferred` marks an organization check owed on top of the
// project wave that carries the organization mapping; `memberDeferred` marks
// one owed on the member option list.
const pendingIdentityCheck = shallowRef<{
  memberDeferred: boolean;
  organizationsDeferred: boolean;
} | null>(null);

// The organization availability each viewer can reconcile against: admins use
// the loaded workspace-wide list; PMs reconcile against `organizationOptions`
// — PM scopes never load the admin-only organization list, so those options
// derive from the organizations their visible projects belong to instead.
// null means the list is not known yet and the check is skipped — the server
// scopes the user's report rows regardless.
function resolveAvailableOrganizationIds(): readonly string[] | null {
  if (isAdminScope.value) {
    return organizationsLoaded.value
      ? organizationOptions.value.map((option) => option.value)
      : null;
  }

  if (!projectsLoaded.value) {
    return null;
  }

  // The PM options derive from the loaded projects, so the list is
  // authoritative even when empty: a PM with no visible projects can reach no
  // organizations, so the check resolves instead of skipping.
  return organizationOptions.value.map((option) => option.value);
}

// The member availability each viewer can reconcile against: `membersLoaded`
// tracks the wave that actually carries the member options — the workspace
// member list for admins, the visible projects for PMs. null means the list
// is not known yet and the check is skipped — the server scopes the user's
// report rows regardless.
function resolveAvailableMemberIds(): readonly string[] | null {
  return membersLoaded.value
    ? memberOptions.value.map((option) => option.value)
    : null;
}

function resolveApplyOptions(): ApplyConfigOptions {
  return {
    availableMemberIds: resolveAvailableMemberIds(),
    availableOrganizationIds: resolveAvailableOrganizationIds(),
    // Availability is the workspace-wide project list: a preset project from
    // another organization is still visible here and is handled by the
    // project↔organization consistency check below.
    availableProjectIds: projectsLoaded.value
      ? allProjectOptions.value.map((option) => option.value)
      : null,
    // An empty map before the projects load would drop every preset project,
    // so undefined skips the cross-check instead.
    projectOrganizationById:
      projectOrganizationById.value.size > 0
        ? projectOrganizationById.value
        : undefined,
  };
}

function buildFallbackMessages(
  fallbacks: readonly SavedReportFallback[],
  filters: Pick<ReportTableFilters, 'organizationIds' | 'projectIds'>,
): string {
  const messages: string[] = [];

  if (fallbacks.includes('organization')) {
    messages.push(
      filters.organizationIds === null
        ? 'This report referenced organizations you can no longer see. Showing all instead.'
        : 'Some organizations in this report are no longer available and were removed from the filter.',
    );
  }

  if (fallbacks.includes('project')) {
    messages.push(
      filters.projectIds === null
        ? 'This report referenced projects you can no longer see. Showing all instead.'
        : 'Some projects in this report are no longer available and were removed from the filter.',
    );
  }

  if (fallbacks.includes('project-org-mismatch')) {
    messages.push(
      'Some projects in this report don\'t belong to the selected organizations and were removed from the filter.',
    );
  }

  if (fallbacks.includes('member')) {
    messages.push(
      'This report referenced a member you can no longer see. Showing all instead.',
    );
  }

  return messages.join(' ');
}

const savedReports = useSavedReports({
  currentConfig: currentSavedReportConfig,
  onApply({ fallbacks, state }) {
    dateRange.value = state.dateRange;
    grouping.value = state.grouping;
    tableFilters.value = state.filters;

    if (fallbacks.length > 0) {
      errorToast(buildFallbackMessages(fallbacks, state.filters));
    }

    // Identity checks that could not run this visit — option lists still
    // pending — are owed to the applied preset: the watch below re-runs them
    // once the lists arrive. Presets without identity filters owe nothing.
    const options = resolveApplyOptions();
    const hasIdentityFilters =
      state.filters.memberId !== null ||
      state.filters.organizationIds !== null ||
      state.filters.projectIds !== null;
    pendingIdentityCheck.value =
      hasIdentityFilters &&
      (options.availableMemberIds === null ||
        options.availableProjectIds === null ||
        options.availableOrganizationIds === null ||
        options.projectOrganizationById === undefined)
        ? {
            memberDeferred: options.availableMemberIds === null,
            organizationsDeferred: options.availableOrganizationIds === null,
          }
        : null;
  },
  resolveOptions: resolveApplyOptions,
});

// Reconciliation for presets applied before identity option lists finished
// loading: unavailable identities drop with a fallback toast once the lists
// arrive. One-shot — a preset applied with every list already authoritative
// owes nothing and skips this entirely.
watch(
  () => {
    const owed = pendingIdentityCheck.value;
    if (owed === null) return false;

    const options = resolveApplyOptions();
    return (
      options.availableProjectIds !== null &&
      (!owed.organizationsDeferred ||
        options.availableOrganizationIds !== null) &&
      (!owed.memberDeferred || options.availableMemberIds !== null)
    );
  },
  (resolved) => {
    if (!resolved) return;
    pendingIdentityCheck.value = null;

    const { fallbacks, memberId, organizationIds, projectIds } =
      reconcileIdentityFilters(tableFilters.value, resolveApplyOptions());
    if (fallbacks.length === 0) return;

    tableFilters.value = {
      ...tableFilters.value,
      memberId,
      organizationIds,
      projectIds,
    };
    errorToast(
      buildFallbackMessages(fallbacks, { organizationIds, projectIds }),
    );
  },
);

const presetVisit = ref(0);
watch(
  [
    isAuthenticated,
    () => scope.value.workspaceId,
    () => scope.value.userId,
    () => scope.value.role,
  ],
  () => {
    presetVisit.value += 1;
    savedReports.reset();
    pendingIdentityCheck.value = null;
    tableFilters.value.organizationIds = null;
    tableFilters.value.projectIds = null;
    tableFilters.value.memberId = null;
    if (canAccessReports.value) {
      void savedReports.refresh();
    }
  },
  { immediate: true, flush: 'sync' },
);
onScopeDispose(savedReports.reset);

function clearTableFilters(): void {
  pendingIdentityCheck.value = null;
  tableFilters.value = createDefaultReportTableFilters();
}

/**
 * Clears the loaded preset and resets grouping, scope, and column filters.
 * The date window is deliberately preserved — resetting it mid-analysis is
 * more surprising than helpful, and the spec scenario lists only the three.
 */
function startNewReport(): void {
  savedReports.clearActive();
  grouping.value = [...defaultReportGrouping];
  clearTableFilters();
}

async function handleSaveReport(): Promise<void> {
  if (!canAccessReports.value) return;
  await savedReports.save();
}

async function handleSaveReportAsNew(name: string): Promise<void> {
  if (!canAccessReports.value) return;
  await savedReports.saveAsNew(name);
}

async function handleRenameReport(id: string, name: string): Promise<void> {
  if (!canAccessReports.value) return;
  await savedReports.rename(id, name);
}

async function handleDeleteReport(id: string): Promise<void> {
  if (!canAccessReports.value) return;
  await savedReports.remove(id);
}
const tableRows = computed(() =>
  // The organization scope is also applied before the server responds, hiding
  // stale rows from organizations that are no longer selected.
  filterReportRows(rows.value, tableFilters.value, projectOrganizationById.value),
);
const reportDateRangeError = computed(() =>
  getReportDateRangeError(dateRange.value),
);
const resultsUnavailable = computed(
  () => loadError.value !== null && (!hasRetainedRows.value || rows.value.length === 0),
);

// The export is generated from the on-screen tree (CSV client-side, PDF as a
// document the server only styles), so every filter and grouping is reflected
// and there is nothing to block — the file always matches the screen.
const exportDisabled = computed(
  () =>
    loading.value ||
    isDateRangeChangePending.value ||
    isShowingPreviousRows.value ||
    resultsUnavailable.value ||
    exporting.value ||
    reportDateRangeError.value !== null,
);

const selectedProjectLabel = computed(() => {
  const selectedIds = tableFilters.value.projectIds;

  if (!selectedIds || selectedIds.length === 0) {
    return null;
  }

  return projectOptions.value
    .filter((option) => selectedIds.includes(option.value))
    .map((option) => option.label)
    .join(', ');
});
const selectedOrganizationLabel = computed(() => {
  const selectedIds = tableFilters.value.organizationIds;

  if (!selectedIds || selectedIds.length === 0) {
    return null;
  }

  // PM organization options derive from visible projects (they never load the
  // admin-only list), so only organizations outside the viewer's project
  // scope are missing from the joined label.
  return (
    organizationOptions.value
      .filter((option) => selectedIds.includes(option.value))
      .map((option) => option.label)
      .join(', ') || null
  );
});
const selectedMemberLabel = computed(
  () =>
    memberOptions.value.find(
      (option) => option.value === tableFilters.value.memberId,
    )?.label ?? null,
);

const totalHoursLabel = computed(() =>
  formatPaddedHoursMinutesDuration(summary.value.totalSeconds),
);
const billableShareLabel = computed(() =>
  formatReportPercent(summary.value.billableShare),
);
const avgPerMemberLabel = computed(() =>
  formatPaddedHoursMinutesDuration(summary.value.avgPerMemberSeconds),
);
const trackedHoursDescription = computed(() => {
  const count = summary.value.memberCount;
  return `Across ${count} ${count === 1 ? 'member' : 'members'}`;
});
const topProjectDescription = computed(() => {
  const seconds = summary.value.topProjectSeconds;

  if (seconds <= 0) {
    return 'No tracked time';
  }

  return `${formatPaddedHoursMinutesDuration(seconds)} tracked this period`;
});

const exportMenuRef = ref<InstanceType<typeof Menu> | null>(null);
const exportMenuItems = [
  {
    command: () => void handleExport('csv'),
    icon: 'pi pi-file',
    iconClass: 'text-text-muted',
    label: 'Export as CSV',
  },
  {
    command: () => void handleExport('pdf'),
    icon: 'pi pi-file-pdf',
    iconClass: 'text-brand',
    label: 'Export as PDF',
    subtitle: 'Styled summary & totals',
  },
];

function toggleExportMenu(event: Event): void {
  exportMenuRef.value?.toggle(event);
}

function reportExportFilename(format: TimeReportExportFormat): string {
  const [start, end] = dateRange.value ?? [];
  const range =
    start && end
      ? `-${start.toLocaleDateString('en-CA')}_${end.toLocaleDateString('en-CA')}`
      : '';

  return `time-report${range}.${format}`;
}

async function handleExport(format: TimeReportExportFormat): Promise<void> {
  if (exportDisabled.value) {
    return;
  }

  exporting.value = true;

  try {
    // Mirror the screen: the same filtered, grouped tree, always fully expanded
    // (collapse is a transient view state, not part of the report).
    const tree = filterReportTreeGroups(
      buildReportTree(tableRows.value, grouping.value),
      tableFilters.value,
    );
    const displayRows = flattenReportTree(tree, new Set<string>());
    const totals = sumReportTreeTotals(tree);
    const filename = reportExportFilename(format);

    let blob: Blob | null;
    if (format === 'csv') {
      blob = new Blob([buildReportCsv(displayRows, totals)], {
        type: 'text/csv;charset=utf-8',
      });
    } else {
      blob = await exportReportPdf(
        buildReportPdfDocument({
          dateRange: dateRange.value,
          grouping: grouping.value,
          memberLabel: selectedMemberLabel.value,
          now: new Date(),
          organizationLabel: selectedOrganizationLabel.value,
          projectLabel: selectedProjectLabel.value,
          rows: displayRows,
          totals,
          workspaceName: authStore.workspaceName || 'Workspace',
        }),
      );
    }

    if (!blob) {
      return;
    }

    downloadReportExport({ blob, filename });
    successToast(`Download started: ${filename}.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to export reports';
    errorToast(message, {
      error,
      logContext: { action: 'export-reports', feature: 'reports' },
    });
  } finally {
    exporting.value = false;
  }
}
</script>

<template>
  <div
    :aria-busy="loading || isDateRangeChangePending"
    class="reports-view flex flex-col gap-4 sm:gap-6"
  >
    <template v-if="isInitialLoading">
      <ManagementPageSkeleton variant="reports" />
    </template>

    <template v-else-if="loadError && resultsUnavailable && !loading && !initialLoaded">
      <RequestErrorCard
        title="Failed to load reports"
        :message="loadError"
        @retry="refresh"
      />
    </template>

    <template v-else>
      <Message
        v-if="loadError && (hasRetainedRows || initialLoaded)"
        severity="error"
        class="flex items-center justify-between"
      >
        <span>
          {{ loadError }}
          <span
            v-if="hasRetainedResultsAfterReportError"
            class="block"
          >Showing previous report results.</span>
        </span>
        <Button
          label="Retry"
          size="small"
          text
          @click="refresh"
        />
      </Message>
      <SavedReportsBar
        :key="presetVisit"
        :active-id="savedReports.activeId.value"
        :error="savedReports.error.value"
        :is-dirty="savedReports.isDirty.value"
        :is-saving="savedReports.isSaving.value"
        :presets="savedReports.presets.value"
        :summary="savedReportSummary"
        @delete="handleDeleteReport"
        @new="startNewReport"
        @rename="handleRenameReport"
        @save="handleSaveReport"
        @save-as-new="handleSaveReportAsNew"
        @select="savedReports.selectPreset"
      />

      <div
        v-if="hasRetainedRows && !resultsUnavailable"
        class="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4"
      >
        <StatCard
          label="Tracked Hours"
          :value="totalHoursLabel"
          :description="trackedHoursDescription"
        />
        <StatCard
          label="Billable"
          :value="billableShareLabel"
          description="Within PM scope"
        />
        <StatCard
          label="Avg per Member"
          :value="avgPerMemberLabel"
          description="Weekly average"
        />
        <StatCard
          label="Top Project"
          :value="summary.topProjectName"
          :description="topProjectDescription"
          truncate-value
        />
      </div>

      <SurfaceCard padding-class="p-4 sm:p-6">
        <ReportsTable
          v-model:filters="tableFilters"
          v-model:date-range="dateRange"
          v-model:grouping="grouping"
          :rows="tableRows"
          :loading="loading || isDateRangeChangePending"
          :results-unavailable="loadError !== null && tableRows.length === 0"
          :organization-options="organizationOptions"
          :project-options="projectOptions"
          :project-organization-by-id="projectOrganizationById"
          :member-options="memberOptions"
          @clear-filters="clearTableFilters"
        >
          <template #actions>
            <Button
              data-testid="export-reports"
              class="h-[38px] w-full sm:w-auto"
              aria-label="Export report"
              aria-haspopup="true"
              aria-controls="report-export-menu"
              :disabled="exportDisabled"
              @click="toggleExportMenu"
            >
              <span class="flex items-center gap-2">
                <i
                  :class="[
                    'text-[14px]',
                    exporting ? 'pi pi-spin pi-spinner' : 'pi pi-download',
                  ]"
                  aria-hidden="true"
                />
                <span class="text-[14px] font-semibold">Export</span>
                <span
                  class="mx-0.5 h-[18px] w-px bg-white/30"
                  aria-hidden="true"
                />
                <i
                  class="pi pi-chevron-down text-[12px]"
                  aria-hidden="true"
                />
              </span>
            </Button>
            <Menu
              id="report-export-menu"
              ref="exportMenuRef"
              class="w-[224px]"
              :model="exportMenuItems"
              popup
            >
              <template #item="{ item, props: itemProps }">
                <a
                  v-bind="itemProps.action"
                  class="flex items-start gap-2.5 px-2.5 py-2"
                >
                  <i
                    :class="[item.icon, item.iconClass, 'mt-0.5 text-[14px]']"
                    aria-hidden="true"
                  />
                  <span class="flex min-w-0 flex-col">
                    <span class="text-text-dark text-[13px] font-medium">{{ item.label }}</span>
                    <span
                      v-if="item.subtitle"
                      class="text-text-muted text-[11px]"
                    >{{ item.subtitle }}</span>
                  </span>
                </a>
              </template>
            </Menu>
          </template>
        </ReportsTable>
      </SurfaceCard>
    </template>
  </div>
</template>

<style>
@media (width < 640px) {
  body:has(.reports-toast .p-toast-message) .reports-view {
    padding-bottom: 12rem;
  }
}
</style>
