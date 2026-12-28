import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { and, eq, exists, inArray, isNull, or, sql } from 'drizzle-orm';
import type {
  BackfillTaskBillableDefaultInput,
  BatchProjectTasksRequest,
  BatchProjectTasksResponse,
  CreateTaskInput,
  EnsureGitHubIssueTaskInput,
  GitHubIssueListQuery,
  GitHubRepositoryIssueListResponse,
  TaskListQuery,
  TaskBillableDefaultBackfillResponse,
  TaskResponse,
  UpdateTaskInput,
} from '@gitiempo/shared';
import { DRIZZLE } from '../../db/db.constants';
import type { DrizzleDB } from '../../db/db.types';
import {
  getPostgresError,
  POSTGRES_FOREIGN_KEY_VIOLATION,
} from '../../db/postgres-errors';
import type { AuthUser } from '../../auth/types/auth-user';
import { DomainError } from '../../commons/errors/domain-error';
import { parseGitHubIssueExternalKey } from '../../github/github-issue-external-key';
import { parseGitHubRepoKey } from '../../github/github-repo-key';
import { GithubService } from '../../github/services/github.service';
import { workspaceMembers } from '../../members/schemas/workspace-members.schema';
import { projectAssignments } from '../../projects/schemas/project-assignments.schema';
import { projects } from '../../projects/schemas/projects.schema';
import type { ProjectRow } from '../../projects/services/projects.service';
import { ProjectsService } from '../../projects/services/projects.service';
import { timeEntries } from '../../time-entries/schemas/time-entries.schema';
import {
  ownTaskTimeCondition,
  taskTrackingBlockReason,
} from '../../time-entries/tracking-access';
import { taskExternalRefs } from '../schemas/task-external-refs.schema';
import { taskRowSelection, tasks } from '../schemas/tasks.schema';
import { GithubTaskMaterializationService } from './github-task-materialization.service';

export type TaskRow = typeof tasks.$inferSelect;
type QueryExecutor = Pick<DrizzleDB, 'update'>;

interface TaskResponseRow extends TaskRow {
  githubIssueExternalKey: string | null;
}

@Injectable()
export class TasksService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly github: GithubService,
    private readonly githubTasks: GithubTaskMaterializationService,
    private readonly projects: ProjectsService,
  ) {}

  async batchReadProjectTasks(
    user: AuthUser,
    input: BatchProjectTasksRequest,
  ): Promise<BatchProjectTasksResponse> {
    const projectIds = input.projectIds.map((id) => id.toLowerCase());
    const fullAccess = or(
      eq(workspaceMembers.role, 'admin'),
      eq(projects.visibility, 'public'),
      exists(
        this.db
          .select({ id: projectAssignments.id })
          .from(projectAssignments)
          .where(
            and(
              eq(projectAssignments.workspaceId, user.workspaceId),
              eq(projectAssignments.projectId, projects.id),
              eq(projectAssignments.userId, user.sub),
            ),
          ),
      ),
    );
    const ownTimeAccess = and(
      eq(projects.trackingMode, 'external-reference'),
      exists(
        this.db
          .select({ id: timeEntries.id })
          .from(timeEntries)
          .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
          .where(
            and(
              eq(timeEntries.workspaceId, user.workspaceId),
              eq(timeEntries.userId, user.sub),
              eq(tasks.projectId, projects.id),
            ),
          ),
      ),
    );

    // Anchor the left joins on the current membership so missing membership
    // is distinct from an authorized request containing only unavailable IDs.
    const rows = await this.db
      .select({
        projectId: projects.id,
        scope: sql<
          'project' | 'own-time'
        >`case when ${fullAccess} then 'project' else 'own-time' end`,
        task: taskRowSelection,
        githubIssueExternalKey: taskExternalRefs.externalKey,
      })
      .from(workspaceMembers)
      .leftJoin(
        projects,
        and(
          eq(projects.workspaceId, user.workspaceId),
          eq(projects.isActive, true),
          inArray(projects.id, projectIds),
          or(fullAccess, ownTimeAccess),
        ),
      )
      .leftJoin(
        tasks,
        and(
          eq(tasks.workspaceId, user.workspaceId),
          eq(tasks.projectId, projects.id),
          eq(tasks.isActive, true),
          or(
            fullAccess,
            exists(
              this.db
                .select({ id: timeEntries.id })
                .from(timeEntries)
                .where(
                  ownTaskTimeCondition(user.workspaceId, user.sub, tasks.id),
                ),
            ),
          ),
        ),
      )
      .leftJoin(
        taskExternalRefs,
        and(
          eq(taskExternalRefs.workspaceId, user.workspaceId),
          eq(taskExternalRefs.projectId, projects.id),
          eq(taskExternalRefs.taskId, tasks.id),
          eq(taskExternalRefs.provider, 'github'),
          eq(taskExternalRefs.externalType, 'issue'),
        ),
      )
      .where(
        and(
          eq(workspaceMembers.userId, user.sub),
          eq(workspaceMembers.workspaceId, user.workspaceId),
        ),
      );

    if (rows.length === 0) throw new UnauthorizedException('Unauthorized');

    const available = new Map<
      string,
      { accessScope: 'project' | 'own-time'; tasks: Map<string, TaskResponse> }
    >();
    for (const row of rows) {
      if (!row.projectId) continue;
      let group = available.get(row.projectId);
      if (!group) {
        group = { accessScope: row.scope, tasks: new Map() };
        available.set(row.projectId, group);
      }
      if (row.task && !group.tasks.has(row.task.id)) {
        group.tasks.set(
          row.task.id,
          this.toResponse(row.task, row.githubIssueExternalKey, {
            scope: row.scope,
            canManageTasks: row.scope === 'project',
          }),
        );
      }
    }

    return {
      results: projectIds.map((projectId) => {
        const group = available.get(projectId);
        return group
          ? {
              projectId,
              accessScope: group.accessScope,
              tasks: [...group.tasks.values()],
            }
          : { projectId, unavailable: true };
      }),
    };
  }

  async listProjectTasks(
    user: AuthUser,
    projectId: string,
    query: TaskListQuery = { includeInactive: false },
  ): Promise<TaskResponse[]> {
    const access = await this.resolveProjectAccess(user, projectId);
    const { project } = access;
    if (!project.isActive) {
      throw new NotFoundException('Project not found');
    }

    const conditions = [
      eq(tasks.workspaceId, user.workspaceId),
      eq(tasks.projectId, project.id),
    ];

    if (!query.includeInactive) {
      conditions.push(eq(tasks.isActive, true));
    }
    if (access.scope === 'own-time') {
      conditions.push(
        exists(
          this.db
            .select({ id: timeEntries.id })
            .from(timeEntries)
            .where(
              and(
                eq(timeEntries.workspaceId, user.workspaceId),
                eq(timeEntries.userId, user.sub),
                eq(timeEntries.taskId, tasks.id),
              ),
            ),
        ),
      );
    }

    const rows = await this.db
      .select(this.taskResponseSelection())
      .from(tasks)
      .leftJoin(
        taskExternalRefs,
        and(
          eq(taskExternalRefs.workspaceId, user.workspaceId),
          eq(taskExternalRefs.projectId, project.id),
          eq(taskExternalRefs.taskId, tasks.id),
          eq(taskExternalRefs.provider, 'github'),
          eq(taskExternalRefs.externalType, 'issue'),
        ),
      )
      .where(and(...conditions));

    return rows.map((row) => this.toResponse(row, undefined, access));
  }

  async createTask(
    user: AuthUser,
    projectId: string,
    input: CreateTaskInput,
  ): Promise<TaskResponse> {
    const access = await this.resolveProjectAccess(user, projectId);
    if (access.scope === 'own-time')
      throw new NotFoundException('Project not found');
    const { project } = access;
    if (!project.isActive) {
      throw new UnprocessableEntityException('Project is inactive');
    }

    const [row] = await this.db
      .insert(tasks)
      .values({
        workspaceId: user.workspaceId,
        projectId: project.id,
        title: input.title,
        defaultBillableForTimeEntries:
          input.defaultBillableForTimeEntries ??
          project.defaultBillableForTasks,
      })
      .returning();
    if (!row) {
      throw DomainError.internal('task_create_failed', 'Failed to create task');
    }
    return this.toResponse(row, null, access);
  }

  async listProjectGitHubIssues(
    user: AuthUser,
    projectId: string,
    query: GitHubIssueListQuery,
  ): Promise<GitHubRepositoryIssueListResponse> {
    const access = await this.resolveProjectAccess(user, projectId);
    if (access.scope === 'own-time')
      throw new NotFoundException('Project not found');
    const { project } = access;
    if (!project.isActive) {
      throw new NotFoundException('Project not found');
    }

    const githubRepo = await this.githubTasks.findProjectRepoKey(
      user.workspaceId,
      project.id,
    );
    if (!githubRepo) {
      throw new NotFoundException('GitHub project not found');
    }

    const repoParts = parseGitHubRepoKey(githubRepo);
    if (!repoParts) {
      throw DomainError.internal(
        'github_repo_invalid',
        'GitHub repository reference is invalid',
      );
    }

    return this.github.listRepositoryIssues(
      user,
      repoParts.owner,
      repoParts.repo,
      query,
    );
  }

  async ensureGitHubIssueTask(
    user: AuthUser,
    input: EnsureGitHubIssueTaskInput,
  ): Promise<TaskResponse> {
    const project = await this.projects.requireVisibleProject(
      user,
      input.projectId,
    );
    if (!project.isActive) {
      throw new UnprocessableEntityException('Project is inactive');
    }

    const githubRepo = await this.githubTasks.findProjectRepoKey(
      user.workspaceId,
      project.id,
    );
    if (!githubRepo) {
      throw new NotFoundException('GitHub project not found');
    }

    const repoParts = parseGitHubRepoKey(githubRepo);
    if (!repoParts) {
      throw DomainError.internal(
        'github_repo_invalid',
        'GitHub repository reference is invalid',
      );
    }

    const issue = await this.github.getRepositoryIssue(
      user,
      repoParts.owner,
      repoParts.repo,
      input.issueNumber,
    );
    if (issue.state !== 'open') {
      throw new UnprocessableEntityException('GitHub issue is closed');
    }

    const issueKey = `${issue.repository.fullName}#${issue.number}`;

    const task = await this.db.transaction(async (tx) => {
      const nextTask = await this.githubTasks.findOrCreateTaskForIssue(tx, {
        workspaceId: user.workspaceId,
        projectId: project.id,
        issueKey,
        issueTitle: issue.title,
        defaultBillableForTimeEntries: project.defaultBillableForTasks,
      });
      if (!nextTask.isActive) {
        throw new UnprocessableEntityException('Task is inactive');
      }
      if (nextTask.status === 'closed') {
        throw new UnprocessableEntityException('Task is closed');
      }

      return nextTask;
    });

    return this.toResponse(task, issueKey, {
      scope: 'project',
      canManageTasks: true,
    });
  }

  async getTask(user: AuthUser, taskId: string): Promise<TaskResponse> {
    const { task, access } = await this.requireReadableTask(user, taskId);
    const githubIssueExternalKey = await this.findGitHubIssueExternalKey(
      user.workspaceId,
      task.id,
    );
    return this.toResponse(task, githubIssueExternalKey, access);
  }

  async updateTask(
    user: AuthUser,
    taskId: string,
    input: UpdateTaskInput,
  ): Promise<TaskResponse> {
    const { task, project, access } = await this.requireVisibleTask(
      user,
      taskId,
    );
    if (!project.isActive) {
      throw new UnprocessableEntityException('Project is inactive');
    }

    const updatedAt = new Date();
    const updateValues = {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.defaultBillableForTimeEntries !== undefined
        ? {
            defaultBillableForTimeEntries: input.defaultBillableForTimeEntries,
          }
        : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      updatedAt,
    };
    const shouldHandleTaskClose = input.status === 'closed';

    if (shouldHandleTaskClose) {
      const row = await this.db.transaction(async (tx) => {
        const lockedTask = await this.requireTaskRowForUpdate(
          tx,
          user.workspaceId,
          task.id,
        );
        const [updated] = await tx
          .update(tasks)
          .set(updateValues)
          .where(eq(tasks.id, lockedTask.id))
          .returning();

        if (!updated) throw new NotFoundException('Task not found');

        if (lockedTask.status !== 'closed') {
          await this.stopRunningEntriesForTask(
            tx,
            user.workspaceId,
            lockedTask.id,
            updatedAt,
          );
        }
        return updated;
      });

      const githubIssueExternalKey = await this.findGitHubIssueExternalKey(
        user.workspaceId,
        row.id,
      );
      return this.toResponse(row, githubIssueExternalKey, access);
    }

    const [row] = await this.db
      .update(tasks)
      .set(updateValues)
      .where(eq(tasks.id, task.id))
      .returning();

    if (!row) throw new NotFoundException('Task not found');
    const githubIssueExternalKey = await this.findGitHubIssueExternalKey(
      user.workspaceId,
      row.id,
    );
    return this.toResponse(row, githubIssueExternalKey, access);
  }

  async backfillBillableDefault(
    user: AuthUser,
    taskId: string,
    input: BackfillTaskBillableDefaultInput,
  ): Promise<TaskBillableDefaultBackfillResponse> {
    return this.db.transaction(async (tx) => {
      const { task, project } = await this.requireVisibleTask(user, taskId, tx);
      if (!project.isActive) {
        throw new UnprocessableEntityException('Project is inactive');
      }

      if (input.updateTimeEntries !== true) {
        throw new UnprocessableEntityException(
          'Task backfill requires selected time entries',
        );
      }

      const updatedEntries = await tx
        .update(timeEntries)
        .set({
          isBillable: task.defaultBillableForTimeEntries,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(timeEntries.workspaceId, user.workspaceId),
            eq(timeEntries.taskId, task.id),
          ),
        )
        .returning({ id: timeEntries.id });

      return {
        timeEntriesUpdated: updatedEntries.length,
      };
    });
  }

  async deleteTask(user: AuthUser, taskId: string): Promise<void> {
    const { task } = await this.requireVisibleTask(user, taskId);
    const [entry] = await this.db
      .select({ id: timeEntries.id })
      .from(timeEntries)
      .where(
        and(
          eq(timeEntries.workspaceId, user.workspaceId),
          eq(timeEntries.taskId, task.id),
        ),
      )
      .limit(1);

    if (entry) throw new ConflictException('Task has related time entries');

    try {
      const [deleted] = await this.db
        .delete(tasks)
        .where(
          and(eq(tasks.id, task.id), eq(tasks.workspaceId, user.workspaceId)),
        )
        .returning({ id: tasks.id });
      if (!deleted) throw new NotFoundException('Task not found');
    } catch (err) {
      this.handleTimeEntryReferenceConflict(err);
      throw err;
    }
  }

  async requireVisibleTask(
    user: AuthUser,
    taskId: string,
    db: Pick<DrizzleDB, 'select'> = this.db,
  ): Promise<{
    task: TaskRow;
    project: ProjectRow;
    access: Awaited<ReturnType<ProjectsService['resolveProjectAccess']>>;
  }> {
    const result = await this.requireReadableTask(user, taskId, db);
    if (result.access.scope === 'own-time') {
      throw new NotFoundException('Task not found');
    }
    return result;
  }

  async requireReadableTask(
    user: AuthUser,
    taskId: string,
    db: Pick<DrizzleDB, 'select'> = this.db,
  ): Promise<{
    task: TaskRow;
    project: ProjectRow;
    access: Awaited<ReturnType<ProjectsService['resolveProjectAccess']>>;
  }> {
    const [task] = await db
      .select(taskRowSelection)
      .from(tasks)
      .where(and(eq(tasks.id, taskId), eq(tasks.workspaceId, user.workspaceId)))
      .limit(1);
    if (!task) throw new NotFoundException('Task not found');
    const access = await this.resolveProjectAccess(user, task.projectId, db);
    if (access.scope === 'own-time') {
      const [ownEntry] = await db
        .select({ id: timeEntries.id })
        .from(timeEntries)
        .where(ownTaskTimeCondition(user.workspaceId, user.sub, task.id))
        .limit(1);
      if (!ownEntry) throw new NotFoundException('Task not found');
    }
    return { task, project: access.project, access };
  }

  async requireTrackableTask(
    user: AuthUser,
    taskId: string,
  ): Promise<{ task: TaskRow; project: ProjectRow }> {
    const result = await this.requireVisibleTask(user, taskId);
    this.assertTrackableTask(result.task, result.project);
    return result;
  }

  async requireTrackableTaskForUpdate(
    user: AuthUser,
    taskId: string,
    db: Pick<DrizzleDB, 'select'>,
  ): Promise<{ task: TaskRow; project: ProjectRow }> {
    const task = await this.requireTaskRowForUpdate(
      db,
      user.workspaceId,
      taskId,
    );
    const access = await this.resolveProjectAccess(user, task.projectId, db);
    if (access.scope === 'own-time') {
      const [ownEntry] = await db
        .select({ id: timeEntries.id })
        .from(timeEntries)
        .where(ownTaskTimeCondition(user.workspaceId, user.sub, task.id))
        .limit(1);
      if (!ownEntry) throw new NotFoundException('Task not found');
    }
    const project = access.project;

    this.assertTrackableTask(task, project);
    return { task, project };
  }

  private async requireTaskRow(
    db: Pick<DrizzleDB, 'select'>,
    workspaceId: string,
    projectId: string,
    taskId: string,
  ): Promise<TaskRow> {
    const [task] = await db
      .select(taskRowSelection)
      .from(tasks)
      .where(
        and(
          eq(tasks.id, taskId),
          eq(tasks.workspaceId, workspaceId),
          eq(tasks.projectId, projectId),
        ),
      )
      .limit(1);
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }

  private async resolveProjectAccess(
    user: AuthUser,
    projectId: string,
    db?: Pick<DrizzleDB, 'select'>,
  ): Promise<{
    project: ProjectRow;
    scope: 'project' | 'own-time';
    canManageTasks: boolean;
  }> {
    return db === undefined
      ? this.projects.resolveProjectAccess(user, projectId)
      : this.projects.resolveProjectAccess(user, projectId, db);
  }

  private taskResponseSelection() {
    return {
      id: tasks.id,
      workspaceId: tasks.workspaceId,
      projectId: tasks.projectId,
      title: tasks.title,
      status: tasks.status,
      defaultBillableForTimeEntries: tasks.defaultBillableForTimeEntries,
      isActive: tasks.isActive,
      createdAt: tasks.createdAt,
      updatedAt: tasks.updatedAt,
      githubIssueExternalKey: taskExternalRefs.externalKey,
    };
  }

  private toResponse(
    row: TaskRow | TaskResponseRow,
    githubIssueExternalKey?: string | null,
    access?: { scope: 'project' | 'own-time'; canManageTasks: boolean },
  ): TaskResponse {
    const resolvedGitHubIssueExternalKey =
      githubIssueExternalKey !== undefined
        ? githubIssueExternalKey
        : 'githubIssueExternalKey' in row
          ? row.githubIssueExternalKey
          : null;

    return {
      id: row.id,
      workspaceId: row.workspaceId,
      projectId: row.projectId,
      title: row.title,
      status: row.status,
      defaultBillableForTimeEntries: row.defaultBillableForTimeEntries,
      isActive: row.isActive,
      accessScope: access?.scope ?? 'project',
      capabilities: { canManageTasks: access?.canManageTasks ?? false },
      githubIssue: parseGitHubIssueExternalKey(resolvedGitHubIssueExternalKey),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async findGitHubIssueExternalKey(
    workspaceId: string,
    taskId: string,
  ): Promise<string | null> {
    const [row] = await this.db
      .select({ externalKey: taskExternalRefs.externalKey })
      .from(taskExternalRefs)
      .where(
        and(
          eq(taskExternalRefs.workspaceId, workspaceId),
          eq(taskExternalRefs.taskId, taskId),
          eq(taskExternalRefs.provider, 'github'),
          eq(taskExternalRefs.externalType, 'issue'),
        ),
      )
      .limit(1);

    return row?.externalKey ?? null;
  }

  private async stopRunningEntriesForTask(
    db: QueryExecutor,
    workspaceId: string,
    taskId: string,
    closedAt: Date,
  ): Promise<void> {
    const endedAt = sql<Date>`CASE
      WHEN ${closedAt}::timestamptz > ${timeEntries.startedAt}
        THEN ${closedAt}::timestamptz
      ELSE ${timeEntries.startedAt} + interval '1 second'
    END`;

    await db
      .update(timeEntries)
      .set({
        durationSeconds: sql<number>`GREATEST(
          1,
          FLOOR(EXTRACT(EPOCH FROM (${endedAt} - ${timeEntries.startedAt})))::integer
        )`,
        endedAt,
        updatedAt: endedAt,
      })
      .where(
        and(
          eq(timeEntries.workspaceId, workspaceId),
          eq(timeEntries.taskId, taskId),
          isNull(timeEntries.endedAt),
        ),
      );
  }

  private async requireTaskRowForUpdate(
    db: Pick<DrizzleDB, 'select'>,
    workspaceId: string,
    taskId: string,
  ): Promise<TaskRow> {
    const [task] = await db
      .select(taskRowSelection)
      .from(tasks)
      .where(and(eq(tasks.id, taskId), eq(tasks.workspaceId, workspaceId)))
      .limit(1)
      .for('update');
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }

  private assertTrackableTask(task: TaskRow, project: ProjectRow): void {
    if (!project.isActive) {
      throw new UnprocessableEntityException('Project is inactive');
    }
    const blockReason = taskTrackingBlockReason(task);
    if (blockReason) throw new UnprocessableEntityException(blockReason);
  }

  private handleTimeEntryReferenceConflict(error: unknown): void {
    const pgError = getPostgresError(error);
    if (
      pgError?.code === POSTGRES_FOREIGN_KEY_VIOLATION &&
      pgError.constraint === 'time_entries_task_id_tasks_id_fk'
    ) {
      throw new ConflictException('Task has related time entries');
    }
  }
}
