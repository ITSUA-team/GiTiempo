import { nextTick, ref } from 'vue';
import type {
  ProjectListResponse,
  WorkspaceMemberListResponse,
} from '@gitiempo/shared';
import { describe, expect, it } from 'vitest';

import { useMembersTableState } from '@/composables/useMembersTableState';

function createMembers(): WorkspaceMemberListResponse {
  const now = new Date();
  const older = new Date(now);
  older.setDate(older.getDate() - 10);

  return [
    {
      avatarUrl: null,
      canViewInvoices: true,
      displayName: 'Pat PM',
      email: 'pat@example.com',
      id: 'member-1',
      joinedAt: '2026-05-01T10:00:00.000Z',
      lastActiveAt: now.toISOString(),
      projectsAssignedCount: 17,
      role: 'pm',
      userId: 'user-2',
      workspaceId: 'workspace-1',
    },
    {
      avatarUrl: null,
      canViewInvoices: false,
      displayName: 'Alex Admin',
      email: 'alex@example.com',
      id: 'member-2',
      joinedAt: '2026-05-01T10:00:00.000Z',
      lastActiveAt: null,
      projectsAssignedCount: 1,
      role: 'admin',
      userId: 'user-1',
      workspaceId: 'workspace-1',
    },
    {
      avatarUrl: null,
      canViewInvoices: false,
      displayName: 'Nina Keller',
      email: 'nina@example.com',
      id: 'member-3',
      joinedAt: '2026-05-01T10:00:00.000Z',
      lastActiveAt: older.toISOString(),
      projectsAssignedCount: 1,
      role: 'member',
      userId: 'user-3',
      workspaceId: 'workspace-1',
    },
  ];
}

function createProjects(): ProjectListResponse {
  const projectContractFields = {
    accessScope: 'project' as const,
    capabilities: { canManageTasks: true },
    referenceProvenance: null,
    timeRoundingStepMinutes: null,
    trackingMode: 'managed' as const,
  };

  return [
    {
      ...projectContractFields,
      color: null,
      createdAt: '2026-05-01T10:00:00.000Z',
      defaultBillableForTasks: true,
      description: null,
      id: 'project-1',
      isActive: true,
      members: [
        {
          avatarUrl: null,
          displayName: 'Pat PM',
          email: 'pat@example.com',
          role: 'pm',
          userId: 'user-2',
        },
        {
          avatarUrl: null,
          displayName: 'Alex Admin',
          email: 'alex@example.com',
          role: 'admin',
          userId: 'user-1',
        },
      ],
      name: 'Project Orion',
      source: 'manual',
      totalSeconds: 43200,
      updatedAt: '2026-05-01T10:00:00.000Z',
      visibility: 'public',
      workspaceId: 'workspace-1',
    },
    {
      ...projectContractFields,
      color: null,
      createdAt: '2026-05-01T10:00:00.000Z',
      defaultBillableForTasks: true,
      description: null,
      id: 'project-2',
      isActive: true,
      members: [
        {
          avatarUrl: null,
          displayName: 'Nina Keller',
          email: 'nina@example.com',
          role: 'member',
          userId: 'user-3',
        },
      ],
      name: 'Billing API',
      source: 'manual',
      totalSeconds: 28800,
      updatedAt: '2026-05-01T10:00:00.000Z',
      visibility: 'private',
      workspaceId: 'workspace-1',
    },
    {
      ...projectContractFields,
      color: null,
      createdAt: '2026-05-01T10:00:00.000Z',
      defaultBillableForTasks: true,
      description: null,
      id: 'project-3',
      isActive: false,
      members: [
        {
          avatarUrl: null,
          displayName: 'Pat PM',
          email: 'pat@example.com',
          role: 'pm',
          userId: 'user-2',
        },
      ],
      name: 'Legacy Migration',
      source: 'manual',
      totalSeconds: 7200,
      updatedAt: '2026-05-01T10:00:00.000Z',
      visibility: 'private',
      workspaceId: 'workspace-1',
    },
  ];
}

function createState() {
  const members = ref(createMembers());
  const projects = ref(createProjects());
  const currentUserId = ref<string | null>('user-1');

  return {
    currentUserId,
    members,
    projects,
    state: useMembersTableState({ currentUserId, members, projects }),
  };
}

function rowNames(state: ReturnType<typeof useMembersTableState>): string[] {
  return state.rows.value.map((row) => row.primaryLabel);
}

describe('useMembersTableState', () => {
  it('disables management when the current identity is unknown', () => {
    const { state, currentUserId } = createState();
    currentUserId.value = null;
    expect(state.rows.value.every((row) => !row.canOpenSettings && !row.canManage && !row.canAssignPm)).toBe(true);
  });

  it('derives member table rows, action flags, filter options, and empty copy', () => {
    const { state } = createState();

    expect(rowNames(state)).toEqual(['Pat PM', 'Alex Admin', 'Nina Keller']);
    expect(state.rows.value[0]).toMatchObject({
      avatarLabel: 'PP',
      canAssignPm: true,
      canOpenSettings: true,
      canManage: true,
      lastActiveLabel: expect.any(String),
      projectsAssignedLabel: '1 project',
      roleLabel: 'PM',
      secondaryLabel: 'pat@example.com',
    });
    expect(state.rows.value[1]).toMatchObject({
      canAssignPm: false,
      canOpenSettings: true,
      canManage: false,
      roleLabel: 'Admin',
    });
    expect(state.projectFilterOptions.value).toEqual([
      { label: 'Billing API', value: 'project-2' },
      { label: 'Legacy Migration', value: 'project-3' },
      { label: 'Project Orion', value: 'project-1' },
    ]);
    expect(state.emptyDescription.value).toBe('No members match the current filters.');
  });

  it('filters members by global search, member query, project, role, and activity', () => {
    const { state } = createState();

    state.updateFilters({ global: 'orion' });
    expect(rowNames(state)).toEqual(['Pat PM', 'Alex Admin']);

    state.updateFilters({ global: '' });
    state.updateFilters({ memberQuery: 'nina' });
    expect(rowNames(state)).toEqual(['Nina Keller']);

    state.updateFilters({ memberQuery: '' });
    state.updateFilters({ role: 'admin' });
    expect(rowNames(state)).toEqual(['Alex Admin']);

    state.updateFilters({ role: null });
    state.updateFilters({ projectIds: ['project-2'] });
    expect(rowNames(state)).toEqual(['Nina Keller']);

    state.updateFilters({ projectIds: [] });
    state.updateFilters({ lastActive: 'inactive' });
    expect(rowNames(state)).toEqual(['Alex Admin']);

    state.updateFilters({ lastActive: 'any' });
    expect(rowNames(state)).toEqual(['Pat PM', 'Alex Admin', 'Nina Keller']);
  });

  it('detects each effective filter and restores fresh defaults together', () => {
    const { state } = createState();
    const defaults = { ...state.filters };
    const initial = state.rows.value;
    state.updateFilters({ global: '  ', memberQuery: '  ' });
    expect(state.hasActiveFilters.value).toBe(false);
    const active = {
      global: 'orion',
      lastActive: 'today',
      memberQuery: 'pat',
      projectIds: ['project-1'],
      role: 'pm',
    } as const;
    for (const [key, value] of Object.entries(active)) {
      state.updateFilters({ [key]: value });
      expect(state.hasActiveFilters.value).toBe(true);
      state.clearFilters();
      expect(state.hasActiveFilters.value).toBe(false);
      expect(state.filters).toEqual(defaults);
    }
    state.updateFilters({ ...active, projectIds: [...active.projectIds] });
    state.clearFilters();
    expect(state.filters).toEqual(defaults);
    expect(state.rows.value).toEqual(initial);
  });

  it('applies filter updates and normalizes cleared controls', () => {
    const { state } = createState();

    state.updateFilters({
      global: 'orion',
      lastActive: 'today',
      memberQuery: 'pat',
      projectIds: ['project-1'],
      role: 'pm',
    });

    expect(state.filters).toEqual({
      global: 'orion',
      lastActive: 'today',
      memberQuery: 'pat',
      projectIds: ['project-1'],
      role: 'pm',
    });

    state.updateFilters({
      global: undefined,
      lastActive: undefined,
      memberQuery: undefined,
      projectIds: undefined,
      role: undefined,
    });

    expect(state.filters).toEqual({
      global: '',
      lastActive: 'any',
      memberQuery: '',
      projectIds: [],
      role: null,
    });
  });

  it('owns expansion state and prunes expanded rows when filters hide them', async () => {
    const { state } = createState();
    const member = state.rows.value[0]!.member;

    state.toggleExpansion(member);
    expect(state.expandedRows.value).toEqual({ 'member-1': true });

    state.toggleExpansion(member);
    state.clearFilters();
    await nextTick();
    expect(state.expandedRows.value).toEqual({});

    state.toggleExpansion(member);

    state.updateFilters({ memberQuery: 'nina' });
    await nextTick();

    expect(state.expandedRows.value).toEqual({});
  });

  it('clears a retained assignment edit when the editor changes or filters are reapplied', async () => {
    const { members, state } = createState();
    const [first, second] = members.value;
    state.toggleExpansion(first!);
    state.retainAssignmentEdit(first!, ['project-1']);
    state.toggleExpansion(second!);
    expect(state.pendingAssignmentEdit.value).toBeNull();

    state.updateFilters({ role: 'pm' });
    state.toggleExpansion(first!);
    state.retainAssignmentEdit(first!, []);
    members.value = members.value.map((member) => member.id === first!.id ? { ...member, role: 'member' } : member);
    expect(rowNames(state)).toEqual(['Pat PM']);
    state.updateFilters({ role: 'pm' });
    await nextTick();
    expect(state.pendingAssignmentEdit.value).toBeNull();
    expect(rowNames(state)).toEqual([]);
    expect(state.expandedRows.value).toEqual({});
  });

  it('collapses rows after parent expanded-row updates', () => {
    const { state } = createState();
    const member = state.rows.value[0]!.member;

    state.toggleExpansion(member);
    state.setExpandedRows({});

    expect(state.expandedRows.value).toEqual({});

    state.toggleExpansion(member);
    state.collapseRow(member);

    expect(state.expandedRows.value).toEqual({});
  });
});
