import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  and,
  eq,
  exists,
  gte,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type {
  BackfillProjectBillableDefaultInput,
  CreateProjectAssignmentInput,
  CreateProjectInput,
  ManagementProjectSummaryResponse,
  MyProjectSummaryResponse,
  OrganizationIdQuery,
  ProjectAssignedMembersSummary,
  ProjectAssignmentResponse,
  ProjectDetailResponse,
  ProjectMember,
  ProjectBillableDefaultBackfillResponse,
  ProjectOrganizationSummary,
  ProjectProviderSummary,
  ProjectResponse,
  ProjectSource,
  ProjectTrackedSummary,
  UpdateProjectInput,
} from '@gitiempo/shared';
import { projectMemberSchema } from '@gitiempo/shared';
import type { AuthUser } from '../../auth/types/auth-user';
import { startOfUtcIsoWeek, startOfUtcMonth } from '../../common/time';
import { DomainError } from '../../commons/errors/domain-error';
import { DRIZZLE } from '../../db/db.constants';
import type { DrizzleDB } from '../../db/db.types';
import { MembersService } from '../../members/services/members.service';
import { workspaceMembers } from '../../members/schemas/workspace-members.schema';
import {
  workspaceOrganizations,
  type OrganizationClassification,
} from '../../organizations/schemas/workspace-organizations.schema';
import { tasks } from '../../tasks/schemas/tasks.schema';
import { timeEntries } from '../../time-entries/schemas/time-entries.schema';
import { users } from '../../users/schemas/users.schema';
import { projectAssignments } from '../schemas/project-assignments.schema';
import { projectExternalRefs } from '../schemas/project-external-refs.schema';
import { projectRowSelection, projects } from '../schemas/projects.schema';
import {
  describeGitHubRestoreConflict,
  describeProjectNameConflict,
  findActiveProjectNameConflict,
  lockProjectNamespace,
  resolveAvailableProjectName,
  type ProjectNameExecutor,
} from '../project-name-policy';
import { stopRunningEntriesForProjectIds } from '../stop-running-entries';

export type ProjectRow = typeof projects.$inferSelect;
export type ProjectAccessScope = 'project' | 'own-time';
export interface ProjectAccess {
  project: ProjectRow;
  scope: ProjectAccessScope;
  canManageTasks: boolean;
}
type ProjectResponseRow = ProjectRow & {
  source: ProjectSource;
  referenceProvenance: 'provider-verified' | 'user-supplied' | null;
  totalSeconds: number | string | null;
  members?: unknown;
  organization?: {
    id: string | null;
    classification: OrganizationClassification | null;
    displayNameOverride: string | null;
    normalizedLogin: string | null;
  } | null;
};
type ProjectAssignmentRow = Omit<ProjectAssignmentResponse, 'assignedAt'> & {
  assignedAt: Date;
};
type UpdateCountExecutor = Pick<DrizzleDB, 'update'>;

@Injectable()
export class ProjectsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly members: MembersService,
  ) {}

  async listProjects(
    user: AuthUser,
    organizationId: OrganizationIdQuery,
  ): Promise<ProjectResponse[]> {
    const membership = await this.members.requireActiveMembership(
      user.sub,
      user.workspaceId,
    );

    if (membership.role === 'admin') {
      const rows = await this.db
        .select(this.projectResponseSelection())
        .from(projects)
        .leftJoin(
          workspaceOrganizations,
          eq(workspaceOrganizations.id, projects.organizationId),
        )
        .where(
          and(
            eq(projects.workspaceId, user.workspaceId),
            this.organizationIdFilter(organizationId),
          ),
        );
      return rows.map((row) => this.toProjectResponse(row, undefined, true));
    }

    const rows = await this.db
      .select(this.projectResponseSelection())
      .from(projects)
      .leftJoin(
        projectAssignments,
        and(
          eq(projectAssignments.projectId, projects.id),
          eq(projectAssignments.userId, user.sub),
        ),
      )
      .leftJoin(
        workspaceOrganizations,
        eq(workspaceOrganizations.id, projects.organizationId),
      )
      .where(
        and(
          eq(projects.workspaceId, user.workspaceId),
          eq(projects.isActive, true),
          or(
            eq(projects.visibility, 'public'),
            eq(projectAssignments.userId, user.sub),
          ),
          this.organizationIdFilter(organizationId),
        ),
      );

    const fullProjectIds = new Set(rows.map((row) => row.id));
    const ownRows = await this.db
      .select(this.projectResponseSelection())
      .from(projects)
      .leftJoin(
        workspaceOrganizations,
        eq(workspaceOrganizations.id, projects.organizationId),
      )
      .where(
        and(
          eq(projects.workspaceId, user.workspaceId),
          eq(projects.trackingMode, 'external-reference'),
          eq(projects.isActive, true),
          this.organizationIdFilter(organizationId),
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
        ),
      );

    const scopedOwnRows = await Promise.all(
      ownRows
        .filter((row) => !fullProjectIds.has(row.id))
        .map(async (row) =>
          this.toOwnTimeProjectResponse(
            row,
            await this.getTrackedSummary(user.workspaceId, row.id, user.sub),
          ),
        ),
    );

    return [
      ...rows.map((row) => this.toProjectResponse(row, undefined, true)),
      ...scopedOwnRows,
    ];
  }

  async getManagementSummary(
    user: AuthUser,
    organizationId: OrganizationIdQuery,
  ): Promise<ManagementProjectSummaryResponse> {
    const membership = await this.members.requireRole(
      user.sub,
      user.workspaceId,
      ['admin', 'pm'],
    );

    const conditions: SQL[] = [
      eq(projects.workspaceId, user.workspaceId),
      eq(projects.isActive, true),
    ];
    if (membership.role !== 'admin') {
      conditions.push(this.visibleNonAdminProjectCondition(user.sub));
    }
    const organizationFilter = this.organizationIdFilter(organizationId);
    if (organizationFilter) {
      conditions.push(organizationFilter);
    }

    const [row] = await this.db
      .select({
        activeProjects: sql<number>`COUNT(DISTINCT ${projects.id})`,
        privateProjects: sql<number>`COUNT(DISTINCT ${projects.id}) FILTER (WHERE ${projects.visibility} = 'private')`,
        publicProjects: sql<number>`COUNT(DISTINCT ${projects.id}) FILTER (WHERE ${projects.visibility} = 'public')`,
      })
      .from(projects)
      .leftJoin(
        projectAssignments,
        and(
          eq(projectAssignments.projectId, projects.id),
          eq(projectAssignments.userId, user.sub),
        ),
      )
      .where(and(...conditions));

    return {
      activeProjects: toNumber(row?.activeProjects),
      privateProjects: toNumber(row?.privateProjects),
      publicProjects: toNumber(row?.publicProjects),
    };
  }

  async getMySummary(user: AuthUser): Promise<MyProjectSummaryResponse> {
    const membership = await this.members.requireActiveMembership(
      user.sub,
      user.workspaceId,
    );

    const visibleConditions: SQL[] = [
      eq(projects.workspaceId, user.workspaceId),
      eq(projects.isActive, true),
    ];
    if (membership.role !== 'admin') {
      visibleConditions.push(
        this.summaryVisibleNonAdminProjectCondition(user.sub),
      );
    }

    const [visibleRow] = await this.db
      .select({ value: sql<number>`COUNT(DISTINCT ${projects.id})` })
      .from(projects)
      .leftJoin(
        projectAssignments,
        and(
          eq(projectAssignments.projectId, projects.id),
          eq(projectAssignments.userId, user.sub),
        ),
      )
      .where(and(...visibleConditions));

    const now = new Date();
    const weekStart = startOfUtcIsoWeek(now);
    const monthStart = startOfUtcMonth(now);
    const earliestStart =
      weekStart.getTime() < monthStart.getTime() ? weekStart : monthStart;
    const [hoursRow] = await this.db
      .select({
        trackedHoursWeek: sql<number>`COALESCE(SUM(CASE WHEN ${timeEntries.startedAt} >= ${weekStart} THEN ${timeEntries.durationSeconds} ELSE 0 END), 0)::double precision / 3600`,
        trackedHoursMonth: sql<number>`COALESCE(SUM(CASE WHEN ${timeEntries.startedAt} >= ${monthStart} THEN ${timeEntries.durationSeconds} ELSE 0 END), 0)::double precision / 3600`,
      })
      .from(timeEntries)
      .where(
        and(
          eq(timeEntries.workspaceId, user.workspaceId),
          eq(timeEntries.userId, user.sub),
          isNotNull(timeEntries.durationSeconds),
          gte(timeEntries.startedAt, earliestStart),
          lt(timeEntries.startedAt, now),
        ),
      );

    return {
      visibleProjects: toNumber(visibleRow?.value),
      trackedHoursWeek: toNumber(hoursRow?.trackedHoursWeek),
      trackedHoursMonth: toNumber(hoursRow?.trackedHoursMonth),
    };
  }

  async createProject(
    user: AuthUser,
    input: CreateProjectInput,
  ): Promise<ProjectResponse> {
    const membership = await this.members.requireRole(
      user.sub,
      user.workspaceId,
      ['admin', 'pm'],
    );

    const createValues = {
      workspaceId: user.workspaceId,
      name: input.name,
      description: input.description ?? null,
      color: input.color ?? null,
      visibility: input.visibility ?? 'private',
      defaultBillableForTasks: input.defaultBillableForTasks ?? true,
      timeRoundingStepMinutes: input.timeRoundingStepMinutes ?? null,
    };

    const row = await this.db.transaction(async (tx) => {
      // The advisory namespace lock must precede the organization FOR UPDATE
      // below to match the import path's lock order; the inverted order lets
      // concurrent create/import transactions deadlock.
      await lockProjectNamespace(tx, user.workspaceId);
      const organizationId = await this.requireOrganizationInWorkspace(
        tx,
        user.workspaceId,
        input.organizationId,
      );
      await this.requireNameAvailable(tx, user.workspaceId, input.name, null);

      const inserted = (
        await tx
          .insert(projects)
          .values({ ...createValues, organizationId })
          .returning()
      )[0]!;

      if (membership.role !== 'admin') {
        await tx.insert(projectAssignments).values({
          workspaceId: user.workspaceId,
          projectId: inserted.id,
          userId: user.sub,
          assignedBy: user.sub,
        });
      }

      return inserted;
    });

    const response = await this.findProjectResponseInWorkspace(
      user.workspaceId,
      row.id,
    );
    if (!response) {
      throw DomainError.internal(
        'project_create_response_missing',
        'Failed to fetch created project',
      );
    }
    return this.toProjectResponse(response, undefined, true);
  }

  async getProject(
    user: AuthUser,
    projectId: string,
  ): Promise<ProjectDetailResponse> {
    const access = await this.resolveProjectAccess(user, projectId);
    const { project } = access;
    const row = await this.findProjectResponseInWorkspace(
      user.workspaceId,
      project.id,
    );
    if (!row) throw new NotFoundException('Project not found');
    if (access.scope === 'own-time') {
      const [providerSummary, trackedSummary] = await Promise.all([
        this.getProviderSummary(user.workspaceId, project.id, row.source),
        this.getTrackedSummary(user.workspaceId, project.id, user.sub),
      ]);
      return {
        ...this.toOwnTimeProjectResponse(row, trackedSummary),
        providerSummary,
        trackedSummary,
        assignedMembersSummary: null,
      };
    }
    const [
      providerSummary,
      trackedSummary,
      hasExistingTasks,
      hasExistingTimeEntries,
    ] = await Promise.all([
      this.getProviderSummary(user.workspaceId, project.id, row.source),
      this.getTrackedSummary(user.workspaceId, project.id, null),
      this.hasProjectTasks(user.workspaceId, project.id),
      this.hasProjectTimeEntries(user.workspaceId, project.id),
    ]);
    const members = this.parseProjectMembers(row.members);
    return {
      ...this.toProjectResponse(row, members, access.canManageTasks),
      providerSummary,
      trackedSummary,
      assignedMembersSummary: this.toAssignedMembersSummary(members),
      hasExistingTasks,
      hasExistingTimeEntries,
    };
  }

  private async requireNameAvailable(
    executor: ProjectNameExecutor,
    workspaceId: string,
    name: string,
    excludeProjectId: string | null,
  ): Promise<void> {
    const taken = await findActiveProjectNameConflict(
      executor,
      workspaceId,
      name,
      excludeProjectId,
    );

    if (taken) {
      throw new ConflictException(describeProjectNameConflict(taken.name));
    }
  }

  /**
   * Resolves the stored GitHub association and the name an update applies,
   * including the reactivation guards, so updateProject stays a linear
   * guard → resolve → apply chain. The order inside is behavior, not
   * preference: the GitHub 422 precedes restore handling, the restore
   * conflict check keys off the stored name regardless of a supplied name,
   * and the unchanged-name skip applies only outside reactivations.
   */
  private async resolveProjectUpdateName(
    tx: Pick<DrizzleDB, 'select' | 'execute'>,
    user: AuthUser,
    project: ProjectRow,
    input: UpdateProjectInput,
    isReactivating: boolean,
  ): Promise<string | null> {
    let nextName = input.name ?? null;

    // The association comes from the stored external-reference row alone:
    // a linked name is immutable, so a reactivation PATCH repeating it must
    // not be mistaken for a rename request.
    const isGitHubProject =
      (nextName !== null || isReactivating) &&
      (await this.hasStoredGitHubReference(tx, user.workspaceId, project.id));
    if (
      isGitHubProject &&
      input.name !== undefined &&
      input.name !== project.name
    ) {
      throw new UnprocessableEntityException(
        'GitHub project names cannot be changed in GiTiempo',
      );
    }

    if (nextName !== null || isReactivating) {
      // Same lock order as create/import: the advisory namespace lock
      // precedes the organization FOR UPDATE in the reactivation guard
      // below, so no project write path can circular-wait on both locks.
      await lockProjectNamespace(tx, user.workspaceId);
    }

    if (isReactivating) {
      // Reactivation counts as (re)assignment: a project whose organization
      // was archived after it was must not come back active under it.
      await this.requireOrganizationInWorkspace(
        tx,
        user.workspaceId,
        project.organizationId,
      );
      if (isGitHubProject) {
        // Restores never auto-rename a GitHub project: the guard keys off
        // the stored name whether or not the request repeats it, so the
        // conflicting active project is renamed first instead.
        const conflict = await findActiveProjectNameConflict(
          tx,
          user.workspaceId,
          project.name,
          project.id,
        );
        if (conflict) {
          throw new ConflictException(
            describeGitHubRestoreConflict(conflict.name, project.name),
          );
        }
      } else if (nextName === null) {
        const available = await resolveAvailableProjectName(
          tx,
          user.workspaceId,
          project.name,
        );

        nextName = available === project.name ? null : available;
      } else {
        await this.requireNameAvailable(
          tx,
          user.workspaceId,
          nextName,
          project.id,
        );
      }
    } else if (
      nextName !== null &&
      nextName.toLowerCase() !== project.name.toLowerCase()
    ) {
      // An unchanged name (case-insensitive) keeps its own name: no
      // conflict check, so an archived project saves cleanly under a name
      // an active project currently holds. The requested casing is kept.
      await this.requireNameAvailable(
        tx,
        user.workspaceId,
        nextName,
        project.id,
      );
    }

    return nextName;
  }

  async updateProject(
    user: AuthUser,
    projectId: string,
    input: UpdateProjectInput,
  ): Promise<ProjectResponse> {
    const row = await this.db.transaction(async (tx) => {
      // FOR UPDATE pins the read against a concurrent archiveOrganization: the
      // archive either commits first (the fresh isActive=false routes into the
      // reactivation guard below) or waits behind this transaction, so the
      // unconditional UPDATE below can no longer revive a project while its
      // organization is being archived.
      const project = await this.requireProjectForUpdate(
        user,
        projectId,
        tx,
        true,
      );
      if (
        project.trackingMode === 'external-reference' &&
        input.visibility === 'public'
      ) {
        throw new UnprocessableEntityException(
          'External reference projects must remain private',
        );
      }

      const isReactivating = input.isActive === true && !project.isActive;
      const nextName = await this.resolveProjectUpdateName(
        tx,
        user,
        project,
        input,
        isReactivating,
      );

      const [updated] = await tx
        .update(projects)
        .set({
          ...(nextName !== null ? { name: nextName } : {}),
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
          ...(input.color !== undefined ? { color: input.color } : {}),
          ...(input.visibility !== undefined
            ? { visibility: input.visibility }
            : {}),
          ...(input.defaultBillableForTasks !== undefined
            ? { defaultBillableForTasks: input.defaultBillableForTasks }
            : {}),
          ...(input.timeRoundingStepMinutes !== undefined
            ? { timeRoundingStepMinutes: input.timeRoundingStepMinutes }
            : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(projects.id, projectId),
            eq(projects.workspaceId, user.workspaceId),
          ),
        )
        .returning();

      if (!updated) throw new NotFoundException('Project not found');

      if (input.isActive === false && project.isActive) {
        await this.stopRunningEntriesForProject(
          tx,
          user.workspaceId,
          project.id,
          updated.updatedAt,
        );
      }
      return updated;
    });

    const response = await this.findProjectResponseInWorkspace(
      user.workspaceId,
      row.id,
    );
    if (!response) throw new NotFoundException('Project not found');
    return this.toProjectResponse(response, undefined, true);
  }

  async backfillBillableDefault(
    user: AuthUser,
    projectId: string,
    input: BackfillProjectBillableDefaultInput,
  ): Promise<ProjectBillableDefaultBackfillResponse> {
    return this.db.transaction(async (tx) => {
      const project = await this.requireProjectForUpdate(user, projectId, tx);
      let { defaultBillableForTasks } = project;
      if (input.updateTasks === true && input.updateTimeEntries === true) {
        // Serialize with managed edits before locking tasks and entries in reverse order.
        const [locked] = await tx
          .select({ defaultBillableForTasks: projects.defaultBillableForTasks })
          .from(projects)
          .where(
            and(
              eq(projects.id, project.id),
              eq(projects.workspaceId, user.workspaceId),
            ),
          )
          .for('no key update');
        if (!locked) throw new NotFoundException('Project not found');
        defaultBillableForTasks = locked.defaultBillableForTasks;
      }
      const updatedAt = new Date();
      let tasksUpdated = 0;
      let timeEntriesUpdated = 0;

      if (input.updateTasks === true) {
        tasksUpdated = await this.updateProjectTasksBillableDefault(
          tx,
          user.workspaceId,
          project.id,
          defaultBillableForTasks,
          updatedAt,
        );
      }

      if (input.updateTimeEntries === true) {
        timeEntriesUpdated = await this.updateProjectTimeEntriesBillableDefault(
          tx,
          user.workspaceId,
          project.id,
          defaultBillableForTasks,
          updatedAt,
        );
      }

      return { tasksUpdated, timeEntriesUpdated };
    });
  }

  async listAssignments(
    user: AuthUser,
    projectId: string,
  ): Promise<ProjectAssignmentResponse[]> {
    await this.members.requireAdmin(user.sub, user.workspaceId);
    await this.requireProjectInWorkspace(user.workspaceId, projectId);

    const rows = await this.db
      .select({
        id: projectAssignments.id,
        workspaceId: projectAssignments.workspaceId,
        projectId: projectAssignments.projectId,
        userId: projectAssignments.userId,
        email: users.email,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
        role: workspaceMembers.role,
        assignedBy: projectAssignments.assignedBy,
        assignedAt: projectAssignments.assignedAt,
      })
      .from(projectAssignments)
      .innerJoin(users, eq(users.id, projectAssignments.userId))
      .innerJoin(
        workspaceMembers,
        and(
          eq(workspaceMembers.workspaceId, projectAssignments.workspaceId),
          eq(workspaceMembers.userId, projectAssignments.userId),
        ),
      )
      .where(
        and(
          eq(projectAssignments.workspaceId, user.workspaceId),
          eq(projectAssignments.projectId, projectId),
        ),
      );

    return rows.map((row) => this.toAssignmentResponse(row));
  }

  async createAssignment(
    user: AuthUser,
    projectId: string,
    input: CreateProjectAssignmentInput,
  ): Promise<ProjectAssignmentResponse> {
    await this.members.requireAdmin(user.sub, user.workspaceId);

    return this.db.transaction(async (tx) => {
      const project = await this.findProjectInWorkspace(
        user.workspaceId,
        projectId,
        tx,
      );
      if (!project) throw new NotFoundException('Project not found');

      const [membership] = await tx
        .select({ role: workspaceMembers.role })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, user.workspaceId),
            eq(workspaceMembers.userId, input.userId),
          ),
        )
        .limit(1);

      if (!membership) throw new NotFoundException('Member not found');
      if (membership.role === 'admin') {
        throw new UnprocessableEntityException(
          'Admins do not need project assignments',
        );
      }

      const [existing] = await tx
        .select({ id: projectAssignments.id })
        .from(projectAssignments)
        .where(
          and(
            eq(projectAssignments.projectId, project.id),
            eq(projectAssignments.userId, input.userId),
          ),
        )
        .limit(1);
      if (existing) throw new ConflictException('Project assignment exists');

      const created = (
        await tx
          .insert(projectAssignments)
          .values({
            workspaceId: user.workspaceId,
            projectId: project.id,
            userId: input.userId,
            assignedBy: user.sub,
          })
          .returning()
      )[0]!;

      const [row] = await tx
        .select({
          id: projectAssignments.id,
          workspaceId: projectAssignments.workspaceId,
          projectId: projectAssignments.projectId,
          userId: projectAssignments.userId,
          email: users.email,
          displayName: users.displayName,
          avatarUrl: users.avatarUrl,
          role: workspaceMembers.role,
          assignedBy: projectAssignments.assignedBy,
          assignedAt: projectAssignments.assignedAt,
        })
        .from(projectAssignments)
        .innerJoin(users, eq(users.id, projectAssignments.userId))
        .innerJoin(
          workspaceMembers,
          and(
            eq(workspaceMembers.workspaceId, projectAssignments.workspaceId),
            eq(workspaceMembers.userId, projectAssignments.userId),
          ),
        )
        .where(eq(projectAssignments.id, created.id))
        .limit(1);

      if (!row) {
        throw DomainError.internal(
          'project_assignment_response_missing',
          'Failed to load project assignment',
        );
      }
      return this.toAssignmentResponse(row);
    });
  }

  async removeAssignment(
    user: AuthUser,
    projectId: string,
    targetUserId: string,
  ): Promise<void> {
    await this.members.requireAdmin(user.sub, user.workspaceId);
    await this.requireProjectInWorkspace(user.workspaceId, projectId);

    const [row] = await this.db
      .delete(projectAssignments)
      .where(
        and(
          eq(projectAssignments.workspaceId, user.workspaceId),
          eq(projectAssignments.projectId, projectId),
          eq(projectAssignments.userId, targetUserId),
        ),
      )
      .returning({ id: projectAssignments.id });
    if (!row) throw new NotFoundException('Project assignment not found');
  }

  async requireVisibleProject(
    user: AuthUser,
    projectId: string,
    db: Pick<DrizzleDB, 'select'> = this.db,
  ): Promise<ProjectRow> {
    const membership = await this.members.requireActiveMembership(
      user.sub,
      user.workspaceId,
    );
    if (membership.role === 'admin') {
      return this.requireProjectInWorkspace(user.workspaceId, projectId, db);
    }

    const [row] = await db
      .select({ project: projects })
      .from(projects)
      .leftJoin(
        projectAssignments,
        and(
          eq(projectAssignments.projectId, projects.id),
          eq(projectAssignments.userId, user.sub),
        ),
      )
      .where(
        and(
          eq(projects.id, projectId),
          eq(projects.workspaceId, user.workspaceId),
          eq(projects.isActive, true),
          this.visibleNonAdminProjectCondition(user.sub),
        ),
      )
      .limit(1);

    if (!row) throw new NotFoundException('Project not found');
    return row.project;
  }

  /**
   * Resolves a read scope without reusing it for mutations. An external
   * project can be visible through the caller's own time entries, but that
   * derived visibility never grants shared project operations.
   */
  async resolveProjectAccess(
    user: AuthUser,
    projectId: string,
    db: Pick<DrizzleDB, 'select'> = this.db,
  ): Promise<ProjectAccess> {
    const membership = await this.members.requireActiveMembership(
      user.sub,
      user.workspaceId,
    );
    const project = await this.requireProjectInWorkspace(
      user.workspaceId,
      projectId,
      db,
    );
    if (membership.role === 'admin') {
      return { project, scope: 'project', canManageTasks: true };
    }

    if (!project.isActive) throw new NotFoundException('Project not found');

    const [assignment] = await db
      .select({ id: projectAssignments.id })
      .from(projectAssignments)
      .where(
        and(
          eq(projectAssignments.workspaceId, user.workspaceId),
          eq(projectAssignments.projectId, project.id),
          eq(projectAssignments.userId, user.sub),
        ),
      )
      .limit(1);
    if (project.visibility === 'public' || assignment) {
      return {
        project,
        scope: 'project',
        // These users already have the established task-management routes for
        // a project they can see. Keep the capability aligned with that API.
        canManageTasks: true,
      };
    }

    if (project.trackingMode !== 'external-reference') {
      throw new NotFoundException('Project not found');
    }
    const [ownEntry] = await db
      .select({ id: timeEntries.id })
      .from(timeEntries)
      .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
      .where(
        and(
          eq(timeEntries.workspaceId, user.workspaceId),
          eq(timeEntries.userId, user.sub),
          eq(tasks.projectId, project.id),
        ),
      )
      .limit(1);
    if (!ownEntry) throw new NotFoundException('Project not found');
    return { project, scope: 'own-time', canManageTasks: false };
  }

  private async requireProjectForUpdate(
    user: AuthUser,
    projectId: string,
    db: Pick<DrizzleDB, 'select'> = this.db,
    lockProjectRow = false,
  ): Promise<ProjectRow> {
    const membership = await this.members.requireActiveMembership(
      user.sub,
      user.workspaceId,
    );
    if (membership.role === 'admin') {
      return this.requireProjectInWorkspace(
        user.workspaceId,
        projectId,
        db,
        lockProjectRow,
      );
    }

    // General-info updates are admin-only, but a non-admin still learns 404
    // for projects they cannot see (unassigned private or inactive) instead
    // of a revealing 403.
    await this.requireVisibleProject(user, projectId, db);
    throw new ForbiddenException('Only workspace admins can update projects');
  }

  private async hasStoredGitHubReference(
    executor: ProjectNameExecutor,
    workspaceId: string,
    projectId: string,
  ): Promise<boolean> {
    const [row] = await executor
      .select({ id: projectExternalRefs.id })
      .from(projectExternalRefs)
      .where(
        and(
          eq(projectExternalRefs.workspaceId, workspaceId),
          eq(projectExternalRefs.projectId, projectId),
          eq(projectExternalRefs.provider, 'github'),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  private async requireProjectInWorkspace(
    workspaceId: string,
    projectId: string,
    db: Pick<DrizzleDB, 'select'> = this.db,
    lockForUpdate = false,
  ): Promise<ProjectRow> {
    const row = await this.findProjectInWorkspace(
      workspaceId,
      projectId,
      db,
      lockForUpdate,
    );
    if (!row) throw new NotFoundException('Project not found');
    return row;
  }

  private organizationIdFilter(
    organizationId: OrganizationIdQuery,
  ): SQL | undefined {
    if (!organizationId) {
      return undefined;
    }
    return organizationId === 'none'
      ? isNull(projects.organizationId)
      : eq(projects.organizationId, organizationId);
  }

  private async requireOrganizationInWorkspace(
    db: Pick<DrizzleDB, 'select'>,
    workspaceId: string,
    organizationId: string | null | undefined,
  ): Promise<string | null> {
    if (organizationId == null) {
      return null;
    }
    // FOR UPDATE blocks until any concurrent archiveOrganization commits (it
    // flips isArchived under the same row lock), so the archived check below
    // can no longer be overtaken by an archive racing the caller's write.
    const [row] = await db
      .select({
        id: workspaceOrganizations.id,
        isArchived: workspaceOrganizations.isArchived,
      })
      .from(workspaceOrganizations)
      .where(
        and(
          eq(workspaceOrganizations.id, organizationId),
          eq(workspaceOrganizations.workspaceId, workspaceId),
        ),
      )
      .for('update')
      .limit(1);
    if (!row) throw new NotFoundException('Organization not found');
    if (row.isArchived) {
      throw new ConflictException(
        'Cannot assign project to archived organization',
      );
    }
    return row.id;
  }

  private async findProjectInWorkspace(
    workspaceId: string,
    projectId: string,
    db: Pick<DrizzleDB, 'select'>,
    lockForUpdate = false,
  ): Promise<ProjectRow | null> {
    const query = db
      .select(projectRowSelection)
      .from(projects)
      .where(
        and(eq(projects.id, projectId), eq(projects.workspaceId, workspaceId)),
      );
    if (!lockForUpdate) {
      const [row] = await query.limit(1);
      return row ?? null;
    }
    const [row] = await query.for('update').limit(1);
    return row ?? null;
  }

  private async findProjectResponseInWorkspace(
    workspaceId: string,
    projectId: string,
  ): Promise<ProjectResponseRow | null> {
    const [row] = await this.db
      .select(this.projectResponseSelection())
      .from(projects)
      .leftJoin(
        workspaceOrganizations,
        eq(workspaceOrganizations.id, projects.organizationId),
      )
      .where(
        and(eq(projects.id, projectId), eq(projects.workspaceId, workspaceId)),
      )
      .limit(1);
    return row ?? null;
  }

  private async updateProjectTasksBillableDefault(
    db: UpdateCountExecutor,
    workspaceId: string,
    projectId: string,
    isBillable: boolean,
    updatedAt: Date,
  ): Promise<number> {
    const result = await db
      .update(tasks)
      .set({ defaultBillableForTimeEntries: isBillable, updatedAt })
      .where(
        and(eq(tasks.workspaceId, workspaceId), eq(tasks.projectId, projectId)),
      );

    return result.rowCount ?? 0;
  }

  private async updateProjectTimeEntriesBillableDefault(
    db: UpdateCountExecutor,
    workspaceId: string,
    projectId: string,
    isBillable: boolean,
    updatedAt: Date,
  ): Promise<number> {
    const result = await db
      .update(timeEntries)
      .set({ isBillable, updatedAt })
      .from(tasks)
      .where(
        and(
          eq(timeEntries.workspaceId, workspaceId),
          eq(timeEntries.taskId, tasks.id),
          eq(tasks.workspaceId, workspaceId),
          eq(tasks.projectId, projectId),
        ),
      );

    return result.rowCount ?? 0;
  }

  private async stopRunningEntriesForProject(
    db: UpdateCountExecutor,
    workspaceId: string,
    projectId: string,
    archivedAt: Date,
  ): Promise<void> {
    await stopRunningEntriesForProjectIds(
      db,
      workspaceId,
      [projectId],
      archivedAt,
    );
  }

  private visibleNonAdminProjectCondition(userId: string): SQL {
    const condition = or(
      eq(projects.visibility, 'public'),
      eq(projectAssignments.userId, userId),
    );
    if (!condition) {
      throw DomainError.internal(
        'project_visibility_scope_missing',
        'Failed to build project visibility scope',
      );
    }
    return condition;
  }

  private summaryVisibleNonAdminProjectCondition(userId: string): SQL {
    const condition = or(
      this.visibleNonAdminProjectCondition(userId),
      and(
        eq(projects.trackingMode, 'external-reference'),
        exists(
          this.db
            .select({ id: timeEntries.id })
            .from(timeEntries)
            .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
            .where(
              and(
                eq(timeEntries.workspaceId, projects.workspaceId),
                eq(timeEntries.userId, userId),
                eq(tasks.projectId, projects.id),
              ),
            ),
        ),
      ),
    );
    if (!condition) {
      throw DomainError.internal(
        'project_summary_visibility_scope_missing',
        'Failed to build project summary visibility scope',
      );
    }
    return condition;
  }

  private projectResponseSelection() {
    return {
      id: projects.id,
      workspaceId: projects.workspaceId,
      organizationId: projects.organizationId,
      organization: {
        id: workspaceOrganizations.id,
        classification: workspaceOrganizations.classification,
        displayNameOverride: workspaceOrganizations.displayNameOverride,
        normalizedLogin: workspaceOrganizations.normalizedLogin,
      },
      name: projects.name,
      description: projects.description,
      color: projects.color,
      visibility: projects.visibility,
      defaultBillableForTasks: projects.defaultBillableForTasks,
      timeRoundingStepMinutes: projects.timeRoundingStepMinutes,
      trackingMode: projects.trackingMode,
      source: sql<ProjectSource>`CASE WHEN EXISTS (
        SELECT 1
        FROM "project_external_refs"
        WHERE "project_external_refs"."project_id" = "projects"."id"
          AND "project_external_refs"."provider" = 'github'
      ) THEN 'github' ELSE 'manual' END`,
      referenceProvenance: sql<'provider-verified' | 'user-supplied' | null>`(
        SELECT "reference_provenance"
        FROM "project_external_refs"
        WHERE "project_external_refs"."project_id" = "projects"."id"
          AND "project_external_refs"."provider" = 'github'
        ORDER BY CASE WHEN "project_external_refs"."external_type" = 'repository' THEN 0 ELSE 1 END
        LIMIT 1
      )`,
      totalSeconds: sql<number>`COALESCE((
        SELECT SUM("time_entries"."duration_seconds")
        FROM "time_entries"
        INNER JOIN "tasks" ON "tasks"."id" = "time_entries"."task_id"
        WHERE "tasks"."project_id" = "projects"."id"
          AND "time_entries"."duration_seconds" IS NOT NULL
      ), 0)`,
      members: sql<unknown>`COALESCE((
        SELECT json_agg(json_build_object(
          'userId', "project_assignments"."user_id",
          'displayName', "users"."display_name",
          'email', "users"."email",
          'avatarUrl', "users"."avatar_url",
          'role', "workspace_members"."role"
        ))
        FROM "project_assignments"
        INNER JOIN "workspace_members"
          ON "workspace_members"."workspace_id" = "project_assignments"."workspace_id"
          AND "workspace_members"."user_id" = "project_assignments"."user_id"
        INNER JOIN "users"
          ON "users"."id" = "project_assignments"."user_id"
        WHERE "project_assignments"."project_id" = "projects"."id"
      ), '[]'::json)`,
      isActive: projects.isActive,
      createdAt: projects.createdAt,
      updatedAt: projects.updatedAt,
    };
  }

  private toProjectResponse(
    row: ProjectResponseRow,
    members = this.parseProjectMembers(row.members),
    canManageTasks = false,
  ): ProjectResponse {
    const organization = toProjectOrganizationSummary(row.organization);
    return {
      id: row.id,
      workspaceId: row.workspaceId,
      name: row.name,
      description: row.description,
      color: row.color,
      visibility: row.visibility,
      defaultBillableForTasks: row.defaultBillableForTasks,
      timeRoundingStepMinutes: row.timeRoundingStepMinutes,
      source: row.source,
      referenceProvenance: row.referenceProvenance,
      trackingMode: row.trackingMode,
      accessScope: 'project',
      capabilities: { canManageTasks },
      totalSeconds: Math.trunc(toNumber(row.totalSeconds)),
      members,
      ...(organization ? { organization } : {}),
      isActive: row.isActive,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toOwnTimeProjectResponse(
    row: ProjectResponseRow,
    trackedSummary: ProjectTrackedSummary,
  ): ProjectResponse {
    return {
      ...this.toProjectResponse(row, []),
      totalSeconds: trackedSummary.totalSeconds,
      members: [],
      accessScope: 'own-time',
      capabilities: { canManageTasks: false },
    } as ProjectResponse;
  }

  private async getProviderSummary(
    workspaceId: string,
    projectId: string,
    source: ProjectSource,
  ): Promise<ProjectProviderSummary> {
    if (source === 'manual') {
      return {
        source,
        externalType: null,
        externalKey: null,
        externalUrl: null,
      };
    }

    const [row] = await this.db
      .select({
        externalType: projectExternalRefs.externalType,
        externalKey: projectExternalRefs.externalKey,
        externalUrl: projectExternalRefs.externalUrl,
      })
      .from(projectExternalRefs)
      .where(
        and(
          eq(projectExternalRefs.workspaceId, workspaceId),
          eq(projectExternalRefs.projectId, projectId),
          eq(projectExternalRefs.provider, 'github'),
        ),
      )
      .orderBy(
        sql`CASE WHEN ${projectExternalRefs.externalType} = 'repository' THEN 0 ELSE 1 END`,
        projectExternalRefs.externalType,
        projectExternalRefs.externalKey,
      )
      .limit(1);

    return {
      source,
      externalType: row?.externalType ?? null,
      externalKey: row?.externalKey ?? null,
      externalUrl: row?.externalUrl ?? null,
    };
  }

  private async getTrackedSummary(
    workspaceId: string,
    projectId: string,
    userId: string | null = null,
  ): Promise<ProjectTrackedSummary> {
    const [row] = await this.db
      .select({
        totalSeconds: sql<number>`COALESCE(SUM(${timeEntries.durationSeconds}), 0)`,
        billableSeconds: sql<number>`COALESCE(SUM(CASE WHEN ${timeEntries.isBillable} THEN ${timeEntries.durationSeconds} ELSE 0 END), 0)`,
        lastActivityAt: sql<
          Date | string | null
        >`MAX(${timeEntries.startedAt})`,
      })
      .from(timeEntries)
      .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
      .where(
        and(
          eq(timeEntries.workspaceId, workspaceId),
          eq(tasks.workspaceId, workspaceId),
          eq(tasks.projectId, projectId),
          isNotNull(timeEntries.durationSeconds),
          ...(userId === null ? [] : [eq(timeEntries.userId, userId)]),
        ),
      );

    const totalSeconds = Math.trunc(toNumber(row?.totalSeconds));
    const billableSeconds = Math.trunc(toNumber(row?.billableSeconds));
    return {
      totalSeconds,
      billableSeconds,
      billableShare: totalSeconds > 0 ? billableSeconds / totalSeconds : null,
      lastActivityAt: toIsoDateString(row?.lastActivityAt),
    };
  }

  /**
   * Record-existence probes for the billable-backfill flow, scoped by
   * workspace and project and indifferent to the project's active state, so
   * an archived project still reports its stored records. Time entries reach
   * a project through the project's tasks, matching the backfill update.
   */
  private async hasProjectTasks(
    workspaceId: string,
    projectId: string,
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ one: sql<number>`1` })
      .from(tasks)
      .where(
        and(eq(tasks.workspaceId, workspaceId), eq(tasks.projectId, projectId)),
      )
      .limit(1);
    return row !== undefined;
  }

  private async hasProjectTimeEntries(
    workspaceId: string,
    projectId: string,
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ one: sql<number>`1` })
      .from(timeEntries)
      .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
      .where(
        and(
          eq(timeEntries.workspaceId, workspaceId),
          eq(tasks.workspaceId, workspaceId),
          eq(tasks.projectId, projectId),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  private parseProjectMembers(members: unknown): ProjectMember[] {
    return projectMemberSchema
      .array()
      .parse(Array.isArray(members) ? members : []);
  }

  private toAssignedMembersSummary(
    members: ProjectMember[],
  ): ProjectAssignedMembersSummary {
    const sortedMembers = [...members].sort(compareProjectMembers);
    const previewMembers = sortedMembers.slice(0, 3);
    return {
      count: sortedMembers.length,
      previewMembers,
      remainingCount: Math.max(sortedMembers.length - previewMembers.length, 0),
    };
  }

  private toAssignmentResponse(
    row: ProjectAssignmentRow,
  ): ProjectAssignmentResponse {
    return { ...row, assignedAt: row.assignedAt.toISOString() };
  }
}

function toNumber(value: number | string | null | undefined): number {
  if (value === undefined || value === null) return 0;
  return typeof value === 'number' ? value : Number(value);
}

/**
 * Display name resolution per the workspace-organization design: display
 * override, then normalized login, then a stable labeled fallback.
 */
function toProjectOrganizationSummary(
  entity: ProjectResponseRow['organization'],
): ProjectOrganizationSummary | undefined {
  const id = entity?.id;
  const classification = entity?.classification;
  if (!id || !classification) {
    return undefined;
  }
  return {
    id,
    displayName:
      entity?.displayNameOverride ??
      entity?.normalizedLogin ??
      `Organization ${id}`,
    classification,
  };
}

function toIsoDateString(
  value: Date | string | null | undefined,
): string | null {
  if (value === undefined || value === null) return null;
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

function compareProjectMembers(a: ProjectMember, b: ProjectMember): number {
  return (
    roleRank(a.role) - roleRank(b.role) ||
    memberDisplayName(a).localeCompare(memberDisplayName(b)) ||
    a.userId.localeCompare(b.userId)
  );
}

function roleRank(role: ProjectMember['role']): number {
  if (role === 'pm') return 0;
  if (role === 'member') return 1;
  return 2;
}

function memberDisplayName(member: ProjectMember): string {
  return member.displayName ?? member.email;
}
