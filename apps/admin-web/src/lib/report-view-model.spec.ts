import { describe, expect, it } from 'vitest';
import {
  MAX_FILTER_IDS,
  type ProjectListResponse,
  type TimeReportResponse,
} from '@gitiempo/shared';
import {
  nextLocalDayStartIso,
  startOfLocalDayIso,
} from '@gitiempo/web-shared/time';

import {
  buildReportTree,
  clampFilterIds,
  createDefaultReportTableFilters,
  deriveOrganizationOptionsFromProjects,
  deriveProjectOptions,
  deriveReportSummaryView,
  filterReportRows,
  filterReportTreeGroups,
  flattenReportTree,
  reconcileProjectSelection,
  resolveReportProjectNames,
  sumReportRows,
  formatReportPercent,
  sumReportTreeTotals,
  toReportTableRows,
  toTimeReportQuery,
  type ReportTableFilters,
  type ReportTableRow,
} from './report-view-model';

const projectId = '11111111-1111-4111-8111-111111111111';
const otherProjectId = '11111111-1111-4111-8111-111111111112';
const organizationId = '22222222-2222-4222-8222-222222222222';
const otherOrganizationId = '22222222-2222-4222-8222-222222222223';
const userId = '33333333-3333-4333-8333-333333333333';
const otherUserId = '33333333-3333-4333-8333-333333333334';

function makeLeafRow(overrides: Partial<ReportTableRow>): ReportTableRow {
  return {
    billable: null,
    billableSeconds: 3600,
    billableShare: 1,
    entryCount: 1,
    id: `${projectId}:no-task:${userId}`,
    lastStartedAt: '2026-05-02T10:00:00.000Z',
    memberIds: [userId],
    memberName: 'Alex Admin',
    nonBillableSeconds: 0,
    projectIds: [projectId],
    projectName: 'Project Orion',
    taskId: null,
    taskName: null,
    totalSeconds: 3600,
    ...overrides,
  };
}

type ProjectResponse = ProjectListResponse[number];

function makeProject(
  id: string,
  name: string,
  organization: ProjectResponse['organization'] = null,
): ProjectResponse {
  return {
    accessScope: 'project',
    capabilities: { canManageTasks: true },
    color: null,
    createdAt: '2026-05-01T10:00:00.000Z',
    description: null,
    id,
    isActive: true,
    members: [],
    name,
    organization,
    source: 'manual',
    referenceProvenance: null,
    timeRoundingStepMinutes: null,
    trackingMode: 'managed',
    totalSeconds: 0,
    updatedAt: '2026-05-01T10:00:00.000Z',
    visibility: 'public',
    workspaceId: 'workspace-1',
    defaultBillableForTasks: true,
  };
}

const response: TimeReportResponse = {
  dateRange: {
    dateFrom: '2026-05-01T00:00:00.000Z',
    dateTo: '2026-06-01T00:00:00.000Z',
  },
  groupBy: ['user'],
  items: [
    {
      billable: null,
      billableSeconds: 3600,
      billableShare: 0.5,
      entryCount: 2,
      firstStartedAt: '2026-05-01T10:00:00.000Z',
      lastStartedAt: '2026-05-02T10:00:00.000Z',
      nonBillableSeconds: 3600,
      project: null,
      task: null,
      totalSeconds: 7200,
      user: {
        avatarUrl: null,
        displayName: 'Alex Admin',
        email: 'alex@example.com',
        id: userId,
      },
    },
  ],
  meta: { limit: 100, page: 1, total: 1, totalPages: 1 },
  summary: {
    billableSeconds: 3600,
    billableShare: 0.5,
    entryCount: 2,
    nonBillableSeconds: 3600,
    totalSeconds: 7200,
  },
};

describe('report-view-model', () => {
  it('validates report query generation with shared Zod schemas', () => {
    const query = toTimeReportQuery(
      {
        dateRange: [new Date(2026, 4, 1), new Date(2026, 4, 2)],
        groupBy: ['project', 'user'],
        memberId: userId,
        organizationIds: null,
        projectIds: [projectId],
      },
      1,
      100,
    );

    expect(query).toMatchObject({
      groupBy: ['project', 'user'],
      limit: 100,
      page: 1,
      projectIds: [projectId],
      sortBy: 'totalSeconds',
      sortOrder: 'desc',
      userId,
    });
  });

  it('omits the project filter when the selection is null or empty', () => {
    const filters = {
      dateRange: [new Date(2026, 4, 1), new Date(2026, 4, 2)] as [Date, Date],
      groupBy: ['project'] as ['project'],
      memberId: null,
      organizationIds: null,
      projectIds: null,
    };

    expect(toTimeReportQuery(filters, 1, 100).projectIds).toBeUndefined();
    expect(
      toTimeReportQuery({ ...filters, projectIds: [] }, 1, 100).projectIds,
    ).toBeUndefined();
  });

  it('omits the organization filter when the selection is null or empty', () => {
    const filters = {
      dateRange: [new Date(2026, 4, 1), new Date(2026, 4, 2)] as [Date, Date],
      groupBy: ['project'] as ['project'],
      memberId: null,
      organizationIds: null,
      projectIds: null,
    };

    expect(toTimeReportQuery(filters, 1, 100).organizationIds).toBeUndefined();
    expect(
      toTimeReportQuery({ ...filters, organizationIds: [] }, 1, 100)
        .organizationIds,
    ).toBeUndefined();
  });

  it('carries selected organizations and projects into the query together', () => {
    const query = toTimeReportQuery(
      {
        dateRange: [new Date(2026, 4, 1), new Date(2026, 4, 2)],
        groupBy: ['project'],
        memberId: null,
        organizationIds: [organizationId],
        projectIds: [projectId],
      },
      1,
      100,
    );

    expect(query.organizationIds).toEqual([organizationId]);
    expect(query.projectIds).toEqual([projectId]);
  });

  it('truncates project filter ids beyond the API maximum instead of throwing', () => {
    const projectIds = Array.from(
      { length: MAX_FILTER_IDS + 1 },
      (_, index) => `018f08cc-7f7f-7f7f-8f8f-9f9f9f9f${9000 + index}`,
    );

    const query = toTimeReportQuery(
      {
        dateRange: [new Date(2026, 4, 1), new Date(2026, 4, 2)],
        groupBy: ['project'],
        memberId: null,
        organizationIds: null,
        projectIds,
      },
      1,
      100,
    );

    expect(query.projectIds).toHaveLength(MAX_FILTER_IDS);
    expect(query.projectIds).toEqual(projectIds.slice(0, MAX_FILTER_IDS));
  });

  it('keeps project filters at the API maximum intact', () => {
    const projectIds = Array.from(
      { length: MAX_FILTER_IDS },
      (_, index) => `018f08cc-7f7f-7f7f-8f8f-9f9f9f9f${9000 + index}`,
    );

    const query = toTimeReportQuery(
      {
        dateRange: [new Date(2026, 4, 1), new Date(2026, 4, 2)],
        groupBy: ['project'],
        memberId: null,
        organizationIds: null,
        projectIds,
      },
      1,
      100,
    );

    expect(query.projectIds).toEqual(projectIds);
  });

  it('normalizes empty report id selections to null and keeps the capped ids', () => {
    expect(clampFilterIds(null)).toBeNull();
    expect(clampFilterIds(undefined)).toBeNull();
    expect(clampFilterIds([])).toBeNull();
    expect(clampFilterIds([projectId])).toEqual([projectId]);
  });

  it('keeps report query and export date boundaries aligned', () => {
    const filters = {
      dateRange: [new Date(2026, 4, 1, 12), new Date(2026, 4, 2, 12)] as [
        Date,
        Date,
      ],
      groupBy: ['project'] as ['project'],
      memberId: null,
      organizationIds: null,
      projectIds: [projectId],
    };
    const expectedDateWindow = {
      dateFrom: startOfLocalDayIso(filters.dateRange[0]),
      dateTo: nextLocalDayStartIso(filters.dateRange[1]),
    };

    expect(toTimeReportQuery(filters, 2, 50)).toMatchObject({
      ...expectedDateWindow,
      limit: 50,
      page: 2,
      projectIds: [projectId],
    });
  });

  it('rejects invalid report date ranges before API calls', () => {
    expect(() =>
      toTimeReportQuery(
        {
          dateRange: [new Date(2026, 4, 3), new Date(2026, 4, 2)],
          groupBy: ['project'],
          memberId: null,
          organizationIds: null,
          projectIds: null,
        },
        1,
        100,
      ),
    ).toThrow('End date must be after the start date.');
  });

  it('rejects invalid DatePicker dates before API calls', () => {
    expect(() =>
      toTimeReportQuery(
        {
          dateRange: [new Date(Number.NaN), new Date(2026, 4, 2)],
          groupBy: ['project'],
          memberId: null,
          organizationIds: null,
          projectIds: null,
        },
        1,
        100,
      ),
    ).toThrow();
  });

  it('maps backend report rows into validated table rows', () => {
    const rows = toReportTableRows(response, {
      selectedMemberId: null,
      selectedProjectIds: [projectId],
    });

    expect(rows).toEqual([
      expect.objectContaining({
        id: `${projectId}:no-task:${userId}`,
        lastStartedAt: '2026-05-02T10:00:00.000Z',
        memberIds: [userId],
        memberName: 'Alex Admin',
        fallbackProjectId: projectId,
        projectIds: [projectId],
        projectName: null,
        taskId: null,
        taskName: null,
        totalSeconds: 7200,
      }),
    ]);
    const displayed = resolveReportProjectNames(rows, [
      { label: 'Project Orion (2)', value: projectId },
    ]);
    expect(displayed).toEqual([
      { ...rows[0], projectName: 'Project Orion (2)' },
    ]);
    expect(rows[0]?.projectName).toBeNull();
    expect(buildReportTree(displayed, ['project'])[0]?.id).toBe(
      buildReportTree(rows, ['project'])[0]?.id,
    );
    expect(resolveReportProjectNames(rows, [])).toEqual(rows);
    expect(resolveReportProjectNames(rows, [
      { label: 'Unknown project', value: otherProjectId },
    ])).toEqual(rows);
    expect(resolveReportProjectNames(rows, [
      { label: 'Project Orion', value: projectId },
      { label: 'Project Orion duplicate', value: projectId },
    ])).toEqual(rows);
  });

  it('always preserves an explicit server project name', () => {
    const rows = toReportTableRows({
      ...response,
      items: response.items.map((row) => ({
        ...row,
        project: { id: projectId, name: 'Server project name' },
      })),
    }, {
      selectedMemberId: null,
      selectedProjectIds: [otherProjectId],
    });

    expect(resolveReportProjectNames(rows, [
      { label: 'Cached option name', value: projectId },
    ])).toEqual(rows);
    expect(rows[0]).toMatchObject({
      projectIds: [projectId],
      projectName: 'Server project name',
    });
  });

  it('prefers an explicit server project name for grouped labels and summary when another row has only a fallback', () => {
    const fallback = response.items[0]!;
    const rows = toReportTableRows({
      ...response,
      items: [
        fallback,
        {
          ...fallback,
          project: { id: projectId, name: 'Server project name' },
          user: { ...fallback.user!, id: otherUserId },
        },
      ],
    }, {
      selectedMemberId: null,
      selectedProjectIds: [projectId],
    });
    const resolved = resolveReportProjectNames(rows, [
      { label: 'Stale project option', value: projectId },
    ]);

    expect(resolved.map((row) => row.projectName)).toEqual([
      'Server project name', 'Server project name',
    ]);
    const search = (global: string) => filterReportRows(resolved, {
      ...createDefaultReportTableFilters(),
      global,
    });
    expect(search('Stale project option')).toHaveLength(0);
    expect(search('Server project name')).toHaveLength(2);
    expect(rows[0]?.projectName).toBeNull();
    const tree = buildReportTree(search('Server project name'), ['project', 'member']);
    expect(tree[0]).toMatchObject({
      id: `report/project:${projectId}`,
      label: 'Server project name',
      totalSeconds: 14400,
    });
    expect(tree[0]?.children).toHaveLength(2);
    expect(deriveReportSummaryView(resolved)).toMatchObject({
      topProjectName: 'Server project name',
      topProjectSeconds: 14400,
    });
    const withoutOptions = resolveReportProjectNames(rows, []);
    expect(withoutOptions[0]?.projectName).toBeNull();
    expect(filterReportRows(withoutOptions, {
      ...createDefaultReportTableFilters(),
      global: 'Server project name',
    })).toHaveLength(2);
    for (const order of [withoutOptions, [...withoutOptions].reverse()]) {
      expect(deriveReportSummaryView(order)).toMatchObject({
        topProjectName: 'Server project name',
        topProjectSeconds: 14400,
      });
    }
    expect(buildReportTree(withoutOptions, ['project'])[0]?.label).toBe('Server project name');
  });

  it('names no project when several projects are selected but the row carries none', () => {
    const rows = toReportTableRows(response, {
      selectedMemberId: null,
      selectedProjectIds: [projectId, otherProjectId],
    });

    expect(rows).toEqual([
      expect.objectContaining({
        id: `all-projects:no-task:${userId}`,
        memberName: 'Alex Admin',
        projectIds: [projectId, otherProjectId],
        projectName: null,
      }),
    ]);
    expect(resolveReportProjectNames(rows, [
      { label: 'Project Orion', value: projectId },
      { label: 'Project Hydra', value: otherProjectId },
    ])).toEqual(rows);
  });

  it('keeps ambiguous time separate from an explicit project in either row order', () => {
    const rows = toReportTableRows({
      ...response,
      items: [
        response.items[0]!,
        { ...response.items[0]!, project: { id: projectId, name: 'Orion' } },
      ],
    }, {
      selectedMemberId: null,
      selectedProjectIds: [projectId, otherProjectId],
    });
    for (const order of [rows, [...rows].reverse()]) {
      const tree = buildReportTree(order, ['project', 'member']);
      expect(tree).toHaveLength(2);
      expect(tree).toEqual(expect.arrayContaining([
        expect.objectContaining({
          id: 'report/project:all-projects', label: 'All projects', totalSeconds: 7200,
        }),
        expect.objectContaining({
          id: `report/project:${projectId}`, label: 'Orion', totalSeconds: 7200,
        }),
      ]));
      expect(deriveReportSummaryView(order).topProjectSeconds).toBe(7200);
    }
  });

  it('maps an unscoped request without attributing a project', () => {
    const rows = toReportTableRows(response, {
      selectedMemberId: null,
      selectedProjectIds: null,
    });

    expect(rows).toEqual([
      expect.objectContaining({
        id: `all-projects:no-task:${userId}`,
        projectIds: [],
        projectName: null,
      }),
    ]);
    expect(resolveReportProjectNames(rows, [
      { label: 'Project Orion', value: projectId },
    ])).toEqual(rows);
  });

  it('validates table filters before local row filtering', () => {
    const row = makeLeafRow({});
    const invalidFilters = {
      ...createDefaultReportTableFilters(),
      hours: 'invalid',
    } as unknown as ReportTableFilters;

    expect(() => filterReportRows([row], invalidFilters)).toThrow();
  });

  it('filters rows across multiple selected projects', () => {
    const thirdProjectId = '11111111-1111-4111-8111-111111111113';
    const rows = [
      makeLeafRow({
        id: `${projectId}:no-task:${userId}`,
        projectIds: [projectId],
        projectName: 'Project A',
      }),
      makeLeafRow({
        id: `${otherProjectId}:no-task:${userId}`,
        projectIds: [otherProjectId],
        projectName: 'Project B',
      }),
      makeLeafRow({
        id: `${thirdProjectId}:no-task:${userId}`,
        projectIds: [thirdProjectId],
        projectName: 'Project C',
      }),
    ];
    const filters: ReportTableFilters = {
      ...createDefaultReportTableFilters(),
      projectIds: [projectId, otherProjectId],
    };

    const visible = filterReportRows(rows, filters);

    expect(visible.map((row) => row.projectName)).toEqual([
      'Project A',
      'Project B',
    ]);
  });

  it('hides rows from other organizations before the scoped refetch lands', () => {
    const rows = [
      makeLeafRow({
        id: `${projectId}:no-task:${userId}`,
        projectIds: [projectId],
        projectName: 'Project A',
      }),
      makeLeafRow({
        id: `${otherProjectId}:no-task:${userId}`,
        projectIds: [otherProjectId],
        projectName: 'Project B',
      }),
    ];
    const filters: ReportTableFilters = {
      ...createDefaultReportTableFilters(),
      organizationIds: [organizationId],
    };
    // A project without an organization cannot belong to a selected
    // organization either.
    const projectOrganizationById = new Map([
      [projectId, organizationId],
      [otherProjectId, otherOrganizationId],
    ]);

    const visible = filterReportRows(rows, filters, projectOrganizationById);

    expect(visible.map((row) => row.projectName)).toEqual(['Project A']);
  });

  it('hides rows whose project has no organization while organizations are selected', () => {
    const unassignedProjectId = '11111111-1111-4111-8111-111111111114';
    const rows = [
      makeLeafRow({
        id: `${projectId}:no-task:${userId}`,
        projectIds: [projectId],
        projectName: 'Project A',
      }),
      makeLeafRow({
        id: `${unassignedProjectId}:no-task:${userId}`,
        projectIds: [unassignedProjectId],
        projectName: 'Unassigned C',
      }),
    ];
    const filters: ReportTableFilters = {
      ...createDefaultReportTableFilters(),
      organizationIds: [organizationId],
    };
    const projectOrganizationById = new Map([
      [projectId, organizationId],
      [unassignedProjectId, null],
    ]);

    const visible = filterReportRows(rows, filters, projectOrganizationById);

    expect(visible.map((row) => row.projectName)).toEqual(['Project A']);
  });

  it('keeps rows for projects missing from the mapping while organizations are selected', () => {
    const archivedProjectId = '11111111-1111-4111-8111-111111111115';
    const rows = [
      makeLeafRow({
        id: `${projectId}:no-task:${userId}`,
        projectIds: [projectId],
        projectName: 'Project A',
      }),
      makeLeafRow({
        id: `${archivedProjectId}:no-task:${userId}`,
        projectIds: [archivedProjectId],
        projectName: 'Archived B',
      }),
    ];
    const filters: ReportTableFilters = {
      ...createDefaultReportTableFilters(),
      organizationIds: [organizationId],
    };
    // Archived projects are absent from the active-projects map, but the
    // server response already applied the organization scope, so it wins.
    const projectOrganizationById = new Map([[projectId, organizationId]]);

    const visible = filterReportRows(rows, filters, projectOrganizationById);

    expect(visible.map((row) => row.projectName)).toEqual([
      'Project A',
      'Archived B',
    ]);
  });

  it('combines the project and organization row filters', () => {
    const rows = [
      makeLeafRow({
        id: `${projectId}:no-task:${userId}`,
        projectIds: [projectId],
        projectName: 'Project A',
      }),
      makeLeafRow({
        id: `${otherProjectId}:no-task:${userId}`,
        projectIds: [otherProjectId],
        projectName: 'Project B',
      }),
    ];
    const projectOrganizationById = new Map([
      [projectId, organizationId],
      [otherProjectId, otherOrganizationId],
    ]);
    const conflictingFilters: ReportTableFilters = {
      ...createDefaultReportTableFilters(),
      organizationIds: [otherOrganizationId],
      projectIds: [projectId],
    };

    expect(
      filterReportRows(rows, conflictingFilters, projectOrganizationById),
    ).toEqual([]);

    const alignedFilters: ReportTableFilters = {
      ...createDefaultReportTableFilters(),
      organizationIds: [organizationId],
      projectIds: [projectId, otherProjectId],
    };

    expect(
      filterReportRows(rows, alignedFilters, projectOrganizationById).map(
        (row) => row.projectName,
      ),
    ).toEqual(['Project A']);
  });

  it('keeps rows when no project-organization mapping is supplied', () => {
    const rows = [
      makeLeafRow({
        id: `${projectId}:no-task:${userId}`,
        projectIds: [projectId],
        projectName: 'Project A',
      }),
      makeLeafRow({
        id: `${otherProjectId}:no-task:${userId}`,
        projectIds: [otherProjectId],
        projectName: 'Project B',
      }),
    ];
    const filters: ReportTableFilters = {
      ...createDefaultReportTableFilters(),
      organizationIds: [organizationId],
    };

    expect(
      filterReportRows(rows, filters).map((row) => row.projectName),
    ).toEqual(['Project A', 'Project B']);
  });

  it('filters groups below the billable-hours threshold, keeping subtrees', () => {
    const filters = createDefaultReportTableFilters();
    filters.billable = 'gte8';
    const rows: ReportTableRow[] = [
      // Project Orion: 5h billable — under the 8h threshold, so it drops out.
      makeLeafRow({
        billableSeconds: 5 * 60 * 60,
        totalSeconds: 6 * 60 * 60,
      }),
      // Billing API: 10h billable — kept.
      makeLeafRow({
        billableSeconds: 10 * 60 * 60,
        id: `${otherProjectId}:no-task:${otherUserId}`,
        memberIds: [otherUserId],
        memberName: 'Nina PM',
        projectIds: [otherProjectId],
        projectName: 'Billing API',
        totalSeconds: 12 * 60 * 60,
      }),
    ];
    const tree = buildReportTree(rows, ['project']);

    const visible = filterReportTreeGroups(tree, filters);

    expect(visible.map((node) => node.label)).toEqual(['Billing API']);
  });

  it('splits leaves into billable and non-billable groups when grouped by billable', () => {
    const rows: ReportTableRow[] = [
      makeLeafRow({
        billableSeconds: 3600,
        billableShare: 2 / 3,
        nonBillableSeconds: 1800,
        totalSeconds: 5400,
      }),
    ];

    const tree = buildReportTree(rows, ['project', 'billable']);

    expect(tree).toHaveLength(1);
    const project = tree[0]!;
    // Heavier billable bucket sorts first.
    expect(project.children.map((child) => child.label)).toEqual([
      'Billable',
      'Non-billable',
    ]);
    const [billable, nonBillable] = project.children;
    expect(billable).toMatchObject({
      dimension: 'billable',
      totalSeconds: 3600,
      billableSeconds: 3600,
      nonBillableSeconds: 0,
    });
    expect(nonBillable).toMatchObject({
      dimension: 'billable',
      totalSeconds: 1800,
      billableSeconds: 0,
      nonBillableSeconds: 1800,
    });
    // The parent still totals both buckets.
    expect(project.totalSeconds).toBe(5400);
  });

  it('drops the empty bucket for a fully billable leaf', () => {
    const rows: ReportTableRow[] = [
      makeLeafRow({
        billableSeconds: 3600,
        billableShare: 1,
        nonBillableSeconds: 0,
        totalSeconds: 3600,
      }),
    ];

    const tree = buildReportTree(rows, ['billable']);

    expect(tree.map((node) => node.label)).toEqual(['Billable']);
    expect(tree[0]!.dimension).toBe('billable');
  });

  it('searches report rows using formatted duration labels', () => {
    const filters = createDefaultReportTableFilters();
    filters.global = '1h 01m';
    const rows: ReportTableRow[] = [
      makeLeafRow({
        billableShare: 0.98,
        memberIds: [],
        memberName: 'Member scope',
        nonBillableSeconds: 60,
        totalSeconds: 3660,
      }),
      makeLeafRow({
        billableSeconds: 1800,
        id: `${otherProjectId}:no-task:all-members`,
        memberIds: [],
        memberName: 'Member scope',
        projectIds: [otherProjectId],
        projectName: 'Billing API',
        totalSeconds: 1800,
      }),
    ];

    expect(filterReportRows(rows, filters)).toEqual([rows[0]]);

    filters.global = '1h 00m';

    expect(filterReportRows(rows, filters)).toEqual([rows[0]]);
  });

  it.each([8, 40] as const)('includes exactly %ih in Hours', (hours) => {
    const filters = createDefaultReportTableFilters();
    filters.hours = hours === 8 ? 'gte8' : 'gte40';
    const tree = buildReportTree(
      [
        makeLeafRow({ totalSeconds: hours * 3600 }),
        makeLeafRow({
          id: otherProjectId,
          projectIds: [otherProjectId],
          projectName: 'Short',
          totalSeconds: hours * 3600 - 1,
        }),
      ],
      ['project'],
    );
    const visible = filterReportTreeGroups(tree, filters);
    expect(visible.map((node) => node.label)).toEqual(['Project Orion']);
  });

  it('filters groups by the hours their rows display, keeping subtrees', () => {
    const filters = createDefaultReportTableFilters();
    filters.hours = 'gte8';
    // Orion's displayed 12h come from two 6h leaves — a leaf-level comparison
    // would wrongly hide it.
    const rows: ReportTableRow[] = [
      makeLeafRow({ totalSeconds: 6 * 3600, billableSeconds: 3600 }),
      makeLeafRow({
        billableSeconds: 3600,
        id: `${projectId}:no-task:${otherUserId}`,
        memberIds: [otherUserId],
        memberName: 'Nina PM',
        totalSeconds: 6 * 3600,
      }),
      makeLeafRow({
        id: `${otherProjectId}:no-task:${otherUserId}`,
        memberIds: [otherUserId],
        memberName: 'Nina PM',
        projectIds: [otherProjectId],
        projectName: 'Billing API',
      }),
    ];
    const tree = buildReportTree(rows, ['project', 'member']);

    const visible = filterReportTreeGroups(tree, filters);

    expect(visible.map((node) => node.label)).toEqual(['Project Orion']);
    // the qualifying group keeps its whole subtree
    expect(visible[0]!.children).toHaveLength(2);

    filters.hours = 'gte40';
    expect(filterReportTreeGroups(tree, filters)).toEqual([]);
  });

  it('filters groups by their displayed billable share', () => {
    const filters = createDefaultReportTableFilters();
    const rows: ReportTableRow[] = [
      makeLeafRow({ billableShare: 0.95, billableSeconds: 3420 }),
      makeLeafRow({
        billableSeconds: 1440,
        billableShare: 0.4,
        id: `${otherProjectId}:no-task:${otherUserId}`,
        memberIds: [otherUserId],
        nonBillableSeconds: 2160,
        projectIds: [otherProjectId],
        projectName: 'Billing API',
      }),
    ];
    const tree = buildReportTree(rows, ['project']);

    filters.billableShare = 'gte90';
    expect(
      filterReportTreeGroups(tree, filters).map((node) => node.label),
    ).toEqual(['Project Orion']);

    filters.billableShare = 'below50';
    expect(
      filterReportTreeGroups(tree, filters).map((node) => node.label),
    ).toEqual(['Billing API']);

    filters.billableShare = 'any';
    expect(filterReportTreeGroups(tree, filters)).toHaveLength(2);
  });

  it('filters groups by last activity windows relative to now', () => {
    const now = new Date('2026-05-20T12:00:00.000Z');
    const filters = createDefaultReportTableFilters();
    const rows: ReportTableRow[] = [
      makeLeafRow({ lastStartedAt: '2026-05-20T08:00:00.000Z' }),
      makeLeafRow({
        id: `${otherProjectId}:no-task:${otherUserId}`,
        lastStartedAt: '2026-05-16T08:00:00.000Z',
        memberIds: [otherUserId],
        projectIds: [otherProjectId],
        projectName: 'Billing API',
      }),
      makeLeafRow({
        id: `task-3:${userId}`,
        lastStartedAt: '2026-04-25T08:00:00.000Z',
        projectIds: ['project-3'],
        projectName: 'Workspace Ops',
      }),
    ];
    const tree = buildReportTree(rows, ['project']);

    filters.activity = 'today';
    expect(
      filterReportTreeGroups(tree, filters, now).map((node) => node.label),
    ).toEqual(['Project Orion']);

    filters.activity = 'last7';
    // equal totals fall back to alphabetical sibling order
    expect(
      filterReportTreeGroups(tree, filters, now).map((node) => node.label),
    ).toEqual(['Billing API', 'Project Orion']);

    filters.activity = 'last30';
    expect(filterReportTreeGroups(tree, filters, now)).toHaveLength(3);
  });

  it('sums totals over the visible top-level groups', () => {
    const rows: ReportTableRow[] = [
      makeLeafRow({}),
      makeLeafRow({
        billableSeconds: 0,
        billableShare: null,
        id: `${otherProjectId}:no-task:${otherUserId}`,
        lastStartedAt: '2026-05-09T10:00:00.000Z',
        nonBillableSeconds: 1800,
        projectIds: [otherProjectId],
        projectName: 'Billing API',
        totalSeconds: 1800,
      }),
    ];
    const tree = buildReportTree(rows, ['project']);

    expect(sumReportTreeTotals(tree)).toEqual({
      billableSeconds: 3600,
      billableShare: 3600 / 5400,
      entryCount: 2,
      lastStartedAt: '2026-05-09T10:00:00.000Z',
      nonBillableSeconds: 1800,
      totalSeconds: 5400,
    });
    expect(formatReportPercent(sumReportTreeTotals(tree).billableShare)).toBe(
      '67%',
    );
    const zero = buildReportTree(
      [
        makeLeafRow({
          totalSeconds: 0,
          billableSeconds: 0,
          nonBillableSeconds: 0,
        }),
      ],
      ['project'],
    );
    expect(formatReportPercent(sumReportTreeTotals(zero).billableShare)).toBe(
      '0%',
    );
    expect(sumReportTreeTotals([])).toMatchObject({
      totalSeconds: 0,
      billableShare: null,
    });
  });

  it('searches report rows by task title', () => {
    const filters = createDefaultReportTableFilters();
    filters.global = 'checkout';
    const rows: ReportTableRow[] = [
      makeLeafRow({ taskId: 'task-1', taskName: 'Checkout revamp' }),
      makeLeafRow({
        id: `${projectId}:task-2:${userId}`,
        taskId: 'task-2',
        taskName: 'API integration',
      }),
    ];

    expect(filterReportRows(rows, filters)).toEqual([rows[0]]);
  });
});

describe('deriveProjectOptions', () => {
  const unassignedProjectId = '11111111-1111-4111-8111-111111111115';
  const projects: ProjectListResponse = [
    makeProject(projectId, 'Project A', {
      classification: 'manual',
      displayName: 'Orion Group',
      id: organizationId,
    }),
    makeProject(otherProjectId, 'Project B', {
      classification: 'manual',
      displayName: 'Other Group',
      id: otherOrganizationId,
    }),
    makeProject(unassignedProjectId, 'Unassigned C'),
  ];

  it('offers every workspace project when no organization is selected', () => {
    const allOptions = [
      { label: 'Project A', value: projectId },
      { label: 'Project B', value: otherProjectId },
      { label: 'Unassigned C', value: unassignedProjectId },
    ];

    expect(deriveProjectOptions(projects)).toEqual(allOptions);
    expect(deriveProjectOptions(projects, null)).toEqual(allOptions);
    expect(deriveProjectOptions(projects, [])).toEqual(allOptions);
  });

  it('offers only the selected organizations projects and drops unassigned projects', () => {
    expect(deriveProjectOptions(projects, [organizationId])).toEqual([
      { label: 'Project A', value: projectId },
    ]);
    expect(
      deriveProjectOptions(projects, [organizationId, otherOrganizationId]),
    ).toEqual([
      { label: 'Project A', value: projectId },
      { label: 'Project B', value: otherProjectId },
    ]);
  });
});

describe('deriveOrganizationOptionsFromProjects', () => {
  const thirdProjectId = '11111111-1111-4111-8111-111111111113';

  it('derives one option per unique organization', () => {
    const projects: ProjectListResponse = [
      makeProject(projectId, 'Project A', {
        classification: 'manual',
        displayName: 'Orion Group',
        id: organizationId,
      }),
      makeProject(otherProjectId, 'Project B', {
        classification: 'manual',
        displayName: 'Other Group',
        id: otherOrganizationId,
      }),
      makeProject(thirdProjectId, 'Project C', {
        classification: 'manual',
        displayName: 'Orion Group',
        id: organizationId,
      }),
    ];

    expect(deriveOrganizationOptionsFromProjects(projects)).toEqual([
      { label: 'Orion Group', value: organizationId },
      { label: 'Other Group', value: otherOrganizationId },
    ]);
  });

  it('sorts options by label regardless of project order', () => {
    const projects: ProjectListResponse = [
      makeProject(projectId, 'Project A', {
        classification: 'manual',
        displayName: 'Zeta Group',
        id: otherOrganizationId,
      }),
      makeProject(otherProjectId, 'Project B', {
        classification: 'manual',
        displayName: 'Alpha Group',
        id: organizationId,
      }),
    ];

    expect(deriveOrganizationOptionsFromProjects(projects)).toEqual([
      { label: 'Alpha Group', value: organizationId },
      { label: 'Zeta Group', value: otherOrganizationId },
    ]);
  });

  it('skips projects without an organization', () => {
    const projects: ProjectListResponse = [
      makeProject(projectId, 'Unassigned A'),
      { ...makeProject(otherProjectId, 'Unassigned B'), organization: undefined },
      makeProject(thirdProjectId, 'Project C', {
        classification: 'manual',
        displayName: 'Orion Group',
        id: organizationId,
      }),
    ];

    expect(deriveOrganizationOptionsFromProjects(projects)).toEqual([
      { label: 'Orion Group', value: organizationId },
    ]);
  });

  it('returns an empty list without org-bearing projects', () => {
    expect(deriveOrganizationOptionsFromProjects([])).toEqual([]);
    expect(
      deriveOrganizationOptionsFromProjects([
        makeProject(projectId, 'Project A'),
      ]),
    ).toEqual([]);
  });
});

describe('reconcileProjectSelection', () => {
  const unassignedProjectId = '11111111-1111-4111-8111-111111111114';
  const unmappedProjectId = '11111111-1111-4111-8111-111111111115';
  const projectOrganizationById = new Map([
    [projectId, organizationId],
    [otherProjectId, otherOrganizationId],
    [unassignedProjectId, null],
  ]);

  it('keeps a selection whose projects all belong to the selected organizations', () => {
    expect(
      reconcileProjectSelection(
        [projectId, otherProjectId],
        projectOrganizationById,
        [organizationId, otherOrganizationId],
      ),
    ).toEqual([projectId, otherProjectId]);
  });

  it('drops projects from other organizations and resolves an emptied selection to null', () => {
    expect(
      reconcileProjectSelection(
        [projectId, otherProjectId],
        projectOrganizationById,
        [organizationId],
      ),
    ).toEqual([projectId]);
    expect(
      reconcileProjectSelection([otherProjectId], projectOrganizationById, [
        organizationId,
      ]),
    ).toBeNull();
  });

  it('drops projects without an organization when organizations are selected', () => {
    expect(
      reconcileProjectSelection(
        [unassignedProjectId, projectId],
        projectOrganizationById,
        [organizationId],
      ),
    ).toEqual([projectId]);
    expect(
      reconcileProjectSelection(
        [unassignedProjectId],
        projectOrganizationById,
        [organizationId],
      ),
    ).toBeNull();
  });

  it('drops projects that are missing from the mapping entirely', () => {
    expect(
      reconcileProjectSelection(
        [unmappedProjectId, projectId],
        projectOrganizationById,
        [organizationId],
      ),
    ).toEqual([projectId]);
    expect(
      reconcileProjectSelection([unmappedProjectId], projectOrganizationById, [
        organizationId,
      ]),
    ).toBeNull();
  });

  it('keeps the selection when organizations are unselected or no mapping exists', () => {
    const selection = [otherProjectId];

    expect(
      reconcileProjectSelection(selection, projectOrganizationById, null),
    ).toBe(selection);
    expect(
      reconcileProjectSelection(selection, undefined, [organizationId]),
    ).toBe(selection);
  });

  it('passes a null selection through', () => {
    expect(
      reconcileProjectSelection(null, projectOrganizationById, [
        organizationId,
      ]),
    ).toBeNull();
  });
});

describe('buildReportTree', () => {
  const leaves: ReportTableRow[] = [
    // Orion / Alex on two tasks
    makeLeafRow({
      id: `${projectId}:task-1:${userId}`,
      lastStartedAt: '2026-05-02T10:00:00.000Z',
      taskId: 'task-1',
      taskName: 'API integration',
      totalSeconds: 3600,
      billableSeconds: 3600,
      entryCount: 2,
    }),
    makeLeafRow({
      id: `${projectId}:task-2:${userId}`,
      billableSeconds: 0,
      billableShare: null,
      lastStartedAt: '2026-05-05T10:00:00.000Z',
      nonBillableSeconds: 1800,
      taskId: 'task-2',
      taskName: 'Checkout revamp',
      totalSeconds: 1800,
    }),
    // Orion / Nina on one task
    makeLeafRow({
      id: `${projectId}:task-1:${otherUserId}`,
      lastStartedAt: '2026-05-03T10:00:00.000Z',
      memberIds: [otherUserId],
      memberName: 'Nina PM',
      taskId: 'task-1',
      taskName: 'API integration',
      totalSeconds: 7200,
      billableSeconds: 7200,
    }),
    // Billing API / Nina
    makeLeafRow({
      id: `${otherProjectId}:task-3:${otherUserId}`,
      lastStartedAt: '2026-05-01T10:00:00.000Z',
      memberIds: [otherUserId],
      memberName: 'Nina PM',
      projectIds: [otherProjectId],
      projectName: 'Billing API',
      taskId: 'task-3',
      taskName: 'Webhooks',
      totalSeconds: 900,
      billableSeconds: 900,
    }),
  ];

  it('groups leaves per level and sums subtotals bottom-up', () => {
    const tree = buildReportTree(leaves, ['project', 'member', 'task']);

    expect(tree).toHaveLength(2);
    const [orion, billing] = tree;
    // heaviest project first
    expect(orion!.label).toBe('Project Orion');
    expect(orion!.totalSeconds).toBe(12600);
    expect(orion!.billableSeconds).toBe(10800);
    expect(orion!.entryCount).toBe(4);
    expect(orion!.billableShare).toBeCloseTo(10800 / 12600);
    expect(orion!.lastStartedAt).toBe('2026-05-05T10:00:00.000Z');
    expect(orion!.childCountLabel).toBe('2 members');
    expect(billing!.totalSeconds).toBe(900);
    expect(billing!.childCountLabel).toBe('1 member');

    const [nina, alex] = orion!.children;
    // siblings order by tracked time
    expect(nina!.label).toBe('Nina PM');
    expect(nina!.totalSeconds).toBe(7200);
    expect(alex!.label).toBe('Alex Admin');
    expect(alex!.totalSeconds).toBe(5400);
    expect(alex!.childCountLabel).toBe('2 tasks');

    const alexTasks = alex!.children.map((node) => node.label);
    expect(alexTasks).toEqual(['API integration', 'Checkout revamp']);
    expect(alex!.children.every((node) => node.isLeaf)).toBe(true);
  });

  it('builds a flat single-level tree for one dimension', () => {
    const tree = buildReportTree(leaves, ['member']);

    expect(tree).toHaveLength(2);
    expect(tree[0]!.label).toBe('Nina PM');
    expect(tree[0]!.totalSeconds).toBe(8100);
    expect(tree[0]!.isLeaf).toBe(true);
    expect(tree[0]!.childCountLabel).toBeNull();
  });

  it('rebuilds subtotals from filtered leaves only', () => {
    const filters = createDefaultReportTableFilters();
    filters.memberId = userId;
    const filtered = filterReportRows(leaves, filters);
    const tree = buildReportTree(filtered, ['project', 'member']);

    expect(tree).toHaveLength(1);
    expect(tree[0]!.totalSeconds).toBe(5400);
    expect(tree[0]!.childCountLabel).toBe('1 member');
  });

  it('returns an empty tree for no rows', () => {
    expect(buildReportTree([], ['project'])).toEqual([]);
  });
});

describe('flattenReportTree', () => {
  const tree = buildReportTree(
    [
      makeLeafRow({
        id: `${projectId}:task-1:${userId}`,
        taskId: 'task-1',
        taskName: 'API integration',
      }),
      makeLeafRow({
        id: `${otherProjectId}:task-3:${otherUserId}`,
        memberIds: [otherUserId],
        memberName: 'Nina PM',
        projectIds: [otherProjectId],
        projectName: 'Billing API',
        taskId: 'task-3',
        taskName: 'Webhooks',
        totalSeconds: 900,
        billableSeconds: 900,
      }),
    ],
    ['project', 'member'],
  );

  it('flattens depth-first with everything expanded by default', () => {
    const rows = flattenReportTree(tree, new Set());

    expect(rows.map((row) => [row.level, row.label])).toEqual([
      [0, 'Project Orion'],
      [1, 'Alex Admin'],
      [0, 'Billing API'],
      [1, 'Nina PM'],
    ]);
    expect(rows[0]!.hasChildren).toBe(true);
    expect(rows[1]!.isLeaf).toBe(true);
  });

  it('keeps collapsed nodes visible while hiding their subtree', () => {
    const collapsed = new Set([tree[0]!.id]);
    const rows = flattenReportTree(tree, collapsed);

    expect(rows.map((row) => row.label)).toEqual([
      'Project Orion',
      'Billing API',
      'Nina PM',
    ]);
    // subtotals stay on the collapsed row
    expect(rows[0]!.totalSeconds).toBe(3600);
  });
});

describe('sumReportRows', () => {
  it('sums totals and keeps the latest activity date', () => {
    const totals = sumReportRows([
      makeLeafRow({ lastStartedAt: '2026-05-01T10:00:00.000Z' }),
      makeLeafRow({
        billableSeconds: 0,
        billableShare: null,
        lastStartedAt: '2026-05-09T10:00:00.000Z',
        nonBillableSeconds: 1800,
        totalSeconds: 1800,
      }),
    ]);

    expect(totals).toEqual({
      billableSeconds: 3600,
      billableShare: 3600 / 5400,
      entryCount: 2,
      lastStartedAt: '2026-05-09T10:00:00.000Z',
      nonBillableSeconds: 1800,
      totalSeconds: 5400,
    });
  });
});
