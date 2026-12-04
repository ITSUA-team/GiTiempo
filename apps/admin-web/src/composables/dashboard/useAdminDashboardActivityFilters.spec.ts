import { nextTick, ref } from 'vue';
import type {
  ProjectListResponse,
  ProjectResponse,
  WorkspaceMemberListResponse,
  WorkspaceMemberResponse,
} from '@gitiempo/shared';
import { describe, expect, it } from 'vitest';

import {
  ADMIN_DASHBOARD_ACTIVITY_DATE_RANGE_PRESETS,
  ADMIN_DASHBOARD_ACTIVITY_SORT_OPTIONS,
} from '@/constants/admin-dashboard';
import type {
  AdminDashboardActivityIdentity,
  AdminDashboardActivityRow,
  AdminDashboardActivityType,
} from '@/lib/admin-dashboard-view-model';
import {
  matchesDateRange,
  matchesProject,
  matchesSearch,
  matchesType,
  matchesUser,
  sortRows,
  useAdminDashboardActivityFilters,
} from './useAdminDashboardActivityFilters';

const DAY_MS = 24 * 60 * 60 * 1000;
const workspaceId = '33333333-3333-4333-8333-333333333333';
const testNow = new Date();
const testNowMs = testNow.getTime();
const startOfToday = new Date(
  testNow.getFullYear(),
  testNow.getMonth(),
  testNow.getDate(),
).getTime();
const startOfThisMonth = new Date(
  testNow.getFullYear(),
  testNow.getMonth(),
  1,
).getTime();

const typeLabels: Record<AdminDashboardActivityType, string> = {
  invite: 'Invite',
  member: 'Member',
  project: 'Project',
  time: 'Time',
};

interface ActivityRowFixtureInput {
  activity?: string;
  id: string;
  identity?: AdminDashboardActivityIdentity;
  timestamp: number;
  type: AdminDashboardActivityType;
}

function createActivityRow(input: ActivityRowFixtureInput): AdminDashboardActivityRow {
  return {
    activity: input.activity ?? `Activity ${input.id}`,
    id: input.id,
    ...input.identity,
    occurredAt: new Date(input.timestamp).toISOString(),
    timeLabel: 'just now',
    timestamp: input.timestamp,
    type: input.type,
    typeLabel: typeLabels[input.type],
  };
}

function createMember(
  id: string,
  userId: string,
  displayName: string | null,
  email: string,
): WorkspaceMemberResponse {
  return {
    avatarUrl: null,
    canViewInvoices: false,
    displayName,
    email,
    id,
    joinedAt: '2026-05-01T10:00:00.000Z',
    lastActiveAt: null,
    projectsAssignedCount: 1,
    role: 'member',
    userId,
    workspaceId,
  };
}

function createProject(id: string, name: string): ProjectResponse {
  return {
    accessScope: 'project',
    capabilities: { canManageTasks: true },
    color: null,
    createdAt: '2026-05-01T10:00:00.000Z',
    defaultBillableForTasks: true,
    description: null,
    id,
    isActive: true,
    members: [],
    name,
    referenceProvenance: null,
    source: 'manual',
    timeRoundingStepMinutes: null,
    totalSeconds: 0,
    trackingMode: 'managed',
    updatedAt: '2026-05-01T10:00:00.000Z',
    visibility: 'public',
    workspaceId,
  };
}

function createMembers(): WorkspaceMemberListResponse {
  return [
    createMember('member-1', 'user-1', 'Alex Admin', 'alex@example.com'),
    createMember('member-2', 'user-2', null, 'pat@example.com'),
    createMember('member-3', 'user-3', '  Nina Keller  ', 'nina@example.com'),
  ];
}

function createProjects(): ProjectListResponse {
  return [createProject('project-1', 'Project Orion'), createProject('project-2', 'Billing API')];
}

interface FiltersStateInput {
  activityRows?: AdminDashboardActivityRow[];
  members?: WorkspaceMemberListResponse;
  projects?: ProjectListResponse;
}

function createFiltersState(input: FiltersStateInput = {}) {
  const activityRows = ref<AdminDashboardActivityRow[]>(input.activityRows ?? []);
  const members = ref<WorkspaceMemberListResponse | undefined>(input.members);
  const projects = ref<ProjectListResponse>(input.projects ?? createProjects());

  return {
    activityRows,
    members,
    projects,
    state: useAdminDashboardActivityFilters({ activityRows, members, projects }),
  };
}

function rowIds(rows: AdminDashboardActivityRow[]): string[] {
  return rows.map((row) => row.id);
}

describe('matchesType', () => {
  const inviteRow = createActivityRow({ id: 'invite-1', timestamp: 1000, type: 'invite' });
  const memberRow = createActivityRow({ id: 'member-1', timestamp: 2000, type: 'member' });

  it('includes every row when no types are selected', () => {
    expect(matchesType(inviteRow, [])).toBe(true);
    expect(matchesType(memberRow, [])).toBe(true);
  });

  it('matches rows whose type is selected', () => {
    expect(matchesType(inviteRow, ['invite'])).toBe(true);
    expect(matchesType(inviteRow, ['invite', 'member'])).toBe(true);
  });

  it('excludes rows whose type is not selected', () => {
    expect(matchesType(inviteRow, ['member'])).toBe(false);
    expect(matchesType(memberRow, ['invite', 'project', 'time'])).toBe(false);
  });
});

describe('matchesDateRange', () => {
  const now = new Date(2026, 4, 13, 12, 0, 0);
  const startOfToday = new Date(2026, 4, 13).getTime();
  const startOfThisMonth = new Date(2026, 4, 1).getTime();

  function rowAt(timestamp: number): AdminDashboardActivityRow {
    return createActivityRow({ id: `row-${timestamp}`, timestamp, type: 'time' });
  }

  it('includes every row when any time is selected', () => {
    expect(matchesDateRange(rowAt(new Date(2026, 0, 1).getTime()), 'any', now)).toBe(true);
  });

  it('includes rows from today and excludes older rows', () => {
    expect(matchesDateRange(rowAt(new Date(2026, 4, 13, 9, 30).getTime()), 'today', now)).toBe(true);
    expect(matchesDateRange(rowAt(startOfToday), 'today', now)).toBe(true);
    expect(matchesDateRange(rowAt(startOfToday - DAY_MS), 'today', now)).toBe(false);
  });

  it('includes rows newer than seven days ago and excludes older rows', () => {
    const last7Boundary = now.getTime() - 7 * DAY_MS;

    expect(matchesDateRange(rowAt(last7Boundary), 'last7', now)).toBe(true);
    expect(matchesDateRange(rowAt(last7Boundary + DAY_MS), 'last7', now)).toBe(true);
    expect(matchesDateRange(rowAt(last7Boundary - DAY_MS), 'last7', now)).toBe(false);
  });

  it('includes rows newer than thirty days ago and excludes older rows', () => {
    const last30Boundary = now.getTime() - 30 * DAY_MS;

    expect(matchesDateRange(rowAt(last30Boundary), 'last30', now)).toBe(true);
    expect(matchesDateRange(rowAt(last30Boundary + DAY_MS), 'last30', now)).toBe(true);
    expect(matchesDateRange(rowAt(last30Boundary - DAY_MS), 'last30', now)).toBe(false);
  });

  it('includes rows within the current month and excludes previous month rows', () => {
    expect(matchesDateRange(rowAt(new Date(2026, 4, 1).getTime()), 'thisMonth', now)).toBe(true);
    expect(matchesDateRange(rowAt(new Date(2026, 4, 12, 12, 0).getTime()), 'thisMonth', now)).toBe(true);
    expect(matchesDateRange(rowAt(startOfThisMonth - DAY_MS), 'thisMonth', now)).toBe(false);
  });
});

describe('matchesProject', () => {
  const projectRow = createActivityRow({
    id: 'project-1-row',
    identity: { projectId: 'project-1' },
    timestamp: 1000,
    type: 'project',
  });
  const unassignedRow = createActivityRow({ id: 'member-1-row', timestamp: 2000, type: 'member' });
  const otherProjectRow = createActivityRow({
    id: 'time-1-row',
    identity: { projectId: 'project-2' },
    timestamp: 3000,
    type: 'time',
  });

  it('includes every row when no project is selected', () => {
    expect(matchesProject(projectRow, null)).toBe(true);
    expect(matchesProject(unassignedRow, null)).toBe(true);
  });

  it('matches rows associated with the selected project', () => {
    expect(matchesProject(projectRow, 'project-1')).toBe(true);
  });

  it('excludes rows of other projects or without project association', () => {
    expect(matchesProject(unassignedRow, 'project-1')).toBe(false);
    expect(matchesProject(otherProjectRow, 'project-1')).toBe(false);
  });
});

describe('matchesUser', () => {
  const memberEmailByUserId: Record<string, string> = {
    'user-1': 'alex@example.com',
    'user-2': 'pat@example.com',
  };
  const userRow = createActivityRow({
    id: 'member-1-row',
    identity: { userId: 'user-1' },
    timestamp: 1000,
    type: 'member',
  });
  const otherUserRow = createActivityRow({
    id: 'member-2-row',
    identity: { userId: 'user-2' },
    timestamp: 2000,
    type: 'member',
  });
  const inviteRow = createActivityRow({
    id: 'invite-1-row',
    identity: { userEmail: 'pat@example.com' },
    timestamp: 3000,
    type: 'invite',
  });
  const timeRow = createActivityRow({
    id: 'time-1-row',
    timestamp: 4000,
    type: 'time',
  });

  it('includes every row when no user is selected', () => {
    expect(matchesUser(userRow, null, memberEmailByUserId)).toBe(true);
    expect(matchesUser(inviteRow, null, memberEmailByUserId)).toBe(true);
    expect(matchesUser(timeRow, null, memberEmailByUserId)).toBe(true);
  });

  it('includes rows owned by the selected user or sharing the member email', () => {
    expect(matchesUser(userRow, 'user-1', memberEmailByUserId)).toBe(true);
    expect(matchesUser(inviteRow, 'user-2', memberEmailByUserId)).toBe(true);
  });

  it('excludes rows without user identity such as grouped time rows when a user is selected', () => {
    expect(matchesUser(timeRow, 'user-1', memberEmailByUserId)).toBe(false);
  });

  it('excludes rows of other users or with a different email when a user is selected', () => {
    expect(matchesUser(otherUserRow, 'user-1', memberEmailByUserId)).toBe(false);
    expect(matchesUser(userRow, 'user-2', memberEmailByUserId)).toBe(false);
    expect(matchesUser(inviteRow, 'user-1', memberEmailByUserId)).toBe(false);
  });
});

describe('matchesSearch', () => {
  const orionRow = createActivityRow({
    activity: 'Project Orion updated',
    id: 'orion-row',
    timestamp: 1000,
    type: 'project',
  });
  const billingRow = createActivityRow({
    activity: 'Billing API deployed',
    id: 'billing-row',
    timestamp: 2000,
    type: 'project',
  });

  it('includes every row when the search term is blank', () => {
    expect(matchesSearch(orionRow, '')).toBe(true);
    expect(matchesSearch(orionRow, '   ')).toBe(true);
  });

  it('matches activity text case-insensitively', () => {
    expect(matchesSearch(orionRow, 'orion')).toBe(true);
    expect(matchesSearch(orionRow, 'ORION')).toBe(true);
    expect(matchesSearch(orionRow, 'OrIoN UpDaTeD')).toBe(true);
  });

  it('excludes rows whose activity text lacks the search term', () => {
    expect(matchesSearch(billingRow, 'orion')).toBe(false);
  });

  it('trims the search term before matching', () => {
    expect(matchesSearch(billingRow, '  api  ')).toBe(true);
  });
});

describe('sortRows', () => {
  function sortFixture(): AdminDashboardActivityRow[] {
    return [
      createActivityRow({ id: 'member-2', timestamp: 3000, type: 'member' }),
      createActivityRow({ id: 'time-1', timestamp: 9500, type: 'time' }),
      createActivityRow({ id: 'invite-1', timestamp: 1000, type: 'invite' }),
      createActivityRow({ id: 'project-1', timestamp: 9000, type: 'project' }),
      createActivityRow({ id: 'member-1', timestamp: 2000, type: 'member' }),
    ];
  }

  it('orders rows newest first', () => {
    expect(rowIds(sortRows(sortFixture(), 'newest'))).toEqual([
      'time-1',
      'project-1',
      'member-2',
      'member-1',
      'invite-1',
    ]);
  });

  it('orders rows oldest first', () => {
    expect(rowIds(sortRows(sortFixture(), 'oldest'))).toEqual([
      'invite-1',
      'member-1',
      'member-2',
      'project-1',
      'time-1',
    ]);
  });

  it('groups rows by type alphabetically with newest first inside each group', () => {
    expect(rowIds(sortRows(sortFixture(), 'byType'))).toEqual([
      'invite-1',
      'member-2',
      'member-1',
      'project-1',
      'time-1',
    ]);
  });

  it('does not mutate the input rows', () => {
    const rows = sortFixture();
    const inputOrder = rowIds(rows);

    sortRows(rows, 'newest');

    expect(rowIds(rows)).toEqual(inputOrder);
  });
});

describe('useAdminDashboardActivityFilters', () => {
  it('exposes defaults, counts, sorting, and option arrays on init', () => {
    const { state } = createFiltersState({
      activityRows: [
        createActivityRow({ id: 'row-1', timestamp: 1000, type: 'invite' }),
        createActivityRow({ id: 'row-2', timestamp: 2000, type: 'time' }),
        createActivityRow({ id: 'row-3', timestamp: 3000, type: 'project' }),
      ],
      members: createMembers(),
    });

    expect(state.filters).toEqual({
      dateRange: 'any',
      projectId: null,
      search: '',
      sort: 'newest',
      types: [],
      userId: null,
    });
    expect(state.totalCount.value).toBe(3);
    expect(state.matchingCount.value).toBe(3);
    expect(state.hasActiveFilters.value).toBe(false);
    expect(rowIds(state.filteredRows.value)).toEqual(['row-3', 'row-2', 'row-1']);
    expect(state.typeOptions).toEqual([
      { label: 'Invite', value: 'invite' },
      { label: 'Member', value: 'member' },
      { label: 'Project', value: 'project' },
      { label: 'Time', value: 'time' },
    ]);
    expect(state.dateRangeOptions).toEqual(ADMIN_DASHBOARD_ACTIVITY_DATE_RANGE_PRESETS);
    expect(state.sortOptions).toEqual(ADMIN_DASHBOARD_ACTIVITY_SORT_OPTIONS);
    expect(state.projectOptions.value).toEqual([
      { label: 'Billing API', value: 'project-2' },
      { label: 'Project Orion', value: 'project-1' },
    ]);
    expect(state.userOptions.value).toEqual([
      { label: 'Alex Admin', value: 'user-1' },
      { label: 'Nina Keller', value: 'user-3' },
      { label: 'pat@example.com', value: 'user-2' },
    ]);
  });

  it('narrows rows with combined type, date, and project filters', () => {
    const { state } = createFiltersState({
      activityRows: [
        createActivityRow({
          id: 'member-today-project-1',
          identity: { projectId: 'project-1' },
          timestamp: startOfToday + 120_000,
          type: 'member',
        }),
        createActivityRow({
          id: 'invite-today-project-1',
          identity: { projectId: 'project-1' },
          timestamp: startOfToday + 60_000,
          type: 'invite',
        }),
        createActivityRow({
          id: 'member-before-today-project-1',
          identity: { projectId: 'project-1' },
          timestamp: startOfToday - 60_000,
          type: 'member',
        }),
        createActivityRow({
          id: 'member-today-project-2',
          identity: { projectId: 'project-2' },
          timestamp: startOfToday + 90_000,
          type: 'member',
        }),
        createActivityRow({
          id: 'member-today-no-project',
          timestamp: startOfToday + 60_000,
          type: 'member',
        }),
      ],
    });

    state.updateFilters({ types: ['member'], dateRange: 'today', projectId: 'project-1' });

    expect(rowIds(state.filteredRows.value)).toEqual(['member-today-project-1']);
    expect(state.matchingCount.value).toBe(1);
    expect(state.totalCount.value).toBe(5);
    expect(state.hasActiveFilters.value).toBe(true);
  });

  it('narrows rows by rolling last-7 and last-30 day presets', () => {
    const { state } = createFiltersState({
      activityRows: [
        createActivityRow({ id: 'row-2d', timestamp: testNowMs - 2 * DAY_MS, type: 'time' }),
        createActivityRow({ id: 'row-8d', timestamp: testNowMs - 8 * DAY_MS, type: 'time' }),
        createActivityRow({ id: 'row-40d', timestamp: testNowMs - 40 * DAY_MS, type: 'time' }),
      ],
    });

    state.updateFilters({ dateRange: 'last7' });
    expect(rowIds(state.filteredRows.value)).toEqual(['row-2d']);

    state.updateFilters({ dateRange: 'last30' });
    expect(rowIds(state.filteredRows.value)).toEqual(['row-2d', 'row-8d']);

    state.updateFilters({ dateRange: 'any' });
    expect(rowIds(state.filteredRows.value)).toEqual(['row-2d', 'row-8d', 'row-40d']);
  });

  it('narrows rows to the current month with the thisMonth preset', () => {
    const { state } = createFiltersState({
      activityRows: [
        createActivityRow({ id: 'row-in-month', timestamp: startOfThisMonth + 60_000, type: 'time' }),
        createActivityRow({ id: 'row-prev-month', timestamp: startOfThisMonth - 60_000, type: 'time' }),
      ],
    });

    state.updateFilters({ dateRange: 'thisMonth' });
    expect(rowIds(state.filteredRows.value)).toEqual(['row-in-month']);

    state.updateFilters({ dateRange: 'any' });
    expect(rowIds(state.filteredRows.value)).toEqual(['row-in-month', 'row-prev-month']);
  });

  it('narrows rows to today with the today preset', () => {
    const { state } = createFiltersState({
      activityRows: [
        createActivityRow({ id: 'row-today', timestamp: startOfToday + 60_000, type: 'time' }),
        createActivityRow({ id: 'row-yesterday', timestamp: startOfToday - 60_000, type: 'time' }),
        createActivityRow({ id: 'row-old', timestamp: startOfToday - 3 * DAY_MS, type: 'time' }),
      ],
    });

    state.updateFilters({ dateRange: 'today' });
    expect(rowIds(state.filteredRows.value)).toEqual(['row-today']);

    state.updateFilters({ dateRange: 'any' });
    expect(rowIds(state.filteredRows.value)).toEqual(['row-today', 'row-yesterday', 'row-old']);
  });

  it('filters activity text case-insensitively', () => {
    const { state } = createFiltersState({
      activityRows: [
        createActivityRow({
          activity: 'Project Orion updated',
          id: 'orion-upper',
          timestamp: 3000,
          type: 'project',
        }),
        createActivityRow({
          activity: 'orion billing fix',
          id: 'orion-lower',
          timestamp: 2000,
          type: 'time',
        }),
        createActivityRow({
          activity: 'Billing API deployed',
          id: 'billing-other',
          timestamp: 1000,
          type: 'project',
        }),
      ],
    });

    state.updateFilters({ search: 'ORION' });
    expect(rowIds(state.filteredRows.value)).toEqual(['orion-upper', 'orion-lower']);

    state.updateFilters({ search: '  api ' });
    expect(rowIds(state.filteredRows.value)).toEqual(['billing-other']);

    state.updateFilters({ search: '' });
    expect(rowIds(state.filteredRows.value)).toEqual(['orion-upper', 'orion-lower', 'billing-other']);
  });

  it('narrows rows by user id, matches invite rows by member email, and excludes time rows', () => {
    const { state } = createFiltersState({
      activityRows: [
        createActivityRow({
          id: 'member-1',
          identity: { userId: 'user-1' },
          timestamp: 4000,
          type: 'member',
        }),
        createActivityRow({
          id: 'member-2',
          identity: { userId: 'user-2' },
          timestamp: 3000,
          type: 'member',
        }),
        createActivityRow({
          id: 'invite-1',
          identity: { userEmail: 'pat@example.com' },
          timestamp: 2000,
          type: 'invite',
        }),
        createActivityRow({
          id: 'time-1',
          timestamp: 1000,
          type: 'time',
        }),
      ],
      members: createMembers(),
    });

    state.updateFilters({ userId: 'user-1' });
    expect(rowIds(state.filteredRows.value)).toEqual(['member-1']);

    state.updateFilters({ userId: 'user-2' });
    expect(rowIds(state.filteredRows.value)).toEqual(['member-2', 'invite-1']);

    state.updateFilters({ userId: null });
    expect(rowIds(state.filteredRows.value)).toEqual([
      'member-1',
      'member-2',
      'invite-1',
      'time-1',
    ]);
  });

  it('sorts rows by each sort mode', () => {
    const { state } = createFiltersState({
      activityRows: [
        createActivityRow({ id: 'member-2', timestamp: 3000, type: 'member' }),
        createActivityRow({ id: 'time-1', timestamp: 9500, type: 'time' }),
        createActivityRow({ id: 'invite-1', timestamp: 1000, type: 'invite' }),
        createActivityRow({ id: 'project-1', timestamp: 9000, type: 'project' }),
        createActivityRow({ id: 'member-1', timestamp: 2000, type: 'member' }),
      ],
    });

    expect(rowIds(state.filteredRows.value)).toEqual([
      'time-1',
      'project-1',
      'member-2',
      'member-1',
      'invite-1',
    ]);

    state.updateFilters({ sort: 'oldest' });
    expect(rowIds(state.filteredRows.value)).toEqual([
      'invite-1',
      'member-1',
      'member-2',
      'project-1',
      'time-1',
    ]);

    state.updateFilters({ sort: 'byType' });
    expect(rowIds(state.filteredRows.value)).toEqual([
      'invite-1',
      'member-2',
      'member-1',
      'project-1',
      'time-1',
    ]);
  });

  it('clears all filters back to defaults', () => {
    const { state } = createFiltersState({
      activityRows: [
        createActivityRow({ id: 'row-1', timestamp: 1000, type: 'invite' }),
        createActivityRow({ id: 'row-2', timestamp: 2000, type: 'time' }),
        createActivityRow({ id: 'row-3', timestamp: 3000, type: 'project' }),
      ],
    });

    state.updateFilters({
      dateRange: 'last30',
      projectId: 'project-1',
      search: 'orion',
      sort: 'byType',
      types: ['invite'],
      userId: 'user-1',
    });
    expect(state.filters).toEqual({
      dateRange: 'last30',
      projectId: 'project-1',
      search: 'orion',
      sort: 'byType',
      types: ['invite'],
      userId: 'user-1',
    });
    expect(state.hasActiveFilters.value).toBe(true);

    state.clearFilters();

    expect(state.filters).toEqual({
      dateRange: 'any',
      projectId: null,
      search: '',
      sort: 'newest',
      types: [],
      userId: null,
    });
    expect(state.hasActiveFilters.value).toBe(false);
    expect(state.matchingCount.value).toBe(3);
    expect(state.totalCount.value).toBe(3);
  });

  it('reflects non-default filter state in hasActiveFilters', () => {
    const { state } = createFiltersState();
    expect(state.hasActiveFilters.value).toBe(false);

    state.updateFilters({ types: ['invite'] });
    expect(state.hasActiveFilters.value).toBe(true);
    state.updateFilters({ types: [] });
    expect(state.hasActiveFilters.value).toBe(false);

    state.updateFilters({ dateRange: 'today' });
    expect(state.hasActiveFilters.value).toBe(true);
    state.updateFilters({ dateRange: 'any' });
    expect(state.hasActiveFilters.value).toBe(false);

    state.updateFilters({ projectId: 'project-1' });
    expect(state.hasActiveFilters.value).toBe(true);
    state.updateFilters({ projectId: null });
    expect(state.hasActiveFilters.value).toBe(false);

    state.updateFilters({ userId: 'user-1' });
    expect(state.hasActiveFilters.value).toBe(true);
    state.updateFilters({ userId: null });
    expect(state.hasActiveFilters.value).toBe(false);

    state.updateFilters({ search: 'orion' });
    expect(state.hasActiveFilters.value).toBe(true);
    state.updateFilters({ search: '' });
    expect(state.hasActiveFilters.value).toBe(false);
    state.updateFilters({ search: '   ' });
    expect(state.hasActiveFilters.value).toBe(false);

    state.updateFilters({ sort: 'oldest' });
    expect(state.hasActiveFilters.value).toBe(true);
    state.updateFilters({ sort: 'newest' });
    expect(state.hasActiveFilters.value).toBe(false);
  });

  it('resets the user filter when the selected user leaves the users list on a workspace switch', async () => {
    const { members, state } = createFiltersState({ members: createMembers() });

    state.updateFilters({ userId: 'user-1' });
    expect(state.filters.userId).toBe('user-1');

    // Switching to a PM workspace stops loading member data.
    members.value = undefined;

    await nextTick();

    expect(state.filters.userId).toBe(null);

    state.updateFilters({ userId: 'user-2' });
    members.value = [createMember('member-2', 'user-2', null, 'pat@example.com')];

    await nextTick();

    expect(state.filters.userId).toBe('user-2');
  });

  it('resets the project filter when the selected project leaves the refreshed project list', async () => {
    const { projects, state } = createFiltersState();

    state.updateFilters({ projectId: 'project-1' });
    projects.value = [createProject('project-3', 'New Workspace Project')];

    await nextTick();

    expect(state.filters.projectId).toBe(null);

    state.updateFilters({ projectId: 'project-2' });
    projects.value = [createProject('project-2', 'Billing API')];

    await nextTick();

    expect(state.filters.projectId).toBe('project-2');
  });

  it('returns empty user options when member data is unavailable', () => {
    const { state } = createFiltersState();
    expect(state.userOptions.value).toEqual([]);

    const activityRows = ref<AdminDashboardActivityRow[]>([]);
    const membersOnlyState = useAdminDashboardActivityFilters({
      activityRows,
      projects: ref<ProjectListResponse>(createProjects()),
    });
    expect(membersOnlyState.userOptions.value).toEqual([]);
  });
});
