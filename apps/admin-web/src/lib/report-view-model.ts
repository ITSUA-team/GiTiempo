import {
  MAX_FILTER_IDS,
  timeReportRequestSchema,
  type OrganizationsListResponse,
  type ProjectListResponse,
  type ProjectMember,
  type ProjectResponse,
  type TimeReportRequest,
  type TimeReportResponse,
  type TimeReportRow,
  type WorkspaceMemberListResponse,
} from '@gitiempo/shared';
import {
  formatPaddedHoursMinutesDuration,
  getLocalDateKey,
  nextLocalDayStartIso,
  startOfLocalDayIso,
} from '@gitiempo/web-shared/time';
import type { DateRangeValue } from '@gitiempo/web-shared';
import {
  reportDateRangeErrorMessage,
  reportDateRangeSchema,
  reportFilterOptionSchema,
  reportSetupFiltersSchema,
  reportSummaryViewSchema,
  reportTableFiltersSchema,
  reportTableRowSchema,
  type ReportDateRange,
  type ReportFilterOption,
  type ReportGrouping,
  type ReportGroupingDimension,
  type ReportSetupFilters,
  type ReportSummaryView,
  type ReportTableFilters,
  type ReportTableRow,
} from '@/validation/report-view-model';

export {
  defaultReportGrouping,
  maxReportGroupingLevels,
  reportGroupingApiValue,
  toReportGroupingApiPath,
} from '@/validation/report-view-model';

export type {
  ReportActivityFilter,
  ReportBillableFilter,
  ReportBillableShareFilter,
  ReportDateRange,
  ReportFilterOption,
  ReportGrouping,
  ReportGroupingDimension,
  ReportHoursFilter,
  ReportSetupFilters,
  ReportSummaryView,
  ReportTableFilters,
  ReportTableRow,
} from '@/validation/report-view-model';

// Singular, title-cased dimension names for the grouping builder chips and the
// grouped table's first column header. Distinct from `unknownDimensionLabel`,
// which names *empty* groups ("All members").
export const reportGroupingDimensionLabels: Record<
  ReportGroupingDimension,
  string
> = {
  member: 'Member',
  project: 'Project',
  task: 'Task',
  billable: 'Billable',
};

// Every groupable dimension in display order; the builder offers the unused
// ones as "Add level" options.
export const reportGroupingDimensions: ReportGroupingDimension[] = [
  'project',
  'member',
  'task',
  'billable',
];

interface ReportRowContext {
  selectedMemberId: string | null;
  selectedProjectIds: string[] | null;
}

export const emptyReportSummaryView = reportSummaryViewSchema.parse({
  avgPerMemberSeconds: 0,
  billableSeconds: 0,
  billableShare: null,
  entryCount: 0,
  memberCount: 0,
  nonBillableSeconds: 0,
  topProjectName: 'None',
  topProjectSeconds: 0,
  totalSeconds: 0,
});

export function getDefaultReportDateRange(now = new Date()): ReportDateRange {
  return reportDateRangeSchema.parse([
    new Date(now.getFullYear(), now.getMonth(), 1),
    new Date(now.getFullYear(), now.getMonth(), now.getDate()),
  ]);
}

export function createDefaultReportTableFilters(): ReportTableFilters {
  return reportTableFiltersSchema.parse({
    activity: 'any',
    billable: 'any',
    billableShare: 'any',
    global: '',
    hours: 'any',
    memberId: null,
    organizationIds: null,
    projectIds: null,
  });
}

export function getReportDateRangeError(
  dateRange: DateRangeValue,
): string | null {
  const [start, end] = dateRange ?? [];

  if (start && end && end.getTime() < start.getTime()) {
    return reportDateRangeErrorMessage;
  }

  return null;
}

export function isReportDateRangeValid(dateRange: DateRangeValue): boolean {
  return getReportDateRangeError(dateRange) === null;
}

export function formatReportPercent(value: number | null): string {
  if (value === null) {
    return '0%';
  }

  return `${Math.round(value * 100)}%`;
}

function parseReportDateRange(dateRange: ReportDateRange): ReportDateRange {
  const result = reportDateRangeSchema.safeParse(dateRange);

  if (!result.success) {
    throw new Error(
      result.error.issues[0]?.message ?? 'Invalid report date range.',
    );
  }

  return result.data;
}

function sortByLabel<T extends { label: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => a.label.localeCompare(b.label));
}

function addProjectMemberOption(
  options: Map<string, ReportFilterOption>,
  member: ProjectMember,
): void {
  options.set(member.userId, {
    label: member.displayName?.trim() || member.email,
    value: member.userId,
  });
}

/**
 * Narrowed to the selected organizations when any are chosen, keeping the
 * options inside them (see reconcileProjectSelection). With no selection every
 * workspace project is offered.
 */
export function deriveProjectOptions(
  projects: ProjectListResponse,
  selectedOrganizationIds?: readonly string[] | null,
): ReportFilterOption[] {
  const organizations = selectedOrganizationIds?.length
    ? new Set(selectedOrganizationIds)
    : null;

  return reportFilterOptionSchema.array().parse(
    sortByLabel(
      (organizations
        ? projects.filter((project) => {
            const organizationId = project.organization?.id ?? null;
            return organizationId !== null && organizations.has(organizationId);
          })
        : projects
      ).map((project) => ({
        label: project.name,
        value: project.id,
      })),
    ),
  );
}

/**
 * Organization id (or null when unassigned) per available project, letting
 * filter state be reconciled against the organization selection.
 */
export function buildProjectOrganizationMap(
  projects: ProjectListResponse,
): ReadonlyMap<string, string | null> {
  return new Map(
    projects.map((project) => [project.id, project.organization?.id ?? null]),
  );
}

/**
 * Drops a project selection that cannot co-exist with the chosen
 * organizations: the server would AND both filter conditions and return a
 * silently empty report. A project whose organization is unknown or unassigned
 * cannot belong to any selected organization and drops as well. A fully
 * dropped selection resolves to null—the "all projects in scope" state,
 * mirroring the saved-preset fallback. Without an organization mapping the
 * selection is kept as-is. Returns the input reference when nothing is
 * dropped.
 */
export function reconcileProjectSelection(
  selectedProjectIds: string[] | null,
  projectOrganizationById: ReadonlyMap<string, string | null> | undefined,
  selectedOrganizationIds: string[] | null,
): string[] | null {
  if (
    projectOrganizationById === undefined ||
    selectedOrganizationIds === null ||
    selectedOrganizationIds.length === 0 ||
    selectedProjectIds === null
  ) {
    return selectedProjectIds;
  }

  const organizations = new Set(selectedOrganizationIds);
  const kept = selectedProjectIds.filter((projectId) => {
    const organizationId = projectOrganizationById.get(projectId) ?? null;
    return organizationId !== null && organizations.has(organizationId);
  });

  if (kept.length === selectedProjectIds.length) {
    return selectedProjectIds;
  }

  return kept.length > 0 ? kept : null;
}

export function deriveOrganizationOptions(
  organizations: OrganizationsListResponse,
): ReportFilterOption[] {
  return reportFilterOptionSchema.array().parse(
    sortByLabel(
      organizations.data.map((organization) => ({
        label: organization.displayName,
        value: organization.id,
      })),
    ),
  );
}

/**
 * PM scopes cannot reach the admin-only GET /organizations endpoint, so their
 * organization options derive from the organizations their visible projects
 * belong to instead. Projects without an organization are skipped and each
 * organization appears once.
 */
export function deriveOrganizationOptionsFromProjects(
  projects: readonly ProjectResponse[],
): ReportFilterOption[] {
  const seen = new Set<string>();
  const options: ReportFilterOption[] = [];
  for (const project of projects) {
    const org = project.organization;
    if (org && !seen.has(org.id)) {
      seen.add(org.id);
      options.push({ label: org.displayName, value: org.id });
    }
  }
  return reportFilterOptionSchema.array().parse(sortByLabel(options));
}

export function deriveMemberOptions(
  projects: ProjectListResponse,
): ReportFilterOption[] {
  const options = new Map<string, ReportFilterOption>();

  for (const project of projects) {
    for (const member of project.members) {
      addProjectMemberOption(options, member);
    }
  }

  return reportFilterOptionSchema
    .array()
    .parse(sortByLabel([...options.values()]));
}

export function deriveWorkspaceMemberOptions(
  members: WorkspaceMemberListResponse,
): ReportFilterOption[] {
  return reportFilterOptionSchema.array().parse(
    sortByLabel(
      members.map((member) => ({
        label: member.displayName?.trim() || member.email,
        value: member.userId,
      })),
    ),
  );
}

function toReportDateQuery(
  dateRange: ReportDateRange,
): Pick<TimeReportRequest, 'dateFrom' | 'dateTo'> {
  const parsedDateRange = parseReportDateRange(dateRange);
  const [dateFrom, dateTo] = parsedDateRange ?? [];
  const query: Pick<TimeReportRequest, 'dateFrom' | 'dateTo'> = {};

  if (dateFrom) {
    query.dateFrom = startOfLocalDayIso(dateFrom);
  }

  if (dateTo) {
    query.dateTo = nextLocalDayStartIso(dateTo);
  }

  return query;
}

// Single cap shared by every report id filter (component selection and request
// query): the report contract rejects filters over MAX_FILTER_IDS ids, so
// truncate to the cap the API honors, keeping the first ids for a
// deterministic result. Empty, undefined, and fully cleared selections read as
// null — the "no filter" state both layers share.
export function clampFilterIds(
  ids: string[] | null | undefined,
): string[] | null {
  const clamped = ids?.slice(0, MAX_FILTER_IDS);

  return clamped?.length ? clamped : null;
}

export function toTimeReportQuery(
  filters: ReportSetupFilters,
  page: number,
  limit: number,
): TimeReportRequest {
  const parsedFilters = reportSetupFiltersSchema.parse({
    ...filters,
    organizationIds: clampFilterIds(filters.organizationIds),
    projectIds: clampFilterIds(filters.projectIds),
  });

  return timeReportRequestSchema.parse({
    ...toReportDateQuery(parsedFilters.dateRange),
    groupBy: parsedFilters.groupBy,
    limit,
    organizationIds:
      parsedFilters.organizationIds && parsedFilters.organizationIds.length > 0
        ? parsedFilters.organizationIds
        : undefined,
    page,
    projectIds:
      parsedFilters.projectIds && parsedFilters.projectIds.length > 0
        ? parsedFilters.projectIds
        : undefined,
    sortBy: 'totalSeconds',
    sortOrder: 'desc',
    userId: parsedFilters.memberId ?? undefined,
  });
}

function formatUserName(user: {
  displayName: string | null;
  email: string;
}): string {
  return user.displayName?.trim() || user.email;
}

/**
 * Identities the response does not carry are left null. A row without member
 * identity totals its contributors rather than naming one, so a placeholder
 * label would be a lie. A missing project label stays null in the cached row;
 * its fallbackProjectId retains the single selection that produced it.
 */
function getReportTableRowLabels(
  row: TimeReportRow,
): Pick<ReportTableRow, 'memberName' | 'projectName' | 'taskName'> {
  return {
    memberName: row.user ? formatUserName(row.user) : null,
    projectName: row.project?.name ?? null,
    taskName: row.task?.title ?? null,
  };
}

function getReportTableRowId(
  row: TimeReportRow,
  context: ReportRowContext,
): string {
  const projectId =
    row.project?.id ??
    (context.selectedProjectIds && context.selectedProjectIds.length === 1
      ? context.selectedProjectIds[0]
      : 'all-projects');
  const taskId = row.task?.id ?? 'no-task';
  const memberId = row.user?.id ?? context.selectedMemberId ?? 'all-members';

  return `${projectId}:${taskId}:${memberId}`;
}

export function toReportTableRows(
  response: TimeReportResponse | null,
  context: ReportRowContext,
): ReportTableRow[] {
  const rows = (response?.items ?? []).map((row) => {
    const projectIds = row.project
      ? [row.project.id]
      : (context.selectedProjectIds ?? []);
    const memberIds = row.user
      ? [row.user.id]
      : context.selectedMemberId
        ? [context.selectedMemberId]
        : [];

    return reportTableRowSchema.parse({
      billable: row.billable,
      billableSeconds: row.billableSeconds,
      billableShare: row.billableShare,
      entryCount: row.entryCount,
      ...(!row.project && context.selectedProjectIds?.length === 1
        ? { fallbackProjectId: context.selectedProjectIds[0] }
        : {}),
      id: getReportTableRowId(row, context),
      lastStartedAt: row.lastStartedAt,
      memberIds,
      nonBillableSeconds: row.nonBillableSeconds,
      projectIds,
      taskId: row.task?.id ?? null,
      totalSeconds: row.totalSeconds,
      ...getReportTableRowLabels(row),
    });
  });

  return reportTableRowSchema
    .array()
    .parse(rows)
    .sort(
      (a, b) =>
        (a.projectName ?? '').localeCompare(b.projectName ?? '') ||
        (a.memberName ?? '').localeCompare(b.memberName ?? '') ||
        (a.taskName ?? '').localeCompare(b.taskName ?? ''),
    );
}

function serverProjectNames(rows: ReportTableRow[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const row of rows) {
    if (
      row.fallbackProjectId === undefined &&
      row.projectIds.length === 1 &&
      row.projectName !== null
    ) {
      names.set(row.projectIds[0]!, row.projectName);
    }
  }
  return names;
}

/**
 * Resolve missing project names for display, never in the query cache. The
 * single project ID belongs to the request that produced each row, not to
 * the current filter, so retained rows can also follow authorized name changes.
 */
export function resolveReportProjectNames(
  rows: ReportTableRow[],
  projectOptions: ReportFilterOption[],
): ReportTableRow[] {
  const labels = new Map<string, string | null>();

  for (const option of projectOptions) {
    labels.set(option.value, labels.has(option.value) ? null : option.label);
  }

  for (const [id, name] of serverProjectNames(rows)) {
    if (labels.get(id) != null) labels.set(id, name);
  }

  return rows.map((row) => {
    if (row.projectName !== null || row.fallbackProjectId === undefined) {
      return row;
    }

    const projectName = labels.get(row.fallbackProjectId) ?? null;
    return projectName === null ? row : { ...row, projectName };
  });
}

export function deriveReportSummaryView(
  rows: ReportTableRow[],
): ReportSummaryView {
  let totalSeconds = 0;
  let billableSeconds = 0;
  let nonBillableSeconds = 0;
  let entryCount = 0;
  const memberIds = new Set<string>();
  const serverNames = serverProjectNames(rows);
  const projectTotals = new Map<string, { name: string; seconds: number }>();

  for (const row of rows) {
    totalSeconds += row.totalSeconds;
    billableSeconds += row.billableSeconds;
    nonBillableSeconds += row.nonBillableSeconds;
    entryCount += row.entryCount;

    for (const memberId of row.memberIds) {
      memberIds.add(memberId);
    }

    if (row.projectIds.length !== 1) {
      continue;
    }

    const projectId = row.projectIds[0]!;
    const name = serverNames.get(projectId) ?? row.projectName;
    if (name === null) continue;
    const projectTotal = projectTotals.get(projectId) ?? { name, seconds: 0 };
    projectTotal.seconds += row.totalSeconds;
    projectTotals.set(projectId, projectTotal);
  }

  const topProject = [...projectTotals.values()].sort(
    (a, b) => b.seconds - a.seconds || a.name.localeCompare(b.name),
  )[0];
  const memberCount = memberIds.size;

  return reportSummaryViewSchema.parse({
    avgPerMemberSeconds: memberCount > 0 ? totalSeconds / memberCount : 0,
    billableSeconds,
    billableShare: totalSeconds > 0 ? billableSeconds / totalSeconds : null,
    entryCount,
    memberCount,
    nonBillableSeconds,
    topProjectName: topProject?.name ?? 'None',
    topProjectSeconds: topProject?.seconds ?? 0,
    totalSeconds,
  });
}

export interface ReportRowTotals {
  billableSeconds: number;
  billableShare: number | null;
  entryCount: number;
  lastStartedAt: string | null;
  nonBillableSeconds: number;
  totalSeconds: number;
}

export interface ReportTreeNode extends ReportRowTotals {
  children: ReportTreeNode[];
  childCountLabel: string | null;
  dimension: ReportGroupingDimension;
  id: string;
  isLeaf: boolean;
  label: string;
  level: number;
}

export interface ReportDisplayRow extends ReportRowTotals {
  childCountLabel: string | null;
  dimension: ReportGroupingDimension;
  hasChildren: boolean;
  id: string;
  isLeaf: boolean;
  label: string;
  level: number;
}

const reportDimensionNouns: Record<ReportGroupingDimension, string> = {
  member: 'member',
  project: 'project',
  task: 'task',
  billable: 'billable group',
};

const unknownDimensionLabel: Record<ReportGroupingDimension, string> = {
  member: 'All members',
  project: 'All projects',
  task: 'No task',
  billable: 'Non-billable',
};

function getRowDimensionKey(
  row: ReportTableRow,
  dimension: ReportGroupingDimension,
): string {
  if (dimension === 'project') {
    return row.projectIds.length === 1 ? row.projectIds[0]! : 'all-projects';
  }
  if (dimension === 'member') return row.memberIds[0] ?? 'all-members';
  if (dimension === 'billable') return row.billable ?? 'unknown-billable';
  return row.taskId ?? 'no-task';
}

function getRowDimensionLabel(
  row: ReportTableRow,
  dimension: ReportGroupingDimension,
): string {
  if (dimension === 'billable') {
    return row.billable === 'billable'
      ? 'Billable'
      : row.billable === 'nonBillable'
        ? 'Non-billable'
        : unknownDimensionLabel.billable;
  }

  const label =
    dimension === 'project'
      ? row.projectName
      : dimension === 'member'
        ? row.memberName
        : row.taskName;

  return label ?? unknownDimensionLabel[dimension];
}

function maxIsoDate(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;

  return a >= b ? a : b;
}

export function sumReportRows(rows: ReportTableRow[]): ReportRowTotals {
  let totalSeconds = 0;
  let billableSeconds = 0;
  let nonBillableSeconds = 0;
  let entryCount = 0;
  let lastStartedAt: string | null = null;

  for (const row of rows) {
    totalSeconds += row.totalSeconds;
    billableSeconds += row.billableSeconds;
    nonBillableSeconds += row.nonBillableSeconds;
    entryCount += row.entryCount;
    lastStartedAt = maxIsoDate(lastStartedAt, row.lastStartedAt);
  }

  return {
    billableSeconds,
    billableShare: totalSeconds > 0 ? billableSeconds / totalSeconds : null,
    entryCount,
    lastStartedAt,
    nonBillableSeconds,
    totalSeconds,
  };
}

function formatChildCount(
  count: number,
  dimension: ReportGroupingDimension,
): string {
  const noun = reportDimensionNouns[dimension];

  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}

function buildReportTreeLevel(
  rows: ReportTableRow[],
  grouping: ReportGrouping,
  level: number,
  parentId: string,
): ReportTreeNode[] {
  const dimension = grouping[level]!;
  const isLeafLevel = level === grouping.length - 1;
  const groups = new Map<string, ReportTableRow[]>();
  for (const row of rows) {
    const key = getRowDimensionKey(row, dimension);
    const bucket = groups.get(key);
    if (bucket) {
      bucket.push(row);
    } else {
      groups.set(key, [row]);
    }
  }

  const nodes = [...groups.entries()].map(([key, groupRows]) => {
    const id = `${parentId}/${dimension}:${key}`;
    const children = isLeafLevel
      ? []
      : buildReportTreeLevel(groupRows, grouping, level + 1, id);
    const childDimension = grouping[level + 1];

    const labelRow = dimension === 'project'
      ? groupRows.find((row) =>
          row.fallbackProjectId === undefined && row.projectName !== null,
        ) ?? groupRows.find((row) => row.projectName !== null) ?? groupRows[0]!
      : groupRows[0]!;

    return {
      ...sumReportRows(groupRows),
      childCountLabel:
        childDimension === undefined
          ? null
          : formatChildCount(children.length, childDimension),
      children,
      dimension,
      id,
      isLeaf: isLeafLevel,
      label: getRowDimensionLabel(labelRow, dimension),
      level,
    };
  });

  // Siblings order by tracked time, heaviest first; labels break ties so the
  // order is stable across refreshes.
  return nodes.sort(
    (a, b) =>
      b.totalSeconds - a.totalSeconds || a.label.localeCompare(b.label),
  );
}

/**
 * Splits each leaf into up to two rows — one per billable bucket — from the
 * billable/non-billable seconds it already carries. Only used when the grouping
 * path includes the billable dimension. An empty bucket is dropped, so a fully
 * billable leaf yields just the Billable row. entryCount is zeroed on the split
 * rows: an aggregated leaf mixes billable and non-billable entries, so the count
 * cannot be attributed — and no column displays it under this grouping.
 */
function splitRowsByBillable(rows: ReportTableRow[]): ReportTableRow[] {
  const split: ReportTableRow[] = [];

  for (const row of rows) {
    if (row.billableSeconds > 0) {
      split.push({
        ...row,
        billable: 'billable',
        billableSeconds: row.billableSeconds,
        billableShare: 1,
        entryCount: 0,
        id: `${row.id}:billable`,
        nonBillableSeconds: 0,
        totalSeconds: row.billableSeconds,
      });
    }
    if (row.nonBillableSeconds > 0) {
      split.push({
        ...row,
        billable: 'nonBillable',
        billableSeconds: 0,
        billableShare: 0,
        entryCount: 0,
        id: `${row.id}:nonBillable`,
        nonBillableSeconds: row.nonBillableSeconds,
        totalSeconds: row.nonBillableSeconds,
      });
    }
  }

  return split;
}

export function buildReportTree(
  rows: ReportTableRow[],
  grouping: ReportGrouping,
): ReportTreeNode[] {
  if (rows.length === 0) {
    return [];
  }

  const leaves = grouping.includes('billable')
    ? splitRowsByBillable(rows)
    : rows;

  return buildReportTreeLevel(leaves, grouping, 0, 'report');
}

/**
 * Flattens the tree for the table. Nodes render in depth-first order and a
 * collapsed node keeps its subtotals visible while hiding its subtree; the
 * default (empty set) shows everything expanded.
 */
export function flattenReportTree(
  nodes: ReportTreeNode[],
  collapsedIds: ReadonlySet<string>,
): ReportDisplayRow[] {
  const rows: ReportDisplayRow[] = [];
  const visit = (node: ReportTreeNode): void => {
    const { children, ...display } = node;
    rows.push({ ...display, hasChildren: children.length > 0 });
    if (!collapsedIds.has(node.id)) {
      children.forEach(visit);
    }
  };
  nodes.forEach(visit);

  return rows;
}

function matchesReportBillableShareFilter(
  share: number | null,
  filter: ReportTableFilters['billableShare'],
): boolean {
  if (filter === 'any') {
    return true;
  }
  // A group with no tracked time has no share to compare.
  if (share === null) {
    return false;
  }
  if (filter === 'below50') {
    return share < 0.5;
  }

  return share >= (filter === 'gte90' ? 0.9 : 0.5);
}

function matchesReportActivityFilter(
  lastStartedAt: string | null,
  filter: ReportTableFilters['activity'],
  now: Date,
): boolean {
  if (filter === 'any') {
    return true;
  }
  if (lastStartedAt === null) {
    return false;
  }
  if (filter === 'today') {
    return getLocalDateKey(lastStartedAt) === getLocalDateKey(now);
  }

  const windowDays = filter === 'last7' ? 7 : 30;
  const windowStart = now.getTime() - windowDays * 24 * 60 * 60 * 1000;

  return new Date(lastStartedAt).getTime() >= windowStart;
}

/**
 * Aggregate filters compare what the primary rows display: the top-level
 * group's own totals. Filtering leaves instead would test invisible numbers —
 * a project showing 8h is built from task-member leaves holding fractions of
 * it, so a leaf-level threshold could never match the screen. Qualifying
 * groups keep their whole subtree.
 */
export function filterReportTreeGroups(
  nodes: ReportTreeNode[],
  filters: ReportTableFilters,
  now = new Date(),
): ReportTreeNode[] {
  const parsedFilters = reportTableFiltersSchema.parse(filters);

  return nodes.filter((node) => {
    if (parsedFilters.hours === 'gte8' && node.totalSeconds < 8 * 60 * 60) {
      return false;
    }

    if (parsedFilters.hours === 'gte40' && node.totalSeconds < 40 * 60 * 60) {
      return false;
    }

    if (
      parsedFilters.billable === 'gte8' &&
      node.billableSeconds < 8 * 60 * 60
    ) {
      return false;
    }

    if (
      parsedFilters.billable === 'gte40' &&
      node.billableSeconds < 40 * 60 * 60
    ) {
      return false;
    }

    if (
      !matchesReportBillableShareFilter(
        node.billableShare,
        parsedFilters.billableShare,
      )
    ) {
      return false;
    }

    return matchesReportActivityFilter(
      node.lastStartedAt,
      parsedFilters.activity,
      now,
    );
  });
}

export function sumReportTreeTotals(nodes: ReportTreeNode[]): ReportRowTotals {
  let totalSeconds = 0;
  let billableSeconds = 0;
  let nonBillableSeconds = 0;
  let entryCount = 0;
  let lastStartedAt: string | null = null;

  for (const node of nodes) {
    totalSeconds += node.totalSeconds;
    billableSeconds += node.billableSeconds;
    nonBillableSeconds += node.nonBillableSeconds;
    entryCount += node.entryCount;
    lastStartedAt = maxIsoDate(lastStartedAt, node.lastStartedAt);
  }

  return {
    billableSeconds,
    billableShare: totalSeconds > 0 ? billableSeconds / totalSeconds : null,
    entryCount,
    lastStartedAt,
    nonBillableSeconds,
    totalSeconds,
  };
}

/**
 * Leaf-level filtering: identity and text search only. Aggregate thresholds
 * live in filterReportTreeGroups because they must compare displayed group
 * totals, not the invisible leaves underneath. The optional
 * project→organization map bridges an organization selection onto already
 * loaded rows, hiding rows the scoped refetch would not return; projects
 * missing from the map (e.g. archived) stay visible because the server
 * response already applied the organization scope. Without a map the
 * organization check is skipped entirely.
 */
export function filterReportRows(
  rows: ReportTableRow[],
  filters: ReportTableFilters,
  projectOrganizationById?: ReadonlyMap<string, string | null>,
): ReportTableRow[] {
  const parsedFilters = reportTableFiltersSchema.parse(filters);
  const search = parsedFilters.global.trim().toLowerCase();
  const serverNames = search ? serverProjectNames(rows) : null;
  const selectedOrganizations = parsedFilters.organizationIds?.length
    ? new Set(parsedFilters.organizationIds)
    : null;

  return rows.filter((row) => {
    if (
      parsedFilters.projectIds?.length &&
      !parsedFilters.projectIds.some((projectId) =>
        row.projectIds.includes(projectId),
      )
    ) {
      return false;
    }

    if (
      selectedOrganizations !== null &&
      projectOrganizationById !== undefined &&
      !row.projectIds.some((projectId) => {
        const organizationId = projectOrganizationById.get(projectId);
        if (organizationId === undefined) {
          // Not in the active-projects map (e.g. archived): the server already
          // applied the organization scope, so the row is left to that response.
          return true;
        }

        return organizationId !== null && selectedOrganizations.has(organizationId);
      })
    ) {
      return false;
    }

    if (
      parsedFilters.memberId &&
      !row.memberIds.includes(parsedFilters.memberId)
    ) {
      return false;
    }

    if (!search) {
      return true;
    }

    const haystack = [
      row.fallbackProjectId === undefined
        ? row.projectName
        : serverNames?.get(row.fallbackProjectId) ?? row.projectName,
      row.memberName,
      row.taskName,
      formatPaddedHoursMinutesDuration(row.totalSeconds),
      formatPaddedHoursMinutesDuration(row.billableSeconds),
      formatReportPercent(row.billableShare),
    ]
      .join(' ')
      .toLowerCase();

    return haystack.includes(search);
  });
}
