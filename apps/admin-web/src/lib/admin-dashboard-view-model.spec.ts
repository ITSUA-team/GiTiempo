import { describe, expect, it } from 'vitest';
import type {
  ManagementProjectSummaryResponse,
  ProjectResponse,
  TimeReportRow,
  TimeReportResponse,
  WorkspaceInviteResponse,
  WorkspaceMemberResponse,
} from '@gitiempo/shared';

import {
  deriveDashboardActivityRows,
  deriveDashboardStats,
  formatRelativeTime,
} from './admin-dashboard-view-model';

const workspaceId = '33333333-3333-4333-8333-333333333333';
const now = new Date('2026-05-13T12:00:00.000Z');

function createMember(
  id: string,
  displayName: string | null,
  lastActiveAt: string | null,
): WorkspaceMemberResponse {
  return {
    avatarUrl: null,
    canViewInvoices: false,
    displayName,
    email: `${id}@example.com`,
    id,
    joinedAt: '2026-05-01T10:00:00.000Z',
    lastActiveAt,
    projectsAssignedCount: 1,
    role: 'member',
    userId: `${id}-user`,
    workspaceId,
  };
}

function createInvite(
  id: string,
  createdAt: string,
  status: WorkspaceInviteResponse['status'] = 'pending',
): WorkspaceInviteResponse {
  return {
    createdAt,
    email: `${id}@example.com`,
    expiresAt: '2026-05-20T10:00:00.000Z',
    id,
    invitedBy: '55555555-5555-4555-8555-555555555555',
    role: 'member',
    status,
    workspaceId,
  };
}

function createProject(
  id: string,
  name: string,
  updatedAt: string,
  createdAt = '2026-05-01T10:00:00.000Z',
): ProjectResponse {
  return {
    accessScope: 'project',
    capabilities: { canManageTasks: true },
    color: null,
    createdAt,
    defaultBillableForTasks: true,
    description: null,
    id,
    isActive: true,
    members: [],
    name,
    source: 'manual',
    referenceProvenance: null,
    timeRoundingStepMinutes: null,
    trackingMode: 'managed',
    totalSeconds: 43200,
    updatedAt,
    visibility: 'public',
    workspaceId,
  };
}

function createReportRow(
  projectId: string,
  name: string,
  lastStartedAt: string | null,
  totalSeconds = 7200,
  options: {
    project?: TimeReportRow['project'];
    user?: TimeReportRow['user'];
  } = {},
): TimeReportRow {
  return {
    billable: null,
    billableSeconds: totalSeconds,
    billableShare: totalSeconds > 0 ? 1 : null,
    entryCount: totalSeconds > 0 ? 1 : 0,
    firstStartedAt: lastStartedAt,
    lastStartedAt,
    nonBillableSeconds: 0,
    project: options.project === undefined ? { id: projectId, name } : options.project,
    task: null,
    totalSeconds,
    user: options.user === undefined ? null : options.user,
  };
}

function createReportUser(
  id: string,
  email: string,
  displayName: string | null,
): NonNullable<TimeReportRow['user']> {
  return {
    avatarUrl: null,
    displayName,
    email,
    id,
  };
}

function createReport(items: TimeReportRow[]): TimeReportResponse {
  const totalSeconds = items.reduce((total, item) => total + item.totalSeconds, 0);

  return {
    dateRange: {
      dateFrom: '2026-05-11T00:00:00.000Z',
      dateTo: '2026-05-13T12:00:00.000Z',
    },
    groupBy: ['project'],
    items,
    meta: { limit: 100, page: 1, total: items.length, totalPages: 1 },
    summary: {
      billableSeconds: totalSeconds,
      billableShare: totalSeconds > 0 ? 1 : null,
      entryCount: items.reduce((total, item) => total + item.entryCount, 0),
      nonBillableSeconds: 0,
      totalSeconds,
    },
  };
}

const projectSummary: ManagementProjectSummaryResponse = {
  activeProjects: 2,
  privateProjects: 1,
  publicProjects: 1,
};

describe('admin dashboard view model', () => {
  it('derives API-backed stats without unsupported invoice values', () => {
    const stats = deriveDashboardStats(
      {
        invites: [
          createInvite('pending', '2026-05-13T10:00:00.000Z'),
          createInvite('accepted', '2026-05-12T10:00:00.000Z', 'accepted'),
        ],
        members: [
          createMember('alex', 'Alex Admin', '2026-05-13T09:00:00.000Z'),
          createMember('nina', 'Nina PM', null),
        ],
        projectSummary,
        projects: [
          createProject('project-1', 'Project Orion', '2026-05-12T10:00:00.000Z'),
          createProject(
            'project-2',
            'Billing API',
            '2026-04-28T10:00:00.000Z',
            '2026-04-28T10:00:00.000Z',
          ),
        ],
        report: createReport([
          createReportRow('project-1', 'Project Orion', '2026-05-13T08:00:00.000Z', 9000),
        ]),
      },
      now,
    );

    expect(stats).toEqual([
      { description: '1 tracked today', label: 'Active Members', value: 2 },
      { description: 'Across all projects', label: 'Hours This Week', value: '2h 30m' },
      { description: 'Awaiting acceptance', label: 'Pending Invites', value: 1 },
      { description: '1 added this month', label: 'Active Projects', value: 2 },
    ]);
    expect(stats.map((stat) => stat.label)).not.toContain('Open Invoices');
  });

  it('derives PM-safe stats without member or invite data', () => {
    const stats = deriveDashboardStats(
      {
        projectSummary,
        projects: [
          createProject('project-1', 'Project Orion', '2026-05-12T10:00:00.000Z'),
        ],
        report: createReport([
          createReportRow('project-1', 'Project Orion', '2026-05-13T08:00:00.000Z', 7200),
        ]),
      },
      now,
      'pm',
    );

    expect(stats).toEqual([
      { description: 'Visible project scope', label: 'Active Projects', value: 2 },
      { description: 'In visible project scope', label: 'Hours This Week', value: '2h' },
      { description: 'Visible public projects', label: 'Public Projects', value: 1 },
      { description: 'Assigned private projects', label: 'Private Projects', value: 1 },
    ]);
  });

  it('derives recent activity newest first from current endpoint timestamps', () => {
    const rows = deriveDashboardActivityRows(
      {
        invites: [createInvite('invite-1', '2026-05-13T10:00:00.000Z')],
        members: [createMember('alex', 'Alex Admin', '2026-05-13T11:58:00.000Z')],
        projectSummary,
        projects: [
          createProject('project-1', 'Project Orion', '2026-05-13T09:00:00.000Z'),
        ],
        report: createReport([
          createReportRow('project-1', 'Project Orion', '2026-05-13T11:42:00.000Z', 12000),
        ]),
      },
      now,
    );

    expect(rows.map((row) => row.type)).toEqual([
      'member',
      'time',
      'invite',
      'project',
    ]);
    expect(rows[0]).toEqual(
      expect.objectContaining({
        activity: 'Alex Admin was active in the workspace',
        timeLabel: '2 min ago',
      }),
    );
    expect(rows[1]?.activity).toBe('3h 20m tracked on Project Orion');
  });

  it('returns an empty activity list when current data has no timestamps', () => {
    const rows = deriveDashboardActivityRows(
      {
        invites: [],
        members: [],
        projectSummary,
        projects: [],
        report: createReport([]),
      },
      now,
    );

    expect(rows).toEqual([]);
  });

  it('derives PM-safe activity from project and report timestamps only', () => {
    const rows = deriveDashboardActivityRows(
      {
        projectSummary,
        projects: [
          createProject('project-1', 'Project Orion', '2026-05-13T09:00:00.000Z'),
        ],
        report: createReport([
          createReportRow('project-1', 'Project Orion', '2026-05-13T11:42:00.000Z', 7200),
        ]),
      },
      now,
    );

    expect(rows.map((row) => row.type)).toEqual(['time', 'project']);
  });

  it('enriches project rows with project identity fields', () => {
    const rows = deriveDashboardActivityRows(
      {
        projectSummary,
        projects: [
          createProject('project-1', 'Project Orion', '2026-05-13T09:00:00.000Z'),
        ],
        report: createReport([]),
      },
      now,
    );

    expect(rows.map((row) => row.type)).toEqual(['project']);
    expect(rows[0]).toEqual(
      expect.objectContaining({
        projectId: 'project-1',
        projectName: 'Project Orion',
      }),
    );
    expect(rows[0]?.userDisplayName).toBeUndefined();
    expect(rows[0]?.userEmail).toBeUndefined();
    expect(rows[0]?.userId).toBeUndefined();
  });

  it('enriches member rows with user identity fields', () => {
    const rows = deriveDashboardActivityRows(
      {
        invites: [],
        members: [
          createMember('alex', 'Alex Admin', '2026-05-13T11:58:00.000Z'),
          createMember('nina', null, '2026-05-13T11:40:00.000Z'),
        ],
        projectSummary,
        projects: [],
        report: createReport([]),
      },
      now,
    );

    expect(rows.map((row) => row.type)).toEqual(['member', 'member']);
    expect(rows[0]).toEqual(
      expect.objectContaining({
        userDisplayName: 'Alex Admin',
        userEmail: 'alex@example.com',
        userId: 'alex-user',
      }),
    );
    expect(rows[1]).toEqual(
      expect.objectContaining({
        activity: 'nina@example.com was active in the workspace',
      }),
    );
    expect(rows[1]?.userDisplayName).toBeUndefined();
    expect(rows[1]?.userEmail).toBe('nina@example.com');
    expect(rows[1]?.userId).toBe('nina-user');
  });

  it('enriches invite rows with user email only', () => {
    const rows = deriveDashboardActivityRows(
      {
        invites: [createInvite('invite-1', '2026-05-13T10:00:00.000Z')],
        members: [],
        projectSummary,
        projects: [],
        report: createReport([]),
      },
      now,
    );

    expect(rows.map((row) => row.type)).toEqual(['invite']);
    expect(rows[0]).toEqual(
      expect.objectContaining({ userEmail: 'invite-1@example.com' }),
    );
    expect(rows[0]?.projectId).toBeUndefined();
    expect(rows[0]?.projectName).toBeUndefined();
    expect(rows[0]?.userDisplayName).toBeUndefined();
    expect(rows[0]?.userId).toBeUndefined();
  });

  it('enriches time rows with project and user identity when the report provides them', () => {
    const rows = deriveDashboardActivityRows(
      {
        projectSummary,
        projects: [],
        report: createReport([
          createReportRow('project-1', 'Project Orion', '2026-05-13T11:42:00.000Z', 3600, {
            user: createReportUser('user-1', 'alexey@example.com', 'Alexey T.'),
          }),
          createReportRow('project-1', 'Project Orion', '2026-05-13T10:42:00.000Z', 7200),
          createReportRow('scope', 'Workspace', '2026-05-13T09:42:00.000Z', 5400, {
            project: null,
            user: createReportUser('user-1', 'alexey@example.com', 'Alexey T.'),
          }),
        ]),
      },
      now,
    );

    expect(rows.map((row) => row.type)).toEqual(['time', 'time', 'time']);
    expect(rows[0]).toEqual(
      expect.objectContaining({
        projectId: 'project-1',
        projectName: 'Project Orion',
        userDisplayName: 'Alexey T.',
        userEmail: 'alexey@example.com',
        userId: 'user-1',
      }),
    );
    expect(rows[1]).toEqual(
      expect.objectContaining({
        projectId: 'project-1',
        projectName: 'Project Orion',
      }),
    );
    expect(rows[1]?.userId).toBeUndefined();
    expect(rows[1]?.userEmail).toBeUndefined();
    expect(rows[1]?.userDisplayName).toBeUndefined();
    expect(rows[2]).toEqual(
      expect.objectContaining({
        userDisplayName: 'Alexey T.',
        userEmail: 'alexey@example.com',
        userId: 'user-1',
      }),
    );
    expect(rows[2]?.projectId).toBeUndefined();
    expect(rows[2]?.projectName).toBeUndefined();
  });

  it('sorts activity rows newest first and honors the requested limit', () => {
    const rows = deriveDashboardActivityRows(
      {
        invites: [],
        members: [],
        projectSummary,
        projects: [
          createProject('project-1', 'Project Orion', '2026-05-13T11:00:00.000Z'),
          createProject('project-2', 'Billing API', '2026-05-13T10:00:00.000Z'),
          createProject('project-3', 'Invoices', '2026-05-13T09:00:00.000Z'),
        ],
        report: createReport([]),
      },
      now,
      2,
    );

    expect(rows.map((row) => row.id)).toEqual([
      'project:project-1:updated',
      'project:project-2:updated',
    ]);
  });

  it('formats relative time labels compactly', () => {
    expect(formatRelativeTime('2026-05-13T11:59:40.000Z', now)).toBe('Just now');
  });
});
