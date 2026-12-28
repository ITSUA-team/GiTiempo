import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type {
  ArchiveOrganizationResponse,
  ConvertToAllowedResponse,
  CreateOrganizationInput,
  DeleteOrganizationResponse,
  OrganizationInstallationSetup,
  OrganizationSummary,
  OrganizationsListQuery,
  OrganizationsListResponse,
  RenameOrganizationInput,
  UnarchiveOrganizationResponse,
} from '@gitiempo/shared';
import { GithubInstallationsService } from '../../github/services/github-installations.service';
import {
  getExceptionCode,
  WorkspaceGitHubOrganizationsService,
} from '../../github/services/workspace-github-organizations.service';
import { normalizeGitHubLogin } from '../../github/github-repo-key';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { AuthUser } from '../../auth/types/auth-user';
import { escapeLikePattern } from '../../commons/utils/escape-like-pattern';
import { DomainError } from '../../commons/errors/domain-error';
import { DRIZZLE } from '../../db/db.constants';
import type { DbTransaction, DrizzleDB } from '../../db/db.types';
import { getPostgresError } from '../../db/postgres-errors';
import { workspaceGitHubOrganizations } from '../../github/schemas/workspace-github-organizations.schema';
import { workspaceGitHubInstallations } from '../../github/schemas/workspace-github-installations.schema';
import { MembersService } from '../../members/services/members.service';
import { invoices } from '../../invoices/schemas/invoices.schema';
import { projectExternalRefs } from '../../projects/schemas/project-external-refs.schema';
import { projects } from '../../projects/schemas/projects.schema';
import { stopRunningEntriesForProjectIds } from '../../projects/stop-running-entries';
import { tasks } from '../../tasks/schemas/tasks.schema';
import { timeEntries } from '../../time-entries/schemas/time-entries.schema';
import type { OrganizationClassification } from '../schemas/workspace-organizations.schema';
import { workspaceOrganizations } from '../schemas/workspace-organizations.schema';
import { allocateRestoredProjectNames } from './organization-unarchive-names';

const ORGANIZATION_NAME_MAX_LENGTH = 100;
const UNARCHIVE_ATTEMPTS = 8;
const UNARCHIVE_LOCK_TIMEOUT = '100ms';

class OrganizationRestoreContention extends Error {}

function isRestoreContention(error: unknown): boolean {
  return (
    error instanceof OrganizationRestoreContention ||
    getPostgresError(error)?.code === '55P03'
  );
}

type OrganizationAggregateRow = {
  id: string;
  classification: OrganizationClassification;
  normalizedLogin: string | null;
  displayNameOverride: string | null;
  avatarUrl: string | null;
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
  projectCount: number;
  activeProjectCount: number;
  activeTaskCount: number;
  inactiveTaskCount: number;
  runningTimeEntryCount: number;
};

// All projects of the organization (archived included, workspace-scoped) —
// the same scope the archive cascade applies. Shared by both correlated
// counts below so their predicates stay structurally identical instead of
// only comment-claimed.
const organizationProjectsSubselect = sql`
  select ${projects.id}
  from ${projects}
  where ${projects.organizationId} = ${workspaceOrganizations.id}
    and ${projects.workspaceId} = ${workspaceOrganizations.workspaceId}
`;

const organizationAggregateSelection = {
  id: workspaceOrganizations.id,
  classification: workspaceOrganizations.classification,
  normalizedLogin: workspaceOrganizations.normalizedLogin,
  displayNameOverride: workspaceOrganizations.displayNameOverride,
  avatarUrl: workspaceOrganizations.avatarUrl,
  isArchived: workspaceOrganizations.isArchived,
  createdAt: workspaceOrganizations.createdAt,
  updatedAt: workspaceOrganizations.updatedAt,
  projectCount: sql<number>`count(${projects.id})::int`,
  activeProjectCount: sql<number>`count(${projects.id}) filter (where ${projects.isActive})::int`,
  // Correlated counts kept out of the projects join so the existing
  // count/groupBy/having aggregation over projects stays row-exact. Both
  // count through the shared organizationProjectsSubselect above: all
  // projects of the organization (archived ones included) and only active
  // tasks / running entries.
  activeTaskCount: sql<number>`(
    select count(*)::int
    from ${tasks}
    where ${tasks.workspaceId} = ${workspaceOrganizations.workspaceId}
      and ${tasks.isActive}
      and ${tasks.projectId} in (${organizationProjectsSubselect})
  )`,
  inactiveTaskCount: sql<number>`(
    select count(*)::int
    from ${tasks}
    where ${tasks.workspaceId} = ${workspaceOrganizations.workspaceId}
      and not ${tasks.isActive}
      and ${tasks.projectId} in (${organizationProjectsSubselect})
  )`,
  runningTimeEntryCount: sql<number>`(
    select count(*)::int
    from ${timeEntries}
    where ${timeEntries.workspaceId} = ${workspaceOrganizations.workspaceId}
      and ${timeEntries.endedAt} is null
      and exists (
        select 1
        from ${tasks}
        where ${tasks.id} = ${timeEntries.taskId}
          and ${tasks.workspaceId} = ${workspaceOrganizations.workspaceId}
          and ${tasks.projectId} in (${organizationProjectsSubselect})
      )
  )`,
};

function organizationAggregateQuery(
  db: Pick<DrizzleDB, 'select'>,
  conditions: SQL,
) {
  return db
    .select(organizationAggregateSelection)
    .from(workspaceOrganizations)
    .leftJoin(
      projects,
      and(
        eq(projects.organizationId, workspaceOrganizations.id),
        eq(projects.workspaceId, workspaceOrganizations.workspaceId),
      )!,
    )
    .where(conditions)
    .groupBy(workspaceOrganizations.id);
}

function resolveOrganizationDisplayName(
  row: Pick<
    OrganizationAggregateRow,
    'id' | 'displayNameOverride' | 'normalizedLogin'
  >,
): string {
  return (
    row.displayNameOverride ?? row.normalizedLogin ?? `Organization ${row.id}`
  );
}

function toOrganizationSummary(
  row: OrganizationAggregateRow,
): OrganizationSummary & { inactiveTaskCount: number } {
  return {
    id: row.id,
    displayName: resolveOrganizationDisplayName(row),
    canonicalLogin: row.normalizedLogin,
    classification: row.classification,
    isArchived: row.isArchived,
    projectCount: row.projectCount,
    activeProjectCount: row.activeProjectCount,
    activeTaskCount: row.activeTaskCount,
    inactiveTaskCount: row.inactiveTaskCount,
    runningTimeEntryCount: row.runningTimeEntryCount,
    avatarUrl: row.avatarUrl,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function normalizeOrganizationDisplayName(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new BadRequestException('Organization name is required');
  }
  if (trimmed.length > ORGANIZATION_NAME_MAX_LENGTH) {
    throw new BadRequestException(
      `Organization name must be at most ${ORGANIZATION_NAME_MAX_LENGTH} characters`,
    );
  }
  return trimmed;
}

@Injectable()
export class OrganizationsService {
  private readonly logger = new Logger(OrganizationsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly members: MembersService,
    private readonly githubOrganizations: WorkspaceGitHubOrganizationsService,
    private readonly githubInstallations: GithubInstallationsService,
  ) {}

  async listOrganizations(
    user: AuthUser,
    query: OrganizationsListQuery,
  ): Promise<OrganizationsListResponse> {
    const workspaceId = this.requireWorkspaceId(user);
    await this.members.requireAdmin(user.sub, workspaceId);

    const conditions: SQL[] = [
      eq(workspaceOrganizations.workspaceId, workspaceId),
    ];

    const archivedFilter =
      query.archived ?? (query.includeArchived === false ? false : undefined);
    if (archivedFilter === true) {
      conditions.push(eq(workspaceOrganizations.isArchived, true));
    } else if (archivedFilter === false) {
      conditions.push(eq(workspaceOrganizations.isArchived, false));
    }

    if (query.classification !== undefined) {
      conditions.push(
        eq(workspaceOrganizations.classification, query.classification),
      );
    }

    if (query.search !== undefined) {
      const pattern = `%${escapeLikePattern(query.search)}%`;
      conditions.push(
        or(
          sql`${workspaceOrganizations.displayNameOverride} ILIKE ${pattern}`,
          sql`${workspaceOrganizations.normalizedLogin} ILIKE ${pattern}`,
        )!,
      );
    }

    const nameOrderSql = sql`lower(coalesce(${workspaceOrganizations.displayNameOverride}, ${workspaceOrganizations.normalizedLogin}))`;

    const orderBy: SQL[] = [];
    if (query.sort === 'projectCount') {
      orderBy.push(desc(sql`count(${projects.id})`));
      orderBy.push(asc(nameOrderSql));
    } else if (query.sort === 'createdAt') {
      orderBy.push(desc(workspaceOrganizations.createdAt));
      orderBy.push(asc(nameOrderSql));
    } else {
      orderBy.push(asc(nameOrderSql));
    }

    // External organizations exist while their projects still hold external
    // references: one whose projects have no external-ref rows drops out of
    // the management list (the entity row survives for potential
    // re-promotion), while allowed and manual rows stay listed regardless of
    // their project counts.
    const rows = await organizationAggregateQuery(this.db, and(...conditions)!)
      .having(
        or(
          ne(workspaceOrganizations.classification, 'external'),
          sql`count(${projects.id}) filter (where exists (select 1 from ${projectExternalRefs} where ${projectExternalRefs.projectId} = ${projects.id})) > 0`,
        ),
      )
      .orderBy(...orderBy);

    return { data: rows.map(toOrganizationSummary) };
  }

  async createOrganization(
    user: AuthUser,
    input: CreateOrganizationInput,
  ): Promise<OrganizationSummary> {
    const workspaceId = this.requireWorkspaceId(user);
    await this.members.requireAdmin(user.sub, workspaceId);

    const displayName = normalizeOrganizationDisplayName(input.displayName);

    const { id } = await this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`organization-name:${workspaceId}`}))`,
      );
      await this.requireNameAvailable(tx, workspaceId, displayName);

      const [inserted] = await tx
        .insert(workspaceOrganizations)
        .values({
          workspaceId,
          classification: 'manual',
          normalizedLogin: null,
          displayNameOverride: displayName,
          createdByUserId: user.sub,
        })
        .returning({ id: workspaceOrganizations.id });

      return inserted!;
    });

    return this.requireOrganizationSummary(
      workspaceId,
      id,
      'organization_create_response_missing',
    );
  }

  async renameOrganization(
    user: AuthUser,
    id: string,
    input: RenameOrganizationInput,
  ): Promise<OrganizationSummary> {
    const workspaceId = this.requireWorkspaceId(user);
    await this.members.requireAdmin(user.sub, workspaceId);

    const displayName = normalizeOrganizationDisplayName(input.displayName);

    const renamedId = await this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`organization-name:${workspaceId}`}))`,
      );
      await this.requireNameAvailable(tx, workspaceId, displayName, id);

      const [renamed] = await tx
        .update(workspaceOrganizations)
        .set({ displayNameOverride: displayName, updatedAt: new Date() })
        .where(
          and(
            eq(workspaceOrganizations.id, id),
            eq(workspaceOrganizations.workspaceId, workspaceId),
          ),
        )
        .returning({ id: workspaceOrganizations.id });

      if (!renamed) {
        throw new NotFoundException('Organization not found');
      }

      return renamed.id;
    });

    return this.requireOrganizationSummary(
      workspaceId,
      renamedId,
      'organization_rename_response_missing',
    );
  }

  async archiveOrganization(
    user: AuthUser,
    id: string,
  ): Promise<ArchiveOrganizationResponse> {
    const workspaceId = this.requireWorkspaceId(user);
    await this.members.requireAdmin(user.sub, workspaceId);

    const now = new Date();

    const affected = await this.db.transaction(async (tx) => {
      const [organization] = await tx
        .select({
          id: workspaceOrganizations.id,
          isArchived: workspaceOrganizations.isArchived,
        })
        .from(workspaceOrganizations)
        .where(
          and(
            eq(workspaceOrganizations.id, id),
            eq(workspaceOrganizations.workspaceId, workspaceId),
          ),
        )
        .for('update')
        .limit(1);

      if (!organization) {
        throw new NotFoundException('Organization not found');
      }

      if (organization.isArchived) {
        return {
          affectedProjects: 0,
          affectedTasks: 0,
          stoppedRunningEntries: 0,
        };
      }

      const projectRows = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.organizationId, organization.id),
            eq(projects.workspaceId, workspaceId),
          ),
        );
      const projectIds = projectRows.map((row) => row.id);

      let affectedTasks = 0;
      let stoppedRunningEntries = 0;
      if (projectIds.length > 0) {
        // Every project of the organization is covered, and the isActive
        // filter is on tasks — so projects archived earlier still lose their
        // active tasks, and the counter reports real active→archived
        // transitions instead of touching already-inactive rows.
        const archivedTasks = await tx
          .update(tasks)
          .set({ isActive: false, updatedAt: now })
          .where(
            and(
              eq(tasks.workspaceId, workspaceId),
              inArray(tasks.projectId, projectIds),
              eq(tasks.isActive, true),
            ),
          );
        affectedTasks = archivedTasks.rowCount ?? 0;

        stoppedRunningEntries = await stopRunningEntriesForProjectIds(
          tx,
          workspaceId,
          projectIds,
          now,
        );
      }

      const archivedProjects = await tx
        .update(projects)
        .set({ isActive: false, updatedAt: now })
        .where(
          and(
            eq(projects.organizationId, organization.id),
            eq(projects.workspaceId, workspaceId),
            eq(projects.isActive, true),
          ),
        );

      await tx
        .update(workspaceOrganizations)
        .set({ isArchived: true, updatedAt: now })
        .where(eq(workspaceOrganizations.id, organization.id));

      return {
        affectedProjects: archivedProjects.rowCount ?? 0,
        affectedTasks,
        stoppedRunningEntries,
      };
    });

    const organization = await this.requireOrganizationSummary(
      workspaceId,
      id,
      'organization_archive_response_missing',
    );

    return { organization, ...affected };
  }

  async unarchiveOrganization(
    user: AuthUser,
    id: string,
  ): Promise<UnarchiveOrganizationResponse> {
    const workspaceId = this.requireWorkspaceId(user);
    await this.members.requireAdmin(user.sub, workspaceId);

    const organizationScope = and(
      eq(workspaceOrganizations.id, id),
      eq(workspaceOrganizations.workspaceId, workspaceId),
    )!;
    const readSummary = (executor: Pick<DrizzleDB, 'select'>) =>
      this.readOrganizationRestoreSummary(executor, organizationScope);
    const noChanges = (
      organization: Awaited<ReturnType<typeof readSummary>>,
    ) => ({
      organization,
      affectedProjects: 0,
      affectedTasks: 0,
      renamedProjects: [],
    });

    for (let attempt = 0; attempt < UNARCHIVE_ATTEMPTS; attempt += 1) {
      try {
        return await this.db.transaction(async (tx) => {
          const initial = await readSummary(tx);
          if (!initial.isArchived) return noChanges(initial);

          // A project PATCH holds its row before taking the namespace lock.
          // Never wait for either row while holding that namespace lock.
          await tx.execute(
            sql`select set_config('lock_timeout', ${UNARCHIVE_LOCK_TIMEOUT}, true)`,
          );
          const lock = await tx.execute<{ acquired: boolean }>(
            sql`select pg_try_advisory_xact_lock(hashtext(${`project-name:${workspaceId}`})) as acquired`,
          );
          if (!lock.rows[0]?.acquired)
            throw new OrganizationRestoreContention();

          const [locked] = await tx
            .select({ isArchived: workspaceOrganizations.isArchived })
            .from(workspaceOrganizations)
            .where(organizationScope)
            .for('update', { noWait: true })
            .limit(1);
          if (!locked) throw new NotFoundException('Organization not found');
          if (!locked.isArchived) return noChanges(await readSummary(tx));

          const projectScope = and(
            eq(projects.workspaceId, workspaceId),
            eq(projects.organizationId, id),
          )!;
          const linkedProjects = await tx
            .select({
              id: projects.id,
              name: projects.name,
              isActive: projects.isActive,
              normalizedName: sql<string>`lower(${projects.name})`,
            })
            .from(projects)
            .where(projectScope)
            .orderBy(asc(projects.id))
            .for('update', { noWait: true });
          const inactiveProjects = linkedProjects.filter(
            (project) => !project.isActive,
          );
          const renamedProjects = await allocateRestoredProjectNames(
            tx,
            workspaceId,
            inactiveProjects,
          );
          const now = new Date();
          let affectedProjects = 0;
          for (const rename of renamedProjects) {
            const result = await tx
              .update(projects)
              .set({ name: rename.newName, isActive: true, updatedAt: now })
              .where(
                and(
                  projectScope,
                  eq(projects.id, rename.projectId),
                  eq(projects.isActive, false),
                ),
              );
            affectedProjects += result.rowCount ?? 0;
          }
          if (inactiveProjects.length > renamedProjects.length) {
            const result = await tx
              .update(projects)
              .set({ isActive: true, updatedAt: now })
              .where(and(projectScope, eq(projects.isActive, false)));
            affectedProjects += result.rowCount ?? 0;
          }
          let affectedTasks = 0;
          if (linkedProjects.length > 0) {
            const result = await tx
              .update(tasks)
              .set({ isActive: true, updatedAt: now })
              .where(
                and(
                  eq(tasks.workspaceId, workspaceId),
                  inArray(
                    tasks.projectId,
                    tx
                      .select({ id: projects.id })
                      .from(projects)
                      .where(projectScope),
                  ),
                  eq(tasks.isActive, false),
                ),
              );
            affectedTasks = result.rowCount ?? 0;
          }
          await tx
            .update(workspaceOrganizations)
            .set({ isArchived: false, updatedAt: now })
            .where(organizationScope);

          return {
            organization: await readSummary(tx),
            affectedProjects,
            affectedTasks,
            renamedProjects,
          };
        });
      } catch (error) {
        if (!isRestoreContention(error)) throw error;
        // The transaction has rolled back (including all advisory locks).
        // Retry from a fresh read; no snapshot survives a contention failure.
        if (attempt + 1 < UNARCHIVE_ATTEMPTS) {
          await new Promise<void>((resolve) =>
            setTimeout(resolve, Math.min(25 * (attempt + 1), 100)),
          );
        }
      }
    }

    const current = await readSummary(this.db);
    if (!current.isArchived) return noChanges(current);
    throw new ConflictException('The organization is busy. Please try again.');
  }

  async deleteOrganization(
    user: AuthUser,
    id: string,
  ): Promise<DeleteOrganizationResponse> {
    const workspaceId = this.requireWorkspaceId(user);
    await this.members.requireAdmin(user.sub, workspaceId);

    return this.db.transaction(async (tx) => {
      const [organization] = await tx
        .select({
          id: workspaceOrganizations.id,
          classification: workspaceOrganizations.classification,
          normalizedLogin: workspaceOrganizations.normalizedLogin,
          isArchived: workspaceOrganizations.isArchived,
        })
        .from(workspaceOrganizations)
        .where(
          and(
            eq(workspaceOrganizations.id, id),
            eq(workspaceOrganizations.workspaceId, workspaceId),
          ),
        )
        .for('update')
        .limit(1);

      if (!organization) {
        throw new NotFoundException('Organization not found');
      }
      if (!organization.isArchived) {
        throw new ConflictException(
          'The organization must be archived before it can be deleted',
        );
      }

      const projectRows = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.organizationId, organization.id),
            eq(projects.workspaceId, workspaceId),
          ),
        );
      const projectIds = projectRows.map((row) => row.id);

      let deletedTimeEntries = 0;
      let deletedTasks = 0;
      let deletedProjects = 0;

      if (projectIds.length > 0) {
        await this.lockEntriesForDeletion(tx, workspaceId, projectIds);
        await this.refuseWhenInvoiced(tx, workspaceId, projectIds);

        const removedEntries = await tx.delete(timeEntries).where(
          and(
            eq(timeEntries.workspaceId, workspaceId),
            inArray(
              timeEntries.taskId,
              tx
                .select({ id: tasks.id })
                .from(tasks)
                .where(
                  and(
                    eq(tasks.workspaceId, workspaceId),
                    inArray(tasks.projectId, projectIds),
                  ),
                ),
            ),
          ),
        );
        deletedTimeEntries = removedEntries.rowCount ?? 0;

        const removedTasks = await tx
          .delete(tasks)
          .where(
            and(
              eq(tasks.workspaceId, workspaceId),
              inArray(tasks.projectId, projectIds),
            ),
          );
        deletedTasks = removedTasks.rowCount ?? 0;

        await tx
          .delete(projectExternalRefs)
          .where(
            and(
              eq(projectExternalRefs.workspaceId, workspaceId),
              inArray(projectExternalRefs.projectId, projectIds),
            ),
          );

        const removedProjects = await tx
          .delete(projects)
          .where(
            and(
              eq(projects.workspaceId, workspaceId),
              inArray(projects.id, projectIds),
            ),
          );
        deletedProjects = removedProjects.rowCount ?? 0;
      }

      await this.removeGitHubAllowListLinks(tx, workspaceId, organization);

      await tx
        .delete(workspaceOrganizations)
        .where(eq(workspaceOrganizations.id, organization.id));

      return { deletedProjects, deletedTasks, deletedTimeEntries };
    });
  }

  async convertToAllowed(
    user: AuthUser,
    id: string,
  ): Promise<ConvertToAllowedResponse> {
    const workspaceId = this.requireWorkspaceId(user);
    await this.members.requireAdmin(user.sub, workspaceId);

    const organization = await this.requireWorkspaceOrganization(
      workspaceId,
      id,
    );
    if (organization.classification === 'allowed') {
      const summary = await this.requireOrganizationSummary(
        workspaceId,
        id,
        'organization_convert_response_missing',
      );
      return { organization: summary, installationSetup: null };
    }
    if (
      organization.classification === 'manual' ||
      !organization.normalizedLogin
    ) {
      throw new ConflictException(
        'Only organizations backed by a GitHub login can be promoted to allowed',
      );
    }

    const { login: canonicalLogin, avatarUrl } =
      await this.validatePromotionVisibility(
        user,
        organization.normalizedLogin,
      );

    const converted = await this.db.transaction(async (tx) => {
      const [locked] = await tx
        .select({
          id: workspaceOrganizations.id,
          classification: workspaceOrganizations.classification,
          normalizedLogin: workspaceOrganizations.normalizedLogin,
          avatarUrl: workspaceOrganizations.avatarUrl,
        })
        .from(workspaceOrganizations)
        .where(
          and(
            eq(workspaceOrganizations.id, organization.id),
            eq(workspaceOrganizations.workspaceId, workspaceId),
          ),
        )
        .for('update')
        .limit(1);

      if (!locked) {
        throw new NotFoundException('Organization not found');
      }
      if (
        locked.classification === 'allowed' ||
        locked.classification !== 'external' ||
        !locked.normalizedLogin
      ) {
        // Lost a race with a concurrent convert/unlink; re-runs hit the
        // idempotent allowed branch below.
        return false;
      }

      const normalizedPolicyLogin = normalizeGitHubLogin(
        locked.normalizedLogin,
      );
      const [policy] = await tx
        .select({
          id: workspaceGitHubOrganizations.id,
          organizationId: workspaceGitHubOrganizations.organizationId,
        })
        .from(workspaceGitHubOrganizations)
        .where(
          and(
            eq(workspaceGitHubOrganizations.workspaceId, workspaceId),
            sql`lower(${workspaceGitHubOrganizations.normalizedLogin}) = ${normalizedPolicyLogin}`,
          ),
        )
        .limit(1);

      if (policy) {
        if (policy.organizationId !== locked.id) {
          await tx
            .update(workspaceGitHubOrganizations)
            .set({ organizationId: locked.id })
            .where(eq(workspaceGitHubOrganizations.id, policy.id));
        }
      } else {
        await tx.insert(workspaceGitHubOrganizations).values({
          workspaceId,
          organizationLogin: canonicalLogin,
          normalizedLogin: normalizedPolicyLogin,
          organizationId: locked.id,
          createdByUserId: user.sub,
        });
      }

      // Pre-existing repository/issue refs were never resorted to the
      // canonical owner casing while the organization stayed external; the
      // same pass also rejects inconsistent mappings instead of approving
      // them. Runs before demotion/flip commits — a conflict rolls the
      // whole promotion back.
      await this.githubOrganizations.reconcileExistingGitHubRefs(
        tx,
        workspaceId,
        canonicalLogin,
      );

      await tx
        .update(workspaceOrganizations)
        .set({
          classification: 'allowed',
          updatedAt: new Date(),
          // The freshly validated avatar wins, but a null provider value
          // never erases an avatar stored by a previous conversion.
          avatarUrl: avatarUrl ?? locked.avatarUrl,
        })
        .where(eq(workspaceOrganizations.id, locked.id));
      return true;
    });

    // The setup payload is only freshly issued for a real flip; a repeat
    // promote returns the current state without duplicating records. The
    // conversion above has already committed, so a failed setup must not
    // surface as an error — the standalone endpoint can retry it.
    let installationSetup: OrganizationInstallationSetup | null = null;
    if (converted) {
      try {
        installationSetup = await this.githubInstallations.setup(user, {
          organizationLogin: canonicalLogin,
        });
      } catch (error) {
        this.logger.error({
          event: 'organizations.conversion_installation_setup_failed',
          workspaceId,
          organizationId: id,
          reason: error instanceof Error ? error.message : 'unknown_error',
        });
      }
    }

    const summary = await this.requireOrganizationSummary(
      workspaceId,
      id,
      'organization_convert_response_missing',
    );
    return { organization: summary, installationSetup };
  }

  async unlinkAllowList(
    user: AuthUser,
    id: string,
  ): Promise<OrganizationSummary> {
    const workspaceId = this.requireWorkspaceId(user);
    await this.members.requireAdmin(user.sub, workspaceId);

    await this.db.transaction(async (tx) => {
      const [organization] = await tx
        .select({
          id: workspaceOrganizations.id,
          classification: workspaceOrganizations.classification,
          normalizedLogin: workspaceOrganizations.normalizedLogin,
        })
        .from(workspaceOrganizations)
        .where(
          and(
            eq(workspaceOrganizations.id, id),
            eq(workspaceOrganizations.workspaceId, workspaceId),
          ),
        )
        .for('update')
        .limit(1);

      if (!organization) {
        throw new NotFoundException('Organization not found');
      }
      if (
        organization.classification !== 'allowed' ||
        !organization.normalizedLogin
      ) {
        throw new ConflictException(
          'Only allowed organizations can be unlinked from the allow list',
        );
      }

      // Removes the policy row and the installation records; projects, tasks,
      // time entries and external refs are untouched.
      await this.removeGitHubAllowListLinks(tx, workspaceId, organization);

      await tx
        .update(workspaceOrganizations)
        .set({ classification: 'external', updatedAt: new Date() })
        .where(eq(workspaceOrganizations.id, organization.id));
    });

    return this.requireOrganizationSummary(
      workspaceId,
      id,
      'organization_unlink_response_missing',
    );
  }

  private requireWorkspaceId(user: AuthUser): string {
    if (!user.workspaceId) {
      throw new UnauthorizedException('Workspace context missing');
    }
    return user.workspaceId;
  }

  private async requireWorkspaceOrganization(
    workspaceId: string,
    organizationId: string,
  ): Promise<{
    id: string;
    classification: OrganizationClassification;
    normalizedLogin: string | null;
  }> {
    const [organization] = await this.db
      .select({
        id: workspaceOrganizations.id,
        classification: workspaceOrganizations.classification,
        normalizedLogin: workspaceOrganizations.normalizedLogin,
      })
      .from(workspaceOrganizations)
      .where(
        and(
          eq(workspaceOrganizations.id, organizationId),
          eq(workspaceOrganizations.workspaceId, workspaceId),
        ),
      )
      .limit(1);

    if (!organization) {
      throw new NotFoundException('Organization not found');
    }
    return organization;
  }

  /**
   * Runs the allow-list OAuth membership validation for the promotion and
   * surfaces its failure payload as a 422 with distinguishable categories
   * (membership denied, OAuth permission issue, transient provider failure).
   * The upstream messages never carry secrets; the recovery payload is
   * dropped because the convert flow has its own compact error envelope.
   */
  private async validatePromotionVisibility(
    user: AuthUser,
    normalizedLogin: string,
  ): Promise<{ login: string; avatarUrl: string | null }> {
    try {
      return await this.githubOrganizations.validateOrganizationVisible(
        user,
        normalizedLogin,
      );
    } catch (error) {
      throw this.toPromotionValidationFailure(error);
    }
  }

  private toPromotionValidationFailure(
    error: unknown,
  ): UnprocessableEntityException {
    const code = getExceptionCode(error);
    switch (code) {
      case 'workspace_github_organization_not_visible':
        return new UnprocessableEntityException({
          code: 'organization_promotion_membership_denied',
          error: 'UnprocessableEntity',
          message:
            'GitHub organization is not visible to your connected account',
        });
      case 'workspace_github_organization_permission_required':
        return new UnprocessableEntityException({
          code: 'organization_promotion_oauth_permission_required',
          error: 'UnprocessableEntity',
          message:
            'Allow GitHub organization access before promoting this organization',
        });
      case 'workspace_github_organization_connection_required':
        return new UnprocessableEntityException({
          code: 'organization_promotion_connection_required',
          error: 'UnprocessableEntity',
          message:
            'Authorize your GitHub account before promoting this organization',
        });
      case 'workspace_github_organization_oauth_access_blocked':
        return new UnprocessableEntityException({
          code: 'organization_promotion_oauth_access_blocked',
          error: 'UnprocessableEntity',
          message:
            'GitHub organization restricts OAuth access. Request approval from an organization owner.',
        });
      default:
        return new UnprocessableEntityException({
          code: 'organization_promotion_provider_unavailable',
          error: 'UnprocessableEntity',
          message:
            'GitHub organization validation is temporarily unavailable. Try again.',
        });
    }
  }

  private async requireNameAvailable(
    tx: DbTransaction,
    workspaceId: string,
    name: string,
    excludeOrganizationId?: string,
  ): Promise<void> {
    const [conflict] = await tx
      .select({
        name: sql<string>`coalesce(${workspaceOrganizations.displayNameOverride}, ${workspaceOrganizations.normalizedLogin})`,
      })
      .from(workspaceOrganizations)
      .where(
        and(
          eq(workspaceOrganizations.workspaceId, workspaceId),
          excludeOrganizationId
            ? ne(workspaceOrganizations.id, excludeOrganizationId)
            : undefined,
          or(
            sql`lower(${workspaceOrganizations.normalizedLogin}) = lower(${name})`,
            sql`lower(${workspaceOrganizations.displayNameOverride}) = lower(${name})`,
          )!,
        ),
      )
      .limit(1);

    if (conflict) {
      throw new ConflictException(
        `An organization named "${conflict.name}" already exists in this workspace.`,
      );
    }
  }

  private async lockEntriesForDeletion(
    tx: DbTransaction,
    workspaceId: string,
    projectIds: string[],
  ): Promise<void> {
    // Same lock shape as createInvoice (entries FOR UPDATE ordered by entry
    // id): a racing invoice either attaches its entries before the cascade
    // locks them — caught by the recheck below — or waits until this
    // deletion has committed and can no longer touch the deleted rows.
    await tx
      .select({ id: timeEntries.id })
      .from(timeEntries)
      .where(
        and(
          eq(timeEntries.workspaceId, workspaceId),
          inArray(
            timeEntries.taskId,
            tx
              .select({ id: tasks.id })
              .from(tasks)
              .where(
                and(
                  eq(tasks.workspaceId, workspaceId),
                  inArray(tasks.projectId, projectIds),
                ),
              ),
          ),
        ),
      )
      .orderBy(timeEntries.id)
      .for('update');
  }

  private async refuseWhenInvoiced(
    tx: DbTransaction,
    workspaceId: string,
    projectIds: string[],
  ): Promise<void> {
    const [invoicedEntry] = await tx
      .select({ id: timeEntries.id })
      .from(timeEntries)
      .innerJoin(tasks, eq(tasks.id, timeEntries.taskId))
      .where(
        and(
          eq(timeEntries.workspaceId, workspaceId),
          eq(tasks.workspaceId, workspaceId),
          inArray(tasks.projectId, projectIds),
          isNotNull(timeEntries.invoiceId),
        ),
      )
      .limit(1);

    if (invoicedEntry) {
      throw new ConflictException(
        'The organization has time entries attached to invoices and cannot be deleted',
      );
    }

    const [invoicedProject] = await tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(
        and(
          eq(invoices.workspaceId, workspaceId),
          inArray(invoices.projectId, projectIds),
        ),
      )
      .limit(1);

    if (invoicedProject) {
      throw new ConflictException(
        'A project of this organization is linked to an invoice and cannot be deleted',
      );
    }
  }

  private async removeGitHubAllowListLinks(
    tx: DbTransaction,
    workspaceId: string,
    organization: {
      classification: OrganizationClassification;
      normalizedLogin: string | null;
    },
  ): Promise<void> {
    if (
      organization.classification !== 'allowed' ||
      !organization.normalizedLogin
    ) {
      return;
    }

    await tx.delete(workspaceGitHubInstallations).where(
      and(
        eq(workspaceGitHubInstallations.workspaceId, workspaceId),
        eq(
          workspaceGitHubInstallations.normalizedOrganizationLogin,
          // normalized_login can hold mixed-case values from older inserts,
          // so the lookup normalizes defensively; the installations column
          // is always normalized. workspace_github_organizations below
          // compares SQL-side instead because that table's login column
          // also predates normalization.
          normalizeGitHubLogin(organization.normalizedLogin),
        ),
      ),
    );

    await tx
      .delete(workspaceGitHubOrganizations)
      .where(
        and(
          eq(workspaceGitHubOrganizations.workspaceId, workspaceId),
          sql`lower(${workspaceGitHubOrganizations.normalizedLogin}) = lower(${organization.normalizedLogin})`,
        ),
      );
  }

  private async readOrganizationRestoreSummary(
    executor: Pick<DrizzleDB, 'select'>,
    scope: SQL,
  ) {
    const [row] = await organizationAggregateQuery(executor, scope).limit(1);
    if (!row) throw new NotFoundException('Organization not found');
    return toOrganizationSummary(row);
  }

  private async requireOrganizationSummary(
    workspaceId: string,
    organizationId: string,
    internalCode: string,
  ): Promise<OrganizationSummary> {
    const [row] = await organizationAggregateQuery(
      this.db,
      and(
        eq(workspaceOrganizations.id, organizationId),
        eq(workspaceOrganizations.workspaceId, workspaceId),
      )!,
    ).limit(1);

    if (!row) {
      throw DomainError.internal(
        internalCode,
        'Failed to fetch the organization after the operation',
      );
    }
    return toOrganizationSummary(row);
  }
}
