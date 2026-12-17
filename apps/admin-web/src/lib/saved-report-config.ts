import {
  savedReportConfigSchema,
  type SavedReportConfig,
  type TimeReportGroupBy,
} from '@gitiempo/shared';
import {
  createDefaultReportTableFilters,
  getDefaultReportDateRange,
  reconcileProjectSelection,
} from './report-view-model';
import type { DateRangeValue } from '@gitiempo/web-shared';
import {
  defaultReportGrouping,
  reportGroupingApiValue,
  type ReportDateRange,
  type ReportGrouping,
  type ReportGroupingDimension,
  type ReportTableFilters,
} from '@/validation/report-view-model';

/**
 * Translates between a saved preset config and the reports page state.
 *
 * Pure by design: functions receive data rather than Vue refs or network
 * dependencies.
 */

/**
 * The slice of page state a preset restores.
 */
export interface SavedReportState {
  dateRange: DateRangeValue;
  grouping: ReportGrouping;
  filters: ReportTableFilters;
}

/**
 * Which identity filters were dropped when loading a preset (no longer
 * available, or outside the surviving organization scope).
 */
export type SavedReportFallback =
  | 'project'
  | 'project-org-mismatch'
  | 'member'
  | 'organization';

export interface ApplyConfigOptions {
  /** Ids the user can currently choose. `null` skips the availability check. */
  availableOrganizationIds?: readonly string[] | null;
  availableProjectIds?: readonly string[] | null;
  availableMemberIds?: readonly string[] | null;
  /**
   * Organization id (or null when unassigned) per available project. Omitting
   * it skips the preset's project↔organization consistency check.
   */
  projectOrganizationById?: ReadonlyMap<string, string | null>;
}

export interface AppliedConfig {
  state: SavedReportState;
  fallbacks: SavedReportFallback[];
}

export interface ReconciledIdentityFilters {
  fallbacks: SavedReportFallback[];
  memberId: string | null;
  organizationIds: string[] | null;
  projectIds: string[] | null;
}

const apiToUiDimension: Record<TimeReportGroupBy, ReportGroupingDimension> = {
  project: 'project',
  task: 'task',
  user: 'member',
  billable: 'billable',
};

export function toApiGrouping(grouping: ReportGrouping): TimeReportGroupBy[] {
  return grouping.map((dimension) => reportGroupingApiValue[dimension]);
}

export function toUiGrouping(
  grouping: readonly TimeReportGroupBy[],
): ReportGrouping {
  return grouping.map((dimension) => apiToUiDimension[dimension]);
}

function toIsoDate(date: Date): string {
  return date.toISOString();
}

export function buildConfigFromState(
  state: SavedReportState,
  now = new Date(),
): SavedReportConfig {
  const defaultDateRange = getDefaultReportDateRange(now);
  const [start, end] = state.dateRange ?? defaultDateRange ?? [];

  if (!start || !end) {
    throw new Error('A saved report requires a complete date range.');
  }

  const dateRange: SavedReportConfig['dateRange'] = {
    dateFrom: toIsoDate(start),
    dateTo: toIsoDate(end),
    kind: 'absolute',
  };

  const result = savedReportConfigSchema.safeParse({
    dateRange,
    filters: {
      activity: state.filters.activity,
      billable: state.filters.billable,
      billableShare: state.filters.billableShare,
      global: state.filters.global,
      hours: state.filters.hours,
    },
    grouping: toApiGrouping(state.grouping),
    memberId: state.filters.memberId,
    organizationIds: state.filters.organizationIds,
    projectIds: state.filters.projectIds,
  });

  if (result.success) return result.data;

  const [defaultStart, defaultEnd] = defaultDateRange ?? [];
  if (!defaultStart || !defaultEnd) {
    throw new Error('A saved report requires a complete date range.');
  }

  return savedReportConfigSchema.parse({
    dateRange: {
      dateFrom: toIsoDate(defaultStart),
      dateTo: toIsoDate(defaultEnd),
      kind: 'absolute',
    },
  });
}

function keepAvailable(
  id: string | null,
  available: readonly string[] | null | undefined,
): { id: string | null; dropped: boolean } {
  if (id === null || available === null || available === undefined) {
    return { id, dropped: false };
  }

  return available.includes(id)
    ? { id, dropped: false }
    : { id: null, dropped: true };
}

function keepAvailableIds(
  ids: string[] | null,
  available: readonly string[] | null | undefined,
): { ids: string[] | null; dropped: boolean } {
  if (ids === null || available === null || available === undefined) {
    return { ids, dropped: false };
  }

  const kept = ids.filter((id) => available.includes(id));

  if (kept.length === ids.length) {
    return { ids, dropped: false };
  }

  // A fully dropped selection is the "no filter" state, matching how a preset
  // whose project left the workspace falls back to all projects.
  return { ids: kept.length > 0 ? kept : null, dropped: true };
}

export function applyConfigToState(
  config: SavedReportConfig,
  options: ApplyConfigOptions = {},
): AppliedConfig {
  const organizations = keepAvailableIds(
    config.organizationIds,
    options.availableOrganizationIds,
  );
  const projects = keepAvailableIds(config.projectIds, options.availableProjectIds);
  const member = keepAvailable(config.memberId, options.availableMemberIds);
  // Keeps the preset's projects inside its surviving organizations (see
  // reconcileProjectSelection).
  const reconciledProjects = reconcileProjectSelection(
    projects.ids,
    options.projectOrganizationById,
    organizations.ids,
  );
  const hasProjectOrganizationMismatch = reconciledProjects !== projects.ids;

  const fallbacks: SavedReportFallback[] = [];
  if (organizations.dropped) fallbacks.push('organization');
  if (projects.dropped) fallbacks.push('project');
  if (hasProjectOrganizationMismatch) fallbacks.push('project-org-mismatch');
  if (member.dropped) fallbacks.push('member');

  const dateRange: ReportDateRange = [
    new Date(config.dateRange.dateFrom),
    new Date(config.dateRange.dateTo),
  ];

  return {
    fallbacks,
    state: {
      dateRange,
      filters: {
        activity: config.filters.activity,
        billable: config.filters.billable,
        billableShare: config.filters.billableShare,
        global: config.filters.global,
        hours: config.filters.hours,
        memberId: member.id,
        organizationIds: organizations.ids,
        projectIds: reconciledProjects,
      },
      grouping: toUiGrouping(config.grouping),
    },
  };
}

/**
 * Re-checks the page's current identity filters once previously pending option
 * lists resolve. A preset applied before availability was known keeps
 * identities that were never checked; this runs the same member, organization,
 * and project availability and cross-checks as applyConfigToState against live
 * filter state instead of a stored config, so later filter edits by the user
 * survive.
 */
export function reconcileIdentityFilters(
  filters: ReportTableFilters,
  options: ApplyConfigOptions,
): ReconciledIdentityFilters {
  const member = keepAvailable(filters.memberId, options.availableMemberIds);
  const organizations = keepAvailableIds(
    filters.organizationIds,
    options.availableOrganizationIds,
  );
  const projects = keepAvailableIds(
    filters.projectIds,
    options.availableProjectIds,
  );
  const reconciledProjects = reconcileProjectSelection(
    projects.ids,
    options.projectOrganizationById,
    organizations.ids,
  );

  const fallbacks: SavedReportFallback[] = [];
  if (organizations.dropped) fallbacks.push('organization');
  if (projects.dropped) fallbacks.push('project');
  if (reconciledProjects !== projects.ids) {
    fallbacks.push('project-org-mismatch');
  }
  if (member.dropped) fallbacks.push('member');

  return {
    fallbacks,
    memberId: member.id,
    organizationIds: organizations.ids,
    projectIds: reconciledProjects,
  };
}

/** One chip in the "This report saves" summary of the mobile save sheet. */
export interface SavedReportConfigSummaryItem {
  icon: string;
  label: string;
}

const groupingDimensionLabels: Record<TimeReportGroupBy, string> = {
  project: 'Project',
  task: 'Task',
  user: 'Member',
  billable: 'Billable',
};

function formatSummaryDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'short',
  });
}

export function countActiveReportFilters(filters: ReportTableFilters): number {
  return [
    filters.activity !== 'any',
    filters.billable !== 'any',
    filters.billableShare !== 'any',
    filters.hours !== 'any',
    filters.global.trim() !== '',
    (filters.organizationIds?.length ?? 0) > 0,
    (filters.projectIds?.length ?? 0) > 0,
    filters.memberId !== null,
  ].filter(Boolean).length;
}

/**
 * Human-readable summary of what a preset captures: the date range, grouping
 * path, and how many filters are set.
 */
export function describeSavedReportConfig(
  config: SavedReportConfig,
): SavedReportConfigSummaryItem[] {
  const dateLabel = `${formatSummaryDate(config.dateRange.dateFrom)} – ${formatSummaryDate(config.dateRange.dateTo)}`;

  const items: SavedReportConfigSummaryItem[] = [
    { icon: 'pi pi-calendar', label: dateLabel },
    {
      icon: 'pi pi-sitemap',
      label: config.grouping
        .map((dimension) => groupingDimensionLabels[dimension])
        .join(' › '),
    },
  ];

  const filterCount = countActiveReportFilters({
    ...config.filters,
    organizationIds: config.organizationIds,
    projectIds: config.projectIds,
    memberId: config.memberId,
  });
  if (filterCount > 0) {
    items.push({
      icon: 'pi pi-filter',
      label: `${filterCount} ${filterCount === 1 ? 'filter' : 'filters'}`,
    });
  }

  return items;
}

export function createDefaultSavedReportState(
  now = new Date(),
): SavedReportState {
  return {
    dateRange: getDefaultReportDateRange(now),
    filters: createDefaultReportTableFilters(),
    grouping: [...defaultReportGrouping],
  };
}

/** Canonical form for dirty comparison. */
export function normaliseConfig(config: SavedReportConfig): string {
  const parsed = savedReportConfigSchema.parse(config);

  return JSON.stringify([
    ['absolute', parsed.dateRange.dateFrom, parsed.dateRange.dateTo],
    parsed.grouping,
    [...(parsed.organizationIds ?? [])].sort(),
    [...(parsed.projectIds ?? [])].sort(),
    parsed.memberId ?? '',
    parsed.filters.activity,
    parsed.filters.billable,
    parsed.filters.billableShare,
    parsed.filters.global.trim(),
    parsed.filters.hours,
  ]);
}

export function isSameSavedReportConfig(
  left: SavedReportConfig,
  right: SavedReportConfig,
): boolean {
  return normaliseConfig(left) === normaliseConfig(right);
}
