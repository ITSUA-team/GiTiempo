<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArchiveBoxIcon, ArchiveBoxXMarkIcon, ChevronDownIcon, FolderPlusIcon, PencilIcon } from '@heroicons/vue/24/outline';
import type { ProjectResponse } from '@gitiempo/shared';
import { giTiempoFieldWidthSelectPt } from '@gitiempo/web-config/theme';
import {
  EmptyStateBlock,
  EntryActionButton,
  FilterAutoComplete,
  ListPagination,
  ManagementTableShell,
  ManagementTableRowAction,
  MobileRecordCard,
  SectionHeader,
  filterAutocompleteStrings,
  getManagementTableColumnStyle,
  managementTableFilterMultiSelectPt,
} from '@gitiempo/web-shared';
import Button from 'primevue/button';
import Column from 'primevue/column';
import IconField from 'primevue/iconfield';
import InputIcon from 'primevue/inputicon';
import InputText from 'primevue/inputtext';
import MultiSelect from 'primevue/multiselect';
import Skeleton from 'primevue/skeleton';
import Select from 'primevue/select';
import Tag from 'primevue/tag';

import {
  adminTableBodyRowClass,
  adminTableColumnPt,
  adminTableClass,
  adminTableHeaderClass,
  adminTableMinWidthClass,
} from '@/lib/admin-table-classes';
import ClearFiltersButton from '@/components/ClearFiltersButton.vue';
import MobileRecordMetadataList from '@/components/MobileRecordMetadataList.vue';
import { projectsTableColumns } from '@/lib/management-table-columns';
import type {
  ProjectHoursFilter,
  ProjectsTableExpandedRows,
  ProjectsTableFilterOption,
  ProjectsTableFilterUpdate,
  ProjectsTableFilters,
  ProjectsTableRow,
} from '@/lib/projects-table';

const externalTagPt = {
  root: 'inline-flex shrink-0 items-center rounded-[6px] bg-divider px-2 py-1 text-[12px] font-semibold leading-none',
  label: 'text-text-muted',
} as const;

const archivedTagPt = {
  root: 'inline-flex shrink-0 items-center rounded-[6px] bg-app-bg px-2 py-1 text-[12px] font-semibold leading-none',
  label: 'text-text-muted',
} as const;

const NEW_PROJECT_BLOCKED_TOOLTIP = 'Cannot create projects in an archived organization.';

interface AutoCompleteCompleteEvent {
  query: string;
}

const props = withDefaults(
  defineProps<{
    archivedOrganizationIds?: Set<string> | null;
    busyProjectId?: string | null;
    emptyDescription: string;
    expandedRows: ProjectsTableExpandedRows;
    filters: ProjectsTableFilters;
    hasActiveFilters: boolean;
    hoursFilterOptions: ProjectsTableFilterOption<ProjectHoursFilter>[];
    isMobileViewport: boolean;
    loading: boolean;
    memberFilterOptions: ProjectsTableFilterOption[];
    newProjectDisabled?: boolean;
    page?: number;
    rows: ProjectsTableRow[];
    rowsPerPage: number;
    sourceFilterOptions: ProjectsTableFilterOption<ProjectResponse['source']>[];
    title: string;
    visibilityFilterOptions: ProjectsTableFilterOption<ProjectResponse['visibility']>[];
  }>(),
  { archivedOrganizationIds: null, busyProjectId: null, newProjectDisabled: false, page: 1 },
);

// The full filtered list stays on `rows` (it also drives the name-filter
// suggestions); both layout branches render only the active page's slice.
const pageRows = computed(() =>
  props.rows.slice(
    (props.page - 1) * props.rowsPerPage,
    props.page * props.rowsPerPage,
  ),
);

const projectQuerySuggestions = ref<string[]>([]);
const projectQueryReset = ref(0);

function clearFilters(): void {
  if (props.busyProjectId !== null) return;

  projectQueryReset.value++;
  projectQuerySuggestions.value = [];
  emit('clear-filters');
}

const projectQueryOptions = computed(() =>
  [...new Set(props.rows.map((row) => row.name))].sort((a, b) => a.localeCompare(b)),
);

function handleProjectQueryComplete(event: AutoCompleteCompleteEvent): void {
  projectQuerySuggestions.value = filterAutocompleteStrings(
    projectQueryOptions.value,
    event.query,
  );
}

const emit = defineEmits<{
  'archive-project': [project: ProjectResponse];
  'edit-project': [project: ProjectResponse];
  'new-project': [];
  'toggle-project-expansion': [project: ProjectResponse];
  'unarchive-project': [project: ProjectResponse];
  'update:expandedRows': [expandedRows: ProjectsTableExpandedRows | undefined];
  'clear-filters': [];
  'update:filters': [filters: ProjectsTableFilterUpdate];
  'update:page': [page: number];
}>();

function updatePage(page: number): void {
  emit('update:page', page);
}

function updateFilters(filters: ProjectsTableFilterUpdate): void {
  emit('update:filters', filters);
}

function updateGlobalFilter(value: string | undefined): void {
  updateFilters({ global: value });
}

function updateProjectQueryFilter(value: string | null | undefined): void {
  updateFilters({ projectQuery: value ?? '' });
}

function updateMemberIdsFilter(value: string[] | null | undefined): void {
  updateFilters({ memberIds: value ?? [] });
}

function updateSourceFilter(
  value: ProjectResponse['source'] | null | undefined,
): void {
  updateFilters({ source: value });
}

function updateHoursFilter(value: ProjectHoursFilter | undefined): void {
  updateFilters({ hours: value });
}

function updateVisibilityFilter(
  value: ProjectResponse['visibility'] | null | undefined,
): void {
  updateFilters({ visibility: value });
}

function updateExpandedRows(value: ProjectsTableExpandedRows | undefined): void {
  emit('update:expandedRows', value);
}

const columns = Object.values(projectsTableColumns);

function isRowBusy(projectId: string): boolean {
  return props.busyProjectId === projectId;
}

function isUnarchiveBlocked(row: ProjectsTableRow): boolean {
  return (
    props.archivedOrganizationIds?.has(row.project.organization?.id ?? '') ??
    false
  );
}

function getUnarchiveActionLabel(row: ProjectsTableRow): string {
  return isUnarchiveBlocked(row)
    ? 'Cannot unarchive: organization is archived.'
    : `Unarchive project ${row.name}`;
}

function getProjectSettingsLabel(row: ProjectsTableRow): string {
  return `Project settings for ${row.name}${row.isExternal ? ' (External)' : ''}${row.isActive ? '' : ' (Archived)'}`;
}

</script>

<template>
  <div class="mb-4">
    <SectionHeader :title="title">
      <template #badge>
        <slot name="badge" />
      </template>
      <template #actions>
        <div class="flex w-full items-center gap-3 sm:w-auto sm:flex-wrap">
          <IconField class="w-full sm:w-[260px]">
            <InputIcon class="pi pi-search text-text-muted" />
            <InputText
              data-filter-search
              :model-value="filters.global"
              aria-label="Search projects"
              class="h-[38px] w-full rounded-[6px] text-[14px]"
              placeholder="Search projects"
              @update:model-value="updateGlobalFilter"
            />
          </IconField>
          <ClearFiltersButton
            v-if="hasActiveFilters && !isMobileViewport"
            :disabled="busyProjectId !== null"
            @clear="clearFilters"
          />
          <EntryActionButton
            data-testid="projects-table-new-project"
            :disabled="newProjectDisabled"
            :icon="FolderPlusIcon"
            :label="newProjectDisabled ? NEW_PROJECT_BLOCKED_TOOLTIP : 'New project'"
            :title="newProjectDisabled ? NEW_PROJECT_BLOCKED_TOOLTIP : undefined"
            @click="emit('new-project')"
          />
        </div>
      </template>
    </SectionHeader>
  </div>

  <div
    v-if="isMobileViewport"
    class="mb-4 grid gap-3"
  >
    <div class="flex flex-col gap-1.5">
      <label
        for="mobile-project-name-filter"
        class="text-text-muted text-[12px] font-medium"
      >Project</label>
      <FilterAutoComplete
        :key="projectQueryReset"
        append-to="self"
        input-id="mobile-project-name-filter"
        :model-value="filters.projectQuery"
        placeholder="Filter project"
        :suggestions="projectQuerySuggestions"
        @complete="handleProjectQueryComplete"
        @update:model-value="updateProjectQueryFilter"
      />
    </div>

    <div class="grid grid-cols-2 gap-3">
      <div class="flex flex-col gap-1.5">
        <label
          for="mobile-project-source-filter"
          class="text-text-muted text-[12px] font-medium"
        >Source</label>
        <Select
          id="mobile-project-source-filter"
          :model-value="filters.source"
          :options="sourceFilterOptions"
          option-label="label"
          option-value="value"
          placeholder="All sources"
          show-clear
          :pt="giTiempoFieldWidthSelectPt"
          @update:model-value="updateSourceFilter"
        />
      </div>

      <div class="flex flex-col gap-1.5">
        <label
          for="mobile-project-visibility-filter"
          class="text-text-muted text-[12px] font-medium"
        >Visibility</label>
        <Select
          id="mobile-project-visibility-filter"
          :model-value="filters.visibility"
          :options="visibilityFilterOptions"
          option-label="label"
          option-value="value"
          placeholder="All"
          show-clear
          :pt="giTiempoFieldWidthSelectPt"
          @update:model-value="updateVisibilityFilter"
        />
      </div>
    </div>

    <div class="grid grid-cols-2 gap-3">
      <div class="flex flex-col gap-1.5">
        <label
          for="mobile-project-hours-filter"
          class="text-text-muted text-[12px] font-medium"
        >Hours</label>
        <Select
          id="mobile-project-hours-filter"
          :model-value="filters.hours"
          :options="hoursFilterOptions"
          option-label="label"
          option-value="value"
          :pt="giTiempoFieldWidthSelectPt"
          @update:model-value="updateHoursFilter"
        />
      </div>

      <div class="flex flex-col gap-1.5">
        <label
          for="mobile-project-members-filter"
          class="text-text-muted text-[12px] font-medium"
        >Assigned members</label>
        <MultiSelect
          input-id="mobile-project-members-filter"
          :model-value="filters.memberIds"
          :options="memberFilterOptions"
          display="chip"
          filter
          option-label="label"
          option-value="value"
          placeholder="All members"
          show-clear
          :pt="managementTableFilterMultiSelectPt"
          @update:model-value="updateMemberIdsFilter"
        />
      </div>
    </div>
    <ClearFiltersButton
      v-if="hasActiveFilters"
      class="justify-self-end"
      :disabled="busyProjectId !== null"
      @clear="clearFilters"
    />
  </div>

  <div
    v-if="isMobileViewport"
    class="grid min-w-0 gap-3"
  >
    <template v-if="loading && rows.length === 0">
      <MobileRecordCard
        v-for="index in 3"
        :key="index"
        data-testid="projects-mobile-loading-card"
      >
        <div class="flex items-start justify-between gap-3">
          <div class="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton
              width="9rem"
              height="1rem"
            />
            <Skeleton
              width="5rem"
              height="0.875rem"
            />
          </div>
          <Skeleton
            width="4.5rem"
            height="1.5rem"
          />
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div class="flex flex-col gap-2">
            <Skeleton
              width="6rem"
              height="0.75rem"
            />
            <Skeleton
              width="5rem"
              height="0.875rem"
            />
          </div>
          <div class="flex flex-col gap-2">
            <Skeleton
              width="3rem"
              height="0.75rem"
            />
            <Skeleton
              width="4rem"
              height="0.875rem"
            />
          </div>
        </div>
      </MobileRecordCard>
    </template>

    <template v-else-if="rows.length > 0">
      <MobileRecordCard
        v-for="row in pageRows"
        :key="row.id"
        data-testid="project-mobile-card"
      >
        <div class="flex min-w-0 flex-col gap-2">
          <h3 class="flex items-center gap-1.5">
            <Button
              type="button"
              variant="link"
              :aria-expanded="Boolean(expandedRows[row.id])"
              :aria-label="getProjectSettingsLabel(row)"
              :data-testid="`project-mobile-name-${row.id}`"
              :disabled="isRowBusy(row.id)"
              :pt="{
                root: {
                  class: [
                    'group flex min-w-0 flex-1 items-center justify-start gap-1.5 rounded-none border-0 bg-transparent p-0 text-left text-[15px] font-medium shadow-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
                    row.nameClass,
                  ],
                },
              }"
              @click="emit('toggle-project-expansion', row.project)"
            >
              <span class="truncate">{{ row.name }}</span>
              <span
                aria-hidden="true"
                class="flex size-[18px] shrink-0 items-center justify-center rounded-full transition-colors duration-200"
                :class="expandedRows[row.id] ? 'bg-accent-tint' : 'bg-app-bg group-hover:bg-accent-tint'"
              >
                <ChevronDownIcon
                  class="size-[11px] stroke-[2.5] transition-all duration-200"
                  :class="expandedRows[row.id] ? 'text-brand rotate-180' : 'text-text-muted group-hover:text-brand'"
                />
              </span>
            </Button>
            <Tag
              v-if="row.isExternal"
              value="External"
              :pt="externalTagPt"
            />
            <Tag
              v-if="!row.isActive"
              value="Archived"
              :pt="archivedTagPt"
            />
          </h3>
          <div
            v-if="row.memberLabels.length > 0"
            class="flex flex-wrap gap-1"
          >
            <Tag
              v-for="(memberLabel, index) in row.memberLabels"
              :key="`${memberLabel}-${index}`"
              :value="memberLabel"
              :pt="{
                root: 'inline-flex max-w-full items-center rounded-[6px] bg-app-bg px-2 py-1 text-[12px] font-medium leading-none',
                label: 'text-text-dark break-words',
              }"
            />
          </div>
        </div>

        <MobileRecordMetadataList
          :items="[
            { label: 'Hours', value: row.hoursLabel },
            { label: 'Source', value: row.sourceLabel },
            { label: 'Visibility', value: row.visibilityLabel },
          ]"
        />

        <slot
          name="row-expansion"
          :row="row"
        />

        <template #actions>
          <ManagementTableRowAction
            :data-testid="`project-mobile-edit-${row.id}`"
            :disabled="isRowBusy(row.id)"
            :icon="PencilIcon"
            :label="`Edit project ${row.name}`"
            size="sm"
            tone="brand"
            @click="emit('edit-project', row.project)"
          />
          <ManagementTableRowAction
            v-if="row.isActive"
            :data-testid="`project-mobile-archive-${row.id}`"
            :disabled="isRowBusy(row.id)"
            :icon="ArchiveBoxIcon"
            :label="`Archive project ${row.name}`"
            size="sm"
            tone="destructive"
            @click="emit('archive-project', row.project)"
          />
          <ManagementTableRowAction
            v-else
            :data-testid="`project-mobile-unarchive-${row.id}`"
            :disabled="isRowBusy(row.id) || isUnarchiveBlocked(row)"
            :icon="ArchiveBoxXMarkIcon"
            :label="getUnarchiveActionLabel(row)"
            size="sm"
            tone="brand"
            @click="emit('unarchive-project', row.project)"
          />
        </template>
      </MobileRecordCard>
    </template>

    <EmptyStateBlock
      v-else
      title="No projects found"
      :description="emptyDescription"
    />
  </div>

  <ManagementTableShell
    v-else
    :expanded-rows="expandedRows"
    :columns="columns"
    :value="pageRows"
    :loading="loading"
    :body-row-class="adminTableBodyRowClass"
    data-key="id"
    :header-class="adminTableHeaderClass"
    shell-class="border-divider overflow-x-auto rounded-[6px] border"
    single-scroll
    :table-class="adminTableClass"
    table-container-class="overflow-visible rounded-none border-none"
    @update:expanded-rows="updateExpandedRows"
  >
    <template #filters>
      <div
        class="flex flex-1 items-center"
        :class="adminTableMinWidthClass"
      >
        <div class="min-w-0 flex-1 px-3">
          <FilterAutoComplete
            :key="projectQueryReset"
            :model-value="filters.projectQuery"
            aria-label="Filter projects by name"
            placeholder="Filter project"
            :suggestions="projectQuerySuggestions"
            @complete="handleProjectQueryComplete"
            @update:model-value="updateProjectQueryFilter"
          />
        </div>

        <div
          class="pr-3"
          :style="getManagementTableColumnStyle(projectsTableColumns.source)"
        >
          <Select
            :model-value="filters.source"
            :options="sourceFilterOptions"
            aria-label="Filter projects by source"
            option-label="label"
            option-value="value"
            placeholder="All sources"
            show-clear
            :pt="giTiempoFieldWidthSelectPt"
            @update:model-value="updateSourceFilter"
          />
        </div>

        <div
          class="pr-3"
          :style="getManagementTableColumnStyle(projectsTableColumns.members)"
        >
          <MultiSelect
            :model-value="filters.memberIds"
            :options="memberFilterOptions"
            aria-label="Filter projects by assigned members"
            display="chip"
            filter
            option-label="label"
            option-value="value"
            placeholder="All members"
            show-clear
            :pt="managementTableFilterMultiSelectPt"
            @update:model-value="updateMemberIdsFilter"
          />
        </div>

        <div
          class="pr-3 text-right"
          :style="getManagementTableColumnStyle(projectsTableColumns.hours)"
        >
          <Select
            :model-value="filters.hours"
            :options="hoursFilterOptions"
            aria-label="Filter projects by hours"
            option-label="label"
            option-value="value"
            :pt="giTiempoFieldWidthSelectPt"
            @update:model-value="updateHoursFilter"
          />
        </div>

        <div
          class="pr-3"
          :style="getManagementTableColumnStyle(projectsTableColumns.visibility)"
        >
          <Select
            :model-value="filters.visibility"
            :options="visibilityFilterOptions"
            aria-label="Filter projects by visibility"
            option-label="label"
            option-value="value"
            placeholder="All"
            show-clear
            :pt="giTiempoFieldWidthSelectPt"
            @update:model-value="updateVisibilityFilter"
          />
        </div>
      </div>
    </template>

    <Column :pt="adminTableColumnPt">
      <template #body="{ data }">
        <div class="flex min-w-0 items-center gap-1">
          <Button
            type="button"
            variant="link"
            :aria-expanded="Boolean(expandedRows[data.id])"
            :aria-label="getProjectSettingsLabel(data)"
            :data-testid="`project-name-${data.id}`"
            :disabled="isRowBusy(data.id)"
            :pt="{
              root: {
                class: [
                  'group flex min-w-0 flex-1 items-center justify-start gap-1.5 rounded-none border-0 bg-transparent p-0 text-left text-[14px] leading-none font-semibold shadow-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
                  data.nameClass,
                ],
              },
            }"
            @click="emit('toggle-project-expansion', data.project)"
          >
            <span class="truncate">{{ data.name }}</span>
            <span
              aria-hidden="true"
              class="flex size-[18px] shrink-0 items-center justify-center rounded-full transition-colors duration-200"
              :class="expandedRows[data.id] ? 'bg-accent-tint' : 'bg-app-bg group-hover:bg-accent-tint'"
            >
              <ChevronDownIcon
                class="size-[11px] stroke-[2.5] transition-all duration-200"
                :class="expandedRows[data.id] ? 'text-brand rotate-180' : 'text-text-muted group-hover:text-brand'"
              />
            </span>
            <Tag
              v-if="data.isExternal"
              value="External"
              :pt="externalTagPt"
            />
            <Tag
              v-if="!data.isActive"
              value="Archived"
              :pt="archivedTagPt"
            />
          </Button>
          <ManagementTableRowAction
            :data-testid="`project-edit-${data.id}`"
            :disabled="isRowBusy(data.id)"
            :icon="PencilIcon"
            :label="`Edit project ${data.name}`"
            size="sm"
            tone="brand"
            @click="emit('edit-project', data.project)"
          />
        </div>
      </template>
    </Column>

    <Column
      :style="getManagementTableColumnStyle(projectsTableColumns.source)"
      :pt="adminTableColumnPt"
    >
      <template #body="{ data }">
        <span class="text-text-muted text-[13px] font-normal">{{
          data.sourceLabel
        }}</span>
      </template>
    </Column>

    <Column
      :style="getManagementTableColumnStyle(projectsTableColumns.members)"
      :pt="adminTableColumnPt"
    >
      <template #body="{ data }">
        <span class="text-text-muted text-[13px] font-normal">{{ data.assignedMembersLabel }}</span>
      </template>
    </Column>

    <Column
      :style="getManagementTableColumnStyle(projectsTableColumns.hours)"
      :pt="adminTableColumnPt"
    >
      <template #body="{ data }">
        <span class="text-text-dark text-[13px] font-semibold">{{ data.hoursLabel }}</span>
      </template>
    </Column>

    <Column
      :style="getManagementTableColumnStyle(projectsTableColumns.visibility)"
      :pt="adminTableColumnPt"
    >
      <template #body="{ data }">
        <template v-if="data.isActive">
          <Tag
            v-if="data.visibility === 'public'"
            value="Public"
            :pt="{
              root: 'inline-flex items-center rounded-[6px] bg-accent-tint px-2 py-1 text-[12px] font-semibold leading-none text-brand',
            }"
          />
          <Tag
            v-else
            value="Private"
            :pt="{
              root: 'inline-flex items-center rounded-[6px] bg-status-warn-bg px-2 py-1 text-[12px] font-semibold leading-none text-status-warn-text',
            }"
          />
        </template>
        <Tag
          v-else
          :value="data.visibilityLabel"
          :pt="{
            root: 'inline-flex items-center rounded-[6px] bg-divider px-2 py-1 text-[12px] font-semibold leading-none',
            label: 'text-text-muted',
          }"
        />
      </template>
    </Column>

    <template #expansion="{ data }">
      <slot
        name="row-expansion"
        :row="data"
      />
    </template>

    <template #empty>
      <EmptyStateBlock
        title="No projects found"
        :description="emptyDescription"
      />
    </template>
  </ManagementTableShell>

  <ListPagination
    v-if="rows.length > 0"
    :always-show="!isMobileViewport"
    :current-page="page"
    data-testid="projects-table-pagination"
    :rows-per-page="rowsPerPage"
    :total-records="rows.length"
    @update:page="updatePage"
  />
</template>
