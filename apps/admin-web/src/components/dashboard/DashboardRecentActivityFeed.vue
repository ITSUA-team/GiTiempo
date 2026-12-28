<script setup lang="ts">
import { computed } from 'vue';
import { CalendarIcon, FolderIcon, TagIcon, UserIcon } from '@heroicons/vue/24/outline';
import {
  EmptyStateBlock,
  managementTableFilterMultiSelectPt,
  useIsMobileViewport,
} from '@gitiempo/web-shared';
import { giTiempoFieldWidthSelectPt } from '@gitiempo/web-config/theme';
import Button from 'primevue/button';
import ClearFiltersButton from '@/components/ClearFiltersButton.vue';
import IconField from 'primevue/iconfield';
import InputIcon from 'primevue/inputicon';
import InputText from 'primevue/inputtext';
import MultiSelect from 'primevue/multiselect';
import Select from 'primevue/select';

import type {
  AdminDashboardActivityFilterOption,
  AdminDashboardActivityFilters,
  AdminDashboardActivityFilterUpdate,
} from '@/composables/dashboard/useAdminDashboardActivityFilters';
import type {
  AdminDashboardActivityDateRangePreset,
  AdminDashboardActivitySortMode,
} from '@/constants/admin-dashboard';
import type {
  AdminDashboardActivityRow,
  AdminDashboardActivityType,
} from '@/lib/admin-dashboard-view-model';

interface Props {
  canViewAll?: boolean;
  dateRangeOptions: AdminDashboardActivityFilterOption<AdminDashboardActivityDateRangePreset>[];
  expanded?: boolean;
  filters: AdminDashboardActivityFilters;
  hasActiveFilters: boolean;
  matchingCount: number;
  projectOptions: AdminDashboardActivityFilterOption[];
  rows: AdminDashboardActivityRow[];
  showUserFilter: boolean;
  sortOptions: AdminDashboardActivityFilterOption<AdminDashboardActivitySortMode>[];
  totalCount: number;
  typeOptions: AdminDashboardActivityFilterOption<AdminDashboardActivityType>[];
  userOptions: AdminDashboardActivityFilterOption[];
}

const props = withDefaults(defineProps<Props>(), {
  canViewAll: false,
  expanded: false,
});

const emit = defineEmits<{
  clearFilters: [];
  toggleViewAll: [];
  'update:filters': [AdminDashboardActivityFilterUpdate];
}>();

const isMobileViewport = useIsMobileViewport();

const isEmptyState = computed(() => props.totalCount === 0);
const isNoMatchState = computed(
  () => props.totalCount > 0 && props.matchingCount === 0,
);

const touchOptionPt = { option: { class: 'flex min-h-[44px] items-center' } } as const;
const selectPt = computed(() =>
  isMobileViewport.value
    ? { ...giTiempoFieldWidthSelectPt, ...touchOptionPt }
    : giTiempoFieldWidthSelectPt,
);
const typeMultiSelectPt = {
  ...managementTableFilterMultiSelectPt,
  root: {
    class: 'border-divider bg-surface-primary flex h-[38px] w-full items-center overflow-hidden rounded-[6px] border font-sans text-[14px] font-medium text-text-dark shadow-none',
  },
  labelContainer: { class: 'flex h-[38px] min-w-0 flex-1 items-center' },
  label: {
    class: 'min-w-0 truncate px-3 py-0 font-sans text-[14px] font-medium leading-none text-text-dark',
  },
};

const leadingIconClass = 'text-text-muted pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2';
const labeledControlLabelClass = 'min-w-0 truncate pl-9 pr-3 py-0 font-sans text-[14px] font-medium';

const multiSelectPt = computed(() =>
  isMobileViewport.value
    ? { ...typeMultiSelectPt, ...touchOptionPt }
    : { ...typeMultiSelectPt, label: { class: `${labeledControlLabelClass} leading-none text-text-dark` } },
);

// Desktop bottom-row selects sit behind a leading icon, so their label text
// clears it while the mobile branch keeps the standard px-3 label padding.
const labeledSelectPt = {
  ...giTiempoFieldWidthSelectPt,
  label: { class: `${labeledControlLabelClass} text-text-dark` },
} as const;

// PrimeVue's tooltip directive ignores falsy bindings, so placeholder
// states resolve to null instead of rendering an empty tooltip.
const selectedTypesTooltip = computed(() => {
  if (props.filters.types.length === 0) {
    return null;
  }
  const labels = props.typeOptions
    .filter((option) => props.filters.types.includes(option.value))
    .map((option) => option.label);
  return labels.join(', ') || null;
});
const selectedDateRangeTooltip = computed(
  () => props.dateRangeOptions.find((option) => option.value === props.filters.dateRange)?.label ?? null,
);
const selectedProjectTooltip = computed(
  () => props.projectOptions.find((option) => option.value === props.filters.projectId)?.label ?? null,
);
const selectedUserTooltip = computed(
  () => props.userOptions.find((option) => option.value === props.filters.userId)?.label ?? null,
);

function updateTypes(types: AdminDashboardActivityType[] | null): void {
  emit('update:filters', { types: types ?? [] });
}

function updateDateRange(
  dateRange: AdminDashboardActivityDateRangePreset | null,
): void {
  emit('update:filters', { dateRange: dateRange ?? 'any' });
}

function updateProject(projectId: string | null | undefined): void {
  emit('update:filters', { projectId: projectId ?? null });
}

function updateUser(userId: string | null | undefined): void {
  emit('update:filters', { userId: userId ?? null });
}

function updateSearch(search: string | null | undefined): void {
  emit('update:filters', { search: search ?? '' });
}

function updateSort(sort: AdminDashboardActivitySortMode | null | undefined): void {
  emit('update:filters', { sort: sort ?? 'newest' });
}

const dotClassByType: Record<AdminDashboardActivityType, string> = {
  invite: 'bg-status-warn-text',
  member: 'bg-text-muted',
  project: 'bg-brand',
  time: 'bg-status-active-text',
};

function getDotClass(type: AdminDashboardActivityType): string {
  return dotClassByType[type];
}
</script>

<template>
  <div
    data-filter-surface
    class="flex flex-col gap-4"
  >
    <h2 class="text-text-dark text-lg font-semibold">
      Recent Activity
    </h2>

    <EmptyStateBlock
      v-if="isEmptyState"
      title="No recent activity"
      description="Workspace events will appear here after allowed activity is recorded."
    />

    <template v-else>
      <div
        v-if="isMobileViewport"
        class="flex flex-col gap-3"
      >
        <div class="flex flex-col gap-1.5">
          <label
            for="mobile-activity-search-filter"
            class="text-text-muted text-[12px] font-medium"
          >Search</label>
          <IconField class="w-full">
            <InputIcon class="pi pi-search text-text-muted" />
            <InputText
              id="mobile-activity-search-filter"
              data-filter-search
              :model-value="filters.search"
              class="h-[38px] w-full rounded-[6px] text-[14px]"
              placeholder="Search activity..."
              @update:model-value="updateSearch"
            />
          </IconField>
        </div>

        <div class="flex flex-col gap-1.5">
          <label
            id="mobile-activity-type-filter-label"
            for="mobile-activity-type-filter"
            class="text-text-muted text-[12px] font-medium"
          >Type</label>
          <MultiSelect
            input-id="mobile-activity-type-filter"
            aria-labelledby="mobile-activity-type-filter-label"
            :model-value="filters.types"
            :options="typeOptions"
            :max-selected-labels="1"
            selected-items-label="{0} types selected"
            option-label="label"
            option-value="value"
            placeholder="All types"
            show-clear
            :pt="multiSelectPt"
            @update:model-value="updateTypes"
          />
        </div>

        <div class="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3">
          <div class="flex flex-col gap-1.5">
            <label
              id="mobile-activity-date-filter-label"
              class="text-text-muted text-[12px] font-medium"
            >Date</label>
            <Select
              aria-labelledby="mobile-activity-date-filter-label"
              :model-value="filters.dateRange"
              :options="dateRangeOptions"
              option-label="label"
              option-value="value"
              placeholder="Any time"
              show-clear
              :pt="selectPt"
              @update:model-value="updateDateRange"
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <label
              id="mobile-activity-sort-filter-label"
              class="text-text-muted text-[12px] font-medium"
            >Sort</label>
            <Select
              aria-labelledby="mobile-activity-sort-filter-label"
              :model-value="filters.sort"
              :options="sortOptions"
              option-label="label"
              option-value="value"
              placeholder="Newest first"
              :pt="selectPt"
              @update:model-value="updateSort"
            />
          </div>
        </div>

        <div :class="showUserFilter ? 'grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3' : 'flex flex-col gap-1.5'">
          <div class="flex flex-col gap-1.5">
            <label
              id="mobile-activity-project-filter-label"
              class="text-text-muted text-[12px] font-medium"
            >Projects</label>
            <Select
              aria-labelledby="mobile-activity-project-filter-label"
              :model-value="filters.projectId"
              :options="projectOptions"
              option-label="label"
              option-value="value"
              placeholder="All projects"
              show-clear
              :pt="selectPt"
              @update:model-value="updateProject"
            />
          </div>

          <div
            v-if="showUserFilter"
            class="flex flex-col gap-1.5"
          >
            <label
              id="mobile-activity-user-filter-label"
              class="text-text-muted text-[12px] font-medium"
            >Users</label>
            <Select
              aria-labelledby="mobile-activity-user-filter-label"
              :model-value="filters.userId"
              :options="userOptions"
              option-label="label"
              option-value="value"
              placeholder="All users"
              show-clear
              :pt="selectPt"
              @update:model-value="updateUser"
            />
          </div>
        </div>

        <div class="flex items-center justify-between">
          <p
            role="status"
            class="text-text-muted text-xs"
          >
            {{ matchingCount }} of {{ totalCount }} activities
          </p>
          <ClearFiltersButton
            v-if="hasActiveFilters"
            @clear="emit('clearFilters')"
          />
        </div>
      </div>

      <template v-else>
        <div class="flex flex-col gap-6">
          <div
            data-filter-search-row
            class="flex items-center gap-5"
          >
            <IconField class="max-w-[576px] min-w-[150px] flex-1">
              <InputIcon class="pi pi-search text-text-muted" />
              <InputText
                data-filter-search
                :model-value="filters.search"
                aria-label="Search activity"
                class="h-[38px] w-full rounded-[6px] text-[14px]"
                placeholder="Search activity..."
                @update:model-value="updateSearch"
              />
            </IconField>

            <div class="ml-auto flex shrink-0 items-center gap-3">
              <div class="w-[150px] shrink-0">
                <Select
                  :model-value="filters.sort"
                  :options="sortOptions"
                  aria-label="Sort activity"
                  option-label="label"
                  option-value="value"
                  placeholder="Newest first"
                  :pt="selectPt"
                  @update:model-value="updateSort"
                />
              </div>

              <ClearFiltersButton
                v-if="hasActiveFilters"
                outlined
                @clear="emit('clearFilters')"
              />
            </div>
          </div>

          <!-- Projects and Users grow ~2.2x wider than Type and Date to match
               the issue #691 reference proportions; see design.md. -->
          <div
            data-filter-labeled-row
            class="flex flex-wrap gap-5"
          >
            <div class="flex min-w-[150px] grow-[1] basis-[15%] flex-col gap-2">
              <label
                id="desktop-activity-type-filter-label"
                for="desktop-activity-type-filter"
                class="text-text-muted text-[12px] font-medium"
              >Type</label>
              <div class="relative">
                <TagIcon
                  aria-hidden="true"
                  :class="leadingIconClass"
                />
                <MultiSelect
                  v-tooltip.top="selectedTypesTooltip"
                  input-id="desktop-activity-type-filter"
                  aria-labelledby="desktop-activity-type-filter-label"
                  :model-value="filters.types"
                  :options="typeOptions"
                  :max-selected-labels="1"
                  selected-items-label="{0} types selected"
                  option-label="label"
                  option-value="value"
                  placeholder="All types"
                  show-clear
                  :pt="multiSelectPt"
                  @update:model-value="updateTypes"
                />
              </div>
            </div>

            <div class="flex min-w-[150px] grow-[1] basis-[15%] flex-col gap-2">
              <label
                id="desktop-activity-date-filter-label"
                for="desktop-activity-date-filter"
                class="text-text-muted text-[12px] font-medium"
              >Date</label>
              <div class="relative">
                <CalendarIcon
                  aria-hidden="true"
                  :class="leadingIconClass"
                />
                <Select
                  v-tooltip.top="selectedDateRangeTooltip"
                  input-id="desktop-activity-date-filter"
                  aria-labelledby="desktop-activity-date-filter-label"
                  :model-value="filters.dateRange"
                  :options="dateRangeOptions"
                  option-label="label"
                  option-value="value"
                  placeholder="Any time"
                  show-clear
                  :pt="labeledSelectPt"
                  @update:model-value="updateDateRange"
                />
              </div>
            </div>

            <div class="flex min-w-[220px] grow-[2.25] basis-[30%] flex-col gap-2">
              <label
                id="desktop-activity-project-filter-label"
                for="desktop-activity-project-filter"
                class="text-text-muted text-[12px] font-medium"
              >Projects</label>
              <div class="relative">
                <FolderIcon
                  aria-hidden="true"
                  :class="leadingIconClass"
                />
                <Select
                  v-tooltip.top="selectedProjectTooltip"
                  input-id="desktop-activity-project-filter"
                  aria-labelledby="desktop-activity-project-filter-label"
                  :model-value="filters.projectId"
                  :options="projectOptions"
                  option-label="label"
                  option-value="value"
                  placeholder="All projects"
                  show-clear
                  :pt="labeledSelectPt"
                  @update:model-value="updateProject"
                />
              </div>
            </div>

            <div
              v-if="showUserFilter"
              class="flex min-w-[220px] grow-[2] basis-[30%] flex-col gap-2"
            >
              <label
                id="desktop-activity-user-filter-label"
                for="desktop-activity-user-filter"
                class="text-text-muted text-[12px] font-medium"
              >Users</label>
              <div class="relative">
                <UserIcon
                  aria-hidden="true"
                  :class="leadingIconClass"
                />
                <Select
                  v-tooltip.top="selectedUserTooltip"
                  input-id="desktop-activity-user-filter"
                  aria-labelledby="desktop-activity-user-filter-label"
                  :model-value="filters.userId"
                  :options="userOptions"
                  option-label="label"
                  option-value="value"
                  placeholder="All users"
                  show-clear
                  :pt="labeledSelectPt"
                  @update:model-value="updateUser"
                />
              </div>
            </div>
          </div>
        </div>

        <p
          role="status"
          class="text-text-muted text-xs"
        >
          {{ matchingCount }} of {{ totalCount }} activities
        </p>
      </template>

      <div
        v-if="isNoMatchState"
        class="flex flex-col items-center gap-3 py-6 text-center"
      >
        <p class="text-text-muted text-[13px] font-normal">
          No activities match your filters.
        </p>
      </div>

      <ul
        v-else
        class="flex flex-col"
      >
        <li
          v-for="(row, index) in rows"
          :key="row.id"
          class="border-divider flex min-h-12 items-center gap-3 py-3"
          :class="index > 0 ? 'border-t' : undefined"
        >
          <span
            v-tooltip.top="`${row.typeLabel} activity`"
            role="img"
            class="size-2 shrink-0 rounded-full"
            :class="getDotClass(row.type)"
            :aria-label="`${row.typeLabel} activity`"
          />
          <span class="text-text-dark min-w-0 flex-1 truncate text-[13px] font-normal">
            <span class="sr-only">{{ row.typeLabel }} activity: </span>
            {{ row.activity }}
          </span>
          <span class="text-text-muted shrink-0 text-xs font-normal">
            {{ row.timeLabel }}
          </span>
        </li>
      </ul>

      <div
        v-if="canViewAll"
        class="flex justify-center pt-1"
      >
        <Button
          :label="expanded ? 'Show less' : 'View all activity'"
          variant="text"
          :pt="{
            root: 'h-auto min-h-0 rounded-sm px-2 py-1 text-brand hover:bg-accent-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
            label: 'text-[13px] font-semibold text-brand',
          }"
          @click="emit('toggleViewAll')"
        />
      </div>
    </template>
  </div>
</template>
