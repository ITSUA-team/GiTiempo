import { z } from 'zod';

import { syncedGitHubIssueSchema } from './github.js';
import {
  projectAccessScopeSchema,
  projectCapabilitiesSchema,
} from './projects.js';

export const taskStatusSchema = z.enum(['open', 'closed']);

export const taskResponseSchema = z.object({
  id: z.uuid(),
  workspaceId: z.uuid(),
  projectId: z.uuid(),
  title: z.string(),
  status: taskStatusSchema,
  defaultBillableForTimeEntries: z.boolean(),
  isActive: z.boolean(),
  accessScope: projectAccessScopeSchema,
  capabilities: projectCapabilitiesSchema,
  githubIssue: syncedGitHubIssueSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
}).superRefine((data, ctx) => {
  if (data.accessScope === 'own-time' && data.capabilities.canManageTasks) {
    ctx.addIssue({
      code: 'custom',
      message: 'Own-time access cannot manage tasks',
      path: ['capabilities', 'canManageTasks'],
    });
  }
});

export const taskListResponseSchema = z.array(taskResponseSchema);

export const batchProjectTasksRequestSchema = z
  .object({
    projectIds: z.array(z.uuid()).min(1),
  })
  .strict()
  .superRefine(({ projectIds }, ctx) => {
    const seen = new Set<string>();
    projectIds.forEach((id, index) => {
      const normalized = id.toLowerCase();
      if (seen.has(normalized)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Duplicate project ID',
          path: ['projectIds', index],
        });
      }
      seen.add(normalized);
    });
  });

export const batchProjectTasksResultSchema = z.union([
  z.object({
    projectId: z.uuid(),
    accessScope: projectAccessScopeSchema,
    tasks: taskListResponseSchema,
  }).strict(),
  z.object({
    projectId: z.uuid(),
    unavailable: z.literal(true),
  }).strict(),
]);

export const batchProjectTasksResponseSchema = z
  .object({
    results: z.array(batchProjectTasksResultSchema).min(1),
  })
  .strict()
  .superRefine(({ results }, ctx) => {
    const projects = new Set<string>();
    const tasks = new Set<string>();
    let workspaceId: string | undefined;

    results.forEach((result, groupIndex) => {
      const projectId = result.projectId.toLowerCase();
      if (projects.has(projectId)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Duplicate project result',
          path: ['results', groupIndex, 'projectId'],
        });
      }
      projects.add(projectId);
      if ('unavailable' in result) return;

      result.tasks.forEach((task, taskIndex) => {
        const taskId = task.id.toLowerCase();
        const taskWorkspaceId = task.workspaceId.toLowerCase();
        workspaceId ??= taskWorkspaceId;
        if (
          tasks.has(taskId) ||
          !task.isActive ||
          task.projectId.toLowerCase() !== projectId ||
          taskWorkspaceId !== workspaceId ||
          task.accessScope !== result.accessScope
        ) {
          ctx.addIssue({
            code: 'custom',
            message: 'Duplicate or inconsistent task in batch result',
            path: ['results', groupIndex, 'tasks', taskIndex],
          });
        }
        tasks.add(taskId);
      });
    });
  });

export const taskListQuerySchema = z
  .object({
    includeInactive: z
      .preprocess((value) => {
        if (value === 'true') return true;
        if (value === 'false') return false;
        return value;
      }, z.boolean())
      .optional()
      .default(false),
  })
  .strict();

export const createTaskSchema = z
  .object({
    title: z.string().min(1).max(500),
    defaultBillableForTimeEntries: z.boolean().optional(),
  })
  .strict();

export const ensureGitHubIssueTaskSchema = z
  .object({
    projectId: z.uuid(),
    issueNumber: z.number().int().positive(),
  })
  .strict();

export const updateTaskSchema = z
  .object({
    title: z.string().min(1).max(500).optional(),
    status: taskStatusSchema.optional(),
    defaultBillableForTimeEntries: z.boolean().optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.title !== undefined ||
      data.status !== undefined ||
      data.defaultBillableForTimeEntries !== undefined ||
      data.isActive !== undefined,
    {
      message: 'At least one field must be provided',
      path: [],
    },
  );

export const backfillTaskBillableDefaultSchema = z
  .object({
    updateTimeEntries: z.literal(true),
  })
  .strict();

export const taskBillableDefaultBackfillResponseSchema = z.object({
  timeEntriesUpdated: z.number().int().min(0),
});

export type TaskStatus = z.infer<typeof taskStatusSchema>;
export type TaskResponse = z.infer<typeof taskResponseSchema>;
export type TaskListResponse = z.infer<typeof taskListResponseSchema>;
export type BatchProjectTasksRequest = z.infer<typeof batchProjectTasksRequestSchema>;
export type BatchProjectTasksResult = z.infer<typeof batchProjectTasksResultSchema>;
export type BatchProjectTasksResponse = z.infer<typeof batchProjectTasksResponseSchema>;
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;
export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type EnsureGitHubIssueTaskInput = z.infer<
  typeof ensureGitHubIssueTaskSchema
>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type BackfillTaskBillableDefaultInput = z.infer<
  typeof backfillTaskBillableDefaultSchema
>;
export type TaskBillableDefaultBackfillResponse = z.infer<
  typeof taskBillableDefaultBackfillResponseSchema
>;
