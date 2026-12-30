import { describe, expect, it } from 'vitest';

import {
  backfillProjectBillableDefaultSchema,
  createProjectSchema,
  importGitHubProjectsSchema,
  organizationIdQuerySchema,
  projectBillableDefaultBackfillResponseSchema,
  projectDetailResponseSchema,
  projectListResponseSchema,
  projectResponseSchema,
  updateProjectSchema,
} from './projects.js';

const baseProject = {
  color: null,
  createdAt: '2026-05-01T10:00:00.000Z',
  description: null,
  defaultBillableForTasks: true,
  id: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001',
  isActive: true,
  members: [],
  name: 'Project Orion',
  source: 'manual',
  trackingMode: 'managed',
  referenceProvenance: null,
  timeRoundingStepMinutes: null,
  accessScope: 'project',
  capabilities: { canManageTasks: true },
  totalSeconds: 43200,
  updatedAt: '2026-05-01T10:00:00.000Z',
  visibility: 'public',
  workspaceId: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9000',
};

describe('projectListResponseSchema', () => {
  it('accepts projects with integer total seconds', () => {
    const result = projectListResponseSchema.parse([baseProject]);

    expect(result[0]?.totalSeconds).toBe(43200);
    expect(result[0]?.defaultBillableForTasks).toBe(true);
  });

  it('requires totalSeconds even when legacy totalHours is present', () => {
    const result = projectListResponseSchema.safeParse([
      {
        ...baseProject,
        totalHours: 12,
        totalSeconds: undefined,
      },
    ]);

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([0, 'totalSeconds']);
  });

  it('rejects own-time project access with task-management capability', () => {
    const result = projectResponseSchema.safeParse({
      ...baseProject,
      accessScope: 'own-time',
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toContainEqual(
      expect.objectContaining({
        path: ['capabilities', 'canManageTasks'],
      }),
    );
  });

  it('rejects own-time project access with unredacted members', () => {
    const result = projectResponseSchema.safeParse({
      ...baseProject,
      accessScope: 'own-time',
      capabilities: { canManageTasks: false },
      members: [
        {
          avatarUrl: null,
          displayName: 'Peer member',
          email: 'peer@example.com',
          role: 'member',
          userId: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9003',
        },
      ],
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toContainEqual(
      expect.objectContaining({ path: ['members'] }),
    );
  });

  it.each([0, 61, 5.5])(
    'rejects invalid timeRoundingStepMinutes values on project response',
    (step) => {
      const result = projectResponseSchema.safeParse({
        ...baseProject,
        timeRoundingStepMinutes: step,
      });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(['timeRoundingStepMinutes']);
    },
  );

  it('requires timeRoundingStepMinutes key on project response', () => {
    const result = projectResponseSchema.safeParse({
      ...baseProject,
      timeRoundingStepMinutes: undefined,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['timeRoundingStepMinutes']);
  });

  it('accepts list items associated with an organization', () => {
    const result = projectListResponseSchema.parse([
      {
        ...baseProject,
        organization: {
          classification: 'external',
          displayName: 'Acme Corp',
          id: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001',
          inactiveTaskCount: 3,
        },
      },
    ]);

    expect(result[0]?.organization?.displayName).toBe('Acme Corp');
    expect(result[0]?.organization?.classification).toBe('external');
    expect(result[0]?.organization).not.toHaveProperty('inactiveTaskCount');
  });

  it('accepts unassociated items without an organization key', () => {
    const result = projectListResponseSchema.parse([baseProject]);

    expect(result[0]?.organization).toBeUndefined();
  });

  it('accepts explicit null organization for unassociated items', () => {
    const result = projectListResponseSchema.parse([
      {
        ...baseProject,
        organization: null,
      },
    ]);

    expect(result[0]?.organization).toBeNull();
  });

  it('rejects an organization with an unknown classification', () => {
    const result = projectListResponseSchema.safeParse([
      {
        ...baseProject,
        organization: {
          classification: 'partner',
          displayName: 'Acme Corp',
          id: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001',
        },
      },
    ]);

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([
      0,
      'organization',
      'classification',
    ]);
  });
});

describe('organizationIdQuerySchema', () => {
  it('accepts an organization UUID', () => {
    const result = organizationIdQuerySchema.parse(
      '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001',
    );

    expect(result).toBe('018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001');
  });

  it("accepts the reserved 'none' value", () => {
    const result = organizationIdQuerySchema.parse('none');

    expect(result).toBe('none');
  });

  it('stays absent when undefined so no filter applies', () => {
    const result = organizationIdQuerySchema.parse(undefined);

    expect(result).toBeUndefined();
  });

  it('rejects values that are neither a UUID nor none', () => {
    const notUuid = organizationIdQuerySchema.safeParse('all');
    const malformed = organizationIdQuerySchema.safeParse('not-a-uuid');

    expect(notUuid.success).toBe(false);
    expect(malformed.success).toBe(false);
  });
});

describe('createProjectSchema', () => {
  it('accepts an organizationId', () => {
    const result = createProjectSchema.parse({
      name: 'Project Orion',
      organizationId: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001',
    });

    expect(result.organizationId).toBe(
      '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001',
    );
  });

  it('accepts explicit null and omitted organizationId for ungrouped projects', () => {
    const omitted = createProjectSchema.parse({ name: 'Project Orion' });
    const explicitNull = createProjectSchema.parse({
      name: 'Project Orion',
      organizationId: null,
    });

    expect(omitted.organizationId).toBeUndefined();
    expect(explicitNull.organizationId).toBeNull();
  });

  it('rejects an organizationId that is not a uuid or null', () => {
    const result = createProjectSchema.safeParse({
      name: 'Project Orion',
      organizationId: 'not-a-uuid',
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['organizationId']);
  });

  it('accepts defaultBillableForTasks', () => {
    const result = createProjectSchema.parse({
      defaultBillableForTasks: false,
      name: 'Project Orion',
    });

    expect(result.defaultBillableForTasks).toBe(false);
  });

  it('rejects non-boolean defaultBillableForTasks', () => {
    const result = createProjectSchema.safeParse({
      defaultBillableForTasks: 'false',
      name: 'Project Orion',
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['defaultBillableForTasks']);
  });

  it('accepts a valid timeRoundingStepMinutes of 5', () => {
    const result = createProjectSchema.parse({
      name: 'Project Orion',
      timeRoundingStepMinutes: 5,
    });

    expect(result.timeRoundingStepMinutes).toBe(5);
  });

  it('accepts null timeRoundingStepMinutes for inherit', () => {
    const result = createProjectSchema.parse({
      name: 'Project Orion',
      timeRoundingStepMinutes: null,
    });

    expect(result.timeRoundingStepMinutes).toBeNull();
  });

  it('defaults timeRoundingStepMinutes to undefined when omitted', () => {
    const result = createProjectSchema.parse({ name: 'Project Orion' });

    expect(result.timeRoundingStepMinutes).toBeUndefined();
  });

  it('rejects timeRoundingStepMinutes of 0', () => {
    const result = createProjectSchema.safeParse({
      name: 'Project Orion',
      timeRoundingStepMinutes: 0,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['timeRoundingStepMinutes']);
  });

  it('rejects timeRoundingStepMinutes over 60', () => {
    const result = createProjectSchema.safeParse({
      name: 'Project Orion',
      timeRoundingStepMinutes: 61,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['timeRoundingStepMinutes']);
  });

  it('rejects a non-integer timeRoundingStepMinutes', () => {
    const result = createProjectSchema.safeParse({
      name: 'Project Orion',
      timeRoundingStepMinutes: 5.5,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['timeRoundingStepMinutes']);
  });
});

describe('updateProjectSchema', () => {
  it('accepts defaultBillableForTasks as the only update field', () => {
    const result = updateProjectSchema.parse({
      defaultBillableForTasks: false,
    });

    expect(result.defaultBillableForTasks).toBe(false);
  });

  it('accepts null timeRoundingStepMinutes to restore inheritance', () => {
    const result = updateProjectSchema.parse({
      timeRoundingStepMinutes: null,
    });

    expect(result.timeRoundingStepMinutes).toBeNull();
  });

  it('accepts a valid timeRoundingStepMinutes update', () => {
    const result = updateProjectSchema.parse({
      timeRoundingStepMinutes: 15,
    });

    expect(result.timeRoundingStepMinutes).toBe(15);
  });

  it('rejects timeRoundingStepMinutes of 0 on update', () => {
    const result = updateProjectSchema.safeParse({
      timeRoundingStepMinutes: 0,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['timeRoundingStepMinutes']);
  });

  it('rejects timeRoundingStepMinutes over 60 on update', () => {
    const result = updateProjectSchema.safeParse({
      timeRoundingStepMinutes: 61,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['timeRoundingStepMinutes']);
  });

  it('rejects a non-integer timeRoundingStepMinutes on update', () => {
    const result = updateProjectSchema.safeParse({
      timeRoundingStepMinutes: 5.5,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['timeRoundingStepMinutes']);
  });
});

describe('backfillProjectBillableDefaultSchema', () => {
  it('accepts selected downstream record types', () => {
    const result = backfillProjectBillableDefaultSchema.parse({
      updateTasks: true,
      updateTimeEntries: true,
    });

    expect(result).toEqual({ updateTasks: true, updateTimeEntries: true });
  });

  it('rejects requests with no selected record type', () => {
    const result = backfillProjectBillableDefaultSchema.safeParse({
      updateTasks: false,
      updateTimeEntries: false,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(
      'At least one existing record type must be selected',
    );
  });

  it('accepts backfill response counts', () => {
    const result = projectBillableDefaultBackfillResponseSchema.parse({
      tasksUpdated: 2,
      timeEntriesUpdated: 3,
    });

    expect(result.tasksUpdated).toBe(2);
    expect(result.timeEntriesUpdated).toBe(3);
  });
});

describe('projectDetailResponseSchema', () => {
  it('accepts project detail responses with tracked summary seconds', () => {
    const result = projectDetailResponseSchema.parse({
      ...baseProject,
      assignedMembersSummary: {
        count: 0,
        previewMembers: [],
        remainingCount: 0,
      },
      providerSummary: {
        externalKey: null,
        externalType: null,
        externalUrl: null,
        source: 'manual',
      },
      trackedSummary: {
        billableSeconds: 21600,
        billableShare: 0.5,
        lastActivityAt: '2026-05-02T10:00:00.000Z',
        totalSeconds: 43200,
      },
    });

    expect(result.totalSeconds).toBe(43200);
    expect(result.trackedSummary.totalSeconds).toBe(43200);
  });

  it('redacts member summaries for own-time access without treating them as zero', () => {
    const result = projectDetailResponseSchema.parse({
      ...baseProject,
      accessScope: 'own-time',
      capabilities: { canManageTasks: false },
      members: [],
      referenceProvenance: 'user-supplied',
      assignedMembersSummary: null,
      memberCount: 7,
      providerSummary: {
        externalKey: null,
        externalType: null,
        externalUrl: null,
        source: 'github',
      },
      trackedSummary: {
        billableSeconds: 3600,
        billableShare: 1,
        lastActivityAt: '2026-05-02T10:00:00.000Z',
        totalSeconds: 3600,
      },
    });

    expect(result.accessScope).toBe('own-time');
    expect(result.capabilities.canManageTasks).toBe(false);
    expect(result.members).toEqual([]);
    expect(result.assignedMembersSummary).toBeNull();
    expect(result.trackedSummary).toMatchObject({
      totalSeconds: 3600,
      billableSeconds: 3600,
    });
    expect(result).not.toHaveProperty('memberCount');
  });

  it('rejects assigned-member summaries for own-time access', () => {
    const result = projectDetailResponseSchema.safeParse({
      ...baseProject,
      accessScope: 'own-time',
      capabilities: { canManageTasks: false },
      members: [],
      assignedMembersSummary: {
        count: 1,
        previewMembers: [],
        remainingCount: 1,
      },
      providerSummary: {
        externalKey: null,
        externalType: null,
        externalUrl: null,
        source: 'github',
      },
      trackedSummary: {
        billableSeconds: 3600,
        billableShare: 1,
        lastActivityAt: '2026-05-02T10:00:00.000Z',
        totalSeconds: 3600,
      },
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toContainEqual(
      expect.objectContaining({ path: ['assignedMembersSummary'] }),
    );
  });
});

describe('importGitHubProjectsSchema', () => {
  const baseBoard = {
    githubProjectId: 'PVT_kwDO',
  };

  it('carries per-project visibility and billable default', () => {
    const result = importGitHubProjectsSchema.parse({
      githubProjects: [
        { ...baseBoard, defaultBillableForTasks: false, visibility: 'public' },
      ],
    });

    expect(result.githubProjects[0]?.visibility).toBe('public');
    expect(result.githubProjects[0]?.defaultBillableForTasks).toBe(false);
  });

  it('leaves both settings undefined so the server keeps its defaults', () => {
    const result = importGitHubProjectsSchema.parse({
      githubProjects: [baseBoard],
    });

    expect(result.githubProjects[0]?.visibility).toBeUndefined();
    expect(result.githubProjects[0]?.defaultBillableForTasks).toBeUndefined();
    expect(result.githubProjects[0]?.githubRepos).toEqual([]);
  });

  it('rejects a visibility the projects table cannot store', () => {
    expect(() =>
      importGitHubProjectsSchema.parse({
        githubProjects: [{ ...baseBoard, visibility: 'internal' }],
      }),
    ).toThrow();
  });

  it.each(['owner', 'title', 'number', 'url'])(
    'refuses %s from the caller, because the server reads it from GitHub',
    (field) => {
      expect(() =>
        importGitHubProjectsSchema.parse({
          githubProjects: [{ ...baseBoard, [field]: 'anything' }],
        }),
      ).toThrow();
    },
  );
});
