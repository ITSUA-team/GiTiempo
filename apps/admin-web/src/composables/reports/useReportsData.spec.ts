/* eslint-disable vue/one-component-per-file */
import { defineComponent, ref, shallowRef } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  OrganizationSummary,
  OrganizationsListResponse,
  ProjectListResponse,
  ProjectResponse,
  ReportDocument,
  TimeReportResponse,
  TimeReportRow,
  WorkspaceMemberListResponse,
} from '@gitiempo/shared';

import {
  createTestQueryClient,
  createTestQueryPlugin,
} from '@/test/query-client';
import {
  reportsKeys,
  adminDashboardKeys,
  adminOrganizationsKeys,
  adminProjectsKeys,
  adminSettingsKeys,
} from '@/lib/query-keys';
import { buildReportTree, type ReportTableRow } from '@/lib/report-view-model';
import { useAdminDashboardData } from '@/composables/dashboard/useAdminDashboardData';
import { useAdminOrganizationsData } from '@/composables/organizations/useAdminOrganizationsData';
import { cancelAndInvalidateOrganizationUnarchive } from '@/composables/organizations/organization-unarchive-refresh';
import { adminOrganizationsClient } from '@/services/admin-organizations-client';
import { getLocalIsoWeekRange } from '@gitiempo/web-shared/time';
import { useReportsData } from './useReportsData';

const workspaceId = '44444444-4444-4444-8444-444444444444';
const projectOrionId = '11111111-1111-4111-8111-111111111111';
const projectBillingId = '11111111-1111-4111-8111-111111111112';
const projectInactiveId = '11111111-1111-4111-8111-111111111113';
const organizationOrionId = '22222222-2222-4222-8222-222222222222';
const alexId = '33333333-3333-4333-8333-333333333333';
const ninaId = '33333333-3333-4333-8333-333333333334';
const zoeId = '33333333-3333-4333-8333-333333333335';

function createProject(
  id: string,
  name: string,
  members: ProjectResponse['members'] = [],
  overrides: Partial<ProjectResponse> = {},
): ProjectResponse {
  return {
    accessScope: 'project',
    capabilities: { canManageTasks: true },
    color: null,
    createdAt: '2026-05-01T10:00:00.000Z',
    description: null,
    id,
    isActive: true,
    members,
    name,
    source: 'manual',
    referenceProvenance: null,
    timeRoundingStepMinutes: null,
    trackingMode: 'managed',
    totalSeconds: 3600,
    updatedAt: '2026-05-01T10:00:00.000Z',
    visibility: 'public',
    workspaceId,
    ...overrides,
    defaultBillableForTasks: overrides.defaultBillableForTasks ?? true,
  };
}

function createLeafReportRow({
  billableSeconds,
  displayName,
  email,
  entryCount,
  project,
  totalSeconds,
  userId,
}: {
  billableSeconds: number;
  displayName: string;
  email: string;
  entryCount: number;
  project: { id: string; name: string };
  totalSeconds: number;
  userId: string;
}): TimeReportRow {
  return {
    billable: null,
    billableSeconds,
    billableShare: totalSeconds > 0 ? billableSeconds / totalSeconds : null,
    entryCount,
    firstStartedAt: '2026-05-01T10:00:00.000Z',
    lastStartedAt: '2026-05-01T12:00:00.000Z',
    nonBillableSeconds: Math.max(0, totalSeconds - billableSeconds),
    project,
    task: null,
    totalSeconds,
    user: {
      avatarUrl: null,
      displayName,
      email,
      id: userId,
    },
  };
}

function createReportResponse(items: TimeReportRow[]): TimeReportResponse {
  const totalSeconds = items.reduce(
    (total, item) => total + item.totalSeconds,
    0,
  );
  const billableSeconds = items.reduce(
    (total, item) => total + item.billableSeconds,
    0,
  );

  return {
    dateRange: {
      dateFrom: '2026-05-01T00:00:00.000Z',
      dateTo: '2026-06-01T00:00:00.000Z',
    },
    groupBy: ['project', 'user', 'task'],
    items,
    meta: { limit: 100, page: 1, total: items.length, totalPages: 1 },
    summary: {
      billableSeconds,
      billableShare: totalSeconds > 0 ? billableSeconds / totalSeconds : null,
      entryCount: items.reduce((total, item) => total + item.entryCount, 0),
      nonBillableSeconds: Math.max(0, totalSeconds - billableSeconds),
      totalSeconds,
    },
  };
}

const projects: ProjectListResponse = [
  createProject(
    projectOrionId,
    'Project Orion',
    [
      {
        avatarUrl: null,
        displayName: 'Alex Admin',
        email: 'alex@example.com',
        role: 'admin',
        userId: alexId,
      },
      {
        avatarUrl: null,
        displayName: 'Nina PM',
        email: 'nina@example.com',
        role: 'pm',
        userId: ninaId,
      },
    ],
    {
      organization: {
        classification: 'manual',
        displayName: 'Orion Group',
        id: organizationOrionId,
      },
    },
  ),
  createProject(projectBillingId, 'Billing API', [
    {
      avatarUrl: null,
      displayName: 'Nina PM',
      email: 'nina@example.com',
      role: 'pm',
      userId: ninaId,
    },
  ]),
];

const workspaceMembers: WorkspaceMemberListResponse = [
  {
    avatarUrl: null,
    canViewInvoices: false,
    displayName: 'Alex Admin',
    email: 'alex@example.com',
    id: '55555555-5555-4555-8555-555555555551',
    joinedAt: '2026-05-01T10:00:00.000Z',
    lastActiveAt: null,
    projectsAssignedCount: 1,
    role: 'admin',
    userId: alexId,
    workspaceId,
  },
  {
    avatarUrl: null,
    canViewInvoices: true,
    displayName: 'Nina PM',
    email: 'nina@example.com',
    id: '55555555-5555-4555-8555-555555555552',
    joinedAt: '2026-05-01T10:00:00.000Z',
    lastActiveAt: null,
    projectsAssignedCount: 2,
    role: 'pm',
    userId: ninaId,
    workspaceId,
  },
  {
    avatarUrl: null,
    canViewInvoices: false,
    displayName: 'Zoe Analyst',
    email: 'zoe@example.com',
    id: '55555555-5555-4555-8555-555555555553',
    joinedAt: '2026-05-01T10:00:00.000Z',
    lastActiveAt: null,
    projectsAssignedCount: 0,
    role: 'member',
    userId: zoeId,
    workspaceId,
  },
];

const reportRowsByProject = new Map<string, TimeReportRow[]>([
  [
    projectOrionId,
    [
      createLeafReportRow({
        billableSeconds: 7200,
        displayName: 'Alex Admin',
        email: 'alex@example.com',
        entryCount: 1,
        project: { id: projectOrionId, name: 'Project Orion' },
        totalSeconds: 7200,
        userId: alexId,
      }),
      createLeafReportRow({
        billableSeconds: 0,
        displayName: 'Nina PM',
        email: 'nina@example.com',
        entryCount: 1,
        project: { id: projectOrionId, name: 'Project Orion' },
        totalSeconds: 3600,
        userId: ninaId,
      }),
    ],
  ],
  [
    projectBillingId,
    [
      createLeafReportRow({
        billableSeconds: 1800,
        displayName: 'Nina PM',
        email: 'nina@example.com',
        entryCount: 1,
        project: { id: projectBillingId, name: 'Billing API' },
        totalSeconds: 1800,
        userId: ninaId,
      }),
    ],
  ],
]);

function mountWithQuery(
  component: Parameters<typeof mount>[0],
  queryClient = createTestQueryClient(),
) {
  return mount(component, {
    global: {
      plugins: [createTestQueryPlugin(queryClient)],
    },
  });
}

function createReportsClientMocks() {
  return {
    exportReportPdf: vi.fn(),
    getTimeReport: vi.fn(
      async (query: { organizationIds?: string[]; projectIds?: string[] }) => {
        const requestedProjectIds = query.projectIds ?? [
          ...reportRowsByProject.keys(),
        ];
        const rows = requestedProjectIds.flatMap(
          (projectId) => reportRowsByProject.get(projectId) ?? [],
        );

        return createReportResponse(rows);
      },
    ),
  };
}

function createReportDocument(): ReportDocument {
  return {
    columns: ['NAME', 'HOURS', 'BILLABLE', 'BILL %'],
    filters: 'Projects: All · Members: All · Grouping: Project',
    footerNote: 'Generated with GiTiempo',
    masthead: { tag: 'TIME REPORT', wordmark: 'GiTiempo' },
    period: 'May 2026',
    rows: [],
    stats: [],
    title: 'Time report',
    total: { billable: '0m', hours: '0m', label: 'Total', share: '0%' },
  };
}

function createMembersClientMocks(members = workspaceMembers) {
  return {
    listMembers: vi.fn().mockResolvedValue(members),
  };
}

function createOrganization(
  id: string,
  displayName: string,
  overrides: Partial<OrganizationSummary> = {},
): OrganizationSummary {
  return {
    activeProjectCount: 0,
    activeTaskCount: 0,
    avatarUrl: null,
    canonicalLogin: null,
    classification: 'manual',
    createdAt: '2026-05-01T10:00:00.000Z',
    displayName,
    id,
    isArchived: false,
    projectCount: 0,
    runningTimeEntryCount: 0,
    updatedAt: '2026-05-01T10:00:00.000Z',
    ...overrides,
  };
}

const organizations: OrganizationsListResponse = {
  data: [createOrganization(organizationOrionId, 'Orion Group')],
};

function createOrganizationsClientMocks(
  data: OrganizationsListResponse = { data: [] },
) {
  return {
    listOrganizations: vi.fn().mockResolvedValue(data),
  };
}

function mountReports(
  options: Parameters<typeof useReportsData>[0],
  queryClient = createTestQueryClient(),
) {
  let reports!: ReturnType<typeof useReportsData>;
  const wrapper = mountWithQuery(
    defineComponent({
      setup() {
        reports = useReportsData(options);
        return () => null;
      },
    }),
    queryClient,
  );
  return { reports, wrapper, queryClient };
}

describe('useReportsData', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-13T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function createScope(role: 'admin' | 'pm' = 'admin') {
    return shallowRef({
      role,
      userId: 'user-1',
      workspaceId: 'workspace-1',
    });
  }

  it('relabels cached and retained report rows using their producing request, not a new filter', async () => {
    const scope = createScope();
    const selection = ref<string[] | null>([projectOrionId]);
    const identityFree = createReportResponse(
      (reportRowsByProject.get(projectOrionId) ?? []).map((row) => ({
        ...row,
        project: null,
      })),
    );
    const reportsClient = createReportsClientMocks();
    reportsClient.getTimeReport.mockResolvedValueOnce(identityFree);
    const options = {
      enabled: ref(true),
      membersClient: createMembersClientMocks(),
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects: vi.fn().mockResolvedValue(projects) },
      reportsClient,
      scope,
      selectedProjectIds: () => selection.value,
    };
    const { reports, wrapper, queryClient } = mountReports(options);
    await flushPromises();
    const sourceKey = queryClient.getQueryCache().findAll({
      queryKey: reportsKeys.all(scope.value),
      type: 'active',
    })[0]!.queryKey;
    expect(reports.rows.value.map((row) => row.projectName)).toEqual([
      'Project Orion', 'Project Orion',
    ]);
    const identities = reports.rows.value.map((row) => row.id);
    const groups = buildReportTree(reports.rows.value, ['project', 'member']);
    const cached = queryClient.getQueryData<ReportTableRow[]>(sourceKey)!;
    expect(cached.every((row) =>
      row.projectName === null && row.projectIds[0] === projectOrionId,
    )).toBe(true);
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);

    let resolveAmbiguousSelection!: (value: TimeReportResponse) => void;
    reportsClient.getTimeReport.mockReturnValueOnce(new Promise((resolve) => {
      resolveAmbiguousSelection = resolve;
    }));
    // The newly selected unavailable ID does not change the effective
    // visibility key, but the new request no longer has a single project.
    selection.value = [projectOrionId, projectInactiveId];
    await flushPromises();
    expect(reports.isShowingPreviousRows.value).toBe(true);
    expect(reportsClient.getTimeReport).toHaveBeenLastCalledWith(expect.objectContaining({
      projectIds: [projectOrionId, projectInactiveId],
    }));

    // Even while the different selection is pending, authorized option names apply
    // to the retained rows without mutating their source data or group identity.
    const renamedProjects = projects.map((project) =>
      project.id === projectOrionId
        ? { ...project, name: 'Project Orion (2)' }
        : project,
    );
    queryClient.setQueryData(adminProjectsKeys.list(scope.value), renamedProjects);
    await flushPromises();
    expect(reports.rows.value.map((row) => row.projectName)).toEqual([
      'Project Orion (2)', 'Project Orion (2)',
    ]);
    expect(reports.summary.value.topProjectName).toBe('Project Orion (2)');
    expect(reports.rows.value.map((row) => row.id)).toEqual(identities);
    expect(buildReportTree(reports.rows.value, ['project', 'member'])).toEqual([
      { ...groups[0], label: 'Project Orion (2)' },
    ]);
    expect(queryClient.getQueryData(sourceKey)).toEqual(cached);
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(2);

    // Changing the selection drops the old visibility before the next result
    // and a late old response must never be relabelled as the new selection.
    selection.value = [projectBillingId];
    await flushPromises();
    expect(reports.rows.value.map((row) => row.projectName)).toEqual(['Billing API']);
    resolveAmbiguousSelection(identityFree);
    await flushPromises();
    expect(reports.rows.value.map((row) => row.projectName)).toEqual(['Billing API']);
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(3);

    wrapper.unmount();
    selection.value = [projectOrionId];
    const revisited = mountReports(options, queryClient);
    await flushPromises();
    expect(revisited.reports.rows.value.map((row) => row.projectName)).toEqual([
      'Project Orion (2)', 'Project Orion (2)',
    ]);
    expect(revisited.reports.rows.value.map((row) => row.id)).toEqual(identities);
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(3);
    revisited.wrapper.unmount();
    queryClient.clear();
  });

  it('refreshes warm Dashboard and filtered Reports at identical keys after an organization restore', async () => {
    const scope = createScope();
    const queryClient = createTestQueryClient();
    const now = new Date();
    const beforeOrganization = createOrganization(organizationOrionId, 'Orion Group', {
      activeProjectCount: 0,
      inactiveTaskCount: 3,
      isArchived: true,
      projectCount: 1,
    });
    const afterOrganization = {
      ...beforeOrganization,
      activeProjectCount: 1,
      activeTaskCount: 3,
      inactiveTaskCount: 0,
      isArchived: false,
    };
    let restored = false;
    const projectName = () => restored ? 'Project Orion (2)' : 'Project Orion';
    const organizationsClient = {
      ...adminOrganizationsClient,
      listOrganizations: vi.fn(async () => ({
        data: [restored ? afterOrganization : beforeOrganization],
      })),
      unarchiveOrganization: vi.fn(async () => {
        restored = true;
        return {
          affectedProjects: 1,
          affectedTasks: 3,
          organization: afterOrganization,
          renamedProjects: [{
            projectId: projectOrionId,
            oldName: 'Project Orion',
            newName: projectName(),
          }],
        };
      }),
    };
    const projectsClient = {
      listProjects: vi.fn(async () => projects.map((project) =>
        project.id === projectOrionId
          ? { ...project, isActive: restored, name: projectName() }
          : project,
      )),
      getManagementSummary: vi.fn(async () => ({
        activeProjects: restored ? 2 : 1,
        privateProjects: 0,
        publicProjects: restored ? 2 : 1,
      })),
    };
    const membersClient = {
      ...createMembersClientMocks(),
      listInvites: vi.fn().mockResolvedValue([]),
    };
    const reportsClient = {
      exportReportPdf: vi.fn(),
      getTimeReport: vi.fn(async () => createReportResponse(
        (reportRowsByProject.get(projectOrionId) ?? []).map((row) => ({
          ...row,
          project: { id: projectOrionId, name: projectName() },
        })),
      )),
    };
    const enabled = ref(true);
    const mountDashboard = () => {
      let dashboard!: ReturnType<typeof useAdminDashboardData>;
      const wrapper = mountWithQuery(defineComponent({
        setup() {
          dashboard = useAdminDashboardData({
            enabled, membersClient, now: () => now, projectsClient, reportsClient, scope,
          });
          return () => null;
        },
      }), queryClient);
      return { dashboard, wrapper };
    };
    const revisitReports = () => mountReports({
      enabled, membersClient, organizationsClient, projectsClient, reportsClient, scope,
      selectedProjectIds: () => [projectOrionId],
      selectedOrganizationIds: () => [organizationOrionId],
    }, queryClient);
    const dashboardKey = adminDashboardKeys.overview(scope.value, getLocalIsoWeekRange(now));
    const summaryKey = adminProjectsKeys.summary(scope.value);
    const unrelatedKey = adminSettingsKeys.workspaceSettings(scope.value);
    const otherScopeKey = adminProjectsKeys.list({ ...scope.value, workspaceId: 'workspace-2' });
    queryClient.setQueryData(unrelatedKey, { setting: 'keep' });
    queryClient.setQueryData(otherScopeKey, []);

    const firstDashboard = mountDashboard();
    await flushPromises();
    expect(firstDashboard.dashboard.stats.value).toContainEqual(expect.objectContaining({
      label: 'Active Projects', value: 1,
    }));
    expect(queryClient.getQueryData(dashboardKey)).toBeDefined();
    firstDashboard.wrapper.unmount();
    const firstReport = revisitReports();
    await flushPromises();
    expect(firstReport.reports.summary.value.topProjectName).toBe('Project Orion');
    const [reportKey] = queryClient.getQueryCache().findAll({
      queryKey: reportsKeys.all(scope.value),
      type: 'active',
    }).map((query) => query.queryKey);
    expect(reportKey).toBeDefined();
    expect(reportsClient.getTimeReport).toHaveBeenLastCalledWith(expect.objectContaining({
      organizationIds: [organizationOrionId],
      projectIds: [projectOrionId],
    }));
    firstReport.wrapper.unmount();
    await queryClient.fetchQuery({
      queryKey: summaryKey,
      queryFn: projectsClient.getManagementSummary,
    });
    const callCounts = () => [
      reportsClient.getTimeReport.mock.calls.length,
      projectsClient.getManagementSummary.mock.calls.length,
      projectsClient.listProjects.mock.calls.length,
      organizationsClient.listOrganizations.mock.calls.length,
    ];
    const warmCalls = callCounts();

    // Control revisit: the real app's positive freshness window is still open.
    // A passing restore assertion cannot be explained by a naturally stale query.
    const controlDashboard = mountDashboard();
    await flushPromises();
    controlDashboard.wrapper.unmount();
    const controlReport = revisitReports();
    await flushPromises();
    controlReport.wrapper.unmount();
    expect(callCounts()).toEqual(warmCalls);
    expect(Date.now()).toBe(now.getTime());

    let organizationData!: ReturnType<typeof useAdminOrganizationsData>;
    const restoreView = mountWithQuery(defineComponent({
      setup() {
        organizationData = useAdminOrganizationsData({ scope, organizationsClient });
        return () => null;
      },
    }), queryClient);
    await flushPromises();
    const result = await organizationData.unarchiveOrganization(organizationOrionId);
    await flushPromises();
    expect(result?.renamedProjects).toEqual([{
      projectId: projectOrionId, oldName: 'Project Orion', newName: 'Project Orion (2)',
    }]);
    expect(organizationsClient.unarchiveOrganization).toHaveBeenCalledExactlyOnceWith(organizationOrionId);
    restoreView.unmount();
    for (const key of [
      dashboardKey, reportKey!, summaryKey, adminOrganizationsKeys.list(scope.value),
      adminProjectsKeys.list(scope.value),
    ]) {
      expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
    }
    expect(queryClient.getQueryState(unrelatedKey)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(otherScopeKey)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryData(unrelatedKey)).toEqual({ setting: 'keep' });

    const afterRestoreCalls = callCounts();
    const restoredDashboard = mountDashboard();
    await flushPromises();
    expect(restoredDashboard.dashboard.stats.value).toContainEqual(expect.objectContaining({
      label: 'Active Projects', value: 2,
    }));
    expect(restoredDashboard.dashboard.projects.value).toContainEqual(expect.objectContaining({
      id: projectOrionId, isActive: true, name: 'Project Orion (2)',
    }));
    restoredDashboard.wrapper.unmount();
    const restoredReport = revisitReports();
    await flushPromises();
    expect(restoredReport.reports.summary.value.topProjectName).toBe('Project Orion (2)');
    expect(restoredReport.reports.summary.value.totalSeconds).toBe(10800);
    expect(restoredReport.reports.rows.value.every((row) =>
      row.projectName === 'Project Orion (2)',
    )).toBe(true);
    expect(queryClient.getQueryCache().findAll({
      queryKey: reportsKeys.all(scope.value),
      type: 'active',
    }).map((query) => query.queryKey)).toEqual([reportKey]);
    expect(queryClient.getQueryCache().findAll({
      queryKey: adminDashboardKeys.all(scope.value),
    }).map((query) => query.queryKey)).toEqual([dashboardKey]);
    expect(callCounts()).toEqual([
      afterRestoreCalls[0]! + 2,
      afterRestoreCalls[1]! + 1,
      afterRestoreCalls[2]! + 2,
      afterRestoreCalls[3]! + 1,
    ]);
    expect(queryClient.getQueryData(adminOrganizationsKeys.list(scope.value))).toEqual({
      data: [afterOrganization],
    });
    expect(queryClient.getQueryData(adminProjectsKeys.list(scope.value))).toContainEqual(expect.objectContaining({
      id: projectOrionId, isActive: true, name: 'Project Orion (2)',
    }));
    expect(await queryClient.fetchQuery({
      queryKey: summaryKey,
      queryFn: projectsClient.getManagementSummary,
    })).toMatchObject({ activeProjects: 2 });
    expect(Date.now()).toBe(now.getTime());
    restoredReport.wrapper.unmount();
    queryClient.clear();
  });

  it.each(['before', 'after'] as const)('ignores a pre-restore filtered report resolving %s the replacement', async (completionOrder) => {
    const scope = createScope();
    const queryClient = createTestQueryClient();
    const reportsClient = createReportsClientMocks();
    const options = {
      enabled: ref(true),
      membersClient: createMembersClientMocks(),
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects: vi.fn().mockResolvedValue(projects) },
      reportsClient,
      scope,
      selectedProjectIds: () => [projectOrionId],
    };
    const original = mountReports(options, queryClient);
    await flushPromises();
    const key = queryClient.getQueryCache().findAll({
      queryKey: reportsKeys.all(scope.value),
      type: 'active',
    })[0]!.queryKey;
    expect(original.reports.summary.value.topProjectName).toBe('Project Orion');

    let resolveOld!: (value: TimeReportResponse) => void;
    reportsClient.getTimeReport.mockReturnValueOnce(new Promise((resolve) => {
      resolveOld = resolve;
    }));
    const pending = queryClient.refetchQueries({ queryKey: key, exact: true });
    await flushPromises();
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(2);
    original.wrapper.unmount();
    expect(queryClient.getQueryState(key)?.fetchStatus).toBe('fetching');

    options.projectsClient.listProjects.mockResolvedValue(projects.map((project) =>
      project.id === projectOrionId ? { ...project, name: 'Project Orion (2)' } : project,
    ));
    await cancelAndInvalidateOrganizationUnarchive(queryClient, scope.value, 'org-1');
    await pending;
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
    let resolveReplacement!: (value: TimeReportResponse) => void;
    reportsClient.getTimeReport.mockReturnValueOnce(new Promise((resolve) => {
      resolveReplacement = resolve;
    }));
    const revisited = mountReports(options, queryClient);
    await flushPromises();
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(3);
    const oldResponse = createReportResponse(reportRowsByProject.get(projectOrionId) ?? []);
    const newResponse = createReportResponse(oldResponse.items.map((row) => ({
      ...row,
      project: { id: projectOrionId, name: 'Project Orion (2)' },
    })));
    if (completionOrder === 'before') {
      resolveOld(oldResponse);
      await flushPromises();
      expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
      expect(queryClient.getQueryState(key)?.fetchStatus).toBe('fetching');
    }
    resolveReplacement(newResponse);
    await flushPromises();
    const replacementData = queryClient.getQueryData(key);
    const replacedAt = queryClient.getQueryState(key)?.dataUpdatedAt;
    expect(revisited.reports.summary.value.topProjectName).toBe('Project Orion (2)');
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(false);
    if (completionOrder === 'after') {
      vi.setSystemTime(Date.now() + 1);
      resolveOld(oldResponse);
      await flushPromises();
    }
    expect(queryClient.getQueryData(key)).toEqual(replacementData);
    expect(queryClient.getQueryState(key)?.dataUpdatedAt).toBe(replacedAt);
    expect(revisited.reports.summary.value.topProjectName).toBe('Project Orion (2)');
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(3);
    revisited.wrapper.unmount();
    queryClient.clear();
  });

  it('loads finest-granularity leaf rows once for every grouping', async () => {
    const enabled = ref(true);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    const { reports } = mountReports({
      enabled,
      membersClient,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
    });

    await flushPromises();

    // One unscoped request covers every project when nothing is selected.
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);
    expect(
      reportsClient.getTimeReport.mock.calls[0]?.[0]?.projectIds,
    ).toBeUndefined();
    expect(membersClient.listMembers).toHaveBeenCalledTimes(1);
    expect(reports.memberOptions.value).toEqual([
      { label: 'Alex Admin', value: alexId },
      { label: 'Nina PM', value: ninaId },
      { label: 'Zoe Analyst', value: zoeId },
    ]);
    // Rows are project-member-task leaves; the table folds them into the
    // configured grouping tree, so every path presents from this one fetch.
    expect(reports.grouping.value).toEqual(['project']);
    expect(reports.rows.value).toEqual([
      expect.objectContaining({
        memberIds: [ninaId],
        memberName: 'Nina PM',
        projectName: 'Billing API',
        totalSeconds: 1800,
      }),
      expect.objectContaining({
        memberIds: [alexId],
        memberName: 'Alex Admin',
        projectName: 'Project Orion',
        totalSeconds: 7200,
      }),
      expect.objectContaining({
        memberIds: [ninaId],
        memberName: 'Nina PM',
        projectName: 'Project Orion',
        totalSeconds: 3600,
      }),
    ]);
    expect(reports.summary.value.totalSeconds).toBe(12600);
    expect(reports.summary.value.entryCount).toBe(3);
  });

  it('shows the initial loading state while the first report fetch is pending', async () => {
    // Positive control for the isInitialLoading skeleton: the very first load
    // must report loading with no committed response yet. The existing
    // hasEverLoaded tests only guard against flashing on later refetches, so a
    // skeleton that never shows (e.g. hasEverLoaded seeded true) would
    // otherwise pass every test.
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    let resolveFirstFetch: ((value: TimeReportResponse) => void) | undefined;
    reportsClient.getTimeReport.mockImplementationOnce(
      () =>
        new Promise<TimeReportResponse>((resolve) => {
          resolveFirstFetch = resolve;
        }),
    );

    const { reports } = mountReports({
      enabled: ref(true),
      membersClient,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
    });

    await flushPromises();

    expect(reports.loading.value).toBe(true);
    expect(reports.initialLoaded.value).toBe(false);
    expect(reports.isInitialLoading.value).toBe(true);

    resolveFirstFetch!(
      createReportResponse([...reportRowsByProject.values()].flat()),
    );
    await flushPromises();

    expect(reports.loading.value).toBe(false);
    expect(reports.initialLoaded.value).toBe(true);
    expect(reports.isInitialLoading.value).toBe(false);
    expect(reports.rows.value).toHaveLength(3);
  });

  it('reuses fresh rows after a remount and refreshes stale rows without replacing them', async () => {
    const enabled = ref(true);
    const queryClient = createTestQueryClient();
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    let reports!: ReturnType<typeof useReportsData>;

    function mountReports() {
      return mountWithQuery(
        defineComponent({
          setup() {
            reports = useReportsData({
              enabled,
              membersClient,
              organizationsClient: createOrganizationsClientMocks(),
              projectsClient: { listProjects },
              reportsClient,
              scope: createScope(),
            });
            return () => null;
          },
        }),
        queryClient,
      );
    }

    const first = mountReports();
    await flushPromises();
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);
    first.unmount();

    await vi.advanceTimersByTimeAsync(29_000);
    const freshReturn = mountReports();
    await flushPromises();
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);
    expect(reports.rows.value).toHaveLength(3);
    expect(membersClient.listMembers).toHaveBeenCalledTimes(1);
    freshReturn.unmount();

    await vi.advanceTimersByTimeAsync(1_001);
    const staleReturn = mountReports();
    await flushPromises();
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(2);
    expect(reports.rows.value).toHaveLength(3);
    staleReturn.unmount();

    await vi.advanceTimersByTimeAsync(5 * 60_000 + 1);
    expect(
      queryClient.getQueriesData({
        queryKey: reportsKeys.all(createScope().value),
      }),
    ).toEqual([]);
    const expiredReturn = mountReports();
    expect(reports.hasRetainedRows.value).toBe(false);
    await flushPromises();
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(3);
    expect(reports.rows.value).toHaveLength(3);
    expiredReturn.unmount();
  });

  it('loads every report page in one request per refresh without truncating totals', async () => {
    const allRows = [
      ...(reportRowsByProject.get(projectOrionId) ?? []),
      ...(reportRowsByProject.get(projectBillingId) ?? []),
    ];
    const reportsClient = {
      exportReportPdf: vi.fn(),
      getTimeReport: vi.fn(
        async (query: { page?: number; projectIds?: string[] }) => {
          const page = query?.page ?? 1;
          const response = createReportResponse(allRows.slice(page - 1, page));
          response.meta = {
            limit: 100,
            page,
            total: allRows.length,
            totalPages: allRows.length,
          };
          return response;
        },
      ),
    };
    let reports!: ReturnType<typeof useReportsData>;
    const wrapper = mountWithQuery(
      defineComponent({
        setup() {
          reports = useReportsData({
            enabled: ref(true),
            membersClient: createMembersClientMocks(),
            organizationsClient: createOrganizationsClientMocks(),
            projectsClient: {
              listProjects: vi.fn().mockResolvedValue(projects),
            },
            reportsClient,
            scope: createScope(),
          });
          return () => null;
        },
      }),
    );
    await flushPromises();
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(3);
    expect(
      reportsClient.getTimeReport.mock.calls.map(([query]) => query?.page),
    ).toEqual([1, 2, 3]);
    expect(
      reportsClient.getTimeReport.mock.calls.every(
        ([query]) => query?.projectIds === undefined,
      ),
    ).toBe(true);
    expect(reports.rows.value).toHaveLength(3);
    expect(reports.summary.value.totalSeconds).toBe(12600);
    expect(reports.summary.value.entryCount).toBe(3);

    reportsClient.getTimeReport.mockClear();
    await reports.refresh();
    await flushPromises();
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(3);
    expect(reports.rows.value).toHaveLength(3);
    expect(reports.summary.value.totalSeconds).toBe(12600);
    wrapper.unmount();
  });

  it('refreshes report inputs once after dependencies settle and keeps the fetch unscoped', async () => {
    const enabled = ref(true);
    const listProjects = vi
      .fn()
      .mockResolvedValueOnce(projects)
      .mockResolvedValueOnce([projects[0]]);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    const { reports } = mountReports({
      enabled,
      membersClient,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
    });

    await flushPromises();
    reportsClient.getTimeReport.mockClear();

    await reports.refresh();
    await flushPromises();

    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);
    expect(
      reportsClient.getTimeReport.mock.calls[0]?.[0]?.projectIds,
    ).toBeUndefined();
    expect(reports.rows.value).toHaveLength(3);
  });

  it('revalidates a fresh cached target after explicit refresh changes project scope', async () => {
    const scope = createScope();
    const listProjects = vi.fn().mockResolvedValue([projects[0]]);
    const reportsClient = createReportsClientMocks();
    const { reports, wrapper, queryClient } = mountReports({
      enabled: ref(true),
      scope,
      reportsClient,
      membersClient: createMembersClientMocks(),
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
    });
    await flushPromises();
    queryClient.setQueryData(adminProjectsKeys.list(scope.value), projects);
    await flushPromises();
    reportsClient.getTimeReport.mockClear();
    await reports.refresh();
    await flushPromises();
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);
    expect(
      reportsClient.getTimeReport.mock.calls[0]?.[0]?.projectIds,
    ).toBeUndefined();
    wrapper.unmount();
  });

  it.each([false, true])(
    'rejects late rows after visibility narrows, same tick: %s',
    async (sameTick) => {
      const scope = createScope();
      const listProjects = vi.fn().mockResolvedValue(projects);
      const reportsClient = createReportsClientMocks();
      const { reports, wrapper, queryClient } = mountReports({
        enabled: ref(true),
        scope,
        reportsClient,
        membersClient: createMembersClientMocks(),
        organizationsClient: createOrganizationsClientMocks(),
        projectsClient: { listProjects },
      });
      await flushPromises();
      let resolveOld!: (value: TimeReportResponse) => void;
      reportsClient.getTimeReport
        .mockImplementationOnce(
          () =>
            new Promise<TimeReportResponse>((resolve) => {
              resolveOld = resolve;
            }),
        )
        .mockImplementationOnce(
          () => new Promise<TimeReportResponse>(() => undefined),
        )
        .mockResolvedValueOnce(
          createReportResponse(reportRowsByProject.get(projectBillingId) ?? []),
        );
      const refresh = queryClient.refetchQueries({
        queryKey: reportsKeys.all(scope.value),
      });
      await flushPromises();
      queryClient.setQueryData(adminProjectsKeys.list(scope.value), [
        projects[1],
      ]);
      if (!sameTick) await flushPromises();
      resolveOld(
        createReportResponse(reportRowsByProject.get(projectOrionId) ?? []),
      );
      await refresh;
      await flushPromises();
      expect(reports.rows.value).toEqual([]);
      expect(reports.hasRetainedRows.value).toBe(false);
      wrapper.unmount();
    },
  );

  it('does not let an older workspace response replace the active report scope', async () => {
    const enabled = ref(true);
    const scope = shallowRef({
      role: 'admin',
      userId: 'user-1',
      workspaceId: 'workspace-1',
    });
    const visibleProjects = [projects[0]];
    const listProjects = vi.fn().mockResolvedValue(visibleProjects);
    const membersClient = createMembersClientMocks();
    let resolveOlder: ((value: TimeReportResponse) => void) | undefined;
    const reportsClient = {
      exportReportPdf: vi.fn(),
      getTimeReport: vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise<TimeReportResponse>((resolve) => {
              resolveOlder = resolve;
            }),
        )
        .mockResolvedValueOnce(
          createReportResponse([
            createLeafReportRow({
              billableSeconds: 42,
              displayName: 'Current workspace',
              email: 'current@example.com',
              entryCount: 1,
              project: { id: projectOrionId, name: 'Project Orion' },
              totalSeconds: 42,
              userId: alexId,
            }),
          ]),
        ),
    };
    const { reports } = mountReports({
      enabled,
      membersClient,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope,
    });

    await flushPromises();
    scope.value = {
      role: 'admin',
      userId: 'user-2',
      workspaceId: 'workspace-2',
    };
    await flushPromises();
    resolveOlder!(
      createReportResponse([
        createLeafReportRow({
          billableSeconds: 1,
          displayName: 'Older workspace',
          email: 'older@example.com',
          entryCount: 1,
          project: { id: projectOrionId, name: 'Project Orion' },
          totalSeconds: 1,
          userId: alexId,
        }),
      ]),
    );
    await flushPromises();

    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(2);
    expect(reports.rows.value).toEqual([
      expect.objectContaining({ totalSeconds: 42 }),
    ]);
  });

  it('retains loaded report rows when a background refresh fails', async () => {
    const enabled = ref(true);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    const { reports } = mountReports({
      enabled,
      membersClient,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
    });

    await flushPromises();
    reportsClient.getTimeReport.mockRejectedValueOnce(
      new Error('Temporary outage'),
    );

    await reports.refresh();
    await flushPromises();

    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(2);
    expect(reports.hasRetainedRows.value).toBe(true);
    expect(reports.rows.value).toHaveLength(3);
    expect(reports.loadError.value).toBe('Temporary outage');
    expect(reports.isInitialLoading.value).toBe(false);

    let resolveRetry: (() => void) | undefined;
    reportsClient.getTimeReport.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRetry = () => resolve(createReportResponse([]));
        }),
    );
    const retry = reports.refresh();
    await flushPromises();
    expect(reports.loading.value).toBe(true);
    expect(reports.isInitialLoading.value).toBe(false);
    expect(reports.rows.value).toHaveLength(3);
    resolveRetry!();
    await retry;
  });

  it('keeps populated reports mounted while project metadata retry is in flight', async () => {
    const enabled = ref(true);
    const listProjects = vi
      .fn()
      .mockResolvedValueOnce(projects)
      .mockRejectedValueOnce(new Error('Projects unavailable'));
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    let resolveRetry: ((value: ProjectListResponse) => void) | undefined;
    const { reports } = mountReports({
      enabled,
      membersClient,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
    });

    await flushPromises();
    await reports.refresh();
    await flushPromises();

    expect(reports.loadError.value).toBe('Projects unavailable');
    expect(reports.rows.value).toHaveLength(3);
    expect(reports.isInitialLoading.value).toBe(false);

    listProjects.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRetry = resolve;
        }),
    );
    const retry = reports.refresh();
    await flushPromises();

    expect(reports.loading.value).toBe(true);
    expect(reports.isInitialLoading.value).toBe(false);
    expect(reports.rows.value).toHaveLength(3);

    resolveRetry!(projects);
    await retry;
  });

  it('sends one unscoped report request for a PM workspace with project-derived options', async () => {
    const enabled = ref(true);
    const scopedProjects: ProjectListResponse = [
      createProject(projectOrionId, 'Public Roadmap', [
        {
          avatarUrl: null,
          displayName: 'Alex Admin',
          email: 'alex@example.com',
          role: 'admin',
          userId: alexId,
        },
      ]),
      createProject(
        projectBillingId,
        'Private Assigned',
        [
          {
            avatarUrl: null,
            displayName: 'Nina PM',
            email: 'nina@example.com',
            role: 'pm',
            userId: ninaId,
          },
        ],
        { visibility: 'private' },
      ),
    ];
    const listProjects = vi.fn().mockResolvedValue(scopedProjects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    const { reports } = mountReports({
      enabled,
      membersClient,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope('pm'),
    });

    await flushPromises();

    expect(membersClient.listMembers).not.toHaveBeenCalled();
    expect(reports.projectOptions.value).toEqual([
      { label: 'Private Assigned', value: projectBillingId },
      { label: 'Public Roadmap', value: projectOrionId },
    ]);
    expect(reports.memberOptions.value).toEqual([
      { label: 'Alex Admin', value: alexId },
      { label: 'Nina PM', value: ninaId },
    ]);
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);
    expect(
      reportsClient.getTimeReport.mock.calls[0]?.[0]?.projectIds,
    ).toBeUndefined();
    expect(reports.rows.value).toHaveLength(3);
  });

  it('passes the selected project ids through to the request without client-side scope filtering', async () => {
    const scopedProjects: ProjectListResponse = [
      ...projects,
      createProject(projectInactiveId, 'Archived engagement', [], {
        isActive: false,
      }),
    ];

    async function requestedProjectIds(selection: string[] | null) {
      const enabled = ref(true);
      const listProjects = vi.fn().mockResolvedValue(scopedProjects);
      const reportsClient = createReportsClientMocks();
      let reports!: ReturnType<typeof useReportsData>;

      mountWithQuery(
        defineComponent({
          setup() {
            reports = useReportsData({
              enabled,
              membersClient: createMembersClientMocks(),
              organizationsClient: createOrganizationsClientMocks(),
              projectsClient: { listProjects },
              reportsClient,
              scope: createScope('pm'),
              selectedProjectIds: () => selection,
            });
            return () => null;
          },
        }),
      );

      await flushPromises();
      expect(reports.loadError.value).toBeNull();

      return reportsClient.getTimeReport.mock.calls.map(
        ([query]) => query?.projectIds,
      );
    }

    // A selection is sent verbatim, including ids outside the PM scope: the
    // backend's workspace and PM conditions silently narrow the rows.
    await expect(
      requestedProjectIds([projectInactiveId, projectOrionId]),
    ).resolves.toEqual([[projectInactiveId, projectOrionId]]);
    // No request may fan out per project anymore.
  });

  it('applies a changed project selection into the fetch scope', async () => {
    const selection = ref<string[] | null>(null);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    const { reports } = mountReports({
      enabled: ref(true),
      membersClient,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
      selectedProjectIds: () => selection.value,
    });

    await flushPromises();
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);
    expect(
      reportsClient.getTimeReport.mock.calls[0]?.[0]?.projectIds,
    ).toBeUndefined();
    reportsClient.getTimeReport.mockClear();

    selection.value = [projectOrionId];
    await flushPromises();

    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);
    expect(reportsClient.getTimeReport.mock.calls[0]?.[0]?.projectIds).toEqual([
      projectOrionId,
    ]);
    expect(reports.rows.value).toEqual([
      expect.objectContaining({
        memberIds: [alexId],
        projectName: 'Project Orion',
        totalSeconds: 7200,
      }),
      expect.objectContaining({
        memberIds: [ninaId],
        projectName: 'Project Orion',
        totalSeconds: 3600,
      }),
    ]);
  });

  it('exposes organization options for the report filter', async () => {
    const enabled = ref(true);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const organizationsClient = createOrganizationsClientMocks(organizations);
    const reportsClient = createReportsClientMocks();
    const { reports } = mountReports({
      enabled,
      membersClient: createMembersClientMocks(),
      organizationsClient,
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
    });

    await flushPromises();

    expect(organizationsClient.listOrganizations).toHaveBeenCalledTimes(1);
    expect(organizationsClient.listOrganizations).toHaveBeenCalledWith({
      includeArchived: true,
    });
    expect(reports.organizationOptions.value).toEqual([
      { label: 'Orion Group', value: organizationOrionId },
    ]);
  });

  it('exposes membersLoaded and gates admin readiness on the member query', async () => {
    const enabled = ref(true);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const { reports } = mountReports({
      enabled,
      membersClient: createMembersClientMocks(),
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient: createReportsClientMocks(),
      scope: createScope(),
    });

    // The member list has not resolved yet, so preset member checks cannot
    // run: availability is pending rather than an empty loaded list.
    expect(reports.membersLoaded.value).toBe(false);
    await flushPromises();

    expect(reports.membersLoaded.value).toBe(true);
  });

  it('gates PM membersLoaded on the projects wave because member options derive from projects', async () => {
    const enabled = ref(true);
    let resolveProjects!: (projects: ProjectListResponse) => void;
    const pendingProjects = vi.fn().mockReturnValue(
      new Promise<ProjectListResponse>((resolve) => {
        resolveProjects = resolve;
      }),
    );
    const { reports } = mountReports({
      enabled,
      membersClient: createMembersClientMocks(),
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects: pendingProjects },
      reportsClient: createReportsClientMocks(),
      scope: createScope('pm'),
    });

    // PM members come from the visible projects, so readiness must not flip
    // while the project wave is still pending.
    expect(reports.projectsLoaded.value).toBe(false);
    expect(reports.membersLoaded.value).toBe(false);

    resolveProjects(projects);
    await flushPromises();

    expect(reports.projectsLoaded.value).toBe(true);
    expect(reports.membersLoaded.value).toBe(true);
  });

  it('skips the admin-only organization fetch for a PM scope and derives options from visible projects', async () => {
    const enabled = ref(true);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const organizationsClient = createOrganizationsClientMocks(organizations);
    const reportsClient = createReportsClientMocks();
    const { reports } = mountReports({
      enabled,
      membersClient: createMembersClientMocks(),
      organizationsClient,
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope('pm'),
    });

    await flushPromises();

    expect(organizationsClient.listOrganizations).not.toHaveBeenCalled();
    // PM organization options derive from the visible projects: Orion carries
    // the organization, Billing does not, so only Orion Group is offered.
    expect(reports.organizationOptions.value).toEqual([
      { label: 'Orion Group', value: organizationOrionId },
    ]);
    expect(reports.loadError.value).toBeNull();
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);
    expect(reports.rows.value).toHaveLength(3);
  });

  it('narrows project options to the selected organizations', async () => {
    const selection = ref<string[] | null>(null);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    const { reports } = mountReports({
      enabled: ref(true),
      membersClient,
      organizationsClient: createOrganizationsClientMocks(organizations),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
      selectedOrganizationIds: () => selection.value,
    });

    await flushPromises();
    expect(reports.loadError.value).toBeNull();
    expect(reports.projectOptions.value).toEqual([
      { label: 'Billing API', value: projectBillingId },
      { label: 'Project Orion', value: projectOrionId },
    ]);

    selection.value = [organizationOrionId];
    await flushPromises();

    // Billing has no organization, so it cannot co-exist with an organization
    // filter and leaves the dropdown; label lookups keep every project.
    expect(reports.projectOptions.value).toEqual([
      { label: 'Project Orion', value: projectOrionId },
    ]);
    expect(reports.allProjectOptions.value).toEqual([
      { label: 'Billing API', value: projectBillingId },
      { label: 'Project Orion', value: projectOrionId },
    ]);
    expect(reports.projectOrganizationById.value.get(projectOrionId)).toBe(
      organizationOrionId,
    );
    expect(
      reports.projectOrganizationById.value.get(projectBillingId),
    ).toBeNull();

    // An organization without visible projects empties the dropdown instead
    // of keeping unreachable options, and clearing restores the full list.
    selection.value = ['22222222-2222-4222-8222-222222222223'];
    await flushPromises();
    expect(reports.projectOptions.value).toEqual([]);

    selection.value = null;
    await flushPromises();
    expect(reports.projectOptions.value).toEqual([
      { label: 'Billing API', value: projectBillingId },
      { label: 'Project Orion', value: projectOrionId },
    ]);
  });

  it('sends the narrowed organization-project fetch scope with reconciled labels', async () => {
    const selection = ref<string[] | null>([organizationOrionId]);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    const { reports } = mountReports({
      enabled: ref(true),
      membersClient,
      organizationsClient: createOrganizationsClientMocks(organizations),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
      selectedOrganizationIds: () => selection.value,
      selectedProjectIds: () => [projectBillingId],
    });

    await flushPromises();

    // A project selection outside the selected organizations is a view-level
    // concern; the composable keeps sending it verbatim while its options and
    // row labels stay organization-aware.
    expect(
      reportsClient.getTimeReport.mock.calls[0]?.[0]?.organizationIds,
    ).toEqual([organizationOrionId]);
    expect(reportsClient.getTimeReport.mock.calls[0]?.[0]?.projectIds).toEqual([
      projectBillingId,
    ]);
    expect(reports.allProjectOptions.value).toEqual([
      { label: 'Billing API', value: projectBillingId },
      { label: 'Project Orion', value: projectOrionId },
    ]);
    expect(reports.projectOptions.value).toEqual([
      { label: 'Project Orion', value: projectOrionId },
    ]);
    expect(reports.loadError.value).toBeNull();
  });

  it('applies a changed organization selection into the fetch scope', async () => {
    const selection = ref<string[] | null>(null);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    const { reports } = mountReports({
      enabled: ref(true),
      membersClient,
      organizationsClient: createOrganizationsClientMocks(organizations),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
      selectedOrganizationIds: () => selection.value,
    });

    await flushPromises();
    expect(reports.loadError.value).toBeNull();
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);
    expect(
      reportsClient.getTimeReport.mock.calls[0]?.[0]?.organizationIds,
    ).toBeUndefined();
    reportsClient.getTimeReport.mockClear();

    // The selection is sent verbatim: the backend's workspace conditions
    // silently narrow rows to organizations the viewer can actually see.
    selection.value = [organizationOrionId];
    await flushPromises();

    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);
    expect(
      reportsClient.getTimeReport.mock.calls[0]?.[0]?.organizationIds,
    ).toEqual([organizationOrionId]);
  });

  it('refetches rows when the date range changes', async () => {
    const enabled = ref(true);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    const { reports } = mountReports({
      enabled,
      membersClient,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
    });

    await flushPromises();
    reportsClient.getTimeReport.mockClear();

    reports.dateRange.value = [
      new Date('2026-05-01T12:00:00.000Z'),
      new Date('2026-05-02T12:00:00.000Z'),
    ];

    await flushPromises();

    expect(reportsClient.getTimeReport).toHaveBeenCalledWith(
      expect.objectContaining({
        dateFrom: new Date(2026, 4, 1).toISOString(),
        dateTo: new Date(2026, 4, 3).toISOString(),
      }),
    );
  });

  it('keeps same-scope rows mounted while a changed date range is pending', async () => {
    const enabled = ref(true);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    let resolveChangedRange: ((value: TimeReportResponse) => void) | undefined;
    const { reports } = mountReports({
      enabled,
      membersClient,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
    });

    await flushPromises();
    reportsClient.getTimeReport.mockClear();
    reportsClient.getTimeReport.mockImplementationOnce(
      () =>
        new Promise<TimeReportResponse>((resolve) => {
          resolveChangedRange = resolve;
        }),
    );

    reports.dateRange.value = [
      new Date('2026-05-01T12:00:00.000Z'),
      new Date('2026-05-02T12:00:00.000Z'),
    ];
    expect(reports.isDateRangeChangePending.value).toBe(true);
    await flushPromises();

    expect(reports.isInitialLoading.value).toBe(false);
    expect(reports.isShowingPreviousRows.value).toBe(true);
    expect(reports.loading.value).toBe(true);
    expect(reports.rows.value).toHaveLength(3);
    expect(reports.summary.value.totalSeconds).toBe(12600);

    resolveChangedRange!(
      createReportResponse([
        createLeafReportRow({
          billableSeconds: 17,
          displayName: 'Alex Admin',
          email: 'alex@example.com',
          entryCount: 1,
          project: { id: projectOrionId, name: 'Project Orion' },
          totalSeconds: 17,
          userId: alexId,
        }),
      ]),
    );
    await flushPromises();

    expect(reports.isShowingPreviousRows.value).toBe(false);
    expect(reports.isDateRangeChangePending.value).toBe(false);
    expect(reports.loading.value).toBe(false);
    expect(reports.rows.value).toHaveLength(1);
    expect(reports.summary.value.totalSeconds).toBe(17);
  });

  it('retains same-scope rows and marks them stale when a changed date range fails', async () => {
    const enabled = ref(true);
    const reportsClient = createReportsClientMocks();
    const { reports } = mountReports({
      enabled,
      membersClient: createMembersClientMocks(),
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects: vi.fn().mockResolvedValue(projects) },
      reportsClient,
      scope: createScope(),
    });

    await flushPromises();
    reportsClient.getTimeReport.mockRejectedValueOnce(
      new Error('Range unavailable'),
    );
    reports.dateRange.value = [
      new Date('2026-05-01T12:00:00.000Z'),
      new Date('2026-05-02T12:00:00.000Z'),
    ];
    await flushPromises();

    expect(reports.rows.value).toHaveLength(3);
    expect(reports.summary.value.totalSeconds).toBe(12600);
    expect(reports.hasRetainedRows.value).toBe(true);
    expect(reports.isShowingPreviousRows.value).toBe(true);
    expect(reports.loadError.value).toBe('Range unavailable');

    let resolveThirdRange: ((value: TimeReportResponse) => void) | undefined;
    reportsClient.getTimeReport
      .mockImplementationOnce(
        () =>
          new Promise<TimeReportResponse>((resolve) => {
            resolveThirdRange = resolve;
          }),
      )
      .mockResolvedValueOnce(createReportResponse([]));
    reports.dateRange.value = [
      new Date('2026-05-03T12:00:00.000Z'),
      new Date('2026-05-04T12:00:00.000Z'),
    ];

    expect(reports.isDateRangeChangePending.value).toBe(true);
    await flushPromises();

    expect(reports.loadError.value).toBeNull();
    expect(reports.loading.value).toBe(true);
    expect(reports.isShowingPreviousRows.value).toBe(true);
    expect(reports.rows.value).toHaveLength(3);

    resolveThirdRange!(createReportResponse([]));
    await flushPromises();
  });

  it('does not retain report rows across a workspace scope change', async () => {
    const enabled = ref(true);
    const scope = shallowRef({
      role: 'admin',
      userId: 'user-1',
      workspaceId: 'workspace-1',
    });
    const listProjects = vi.fn().mockResolvedValue([projects[0]]);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    let resolveNewScope: ((value: TimeReportResponse) => void) | undefined;
    const { reports } = mountReports({
      enabled,
      membersClient,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope,
    });

    await flushPromises();
    expect(reports.rows.value).toHaveLength(3);
    reportsClient.getTimeReport.mockImplementationOnce(
      () =>
        new Promise<TimeReportResponse>((resolve) => {
          resolveNewScope = resolve;
        }),
    );

    scope.value = {
      role: 'admin',
      userId: 'user-2',
      workspaceId: 'workspace-2',
    };
    await flushPromises();

    expect(reports.hasRetainedRows.value).toBe(false);
    expect(reports.isShowingPreviousRows.value).toBe(false);
    expect(reports.rows.value).toEqual([]);
    expect(reports.isInitialLoading.value).toBe(false);

    resolveNewScope!(createReportResponse([]));
    await flushPromises();
  });

  it('keeps initial loading off while rapid project selections refetch a changed scope', async () => {
    const selection = ref<string[] | null>(null);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    const { reports, wrapper } = mountReports({
      enabled: ref(true),
      membersClient,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
      selectedProjectIds: () => selection.value,
    });

    await flushPromises();
    expect(reports.rows.value).toHaveLength(3);
    expect(reports.isInitialLoading.value).toBe(false);
    reportsClient.getTimeReport.mockClear();

    let resolveFirstPick: ((value: TimeReportResponse) => void) | undefined;
    reportsClient.getTimeReport.mockImplementationOnce(
      () =>
        new Promise<TimeReportResponse>((resolve) => {
          resolveFirstPick = resolve;
        }),
    );

    selection.value = [projectOrionId];
    await flushPromises();

    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);
    expect(reports.hasRetainedRows.value).toBe(false);
    expect(reports.isInitialLoading.value).toBe(false);
    expect(reports.rows.value).toEqual([]);

    let resolveSecondPick: ((value: TimeReportResponse) => void) | undefined;
    reportsClient.getTimeReport.mockImplementationOnce(
      () =>
        new Promise<TimeReportResponse>((resolve) => {
          resolveSecondPick = resolve;
        }),
    );

    selection.value = [projectBillingId];
    await flushPromises();

    // The first pick's fetch is still pending: the full-page skeleton must
    // not come back, and the table shows nothing from unloaded scopes.
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(2);
    expect(reports.loading.value).toBe(true);
    expect(reports.isInitialLoading.value).toBe(false);
    expect(reports.hasRetainedRows.value).toBe(false);
    expect(reports.rows.value).toEqual([]);
    expect(reports.isEmpty.value).toBe(false);

    resolveSecondPick!(
      createReportResponse(reportRowsByProject.get(projectBillingId) ?? []),
    );
    await flushPromises();

    expect(reports.loading.value).toBe(false);
    expect(reports.rows.value).toEqual([
      expect.objectContaining({ projectName: 'Billing API' }),
    ]);

    resolveFirstPick!(
      createReportResponse(reportRowsByProject.get(projectOrionId) ?? []),
    );
    await flushPromises();

    // The late first-pick response belongs to its own scope and cannot
    // replace the committed second-pick rows.
    expect(reports.rows.value).toEqual([
      expect.objectContaining({ projectName: 'Billing API' }),
    ]);
    wrapper.unmount();
  });

  it('invalidates retained rows when a selected project leaves the visible workspace list', async () => {
    const scope = createScope();
    const selection = ref<string[] | null>([projectOrionId]);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    const { reports, wrapper, queryClient } = mountReports({
      enabled: ref(true),
      membersClient,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope,
      selectedProjectIds: () => selection.value,
    });

    await flushPromises();
    expect(reports.rows.value).toEqual([
      expect.objectContaining({ projectName: 'Project Orion' }),
      expect.objectContaining({ projectName: 'Project Orion' }),
    ]);
    expect(reports.hasRetainedRows.value).toBe(true);
    reportsClient.getTimeReport.mockClear();

    let resolveNarrowedFetch:
      | ((value: TimeReportResponse) => void)
      | undefined;
    reportsClient.getTimeReport.mockImplementationOnce(
      () =>
        new Promise<TimeReportResponse>((resolve) => {
          resolveNarrowedFetch = resolve;
        }),
    );

    queryClient.setQueryData(adminProjectsKeys.list(scope.value), [
      projects[1],
    ]);
    await flushPromises();

    // The selection alone no longer matches the visible set: the visibility
    // key changes, retained rows drop, and the narrowed scope refetches.
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);
    expect(reports.hasRetainedRows.value).toBe(false);
    expect(reports.isInitialLoading.value).toBe(false);
    expect(reports.loading.value).toBe(true);
    expect(reports.rows.value).toEqual([]);
    expect(reports.isEmpty.value).toBe(false);
    expect(
      reportsClient.getTimeReport.mock.calls[0]?.[0]?.projectIds,
    ).toEqual([projectOrionId]);

    resolveNarrowedFetch!(createReportResponse([]));
    await flushPromises();

    expect(reports.loading.value).toBe(false);
    expect(reports.loadError.value).toBeNull();
    expect(reports.rows.value).toEqual([]);
    expect(reports.isEmpty.value).toBe(true);
    wrapper.unmount();
  });

  it('keeps loaded leaf rows without refetching when grouping changes', async () => {
    const enabled = ref(true);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    const { reports } = mountReports({
      enabled,
      membersClient,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
    });

    await flushPromises();
    const projectTotal = reports.summary.value.totalSeconds;
    reportsClient.getTimeReport.mockClear();

    reports.grouping.value = ['member', 'project'];
    await flushPromises();

    // Every grouping path is presented from the same leaf rows, so changing it
    // must not refetch identical data.
    expect(reportsClient.getTimeReport).not.toHaveBeenCalled();
    expect(reports.rows.value).toHaveLength(3);
    // Regrouping must not move the totals.
    expect(reports.summary.value.totalSeconds).toBe(projectTotal);
  });

  it('renders the on-screen document to a PDF through the reports API', async () => {
    const enabled = ref(true);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    const pdfBlob = new Blob(['%PDF-'], { type: 'application/pdf' });
    reportsClient.exportReportPdf.mockResolvedValue(pdfBlob);
    const { reports } = mountReports({
      enabled,
      membersClient,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
    });

    await flushPromises();

    const document = createReportDocument();
    const result = await reports.exportReportPdf(document);

    expect(result).toBe(pdfBlob);
    expect(reportsClient.exportReportPdf).toHaveBeenCalledWith(document);
  });

  it('does not refetch table data for an invalid setup date range', async () => {
    const enabled = ref(true);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    const { reports } = mountReports({
      enabled,
      membersClient,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
    });

    await flushPromises();
    reportsClient.getTimeReport.mockClear();

    reports.dateRange.value = [
      new Date('2026-05-03T12:00:00.000Z'),
      new Date('2026-05-02T12:00:00.000Z'),
    ];

    await flushPromises();

    expect(reportsClient.getTimeReport).not.toHaveBeenCalled();
  });

  it('keeps admin reports in request-error state when workspace member options fail', async () => {
    const enabled = ref(true);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = {
      listMembers: vi.fn().mockRejectedValue(new Error('Members unavailable')),
    };
    const reportsClient = createReportsClientMocks();
    const onError = vi.fn();
    const { reports } = mountReports({
      enabled,
      membersClient,
      onError,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
    });

    await flushPromises();

    expect(reports.loadError.value).toBe('Members unavailable');
    expect(reports.isEmpty.value).toBe(false);
    expect(onError).toHaveBeenCalledWith(
      'Members unavailable',
      expect.any(Error),
      'load-reports',
    );
  });

  it('keeps request errors distinct from empty report results', async () => {
    const enabled = ref(true);
    const listProjects = vi.fn().mockResolvedValue(projects.slice(0, 1));
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    reportsClient.getTimeReport.mockRejectedValue(new Error('No scope'));
    const onError = vi.fn();
    const { reports } = mountReports({
      enabled,
      membersClient,
      onError,
      organizationsClient: createOrganizationsClientMocks(),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
    });

    await flushPromises();

    expect(reports.loadError.value).toBe('No scope');
    expect(reports.isEmpty.value).toBe(false);
    expect(onError).toHaveBeenCalledWith(
      'No scope',
      expect.any(Error),
      'load-reports',
    );
  });

  it('treats organization fetch failures as non-fatal while rows still load', async () => {
    const enabled = ref(true);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const organizationsClient = {
      listOrganizations: vi
        .fn()
        .mockRejectedValue(new Error('Organizations unavailable')),
    };
    const reportsClient = createReportsClientMocks();
    const onError = vi.fn();
    const { reports } = mountReports({
      enabled,
      membersClient: createMembersClientMocks(),
      onError,
      organizationsClient,
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
    });

    await flushPromises();

    expect(reports.rows.value).toHaveLength(3);
    expect(reports.loadError.value).toBeNull();
    expect(onError).toHaveBeenCalledWith(
      'Organizations unavailable',
      expect.any(Error),
      'load-reports',
    );
  });
});

describe('useReportsData org-scope retention and startup promotion', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-13T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function createScope(role: 'admin' | 'pm' = 'admin') {
    return shallowRef({
      role,
      userId: 'user-1',
      workspaceId: 'workspace-1',
    });
  }

  it('drops retained rows when only the organization scope changes', async () => {
    const selection = ref<string[] | null>(null);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    const { reports } = mountReports({
      enabled: ref(true),
      membersClient,
      organizationsClient: createOrganizationsClientMocks(organizations),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
      selectedOrganizationIds: () => selection.value,
    });

    await flushPromises();
    expect(reports.rows.value).toHaveLength(3);
    reportsClient.getTimeReport.mockClear();

    let resolveChangedScope: ((value: TimeReportResponse) => void) | undefined;
    reportsClient.getTimeReport.mockImplementationOnce(
      () =>
        new Promise<TimeReportResponse>((resolve) => {
          resolveChangedScope = resolve;
        }),
    );

    // Only the organization selection changes; the project scope is untouched,
    // so the visibility key must still split to reject the previous-org rows.
    selection.value = [organizationOrionId];
    await flushPromises();

    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);
    expect(
      reportsClient.getTimeReport.mock.calls[0]?.[0]?.organizationIds,
    ).toEqual([organizationOrionId]);
    expect(reports.rows.value).toHaveLength(0);
    expect(reports.isShowingPreviousRows.value).toBe(false);

    resolveChangedScope!(
      createReportResponse([
        createLeafReportRow({
          billableSeconds: 17,
          displayName: 'Alex Admin',
          email: 'alex@example.com',
          entryCount: 1,
          project: { id: projectOrionId, name: 'Project Orion' },
          totalSeconds: 17,
          userId: alexId,
        }),
      ]),
    );
    await flushPromises();

    expect(reports.rows.value).toHaveLength(1);
    expect(reports.summary.value.totalSeconds).toBe(17);
  });

  it('restores the authorized rows and summary when both report scopes clear together', async () => {
    const selection = ref<{ organizationIds: string[] | null; projectIds: string[] | null }>({
      organizationIds: null,
      projectIds: null,
    });
    const reportsClient = createReportsClientMocks();
    const { reports } = mountReports({
      enabled: ref(true),
      membersClient: createMembersClientMocks(),
      organizationsClient: createOrganizationsClientMocks(organizations),
      projectsClient: { listProjects: vi.fn().mockResolvedValue(projects) },
      reportsClient,
      scope: createScope(),
      selectedOrganizationIds: () => selection.value.organizationIds,
      selectedProjectIds: () => selection.value.projectIds,
    });
    await flushPromises();
    const fullSummary = reports.summary.value;
    selection.value = { organizationIds: [organizationOrionId], projectIds: [projectOrionId] };
    await flushPromises();
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(2);
    expect(reportsClient.getTimeReport.mock.calls[1]?.[0]).toMatchObject({
      organizationIds: [organizationOrionId],
      projectIds: [projectOrionId],
    });
    expect(reports.summary.value.totalSeconds).toBeLessThan(fullSummary.totalSeconds);

    // Expire the wider cached result so the reset has to fetch it again.
    vi.setSystemTime(new Date('2026-05-13T12:01:00.000Z'));
    selection.value = { organizationIds: null, projectIds: null };
    await flushPromises();
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(3);
    const query = reportsClient.getTimeReport.mock.calls[2]?.[0];
    expect(query?.organizationIds).toBeUndefined();
    expect(query?.projectIds).toBeUndefined();
    expect(reports.rows.value).toHaveLength(3);
    expect(reports.summary.value).toEqual(fullSummary);
  });

  it('promotes filter changes made during the startup loading window', async () => {
    const selection = ref<string[] | null>(null);
    const listProjects = vi.fn().mockResolvedValue(projects);
    const membersClient = createMembersClientMocks();
    const reportsClient = createReportsClientMocks();
    let resolveFirstFetch: ((value: TimeReportResponse) => void) | undefined;
    reportsClient.getTimeReport.mockImplementationOnce(
      () =>
        new Promise<TimeReportResponse>((resolve) => {
          resolveFirstFetch = resolve;
        }),
    );
    const { reports } = mountReports({
      enabled: ref(true),
      membersClient,
      organizationsClient: createOrganizationsClientMocks(organizations),
      projectsClient: { listProjects },
      reportsClient,
      scope: createScope(),
      selectedProjectIds: () => selection.value,
    });

    await flushPromises();
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);
    expect(reports.initialLoaded.value).toBe(false);

    // The selection lands while the startup guard is still closed, so the
    // refresh watcher drops it and nothing refetches yet.
    selection.value = [projectBillingId];
    await flushPromises();
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(1);

    resolveFirstFetch!(
      createReportResponse(
        [...reportRowsByProject.values()].flat(),
      ),
    );
    await flushPromises();

    // initialLoaded flips true: the watch re-fires and the latest selection —
    // not the setup-time null — is promoted into the fetch scope.
    expect(reports.initialLoaded.value).toBe(true);
    expect(reportsClient.getTimeReport).toHaveBeenCalledTimes(2);
    expect(
      reportsClient.getTimeReport.mock.calls[1]?.[0]?.projectIds,
    ).toEqual([projectBillingId]);
    await flushPromises();
    expect(reports.rows.value).toHaveLength(1);
    expect(reports.summary.value.totalSeconds).toBe(1800);
  });
});
