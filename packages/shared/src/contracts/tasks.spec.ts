import { describe, expect, it } from 'vitest';

import {
  backfillTaskBillableDefaultSchema,
  batchProjectTasksRequestSchema,
  batchProjectTasksResponseSchema,
  createTaskSchema,
  ensureGitHubIssueTaskSchema,
  taskListQuerySchema,
  taskBillableDefaultBackfillResponseSchema,
  taskResponseSchema,
  updateTaskSchema,
} from './tasks.js';

const baseTaskResponse = {
  id: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001',
  workspaceId: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9000',
  projectId: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002',
  title: 'Improve reports filters',
  status: 'open',
  defaultBillableForTimeEntries: true,
  isActive: true,
  accessScope: 'project',
  capabilities: { canManageTasks: true },
  createdAt: '2026-04-21T09:00:00.000Z',
  updatedAt: '2026-04-21T09:00:00.000Z',
} as const;

const secondProjectId = '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9003';
const thirdProjectId = '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9004';
const availableGroup = {
  projectId: baseTaskResponse.projectId,
  accessScope: 'project',
  tasks: [{ ...baseTaskResponse, githubIssue: null }],
} as const;

describe('batchProjectTasksRequestSchema', () => {
  it('accepts a nonempty UUID selection in any order', () => {
    for (const projectIds of [
      [baseTaskResponse.projectId],
      [secondProjectId, baseTaskResponse.projectId],
      [baseTaskResponse.projectId, secondProjectId],
    ]) {
      expect(batchProjectTasksRequestSchema.parse({ projectIds })).toEqual({ projectIds });
    }
  });

  it.each([
    {},
    { projectIds: [] },
    { projectIds: ['invalid'] },
    { projectIds: [baseTaskResponse.projectId, baseTaskResponse.projectId] },
    { projectIds: [baseTaskResponse.projectId, baseTaskResponse.projectId.toUpperCase()] },
    { projectIds: [baseTaskResponse.projectId], includeInactive: true },
  ])('rejects invalid batch input %j', (input) => {
    expect(batchProjectTasksRequestSchema.safeParse(input).success).toBe(false);
  });
});

describe('batchProjectTasksResponseSchema', () => {
  it('accepts reordered populated, empty and unavailable groups', () => {
    const response = {
      results: [
        { projectId: thirdProjectId, unavailable: true },
        availableGroup,
        { projectId: secondProjectId, accessScope: 'own-time', tasks: [] },
      ],
    };
    expect(batchProjectTasksResponseSchema.parse(response)).toEqual(response);
  });

  it.each([
    { ...availableGroup, unavailable: true },
    { ...availableGroup, unexpected: true },
    { ...availableGroup, tasks: [availableGroup.tasks[0], availableGroup.tasks[0]] },
    { ...availableGroup, tasks: [{ ...availableGroup.tasks[0], isActive: false }] },
    { ...availableGroup, tasks: [{ ...availableGroup.tasks[0], projectId: secondProjectId }] },
    {
      ...availableGroup,
      tasks: [{
        ...availableGroup.tasks[0],
        accessScope: 'own-time',
        capabilities: { canManageTasks: false },
      }],
    },
    { ...availableGroup, accessScope: 'own-time', tasks: [{ ...availableGroup.tasks[0], accessScope: 'own-time' }] },
    { ...availableGroup, tasks: [availableGroup.tasks[0], { ...availableGroup.tasks[0], id: thirdProjectId, workspaceId: secondProjectId }] },
  ])('rejects inconsistent group %j', (group) => {
    expect(batchProjectTasksResponseSchema.safeParse({ results: [group] }).success).toBe(false);
  });

  it('rejects extra envelope fields and repeated result IDs', () => {
    expect(batchProjectTasksResponseSchema.safeParse({ results: [availableGroup], other: true }).success).toBe(false);
    expect(batchProjectTasksResponseSchema.safeParse({
      results: [availableGroup, { projectId: availableGroup.projectId.toUpperCase(), unavailable: true }],
    }).success).toBe(false);
  });
});

describe('taskResponseSchema', () => {
  it('accepts synced github issue linkage on task responses', () => {
    const result = taskResponseSchema.parse({
      ...baseTaskResponse,
      githubIssue: {
        githubRepo: 'octo/repo',
        issueNumber: 184,
      },
    });

    expect(result.githubIssue).toEqual({
      githubRepo: 'octo/repo',
      issueNumber: 184,
    });
  });

  it('allows github issue linkage to be null', () => {
    const result = taskResponseSchema.parse({
      ...baseTaskResponse,
      githubIssue: null,
    });

    expect(result.githubIssue).toBeNull();
    expect(result.defaultBillableForTimeEntries).toBe(true);
  });

  it('marks own-time tasks as non-manageable', () => {
    const result = taskResponseSchema.parse({
      ...baseTaskResponse,
      accessScope: 'own-time',
      capabilities: { canManageTasks: false },
      githubIssue: null,
    });

    expect(result.accessScope).toBe('own-time');
    expect(result.capabilities).toEqual({ canManageTasks: false });
  });

  it('rejects own-time tasks with task-management capability', () => {
    const result = taskResponseSchema.safeParse({
      ...baseTaskResponse,
      accessScope: 'own-time',
      githubIssue: null,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toContainEqual(
      expect.objectContaining({
        path: ['capabilities', 'canManageTasks'],
      }),
    );
  });
});

describe('createTaskSchema', () => {
  it('accepts defaultBillableForTimeEntries', () => {
    const result = createTaskSchema.parse({
      defaultBillableForTimeEntries: false,
      title: 'Improve reports filters',
    });

    expect(result.defaultBillableForTimeEntries).toBe(false);
  });

  it('rejects non-boolean defaultBillableForTimeEntries', () => {
    const result = createTaskSchema.safeParse({
      defaultBillableForTimeEntries: 'false',
      title: 'Improve reports filters',
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([
      'defaultBillableForTimeEntries',
    ]);
  });
});

describe('taskListQuerySchema', () => {
  it('defaults to active tasks only', () => {
    expect(taskListQuerySchema.parse({})).toEqual({ includeInactive: false });
  });

  it('accepts string booleans from query parameters', () => {
    expect(taskListQuerySchema.parse({ includeInactive: 'true' })).toEqual({
      includeInactive: true,
    });
    expect(taskListQuerySchema.parse({ includeInactive: 'false' })).toEqual({
      includeInactive: false,
    });
  });
});

describe('ensureGitHubIssueTaskSchema', () => {
  it('accepts project-scoped github issue materialization input', () => {
    const result = ensureGitHubIssueTaskSchema.parse({
      projectId: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002',
      issueNumber: 184,
    });

    expect(result).toEqual({
      projectId: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002',
      issueNumber: 184,
    });
  });

  it('rejects client-supplied repository fields', () => {
    const result = ensureGitHubIssueTaskSchema.safeParse({
      githubRepo: 'octo/repo',
      issueNumber: 184,
      issueTitle: 'Client title',
    });

    expect(result.success).toBe(false);
  });
});

describe('updateTaskSchema', () => {
  it('accepts defaultBillableForTimeEntries as the only update field', () => {
    const result = updateTaskSchema.parse({
      defaultBillableForTimeEntries: false,
    });

    expect(result.defaultBillableForTimeEntries).toBe(false);
  });
});

describe('backfillTaskBillableDefaultSchema', () => {
  it('accepts selected time-entry backfill', () => {
    const result = backfillTaskBillableDefaultSchema.parse({
      updateTimeEntries: true,
    });

    expect(result.updateTimeEntries).toBe(true);
  });

  it('rejects unselected time-entry backfill', () => {
    const result = backfillTaskBillableDefaultSchema.safeParse({
      updateTimeEntries: false,
    });

    expect(result.success).toBe(false);
  });

  it('accepts backfill response count', () => {
    const result = taskBillableDefaultBackfillResponseSchema.parse({
      timeEntriesUpdated: 3,
    });

    expect(result.timeEntriesUpdated).toBe(3);
  });
});
