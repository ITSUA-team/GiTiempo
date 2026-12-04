import { computed, reactive, watch } from 'vue';
import type { Ref } from 'vue';
import type {
  ProjectListResponse,
  WorkspaceMemberListResponse,
} from '@gitiempo/shared';
import {
  ADMIN_DASHBOARD_ACTIVITY_DATE_RANGE_PRESETS,
  ADMIN_DASHBOARD_ACTIVITY_SORT_OPTIONS,
  ADMIN_DASHBOARD_ACTIVITY_TYPE_LABELS,
} from '@/constants/admin-dashboard';
import type {
  AdminDashboardActivityDateRangePreset,
  AdminDashboardActivitySortMode,
  AdminDashboardActivityType,
} from '@/constants/admin-dashboard';
import type { AdminDashboardActivityRow } from '@/lib/admin-dashboard-view-model';
import { getMemberDisplayName } from '@/lib/member-management';

const DAY_MS = 86_400_000;

export interface AdminDashboardActivityFilterOption<
  TValue extends string = string,
> {
  label: string;
  value: TValue;
}

export interface AdminDashboardActivityFilters {
  dateRange: AdminDashboardActivityDateRangePreset;
  projectId: string | null;
  search: string;
  sort: AdminDashboardActivitySortMode;
  types: AdminDashboardActivityType[];
  userId: string | null;
}

export interface AdminDashboardActivityFilterUpdate {
  dateRange?: AdminDashboardActivityDateRangePreset | undefined;
  projectId?: string | null | undefined;
  search?: string | undefined;
  sort?: AdminDashboardActivitySortMode | undefined;
  types?: AdminDashboardActivityType[] | undefined;
  userId?: string | null | undefined;
}

interface UseAdminDashboardActivityFiltersOptions {
  activityRows: Ref<AdminDashboardActivityRow[]>;
  members?: Ref<WorkspaceMemberListResponse | undefined>;
  projects: Ref<ProjectListResponse>;
}

const typeOptions: AdminDashboardActivityFilterOption<AdminDashboardActivityType>[] =
  Object.entries(ADMIN_DASHBOARD_ACTIVITY_TYPE_LABELS).map(([value, label]) => ({
    value: value as AdminDashboardActivityType,
    label,
  }));

function createDefaultFilters(): AdminDashboardActivityFilters {
  return {
    dateRange: 'any',
    projectId: null,
    search: '',
    sort: 'newest',
    types: [],
    userId: null,
  };
}

function getDateRangeStartTimestamp(
  preset: AdminDashboardActivityDateRangePreset,
  now: Date,
): number {
  switch (preset) {
    case 'any':
      return Number.NEGATIVE_INFINITY;
    case 'today':
      return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    case 'last7':
      return now.getTime() - 7 * DAY_MS;
    case 'last30':
      return now.getTime() - 30 * DAY_MS;
    case 'thisMonth':
      return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  }
}

function hasStaleSelection(
  selectedValue: string | null,
  options: AdminDashboardActivityFilterOption[],
): boolean {
  return (
    selectedValue !== null &&
    !options.some((option) => option.value === selectedValue)
  );
}

export function matchesType(
  row: AdminDashboardActivityRow,
  types: AdminDashboardActivityType[],
): boolean {
  return types.length === 0 || types.includes(row.type);
}

export function matchesDateRange(
  row: AdminDashboardActivityRow,
  preset: AdminDashboardActivityDateRangePreset,
  now: Date = new Date(),
): boolean {
  return row.timestamp >= getDateRangeStartTimestamp(preset, now);
}

export function matchesProject(
  row: AdminDashboardActivityRow,
  projectId: string | null,
): boolean {
  return projectId === null || row.projectId === projectId;
}

export function matchesUser(
  row: AdminDashboardActivityRow,
  userId: string | null,
  memberEmailByUserId: Record<string, string> = {},
): boolean {
  if (userId === null) {
    return true;
  }

  if (row.userId === userId) {
    return true;
  }

  return Boolean(
    row.userEmail && row.userEmail === memberEmailByUserId[userId],
  );
}

export function matchesSearch(
  row: AdminDashboardActivityRow,
  searchText: string,
): boolean {
  const searchTerm = searchText.trim().toLowerCase();

  if (!searchTerm) {
    return true;
  }

  return row.activity.toLowerCase().includes(searchTerm);
}

export function sortRows(
  rows: AdminDashboardActivityRow[],
  sortMode: AdminDashboardActivitySortMode,
): AdminDashboardActivityRow[] {
  const sorted = [...rows];

  if (sortMode === 'oldest') {
    return sorted.sort((a, b) => a.timestamp - b.timestamp);
  }

  if (sortMode === 'byType') {
    return sorted.sort(
      (a, b) => a.type.localeCompare(b.type) || b.timestamp - a.timestamp,
    );
  }

  return sorted.sort((a, b) => b.timestamp - a.timestamp);
}

export function useAdminDashboardActivityFilters({
  activityRows,
  members,
  projects,
}: UseAdminDashboardActivityFiltersOptions) {
  const filters = reactive<AdminDashboardActivityFilters>(createDefaultFilters());

  function updateFilters(update: AdminDashboardActivityFilterUpdate): void {
    if ('dateRange' in update) {
      filters.dateRange = update.dateRange ?? 'any';
    }

    if ('projectId' in update) {
      filters.projectId = update.projectId ?? null;
    }

    if ('search' in update) {
      filters.search = update.search ?? '';
    }

    if ('sort' in update) {
      filters.sort = update.sort ?? 'newest';
    }

    if ('types' in update) {
      filters.types = update.types ?? [];
    }

    if ('userId' in update) {
      filters.userId = update.userId ?? null;
    }
  }

  function clearFilters(): void {
    Object.assign(filters, createDefaultFilters());
  }

  const memberEmailByUserId = computed<Record<string, string>>(() =>
    Object.fromEntries(
      (members?.value ?? []).map((member) => [member.userId, member.email]),
    ),
  );

  const filteredRows = computed<AdminDashboardActivityRow[]>(() => {
    const now = new Date();

    return sortRows(
      activityRows.value.filter(
        (row) =>
          matchesType(row, filters.types) &&
          matchesDateRange(row, filters.dateRange, now) &&
          matchesProject(row, filters.projectId) &&
          matchesUser(row, filters.userId, memberEmailByUserId.value) &&
          matchesSearch(row, filters.search),
      ),
      filters.sort,
    );
  });

  const matchingCount = computed(() => filteredRows.value.length);
  const totalCount = computed(() => activityRows.value.length);
  const hasActiveFilters = computed(
    () =>
      filters.types.length > 0 ||
      filters.dateRange !== 'any' ||
      filters.projectId !== null ||
      filters.userId !== null ||
      filters.search.trim() !== '' ||
      filters.sort !== 'newest',
  );

  const projectOptions = computed<AdminDashboardActivityFilterOption[]>(() =>
    [...projects.value]
      .map((project) => ({ label: project.name, value: project.id }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  );

  const userOptions = computed<AdminDashboardActivityFilterOption[]>(() =>
    (members?.value ?? [])
      .map((member) => ({
        label: getMemberDisplayName(member),
        value: member.userId,
      }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  );

  // Workspace switches replace member/project data; selections pointing at the
  // previous workspace must not keep filtering the new workspace's feed.
  watch(projectOptions, (options) => {
    if (hasStaleSelection(filters.projectId, options)) {
      filters.projectId = null;
    }
  });

  watch(userOptions, (options) => {
    if (hasStaleSelection(filters.userId, options)) {
      filters.userId = null;
    }
  });

  return {
    clearFilters,
    dateRangeOptions: ADMIN_DASHBOARD_ACTIVITY_DATE_RANGE_PRESETS,
    filters,
    filteredRows,
    hasActiveFilters,
    matchingCount,
    projectOptions,
    sortOptions: ADMIN_DASHBOARD_ACTIVITY_SORT_OPTIONS,
    totalCount,
    typeOptions,
    updateFilters,
    userOptions,
  };
}
