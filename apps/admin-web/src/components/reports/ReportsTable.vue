<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { MAX_FILTER_IDS } from '@gitiempo/shared';
import {
  giTiempoFieldWidthSelectPt,
} from '@gitiempo/web-config/theme';
import {
  DateRangePicker,
  EmptyStateBlock,
  FilterAutoComplete,
  ManagementTableShell,
  MobileRecordCard,
  SectionHeader,
  filterAutocompleteOptions,
  managementTableFilterMultiSelectPt,
  useIsMobileViewport,
  type DateRangeValue,
  type ManagementTableColumn,
} from '@gitiempo/web-shared';
import {
  formatLocalCalendarDate,
  formatPaddedHoursMinutesDuration,
} from '@gitiempo/web-shared/time';
import Column from 'primevue/column';
import IconField from 'primevue/iconfield';
import InputIcon from 'primevue/inputicon';
import InputText from 'primevue/inputtext';
import MultiSelect from 'primevue/multiselect';
import Skeleton from 'primevue/skeleton';
import Select from 'primevue/select';

import ClearFiltersButton from '@/components/ClearFiltersButton.vue';
import { countActiveReportFilters } from '@/lib/saved-report-config';
import ManagementDesktopRowSkeleton from '@/components/loading/ManagementDesktopRowSkeleton.vue';
import {
  adminTableBodyRowClass,
  adminTableColumnPt,
  adminTableClass,
  adminTableHeaderClass,
  adminTableMinWidthClass,
} from '@/lib/admin-table-classes';
import ReportGroupingBuilder from '@/components/reports/ReportGroupingBuilder.vue';
import { useToasts } from '@/composables/feedback/useToasts';
import { useReportDatePickerWidth } from '@/composables/reports/use-report-date-picker-width';
import { useReportTableTree } from '@/composables/reports/useReportTableTree';
import {
  clampFilterIds,
  formatReportPercent,
  reconcileProjectSelection,
  reportGroupingDimensionLabels,
  type ReportActivityFilter,
  type ReportBillableFilter,
  type ReportBillableShareFilter,
  type ReportDisplayRow,
  type ReportFilterOption,
  type ReportGrouping,
  type ReportGroupingDimension,
  type ReportHoursFilter,
  type ReportTableRow,
  type ReportTableFilters,
} from '@/lib/report-view-model';

interface AutoCompleteCompleteEvent {
  query: string;
}

const props = defineProps<{
  loading: boolean;
  memberOptions: ReportFilterOption[];
  organizationOptions: ReportFilterOption[];
  /** Organization id per available project; reconciles the project selection. */
  projectOrganizationById: ReadonlyMap<string, string | null>;
  projectOptions: ReportFilterOption[];
  resultsUnavailable?: boolean;
  rows: ReportTableRow[];
}>();

const filters = defineModel<ReportTableFilters>('filters', { required: true });
const emit = defineEmits<{ clearFilters: [] }>();
const hasActiveFilters = computed(() => countActiveReportFilters(filters.value) > 0);
const clearDescription = 'Clears table filters and keeps the date range, grouping and selected report.';
const dateRange = defineModel<DateRangeValue>('dateRange', { required: true });
const grouping = defineModel<ReportGrouping>('grouping', { required: true });
const { infoToast } = useToasts();
const isMobileViewport = useIsMobileViewport();
const reportDatePickerWidth = useReportDatePickerWidth(dateRange);
const datePickerStyle = computed(() => {
  if (isMobileViewport.value) return undefined;
  const width = reportDatePickerWidth.value;
  return width ? { width } : undefined;
});
const memberFilterSuggestions = ref<ReportFilterOption[]>([]);
const filterControlsReset = ref(0);

function clearFilters(): void {
  // A queued PrimeVue completion can survive blur, and MultiSelect keeps
  // overlay search text internally. Start new input sessions for all three.
  filterControlsReset.value++;
  projectFilterQuery.value = '';
  organizationFilterQuery.value = '';
  memberFilterSuggestions.value = [];
  emit('clearFilters');
}

const selectedMemberFilterOption = computed(
  () =>
    props.memberOptions.find(
      (option) => option.value === filters.value.memberId,
    ) ?? null,
);

// Tree assembly, collapse state, and totals live in the composable so this
// component stays a composition shell; the grouping builder owns reordering.
const { collapsedIds, displayRows, totals, toggleRowExpansion } =
  useReportTableTree({
    rows: () => props.rows,
    grouping: () => grouping.value,
    filters: () => filters.value,
  });

const groupingColumnLabel = computed(() =>
  grouping.value
    .map((dimension) => reportGroupingDimensionLabels[dimension])
    .join(' / '),
);

const columns = computed<ManagementTableColumn[]>(() => [
  { key: 'group', label: groupingColumnLabel.value, width: 'fill' },
  { key: 'hours', label: 'Hours', width: 120 },
  { key: 'billable', label: 'Billable', width: 120 },
  { key: 'billableShare', label: 'Billable %', width: 150 },
  { key: 'activity', label: 'Last activity', width: 130 },
]);

function getRowLabelClass(row: ReportDisplayRow): string {
  if (row.level === 0) {
    return 'text-text-dark text-[14px] leading-none font-semibold';
  }
  if (!row.isLeaf || row.level === 1) {
    return 'text-text-dark text-[14px] leading-none font-medium';
  }

  return 'text-text-dark text-[13px] leading-none font-normal';
}

// When the grouping path includes billable, split rows render as a status pill
// (green Billable / neutral Non-billable) and every parent group row above the
// split gets a billable-share bar, per the approved design.
const showsBillableSplit = computed(() => grouping.value.includes('billable'));

function reportRowBillableBucket(
  row: ReportDisplayRow,
): 'billable' | 'nonBillable' | null {
  if (row.dimension !== 'billable') {
    return null;
  }
  // A billable bucket is fully billable (share 1); its counterpart is share 0.
  return row.billableShare === 1 ? 'billable' : 'nonBillable';
}

function reportRowSharePct(row: ReportDisplayRow): number {
  return Math.round((row.billableShare ?? 0) * 100);
}

// Top-level group rows read as subtotal bands, like the approved design.
function getReportRowClass(data: ReportDisplayRow): string {
  return data.level === 0 && !data.isLeaf ? 'bg-app-bg/50' : '';
}

function formatRowActivity(lastStartedAt: string | null): string {
  return lastStartedAt ? formatLocalCalendarDate(lastStartedAt) : '—';
}

// Mobile cards badge each row by its grouping dimension so the level reads at a
// glance without relying on indentation alone.
const reportDimensionIcon: Record<ReportGroupingDimension, string> = {
  member: 'pi-user',
  project: 'pi-folder',
  task: 'pi-check-square',
  // Billable-bucket rows render as a status pill, not an icon badge; this entry
  // only keeps the map exhaustive over the dimension union.
  billable: 'pi-wallet',
};

// Second line of a mobile card: a group's own child count ("6 members"), or the
// leaf's time-entry count so every row carries context.
function reportRowMeta(row: ReportDisplayRow): string {
  if (row.childCountLabel) {
    return row.childCountLabel;
  }

  return `${row.entryCount} ${row.entryCount === 1 ? 'entry' : 'entries'}`;
}

// Billable meter fill as a raw percentage; a null share (no tracked time) reads
// as an empty bar rather than a divide-by-zero.
function billableMeterWidth(share: number | null): number {
  if (share === null) {
    return 0;
  }

  return Math.min(100, Math.max(0, share * 100));
}

const hoursFilterOptions: { label: string; value: ReportHoursFilter }[] = [
  { label: 'Any', value: 'any' },
  { label: '8h+', value: 'gte8' },
  { label: '40h+', value: 'gte40' },
];

const billableFilterOptions: { label: string; value: ReportBillableFilter }[] =
  [
    { label: 'Any', value: 'any' },
    { label: '8h+', value: 'gte8' },
    { label: '40h+', value: 'gte40' },
  ];

const billableShareFilterOptions: {
  label: string;
  value: ReportBillableShareFilter;
}[] = [
  { label: 'Any', value: 'any' },
  { label: 'Below 50%', value: 'below50' },
  { label: '50%+', value: 'gte50' },
  { label: '90%+', value: 'gte90' },
];

const activityFilterOptions: {
  label: string;
  value: ReportActivityFilter;
}[] = [
  { label: 'Any time', value: 'any' },
  { label: 'Today', value: 'today' },
  { label: 'Last 7 days', value: 'last7' },
  { label: 'Last 30 days', value: 'last30' },
];

function handleGlobalSearchUpdate(value: string | null | undefined): void {
  filters.value.global = value ?? '';
}

function showFilterLimitToast(filterType: 'projects' | 'organizations'): void {
  infoToast(
    `You can filter by up to ${MAX_FILTER_IDS} ${filterType} at a time. ` +
      `Only the first ${MAX_FILTER_IDS} were applied.`,
  );
}

function handleProjectFilterUpdate(value: string[] | null | undefined): void {
  if (value && value.length > MAX_FILTER_IDS) {
    showFilterLimitToast('projects');
  }
  filters.value.projectIds = clampFilterIds(value);
}

function handleOrganizationFilterUpdate(
  value: string[] | null | undefined,
): void {
  if (value && value.length > MAX_FILTER_IDS) {
    showFilterLimitToast('organizations');
  }
  const organizationIds = clampFilterIds(value);
  filters.value.organizationIds = organizationIds;
  // Keeps the project selection inside the chosen organizations (see
  // reconcileProjectSelection).
  filters.value.projectIds = reconcileProjectSelection(
    filters.value.projectIds,
    props.projectOrganizationById,
    organizationIds,
  );
}

// PrimeVue's uncontrolled header checkbox replaces the whole selection with
// the visible options, silently dropping selections hidden by an active
// search. The controlled selectAll unions or subtracts only the options the
// user currently sees, so a search edits a selection without wiping the rest
// of it. The query refs mirror each MultiSelect's internal filter: closing an
// overlay clears the mirror, and a viewport switch resets both refs so the
// other branch's fresh overlay starts in step. reset-filter-on-hide keeps the
// library's internal filter in step, so the reopened panel and the mirror
// always agree on which options a bulk toggle may touch.
const projectFilterQuery = ref('');
const organizationFilterQuery = ref('');

watch(isMobileViewport, () => {
  projectFilterQuery.value = '';
  organizationFilterQuery.value = '';
});

// Mirrors the MultiSelect default filter (accent-stripped, case-insensitive
// contains over the option label) so bulk toggles act on exactly the option
// list the user sees. PrimeVue's removeAccent builds the same string from a
// lookup table for characters NFD cannot decompose (Cœur, Ørion, Æon, …), so
// both halves have to be mirrored for the comparison to ever agree.
const NON_DECOMPOSABLE_ACCENTS: ReadonlyMap<string, string> = new Map([
  ['Æ', 'AE'],
  ['æ', 'ae'],
  ['Ø', 'O'],
  ['ø', 'o'],
  ['Ł', 'L'],
  ['ł', 'l'],
  ['Đ', 'D'],
  ['đ', 'd'],
  ['Œ', 'OE'],
  ['œ', 'oe'],
  ['ß', 'ss'],
  ['Þ', 'TH'],
  ['þ', 'th'],
  ['Ð', 'D'],
  ['ð', 'd'],
  ['ı', 'i'],
  ['Ÿ', 'Y'],
]);

function normalizeForFilter(value: string): string {
  let result = '';

  for (const char of value) {
    result += NON_DECOMPOSABLE_ACCENTS.get(char) ?? char;
  }

  return result
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function getMatchingFilterOptionValues(
  options: readonly ReportFilterOption[],
  query: string,
): string[] {
  const normalizedQuery = normalizeForFilter(query);

  if (!normalizedQuery) {
    return options.map((option) => option.value);
  }

  return options
    .filter((option) => normalizeForFilter(option.label).includes(normalizedQuery))
    .map((option) => option.value);
}

const visibleProjectFilterValues = computed(() =>
  getMatchingFilterOptionValues(props.projectOptions, projectFilterQuery.value),
);
const visibleOrganizationFilterValues = computed(() =>
  getMatchingFilterOptionValues(
    props.organizationOptions,
    organizationFilterQuery.value,
  ),
);

const projectSelectAllValue = computed(() =>
  areAllValuesSelected(
    visibleProjectFilterValues.value,
    filters.value.projectIds,
  ),
);
const organizationSelectAllValue = computed(() =>
  areAllValuesSelected(
    visibleOrganizationFilterValues.value,
    filters.value.organizationIds,
  ),
);

function areAllValuesSelected(
  values: readonly string[],
  selectedIds: string[] | null,
): boolean {
  if (values.length === 0) {
    return false;
  }

  const selected = new Set(selectedIds ?? []);

  return values.every((value) => selected.has(value));
}

function toggleVisibleFilterValues(
  event: { checked: boolean },
  selectedIds: string[] | null,
  visibleValues: readonly string[],
): string[] {
  if (event.checked) {
    return [...new Set([...(selectedIds ?? []), ...visibleValues])];
  }

  const visible = new Set(visibleValues);

  return (selectedIds ?? []).filter((value) => !visible.has(value));
}

function handleProjectFilterChange(event: { value: string }): void {
  projectFilterQuery.value = event.value;
}

function handleOrganizationFilterChange(event: { value: string }): void {
  organizationFilterQuery.value = event.value;
}

function handleProjectFilterHide(): void {
  projectFilterQuery.value = '';
}

function handleOrganizationFilterHide(): void {
  organizationFilterQuery.value = '';
}

function handleProjectSelectAllChange(event: { checked: boolean }): void {
  handleProjectFilterUpdate(
    toggleVisibleFilterValues(
      event,
      filters.value.projectIds,
      visibleProjectFilterValues.value,
    ),
  );
}

function handleOrganizationSelectAllChange(event: { checked: boolean }): void {
  handleOrganizationFilterUpdate(
    toggleVisibleFilterValues(
      event,
      filters.value.organizationIds,
      visibleOrganizationFilterValues.value,
    ),
  );
}

// PrimeVue handles Meta/Ctrl+A on the hidden trigger input by replacing the
// model with only the visible options, bypassing selectall-change and dropping
// selections hidden by an active search. The capture-phase handler intercepts
// the key before PrimeVue's input handler and routes it through the same
// controlled select-all toggle the header checkbox uses. The overlay (and its
// filter input) teleports to body, so Ctrl+A inside the search box still
// selects the typed text natively.
function handleFilterBulkKeydown(
  event: KeyboardEvent,
  changeHandler: (event: { checked: boolean }) => void,
  visibleValues: readonly string[],
  selectedIds: string[] | null,
): void {
  if (event.code !== 'KeyA' || !(event.metaKey || event.ctrlKey)) {
    return;
  }

  // Auto-repeat only means the shortcut is still held down; a repeat must not
  // retoggle the selection, and must stay swallowed so it cannot fall through
  // to PrimeVue's native replace-with-visible handler, which would drop the
  // selections a search is hiding.
  event.preventDefault();
  event.stopPropagation();

  if (event.repeat) {
    return;
  }

  changeHandler({
    checked: !areAllValuesSelected(visibleValues, selectedIds),
  });
}

function handleProjectFilterKeydown(event: KeyboardEvent): void {
  handleFilterBulkKeydown(
    event,
    handleProjectSelectAllChange,
    visibleProjectFilterValues.value,
    filters.value.projectIds,
  );
}

function handleOrganizationFilterKeydown(event: KeyboardEvent): void {
  handleFilterBulkKeydown(
    event,
    handleOrganizationSelectAllChange,
    visibleOrganizationFilterValues.value,
    filters.value.organizationIds,
  );
}

// The popup's filter input only carries PrimeVue's generated role="searchbox";
// the pcFilter label gives each field's search a stable accessible name.
const projectFilterPt = {
  ...managementTableFilterMultiSelectPt,
  pcFilter: { root: { 'aria-label': 'Search projects' } },
};
const organizationFilterPt = {
  ...managementTableFilterMultiSelectPt,
  pcFilter: { root: { 'aria-label': 'Search organizations' } },
};

function handleMemberFilterComplete(event: AutoCompleteCompleteEvent): void {
  memberFilterSuggestions.value = filterAutocompleteOptions(
    props.memberOptions,
    event.query,
    (option) => option.label,
  );
}

function handleMemberFilterUpdate(
  value: ReportFilterOption | string | null,
): void {
  if (typeof value === 'string') {
    if (value.trim().length === 0) {
      filters.value.memberId = null;
    }

    return;
  }

  filters.value.memberId = value?.value ?? null;
}
</script>

<template>
  <div
    class="flex flex-col gap-4"
    data-filter-surface
  >
    <div>
      <SectionHeader title="Results">
        <template #actions>
          <div
            class="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center"
          >
            <DateRangePicker
              v-model="dateRange"
              aria-label="Report date range"
              class="w-full sm:w-[220px]"
              :style="datePickerStyle"
              placeholder="Select date range"
            />

            <IconField class="w-full sm:w-[240px] md:w-[280px]">
              <InputIcon class="pi pi-search text-text-muted" />
              <InputText
                :model-value="filters.global"
                data-filter-search
                aria-label="Search report rows"
                class="h-[38px] w-full rounded-[6px] text-[14px]"
                placeholder="Search report rows"
                @update:model-value="handleGlobalSearchUpdate"
              />
            </IconField>

            <ClearFiltersButton
              v-if="!isMobileViewport && hasActiveFilters"
              :aria-description="clearDescription"
              @clear="clearFilters"
            />
            <slot name="actions" />
          </div>
        </template>
      </SectionHeader>
    </div>

    <ReportGroupingBuilder v-model:grouping="grouping" />

    <template v-if="isMobileViewport">
      <div class="grid gap-3">
        <div
          v-if="organizationOptions.length > 0"
          class="flex flex-col gap-1.5"
        >
          <label
            for="mobile-report-organization-filter"
            class="text-text-muted text-[12px] font-medium"
          >Organizations</label>
          <MultiSelect
            :key="`organization-${filterControlsReset}`"
            input-id="mobile-report-organization-filter"
            :model-value="filters.organizationIds"
            :options="organizationOptions"
            :select-all="organizationSelectAllValue"
            :max-selected-labels="0"
            display="chip"
            filter
            filter-match-mode="contains"
            filter-placeholder="Search organizations"
            option-label="label"
            option-value="value"
            placeholder="All organizations"
            reset-filter-on-hide
            show-clear
            :pt="organizationFilterPt"
            @filter="handleOrganizationFilterChange"
            @hide="handleOrganizationFilterHide"
            @keydown.capture="handleOrganizationFilterKeydown"
            @selectall-change="handleOrganizationSelectAllChange"
            @update:model-value="handleOrganizationFilterUpdate"
          />
        </div>

        <div class="flex flex-col gap-1.5">
          <label
            for="mobile-report-project-filter"
            class="text-text-muted text-[12px] font-medium"
          >Projects</label>
          <MultiSelect
            :key="`project-${filterControlsReset}`"
            input-id="mobile-report-project-filter"
            :model-value="filters.projectIds"
            :options="projectOptions"
            :select-all="projectSelectAllValue"
            :max-selected-labels="0"
            display="chip"
            filter
            filter-match-mode="contains"
            filter-placeholder="Search projects"
            option-label="label"
            option-value="value"
            placeholder="All projects"
            reset-filter-on-hide
            show-clear
            :pt="projectFilterPt"
            @filter="handleProjectFilterChange"
            @hide="handleProjectFilterHide"
            @keydown.capture="handleProjectFilterKeydown"
            @selectall-change="handleProjectSelectAllChange"
            @update:model-value="handleProjectFilterUpdate"
          />
        </div>

        <div class="flex flex-col gap-1.5">
          <label
            for="mobile-report-member-filter"
            class="text-text-muted text-[12px] font-medium"
          >Member</label>
          <FilterAutoComplete
            :key="`member-${filterControlsReset}`"
            append-to="self"
            input-id="mobile-report-member-filter"
            :model-value="selectedMemberFilterOption"
            force-selection
            option-label="label"
            placeholder="All members"
            show-clear
            :suggestions="memberFilterSuggestions"
            @complete="handleMemberFilterComplete"
            @update:model-value="handleMemberFilterUpdate"
          />
        </div>

        <div class="grid grid-cols-2 gap-3">
          <div class="flex flex-col gap-1.5">
            <label
              for="mobile-report-hours-filter"
              class="text-text-muted text-[12px] font-medium"
            >Hours</label>
            <Select
              id="mobile-report-hours-filter"
              v-model="filters.hours"
              :options="hoursFilterOptions"
              option-label="label"
              option-value="value"
              :pt="giTiempoFieldWidthSelectPt"
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <label
              for="mobile-report-billable-filter"
              class="text-text-muted text-[12px] font-medium"
            >Billable</label>
            <Select
              id="mobile-report-billable-filter"
              v-model="filters.billable"
              :options="billableFilterOptions"
              option-label="label"
              option-value="value"
              :pt="giTiempoFieldWidthSelectPt"
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <label
              for="mobile-report-billable-share-filter"
              class="text-text-muted text-[12px] font-medium"
            >Billable %</label>
            <Select
              id="mobile-report-billable-share-filter"
              v-model="filters.billableShare"
              :options="billableShareFilterOptions"
              option-label="label"
              option-value="value"
              :pt="giTiempoFieldWidthSelectPt"
            />
          </div>

          <div class="col-span-2 flex flex-col gap-1.5">
            <label
              for="mobile-report-activity-filter"
              class="text-text-muted text-[12px] font-medium"
            >Last activity</label>
            <Select
              id="mobile-report-activity-filter"
              v-model="filters.activity"
              :options="activityFilterOptions"
              option-label="label"
              option-value="value"
              :pt="giTiempoFieldWidthSelectPt"
            />
          </div>
        </div>
      </div>

      <ClearFiltersButton
        v-if="hasActiveFilters"
        class="self-end"
        :aria-description="clearDescription"
        @clear="clearFilters"
      />

      <div class="flex flex-col gap-3">
        <template v-if="loading && rows.length === 0">
          <MobileRecordCard
            v-for="index in 3"
            :key="index"
            data-testid="reports-mobile-loading-card"
          >
            <div class="flex min-w-0 flex-col gap-2">
              <Skeleton
                width="9rem"
                height="1rem"
              />
              <Skeleton
                width="6rem"
                height="0.875rem"
              />
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div class="flex flex-col gap-2">
                <Skeleton
                  width="3rem"
                  height="0.75rem"
                />
                <Skeleton
                  width="4.5rem"
                  height="0.875rem"
                />
              </div>
              <div class="flex flex-col gap-2">
                <Skeleton
                  width="4rem"
                  height="0.75rem"
                />
                <Skeleton
                  width="4.5rem"
                  height="0.875rem"
                />
              </div>
            </div>
          </MobileRecordCard>
        </template>

        <template v-else-if="displayRows.length > 0">
          <div
            v-for="row in displayRows"
            :key="row.id"
            :style="{ marginLeft: `${row.level * 12}px` }"
          >
            <MobileRecordCard data-testid="report-mobile-card">
              <div class="flex items-center justify-between gap-3">
                <span
                  v-if="reportRowBillableBucket(row)"
                  :class="[
                    'inline-flex min-w-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[13px] font-semibold',
                    reportRowBillableBucket(row) === 'billable'
                      ? 'bg-status-active-bg text-status-active-text'
                      : 'text-text-muted border-divider bg-app-bg border',
                  ]"
                >
                  <span
                    :class="[
                      'h-2 w-2 shrink-0 rounded-full',
                      reportRowBillableBucket(row) === 'billable'
                        ? 'bg-status-active-text'
                        : 'border-text-muted border bg-transparent',
                    ]"
                    aria-hidden="true"
                  />
                  <span class="truncate">{{ row.label }}</span>
                </span>
                <div
                  v-else
                  class="flex min-w-0 items-center gap-2.5"
                >
                  <span
                    class="bg-accent-tint flex size-8 shrink-0 items-center justify-center rounded-md"
                    aria-hidden="true"
                  >
                    <i
                      :class="[
                        'pi text-brand text-[15px]',
                        reportDimensionIcon[row.dimension],
                      ]"
                    />
                  </span>
                  <div class="flex min-w-0 flex-col gap-0.5">
                    <h3 class="text-text-dark truncate text-[15px] font-semibold">
                      {{ row.label }}
                    </h3>
                    <p class="text-text-muted truncate text-[12px]">
                      {{ reportRowMeta(row) }}
                    </p>
                  </div>
                </div>

                <button
                  v-if="row.hasChildren"
                  type="button"
                  class="text-text-muted hover:bg-app-bg flex size-8 shrink-0 items-center justify-center rounded-md border-none bg-transparent p-0"
                  :aria-expanded="!collapsedIds.has(row.id)"
                  :aria-label="`Toggle ${row.label} group`"
                  data-testid="report-mobile-toggle"
                  @click="toggleRowExpansion(row)"
                >
                  <i
                    :class="[
                      'pi text-[14px]',
                      collapsedIds.has(row.id)
                        ? 'pi-chevron-right'
                        : 'pi-chevron-down',
                    ]"
                  />
                </button>
              </div>

              <div class="bg-divider h-px w-full" />

              <div class="flex flex-col gap-2">
                <div class="flex items-end justify-between gap-3">
                  <div class="flex min-w-0 flex-col gap-1">
                    <span
                      class="text-text-muted text-[10px] font-semibold tracking-wide"
                    >TRACKED</span>
                    <span
                      class="text-text-dark text-[19px] leading-none font-bold"
                    >{{ formatPaddedHoursMinutesDuration(row.totalSeconds) }}</span>
                  </div>
                  <div class="flex shrink-0 flex-col items-end gap-1">
                    <span
                      class="text-text-muted text-[10px] font-semibold tracking-wide"
                    >BILLABLE</span>
                    <span
                      class="text-brand text-[19px] leading-none font-bold"
                    >{{ formatReportPercent(row.billableShare) }}</span>
                  </div>
                </div>

                <div
                  class="bg-accent-tint h-1.5 w-full overflow-hidden rounded-full"
                  role="presentation"
                >
                  <div
                    class="bg-brand h-full rounded-full"
                    :style="{ width: `${billableMeterWidth(row.billableShare)}%` }"
                  />
                </div>
              </div>

              <div class="flex items-center justify-between gap-3">
                <span class="text-text-muted truncate text-[11px]">
                  {{ formatPaddedHoursMinutesDuration(row.billableSeconds) }}
                  billable
                </span>
                <span
                  class="text-text-muted flex shrink-0 items-center gap-1.5 text-[11px]"
                >
                  <i
                    class="pi pi-clock text-[11px]"
                    aria-hidden="true"
                  />
                  {{ formatRowActivity(row.lastStartedAt) }}
                </span>
              </div>
            </MobileRecordCard>
          </div>
        </template>

        <EmptyStateBlock
          v-else-if="!resultsUnavailable"
          title="No report rows found"
          description="No matching report rows are available for the current filters."
        />
      </div>
    </template>

    <!-- Loading renders skeleton rows through #empty instead of the DataTable
         spinner overlay, and refreshes keep the loaded rows visible — the same
         treatment the mobile cards above already get. -->
    <div
      v-else
      class="border-divider overflow-x-auto rounded-[6px] border"
    >
      <ManagementTableShell
        :columns="columns"
        :value="displayRows"
        :loading="false"
        data-key="id"
        :body-row-class="adminTableBodyRowClass"
        :header-class="adminTableHeaderClass"
        :row-class="getReportRowClass"
        shell-class="bg-surface-primary w-full font-sans"
        single-scroll
        :table-class="adminTableClass"
        table-container-class="overflow-visible rounded-none border-none"
      >
        <template #filters>
          <div
            class="flex flex-1 items-center"
            :class="adminTableMinWidthClass"
          >
            <div class="flex min-w-0 flex-1 items-center gap-2 px-3">
              <MultiSelect
                v-if="organizationOptions.length > 0"
                :key="`organization-${filterControlsReset}`"
                class="w-[180px]"
                :model-value="filters.organizationIds"
                :options="organizationOptions"
                :select-all="organizationSelectAllValue"
                :max-selected-labels="0"
                aria-label="Filter report rows by organization"
                display="chip"
                filter
                filter-match-mode="contains"
                filter-placeholder="Search organizations"
                option-label="label"
                option-value="value"
                placeholder="All organizations"
                reset-filter-on-hide
                show-clear
                :pt="organizationFilterPt"
                @filter="handleOrganizationFilterChange"
                @hide="handleOrganizationFilterHide"
                @keydown.capture="handleOrganizationFilterKeydown"
                @selectall-change="handleOrganizationSelectAllChange"
                @update:model-value="handleOrganizationFilterUpdate"
              />
              <MultiSelect
                :key="`project-${filterControlsReset}`"
                class="w-[180px]"
                :model-value="filters.projectIds"
                :options="projectOptions"
                :select-all="projectSelectAllValue"
                :max-selected-labels="0"
                aria-label="Filter report rows by project"
                display="chip"
                filter
                filter-match-mode="contains"
                filter-placeholder="Search projects"
                option-label="label"
                option-value="value"
                placeholder="All projects"
                reset-filter-on-hide
                show-clear
                :pt="projectFilterPt"
                @filter="handleProjectFilterChange"
                @hide="handleProjectFilterHide"
                @keydown.capture="handleProjectFilterKeydown"
                @selectall-change="handleProjectSelectAllChange"
                @update:model-value="handleProjectFilterUpdate"
              />
              <FilterAutoComplete
                :key="`member-${filterControlsReset}`"
                class="w-[180px]"
                :model-value="selectedMemberFilterOption"
                aria-label="Filter report rows by member"
                force-selection
                option-label="label"
                placeholder="All members"
                show-clear
                :suggestions="memberFilterSuggestions"
                @complete="handleMemberFilterComplete"
                @update:model-value="handleMemberFilterUpdate"
              />
            </div>

            <div class="w-[120px] pr-3">
              <Select
                v-model="filters.hours"
                :options="hoursFilterOptions"
                aria-label="Filter report rows by hours"
                option-label="label"
                option-value="value"
                :pt="giTiempoFieldWidthSelectPt"
              />
            </div>
            <div class="w-[120px] pr-3">
              <Select
                v-model="filters.billable"
                :options="billableFilterOptions"
                aria-label="Filter report rows by billable hours"
                option-label="label"
                option-value="value"
                :pt="giTiempoFieldWidthSelectPt"
              />
            </div>
            <div class="w-[150px] pr-3">
              <Select
                v-model="filters.billableShare"
                :options="billableShareFilterOptions"
                aria-label="Filter report rows by billable share"
                option-label="label"
                option-value="value"
                :pt="giTiempoFieldWidthSelectPt"
              />
            </div>
            <div class="w-[130px] pr-3">
              <Select
                v-model="filters.activity"
                :options="activityFilterOptions"
                aria-label="Filter report rows by last activity"
                option-label="label"
                option-value="value"
                :pt="giTiempoFieldWidthSelectPt"
              />
            </div>
          </div>
        </template>

        <Column :pt="adminTableColumnPt">
          <template #body="{ data }">
            <div
              class="flex min-w-0 items-center gap-2"
              :style="{ paddingLeft: `${data.level * 24}px` }"
            >
              <button
                v-if="data.hasChildren"
                type="button"
                class="text-text-muted hover:bg-app-bg flex h-5 w-5 shrink-0 items-center justify-center rounded-sm border-none bg-transparent p-0"
                :aria-expanded="!collapsedIds.has(data.id)"
                :aria-label="`Toggle ${data.label} group`"
                data-testid="report-row-toggle"
                @click="toggleRowExpansion(data)"
              >
                <i
                  :class="[
                    'pi text-[12px]',
                    collapsedIds.has(data.id)
                      ? 'pi-chevron-right'
                      : 'pi-chevron-down',
                  ]"
                />
              </button>
              <i
                v-else-if="data.level > 0"
                class="pi pi-arrow-right text-text-muted shrink-0 text-[10px]"
                aria-hidden="true"
              />
              <span
                v-if="reportRowBillableBucket(data)"
                :class="[
                  'inline-flex min-w-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold',
                  reportRowBillableBucket(data) === 'billable'
                    ? 'bg-status-active-bg text-status-active-text'
                    : 'text-text-muted border-divider bg-app-bg border',
                ]"
                data-testid="report-billable-pill"
              >
                <span
                  :class="[
                    'h-2 w-2 shrink-0 rounded-full',
                    reportRowBillableBucket(data) === 'billable'
                      ? 'bg-status-active-text'
                      : 'border-text-muted border bg-transparent',
                  ]"
                  aria-hidden="true"
                />
                <span class="min-w-0 truncate">{{ data.label }}</span>
              </span>
              <span
                v-else
                :class="['truncate', getRowLabelClass(data)]"
              >{{ data.label }}</span>
              <span
                v-if="
                  showsBillableSplit &&
                    data.hasChildren &&
                    !reportRowBillableBucket(data)
                "
                class="flex shrink-0 items-center gap-2"
                data-testid="report-billable-share"
              >
                <span
                  class="bg-accent-tint block h-1.5 w-24 overflow-hidden rounded-full"
                >
                  <span
                    class="bg-brand block h-full rounded-full"
                    :style="{ width: `${reportRowSharePct(data)}%` }"
                  />
                </span>
                <span class="text-brand text-[12px] font-medium">{{ reportRowSharePct(data) }}% billable</span>
              </span>
              <span
                v-if="data.childCountLabel"
                class="text-text-muted shrink-0 text-[12px] font-normal"
              >{{ data.childCountLabel }}</span>
            </div>
          </template>
        </Column>

        <Column
          style="width: 120px"
          :pt="adminTableColumnPt"
        >
          <template #body="{ data }">
            <span class="text-text-dark text-[13px] font-semibold">{{
              formatPaddedHoursMinutesDuration(data.totalSeconds)
            }}</span>
          </template>
        </Column>

        <Column
          style="width: 120px"
          :pt="adminTableColumnPt"
        >
          <template #body="{ data }">
            <span class="text-text-dark text-[13px] font-semibold">{{
              formatPaddedHoursMinutesDuration(data.billableSeconds)
            }}</span>
          </template>
        </Column>

        <Column
          style="width: 150px"
          :pt="adminTableColumnPt"
        >
          <template #body="{ data }">
            <span class="text-text-muted text-[13px] font-normal">{{
              formatReportPercent(data.billableShare)
            }}</span>
          </template>
        </Column>

        <Column
          style="width: 130px"
          :pt="adminTableColumnPt"
        >
          <template #body="{ data }">
            <span class="text-text-muted text-[13px] font-normal">{{
              formatRowActivity(data.lastStartedAt)
            }}</span>
          </template>
        </Column>

        <template #empty>
          <template v-if="loading">
            <ManagementDesktopRowSkeleton
              v-for="index in 6"
              :key="index"
              data-testid="reports-desktop-loading-row"
              variant="reports"
            />
          </template>

          <EmptyStateBlock
            v-else-if="!resultsUnavailable"
            title="No report rows found"
            description="No matching report rows are available for the current filters."
          />
        </template>
      </ManagementTableShell>

      <div
        v-if="displayRows.length > 0"
        class="border-divider bg-app-bg flex h-[56px] items-center border-t"
        :class="adminTableMinWidthClass"
        data-testid="report-total-row"
      >
        <div class="flex min-w-0 flex-1 items-center gap-2 pr-3 pl-6">
          <span class="text-text-dark text-[14px] leading-none font-semibold">Total</span>
        </div>
        <div class="w-[120px] px-3">
          <span class="text-text-dark text-[13px] font-semibold">{{
            formatPaddedHoursMinutesDuration(totals.totalSeconds)
          }}</span>
        </div>
        <div class="w-[120px] px-3">
          <span class="text-text-dark text-[13px] font-semibold">{{
            formatPaddedHoursMinutesDuration(totals.billableSeconds)
          }}</span>
        </div>
        <div class="w-[150px] px-3">
          <span class="text-text-muted text-[13px] font-normal">{{
            formatReportPercent(totals.billableShare)
          }}</span>
        </div>
        <div class="w-[130px] pr-6 pl-3">
          <span class="text-text-muted text-[13px] font-normal">{{
            formatRowActivity(totals.lastStartedAt)
          }}</span>
        </div>
      </div>
    </div>
  </div>
</template>
