import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { DRIZZLE } from '../src/db/db.constants';
import type { DrizzleDB } from '../src/db/db.types';
import {
  invoices,
  projectAssignments,
  projectExternalRefs,
  projects,
  tasks,
  timeEntries,
  users,
  workspaceGitHubInstallations,
  workspaceGitHubOrganizations,
  workspaceMembers,
  workspaceOrganizations,
  workspaces,
} from '../src/db/schema';
import { bearer, login } from './helpers/auth';

interface OrganizationSummaryPayload {
  id: string;
  displayName: string;
  canonicalLogin: string | null;
  classification: 'allowed' | 'external' | 'manual';
  isArchived: boolean;
  projectCount: number;
  activeProjectCount: number;
  activeTaskCount: number;
  inactiveTaskCount: number;
  runningTimeEntryCount: number;
  avatarUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

interface OrganizationsListPayload {
  data: OrganizationSummaryPayload[];
}

describe('Organizations lifecycle (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDB;
  let adminToken: string;
  let memberToken: string;
  let adminUserId: string;
  let memberUserId: string;
  let workspaceId: string;

  let allowedOrgId: string;
  let externalOrgId: string;
  let manualOrgId: string;
  let archivedOrgId: string;
  let policyId: string;
  let installationId: string;

  let cascadeOrgId: string;
  let cascadeProjectId: string;
  let cascadeTaskId: string;
  let runningEntryId: string;
  let preArchivedProjectId: string;
  let preArchivedTaskId: string;
  let preArchivedEntryId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    db = app.get<DrizzleDB>(DRIZZLE);

    const suffix = randomUUID();
    const adminUid = `orgs-admin-${suffix}`;
    const adminEmail = `${adminUid}@example.com`;
    const memberUid = `orgs-member-${suffix}`;
    const memberEmail = `${memberUid}@example.com`;

    const [workspace] = await db
      .insert(workspaces)
      .values({ name: `Org Lifecycle ${suffix}` })
      .returning();
    if (!workspace) throw new Error('Failed to create test workspace');
    workspaceId = workspace.id;

    const [adminUser] = await db
      .insert(users)
      .values({
        firebaseUid: adminUid,
        email: adminEmail,
        displayName: 'Org Admin',
        avatarUrl: null,
      })
      .returning();
    if (!adminUser) throw new Error('Failed to create test admin');
    adminUserId = adminUser.id;

    const [memberUser] = await db
      .insert(users)
      .values({
        firebaseUid: memberUid,
        email: memberEmail,
        displayName: 'Org Member',
        avatarUrl: null,
      })
      .returning();
    if (!memberUser) throw new Error('Failed to create test member');
    memberUserId = memberUser.id;

    await db.insert(workspaceMembers).values([
      { workspaceId, userId: adminUserId, role: 'admin' },
      { workspaceId, userId: memberUserId, role: 'member' },
    ]);

    adminToken = (await login(app, `test:${adminUid}:${adminEmail}:Org Admin`))
      .accessToken;
    memberToken = (
      await login(app, `test:${memberUid}:${memberEmail}:Org Member`)
    ).accessToken;

    const insertedOrgs = await db
      .insert(workspaceOrganizations)
      .values([
        {
          workspaceId,
          classification: 'allowed' as const,
          normalizedLogin: 'acme-corp',
          displayNameOverride: null,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        },
        {
          workspaceId,
          classification: 'external' as const,
          normalizedLogin: 'beta-labs',
          displayNameOverride: 'Beta Laboratories',
          createdAt: new Date('2026-02-01T00:00:00.000Z'),
          updatedAt: new Date('2026-02-01T00:00:00.000Z'),
        },
        {
          workspaceId,
          classification: 'manual' as const,
          normalizedLogin: null,
          displayNameOverride: 'Gamma Manual',
          createdAt: new Date('2026-03-01T00:00:00.000Z'),
          updatedAt: new Date('2026-03-01T00:00:00.000Z'),
        },
        {
          workspaceId,
          classification: 'manual' as const,
          normalizedLogin: null,
          displayNameOverride: 'Delta Archived',
          isArchived: true,
          createdAt: new Date('2026-04-01T00:00:00.000Z'),
          updatedAt: new Date('2026-04-01T00:00:00.000Z'),
        },
      ])
      .returning();
    allowedOrgId = insertedOrgs[0]!.id;
    externalOrgId = insertedOrgs[1]!.id;
    manualOrgId = insertedOrgs[2]!.id;
    archivedOrgId = insertedOrgs[3]!.id;

    const [policy] = await db
      .insert(workspaceGitHubOrganizations)
      .values({
        workspaceId,
        organizationLogin: 'Acme Corp',
        normalizedLogin: 'acme-corp',
        organizationId: allowedOrgId,
        createdByUserId: adminUserId,
      })
      .returning();
    if (!policy) throw new Error('Failed to create test policy row');
    policyId = policy.id;

    const [installation] = await db
      .insert(workspaceGitHubInstallations)
      .values({
        workspaceId,
        organizationId: '98765432',
        organizationLogin: 'Acme Corp',
        normalizedOrganizationLogin: 'acme-corp',
        installationId: '55100001',
        appId: '990001',
        status: 'verified',
        verifiedAt: new Date('2026-01-02T00:00:00.000Z'),
        verifiedByUserId: adminUserId,
      })
      .returning();
    if (!installation) throw new Error('Failed to create test installation');
    installationId = installation.id;

    const insertedProjects = await db
      .insert(projects)
      .values([
        {
          workspaceId,
          organizationId: allowedOrgId,
          name: `Acme Platform ${suffix}`,
          isActive: true,
        },
        {
          workspaceId,
          organizationId: allowedOrgId,
          name: `Acme Client ${suffix}`,
          isActive: true,
        },
        {
          workspaceId,
          organizationId: allowedOrgId,
          name: `Acme Legacy ${suffix}`,
          isActive: false,
        },
        {
          workspaceId,
          organizationId: externalOrgId,
          name: `Beta Portal ${suffix}`,
          trackingMode: 'external-reference',
          isActive: true,
        },
        {
          workspaceId,
          organizationId: manualOrgId,
          name: `Gamma Setup ${suffix}`,
          isActive: true,
        },
        {
          workspaceId,
          organizationId: manualOrgId,
          name: `Gamma Rollout ${suffix}`,
          isActive: true,
        },
        {
          workspaceId,
          organizationId: archivedOrgId,
          name: `Delta Archive ${suffix}`,
          isActive: false,
        },
      ])
      .returning();
    const betaProject = insertedProjects[3]!;

    // Beta Portal tracks an external repository: the external organization
    // stays listed only while this external ref exists.
    await db.insert(projectExternalRefs).values({
      workspaceId,
      projectId: betaProject.id,
      provider: 'github',
      externalType: 'repository',
      externalKey: 'beta-labs/beta-portal',
      externalUrl: 'https://github.com/beta-labs/beta-portal',
      referenceProvenance: 'user-supplied',
      syncedAt: null,
    });
  });

  afterAll(async () => {
    await cleanupWorkspace();
    await app.close();
  });

  async function cleanupWorkspace(): Promise<void> {
    const orgProjects = await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId));
    const projectIds = orgProjects.map((row) => row.id);

    const orgTasks = projectIds.length
      ? await db
          .select({ id: tasks.id })
          .from(tasks)
          .where(inArray(tasks.projectId, projectIds))
      : [];
    const taskIds = orgTasks.map((row) => row.id);

    if (taskIds.length > 0) {
      await db.delete(timeEntries).where(inArray(timeEntries.taskId, taskIds));
      // Tasks must go too: a partially failed delete flow (for instance, the
      // cascade organization kept after a failed DELETE test) would otherwise
      // make the projects delete below fail on the tasks project FK.
      await db.delete(tasks).where(inArray(tasks.id, taskIds));
    }
    if (projectIds.length > 0) {
      await db
        .delete(projectExternalRefs)
        .where(inArray(projectExternalRefs.projectId, projectIds));
      await db
        .delete(projectAssignments)
        .where(inArray(projectAssignments.projectId, projectIds));
      await db.delete(projects).where(inArray(projects.id, projectIds));
    }
    await db
      .delete(timeEntries)
      .where(eq(timeEntries.workspaceId, workspaceId));
    await db.delete(invoices).where(eq(invoices.workspaceId, workspaceId));
    await db
      .delete(workspaceGitHubInstallations)
      .where(eq(workspaceGitHubInstallations.workspaceId, workspaceId));
    await db
      .delete(workspaceGitHubOrganizations)
      .where(eq(workspaceGitHubOrganizations.workspaceId, workspaceId));
    await db
      .delete(workspaceOrganizations)
      .where(eq(workspaceOrganizations.workspaceId, workspaceId));
    await db
      .delete(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, workspaceId));
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await db
      .delete(users)
      .where(inArray(users.id, [adminUserId, memberUserId]));
  }

  async function listOrganizations(
    token: string,
    query = '',
  ): Promise<{
    status: number;
    body: OrganizationsListPayload;
  }> {
    const res = await request(app.getHttpServer())
      .get(`/organizations${query}`)
      .set('Authorization', bearer(token));
    return { status: res.status, body: res.body as OrganizationsListPayload };
  }

  async function orgRow(orgId: string) {
    const [row] = await db
      .select()
      .from(workspaceOrganizations)
      .where(eq(workspaceOrganizations.id, orgId))
      .limit(1);
    return row ?? null;
  }

  describe('GET /organizations', () => {
    it('lists every workspace organization with resolved display names and counts', async () => {
      const { status, body } = await listOrganizations(adminToken);

      expect(status).toBe(200);
      const names = body.data.map((org) => org.displayName);
      expect(names).toContain('acme-corp');
      expect(names).toContain('Beta Laboratories');
      expect(names).toContain('Gamma Manual');
      expect(names).toContain('Delta Archived');

      const acme = body.data.find((org) => org.id === allowedOrgId)!;
      expect(acme).toMatchObject({
        canonicalLogin: 'acme-corp',
        classification: 'allowed',
        isArchived: false,
        projectCount: 3,
        activeProjectCount: 2,
        avatarUrl: null,
      });
      const beta = body.data.find((org) => org.id === externalOrgId)!;
      expect(beta).toMatchObject({
        displayName: 'Beta Laboratories',
        canonicalLogin: 'beta-labs',
        classification: 'external',
        projectCount: 1,
        activeProjectCount: 1,
      });
      const gamma = body.data.find((org) => org.id === manualOrgId)!;
      expect(gamma).toMatchObject({
        displayName: 'Gamma Manual',
        canonicalLogin: null,
        classification: 'manual',
        projectCount: 2,
        activeProjectCount: 2,
      });
      const delta = body.data.find((org) => org.id === archivedOrgId)!;
      expect(delta).toMatchObject({
        isArchived: true,
        classification: 'manual',
        projectCount: 1,
        activeProjectCount: 0,
      });
    });

    it('sorts alphabetically by resolved name by default', async () => {
      const { status, body } = await listOrganizations(adminToken);

      expect(status).toBe(200);
      const ordered = body.data.map((org) => org.displayName.toLowerCase());
      const sorted = [...ordered].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      expect(ordered).toEqual(sorted);
    });

    it('searches partial names across logins and display names', async () => {
      const { status, body } = await listOrganizations(
        adminToken,
        '?search=acme',
      );

      expect(status).toBe(200);
      expect(body.data.map((org) => org.displayName)).toEqual(['acme-corp']);

      const betaHit = await listOrganizations(
        adminToken,
        '?search=laboratories',
      );
      expect(betaHit.body.data.map((org) => org.displayName)).toEqual([
        'Beta Laboratories',
      ]);
    });

    it('does not treat the search term as a LIKE pattern', async () => {
      const { status, body } = await listOrganizations(adminToken, '?search=%');

      expect(status).toBe(200);
      expect(body.data).toEqual([]);
    });

    it('filters by classification', async () => {
      const allowed = await listOrganizations(
        adminToken,
        '?classification=allowed',
      );
      expect(allowed.body.data.map((org) => org.id)).toEqual([allowedOrgId]);

      const external = await listOrganizations(
        adminToken,
        '?classification=external',
      );
      expect(external.body.data.map((org) => org.id)).toEqual([externalOrgId]);

      const manual = await listOrganizations(
        adminToken,
        '?classification=manual',
      );
      const manualIds = manual.body.data.map((org) => org.id).sort();
      expect(manualIds).toEqual([manualOrgId, archivedOrgId].sort());
    });

    it('filters by archived state when includeArchived is false', async () => {
      const { status, body } = await listOrganizations(
        adminToken,
        '?includeArchived=false',
      );

      expect(status).toBe(200);
      const ids = body.data.map((org) => org.id);
      expect(ids).toContain(manualOrgId);
      expect(ids).not.toContain(archivedOrgId);
    });

    it('filters to archived organizations with the archived flag', async () => {
      const { status, body } = await listOrganizations(
        adminToken,
        '?archived=true',
      );

      expect(status).toBe(200);
      expect(body.data.map((org) => org.id)).toEqual([archivedOrgId]);
    });

    it('sorts by project count descending with a deterministic tie-break', async () => {
      const { status, body } = await listOrganizations(
        adminToken,
        '?sort=projectCount',
      );

      expect(status).toBe(200);
      expect(body.data.map((org) => org.displayName)).toEqual([
        'acme-corp',
        'Gamma Manual',
        'Beta Laboratories',
        'Delta Archived',
      ]);
    });

    it('sorts by creation date descending', async () => {
      const { status, body } = await listOrganizations(
        adminToken,
        '?sort=createdAt',
      );

      expect(status).toBe(200);
      expect(body.data.map((org) => org.displayName)).toEqual([
        'Delta Archived',
        'Gamma Manual',
        'Beta Laboratories',
        'acme-corp',
      ]);
    });

    it('rejects non-admin requests with 403', async () => {
      const { status, body } = await listOrganizations(memberToken);

      expect(status).toBe(403);
      expect(body.data).toBeUndefined();
    });

    it('rejects an invalid sort key with 400', async () => {
      const { status } = await listOrganizations(adminToken, '?sort=login');
      expect(status).toBe(400);
    });
  });

  describe('POST /organizations', () => {
    it('creates a manual organization without GitHub linkage', async () => {
      const res = await request(app.getHttpServer())
        .post('/organizations')
        .set('Authorization', bearer(adminToken))
        .send({ displayName: ' Manual Co ' });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        displayName: 'Manual Co',
        canonicalLogin: null,
        classification: 'manual',
        isArchived: false,
        projectCount: 0,
        activeProjectCount: 0,
        avatarUrl: null,
      });

      const row = await orgRow(res.body.id);
      expect(row).not.toBeNull();
      expect(row).toMatchObject({
        classification: 'manual',
        normalizedLogin: null,
        displayNameOverride: 'Manual Co',
        createdByUserId: adminUserId,
      });
    });

    it('rejects duplicates against logins and display names case-insensitively', async () => {
      const dupLogin = await request(app.getHttpServer())
        .post('/organizations')
        .set('Authorization', bearer(adminToken))
        .send({ displayName: 'ACME-CORP' });
      expect(dupLogin.status).toBe(409);

      const dupDisplayName = await request(app.getHttpServer())
        .post('/organizations')
        .set('Authorization', bearer(adminToken))
        .send({ displayName: 'gamma manual' });
      expect(dupDisplayName.status).toBe(409);

      const remaining = await db
        .select()
        .from(workspaceOrganizations)
        .where(eq(workspaceOrganizations.workspaceId, workspaceId));
      expect(remaining).toHaveLength(5);
    });

    it('rejects invalid names with 400', async () => {
      const empty = await request(app.getHttpServer())
        .post('/organizations')
        .set('Authorization', bearer(adminToken))
        .send({ displayName: '' });
      expect(empty.status).toBe(400);

      const blank = await request(app.getHttpServer())
        .post('/organizations')
        .set('Authorization', bearer(adminToken))
        .send({ displayName: '   ' });
      expect(blank.status).toBe(400);

      const missing = await request(app.getHttpServer())
        .post('/organizations')
        .set('Authorization', bearer(adminToken))
        .send({});
      expect(missing.status).toBe(400);

      const unknown = await request(app.getHttpServer())
        .post('/organizations')
        .set('Authorization', bearer(adminToken))
        .send({ displayName: 'Manual', organizationLogin: 'leaked' });
      expect(unknown.status).toBe(400);
    });

    it('rejects non-admin creation with 403', async () => {
      const res = await request(app.getHttpServer())
        .post('/organizations')
        .set('Authorization', bearer(memberToken))
        .send({ displayName: 'Member Org' });

      expect(res.status).toBe(403);
      const rows = await db
        .select()
        .from(workspaceOrganizations)
        .where(eq(workspaceOrganizations.workspaceId, workspaceId));
      expect(rows).toHaveLength(5);
    });
  });

  describe('PATCH /organizations/:id', () => {
    it('renames an external organization keeping the canonical login', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/organizations/${externalOrgId}`)
        .set('Authorization', bearer(adminToken))
        .send({ displayName: 'Beta Renamed' });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: externalOrgId,
        displayName: 'Beta Renamed',
        canonicalLogin: 'beta-labs',
        classification: 'external',
        projectCount: 1,
        activeProjectCount: 1,
      });

      const row = await orgRow(externalOrgId);
      expect(row).toMatchObject({
        normalizedLogin: 'beta-labs',
        displayNameOverride: 'Beta Renamed',
      });

      const listed = await listOrganizations(adminToken, '?search=renamed');
      expect(listed.body.data.map((org) => org.displayName)).toEqual([
        'Beta Renamed',
      ]);
    });

    it('renames an allowed organization without touching the policy login', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/organizations/${allowedOrgId}`)
        .set('Authorization', bearer(adminToken))
        .send({ displayName: 'Acme Renamed' });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: allowedOrgId,
        displayName: 'Acme Renamed',
        canonicalLogin: 'acme-corp',
        classification: 'allowed',
      });

      const row = await orgRow(allowedOrgId);
      expect(row).toMatchObject({
        normalizedLogin: 'acme-corp',
        displayNameOverride: 'Acme Renamed',
      });

      const [policy] = await db
        .select()
        .from(workspaceGitHubOrganizations)
        .where(eq(workspaceGitHubOrganizations.id, policyId))
        .limit(1);
      expect(policy).toMatchObject({
        organizationLogin: 'Acme Corp',
        normalizedLogin: 'acme-corp',
      });
    });

    it('rejects an unknown organization with 404', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/organizations/${randomUUID()}`)
        .set('Authorization', bearer(adminToken))
        .send({ displayName: 'Ghost' });

      expect(res.status).toBe(404);
    });

    it('rejects a blank display name with 400', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/organizations/${externalOrgId}`)
        .set('Authorization', bearer(adminToken))
        .send({ displayName: '   ' });

      expect(res.status).toBe(400);
    });

    it('rejects non-admin renames with 403', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/organizations/${externalOrgId}`)
        .set('Authorization', bearer(memberToken))
        .send({ displayName: 'Hacked' });

      expect(res.status).toBe(403);
      const row = await orgRow(externalOrgId);
      expect(row).toMatchObject({ displayNameOverride: 'Beta Renamed' });
    });
  });

  describe('POST /organizations/:id/archive', () => {
    beforeAll(async () => {
      const [cascadeOrg] = await db
        .insert(workspaceOrganizations)
        .values({
          workspaceId,
          classification: 'manual',
          displayNameOverride: 'Cascade Org',
        })
        .returning();
      if (!cascadeOrg) throw new Error('Failed to create cascade org');
      cascadeOrgId = cascadeOrg.id;

      const [cascadeProject] = await db
        .insert(projects)
        .values({
          workspaceId,
          organizationId: cascadeOrgId,
          name: `Cascade Project ${randomUUID()}`,
          isActive: true,
        })
        .returning();
      if (!cascadeProject) throw new Error('Failed to create cascade project');
      cascadeProjectId = cascadeProject.id;

      const [cascadeTask] = await db
        .insert(tasks)
        .values({
          workspaceId,
          projectId: cascadeProjectId,
          title: `Cascade Task ${randomUUID()}`,
          isActive: true,
        })
        .returning();
      if (!cascadeTask) throw new Error('Failed to create cascade task');
      cascadeTaskId = cascadeTask.id;

      const [entry] = await db
        .insert(timeEntries)
        .values({
          workspaceId,
          taskId: cascadeTaskId,
          userId: memberUserId,
          startedAt: new Date(Date.now() - 10_000),
          endedAt: null,
          durationSeconds: null,
          source: 'web',
        })
        .returning();
      if (!entry) throw new Error('Failed to create running entry');
      runningEntryId = entry.id;

      // A project that was already archived before the cascade still holds
      // active work: the org archive has to cover its projects too, not just
      // the active ones, and stop its timers as well.
      const [preArchivedProject] = await db
        .insert(projects)
        .values({
          workspaceId,
          organizationId: cascadeOrgId,
          name: `Cascade Pre-Archived Project ${randomUUID()}`,
          isActive: false,
        })
        .returning();
      if (!preArchivedProject)
        throw new Error('Failed to create pre-archived project');
      preArchivedProjectId = preArchivedProject.id;

      const [preArchivedTask] = await db
        .insert(tasks)
        .values({
          workspaceId,
          projectId: preArchivedProjectId,
          title: `Cascade Pre-Archived Task ${randomUUID()}`,
          isActive: true,
        })
        .returning();
      if (!preArchivedTask)
        throw new Error('Failed to create pre-archived task');
      preArchivedTaskId = preArchivedTask.id;

      // memberUserId already has a running timer on the cascade task and
      // only one running timer per user is allowed, so this concurrent
      // running entry has to belong to another user.
      const [preArchivedEntry] = await db
        .insert(timeEntries)
        .values({
          workspaceId,
          taskId: preArchivedTaskId,
          userId: adminUserId,
          startedAt: new Date(Date.now() - 20_000),
          endedAt: null,
          durationSeconds: null,
          source: 'web',
        })
        .returning();
      if (!preArchivedEntry)
        throw new Error('Failed to create pre-archived running entry');
      preArchivedEntryId = preArchivedEntry.id;
    });

    it('cascades the archive and stops the running timer', async () => {
      const before = await listOrganizations(adminToken);
      expect(
        before.body.data.find((org) => org.id === cascadeOrgId),
      ).toMatchObject({
        // The pre-archived project is not counted as active, but its active
        // task and running timer are still part of the organization.
        activeProjectCount: 1,
        activeTaskCount: 2,
        runningTimeEntryCount: 2,
      });

      const archivedAt = new Date();
      const res = await request(app.getHttpServer())
        .post(`/organizations/${cascadeOrgId}/archive`)
        .set('Authorization', bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        organization: {
          id: cascadeOrgId,
          isArchived: true,
          projectCount: 2,
          activeProjectCount: 0,
          activeTaskCount: 0,
          runningTimeEntryCount: 0,
        },
        // Only one project makes an active→archived transition, while the
        // task and timer archives cover both projects — the pre-archived
        // project's active task and running entry included.
        affectedProjects: 1,
        affectedTasks: 2,
        stoppedRunningEntries: 2,
      });

      const org = await orgRow(cascadeOrgId);
      expect(org).toMatchObject({ isArchived: true });

      const [project] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, cascadeProjectId))
        .limit(1);
      expect(project).toMatchObject({ isActive: false });

      const [task] = await db
        .select()
        .from(tasks)
        .where(eq(tasks.id, cascadeTaskId))
        .limit(1);
      expect(task).toMatchObject({ isActive: false });

      const [entry] = await db
        .select()
        .from(timeEntries)
        .where(eq(timeEntries.id, runningEntryId))
        .limit(1);
      expect(entry).not.toBeNull();
      expect(entry!.endedAt).not.toBeNull();
      expect(entry!.durationSeconds).not.toBeNull();
      expect(entry!.durationSeconds!).toBeGreaterThanOrEqual(1);
      expect(entry!.endedAt!.getTime()).toBeGreaterThan(
        entry!.startedAt.getTime(),
      );
      expect(entry!.endedAt!.getTime()).toBeLessThanOrEqual(
        new Date(archivedAt.getTime() + 5_000).getTime(),
      );

      // The cascade reaches under the already-archived project: its task is
      // now inactive and its timer is stopped too.
      const [preArchivedProjectRow] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, preArchivedProjectId))
        .limit(1);
      expect(preArchivedProjectRow).toMatchObject({ isActive: false });

      const [preArchivedTaskRow] = await db
        .select()
        .from(tasks)
        .where(eq(tasks.id, preArchivedTaskId))
        .limit(1);
      expect(preArchivedTaskRow).toMatchObject({ isActive: false });

      const [preArchivedEntryRow] = await db
        .select()
        .from(timeEntries)
        .where(eq(timeEntries.id, preArchivedEntryId))
        .limit(1);
      expect(preArchivedEntryRow).not.toBeNull();
      expect(preArchivedEntryRow!.endedAt).not.toBeNull();
      expect(preArchivedEntryRow!.durationSeconds).not.toBeNull();
      expect(preArchivedEntryRow!.durationSeconds!).toBeGreaterThanOrEqual(1);
    });

    it('re-archiving an already archived organization is a no-op', async () => {
      const [entryBefore] = await db
        .select()
        .from(timeEntries)
        .where(eq(timeEntries.id, runningEntryId))
        .limit(1);

      const res = await request(app.getHttpServer())
        .post(`/organizations/${cascadeOrgId}/archive`)
        .set('Authorization', bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        organization: expect.objectContaining({ isArchived: true }),
        affectedProjects: 0,
        affectedTasks: 0,
        stoppedRunningEntries: 0,
      });

      const [entryAfter] = await db
        .select()
        .from(timeEntries)
        .where(eq(timeEntries.id, runningEntryId))
        .limit(1);
      expect(entryAfter!.endedAt!.getTime()).toBe(
        entryBefore!.endedAt!.getTime(),
      );
      expect(entryAfter!.durationSeconds).toBe(entryBefore!.durationSeconds);
    });

    it('archives an organization without projects without side effects', async () => {
      const [emptyOrg] = await db
        .insert(workspaceOrganizations)
        .values({
          workspaceId,
          classification: 'manual',
          displayNameOverride: 'Empty Cascade',
        })
        .returning();
      if (!emptyOrg) throw new Error('Failed to create empty org');

      const res = await request(app.getHttpServer())
        .post(`/organizations/${emptyOrg.id}/archive`)
        .set('Authorization', bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        organization: expect.objectContaining({
          id: emptyOrg.id,
          isArchived: true,
        }),
        affectedProjects: 0,
        affectedTasks: 0,
        stoppedRunningEntries: 0,
      });
    });

    it('rejects an unknown organization with 404', async () => {
      const res = await request(app.getHttpServer())
        .post(`/organizations/${randomUUID()}/archive`)
        .set('Authorization', bearer(adminToken));

      expect(res.status).toBe(404);
    });

    it('rejects non-admin archival with 403', async () => {
      const res = await request(app.getHttpServer())
        .post(`/organizations/${allowedOrgId}/archive`)
        .set('Authorization', bearer(memberToken));

      expect(res.status).toBe(403);
      const org = await orgRow(allowedOrgId);
      expect(org).toMatchObject({ isArchived: false });
    });
  });

  describe('DELETE /organizations/:id', () => {
    it('deletes an active organization without projects directly', async () => {
      const [organization] = await db
        .insert(workspaceOrganizations)
        .values({
          workspaceId,
          classification: 'manual',
          displayNameOverride: 'Empty organization to delete',
          isArchived: false,
        })
        .returning();
      if (!organization) throw new Error('Failed to create organization');

      const before = await listOrganizations(adminToken);
      expect(before.status).toBe(200);
      expect(
        before.body.data.find((row) => row.id === organization.id),
      ).toMatchObject({
        isArchived: false,
        projectCount: 0,
      });

      const forbidden = await request(app.getHttpServer())
        .delete(`/organizations/${organization.id}`)
        .set('Authorization', bearer(memberToken));
      expect(forbidden.status).toBe(403);
      expect(await orgRow(organization.id)).toEqual(organization);

      const res = await request(app.getHttpServer())
        .delete(`/organizations/${organization.id}`)
        .set('Authorization', bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        deletedProjects: 0,
        deletedTasks: 0,
        deletedTimeEntries: 0,
      });
      expect(await orgRow(organization.id)).toBeNull();
      const after = await listOrganizations(adminToken);
      expect(after.status).toBe(200);
      expect(
        after.body.data.find((row) => row.id === organization.id),
      ).toBeUndefined();
    });

    async function seedDeletionFixture(options: {
      isArchived: boolean;
      projectIsActive: boolean;
      invoiceLink?: 'project' | 'timeEntry';
    }) {
      const [organization] = await db
        .insert(workspaceOrganizations)
        .values({
          workspaceId,
          classification: 'manual',
          displayNameOverride: `Delete fixture ${randomUUID()}`,
          isArchived: options.isArchived,
        })
        .returning();
      if (!organization) throw new Error('Failed to create organization');

      const [project] = await db
        .insert(projects)
        .values({
          workspaceId,
          organizationId: organization.id,
          name: `Delete fixture project ${randomUUID()}`,
          isActive: options.projectIsActive,
        })
        .returning();
      if (!project) throw new Error('Failed to create project');

      const [task] = await db
        .insert(tasks)
        .values({
          workspaceId,
          projectId: project.id,
          title: 'Delete fixture task',
          isActive: options.projectIsActive,
        })
        .returning();
      if (!task) throw new Error('Failed to create task');

      const document = {
        title: 'Protected invoice snapshot',
        lines: [{ projectId: project.id, taskId: task.id, amount: 10 }],
      };
      const [invoice] = options.invoiceLink
        ? await db
            .insert(invoices)
            .values({
              workspaceId,
              projectId: options.invoiceLink === 'project' ? project.id : null,
              title: 'Protected invoice',
              hourlyRate: 10,
              currency: 'USD',
              dateFrom: '2026-01-01',
              dateTo: '2026-01-31',
              createdBy: adminUserId,
              document,
            })
            .returning()
        : [];
      if (options.invoiceLink && !invoice)
        throw new Error('Failed to create invoice');

      const [entry] = await db
        .insert(timeEntries)
        .values({
          workspaceId,
          taskId: task.id,
          userId: memberUserId,
          startedAt: new Date('2026-01-01T09:00:00.000Z'),
          endedAt: new Date('2026-01-01T10:00:00.000Z'),
          durationSeconds: 3600,
          invoiceId: options.invoiceLink === 'timeEntry' ? invoice!.id : null,
        })
        .returning();
      if (!entry) throw new Error('Failed to create time entry');

      return { organization, project, task, entry, invoice, document };
    }

    async function expectDeletionFixtureUnchanged(
      fixture: Awaited<ReturnType<typeof seedDeletionFixture>>,
    ) {
      expect(await orgRow(fixture.organization.id)).toEqual(
        fixture.organization,
      );
      expect(
        await db
          .select()
          .from(projects)
          .where(eq(projects.organizationId, fixture.organization.id)),
      ).toEqual([fixture.project]);
      expect(
        await db
          .select()
          .from(tasks)
          .where(eq(tasks.projectId, fixture.project.id)),
      ).toEqual([fixture.task]);
      expect(
        await db
          .select()
          .from(timeEntries)
          .where(eq(timeEntries.taskId, fixture.task.id)),
      ).toEqual([fixture.entry]);
      if (fixture.invoice) {
        const [actualInvoice] = await db
          .select()
          .from(invoices)
          .where(eq(invoices.id, fixture.invoice.id));
        expect(actualInvoice).toEqual(fixture.invoice);
        expect(actualInvoice!.document).toEqual(fixture.document);
      }
    }

    it.each([
      { projectState: 'an active', projectIsActive: true },
      { projectState: 'only an archived', projectIsActive: false },
    ])(
      'refuses deletion of an active organization with $projectState project',
      async ({ projectIsActive }) => {
        const fixture = await seedDeletionFixture({
          isArchived: false,
          projectIsActive,
        });
        const before = await listOrganizations(adminToken);
        expect(before.status).toBe(200);
        expect(
          before.body.data.find((row) => row.id === fixture.organization.id),
        ).toMatchObject({
          isArchived: false,
          projectCount: 1,
          activeProjectCount: projectIsActive ? 1 : 0,
        });

        const res = await request(app.getHttpServer())
          .delete(`/organizations/${fixture.organization.id}`)
          .set('Authorization', bearer(adminToken));

        expect(res.status).toBe(409);
        expect(res.body.message).toBe(
          'The organization must be archived before it can be deleted',
        );
        await expectDeletionFixtureUnchanged(fixture);
      },
    );

    it.each([
      {
        invoiceLink: 'project' as const,
        message:
          'A project of this organization is linked to an invoice and cannot be deleted',
      },
      {
        invoiceLink: 'timeEntry' as const,
        message:
          'The organization has time entries attached to invoices and cannot be deleted',
      },
    ])(
      'preserves the archived organization and invoice snapshot when only $invoiceLink links to the invoice',
      async ({ invoiceLink, message }) => {
        const fixture = await seedDeletionFixture({
          isArchived: true,
          projectIsActive: false,
          invoiceLink,
        });
        expect(fixture.invoice).toMatchObject({
          projectId: invoiceLink === 'project' ? fixture.project.id : null,
          document: fixture.document,
        });
        expect(fixture.entry.invoiceId).toBe(
          invoiceLink === 'timeEntry' ? fixture.invoice!.id : null,
        );

        const res = await request(app.getHttpServer())
          .delete(`/organizations/${fixture.organization.id}`)
          .set('Authorization', bearer(adminToken));

        expect(res.status).toBe(409);
        expect(res.body.message).toBe(message);
        await expectDeletionFixtureUnchanged(fixture);
      },
    );

    it('deletes an archived organization with all dependent data', async () => {
      const res = await request(app.getHttpServer())
        .delete(`/organizations/${cascadeOrgId}`)
        .set('Authorization', bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        deletedProjects: 2,
        deletedTasks: 2,
        deletedTimeEntries: 2,
      });

      expect(await orgRow(cascadeOrgId)).toBeNull();
      const [project] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, cascadeProjectId))
        .limit(1);
      expect(project).toBeUndefined();
      const [task] = await db
        .select()
        .from(tasks)
        .where(eq(tasks.id, cascadeTaskId))
        .limit(1);
      expect(task).toBeUndefined();
      const [entry] = await db
        .select()
        .from(timeEntries)
        .where(eq(timeEntries.id, runningEntryId))
        .limit(1);
      expect(entry).toBeUndefined();
      const [preArchivedProjectRow] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, preArchivedProjectId))
        .limit(1);
      expect(preArchivedProjectRow).toBeUndefined();
      const [preArchivedTaskRow] = await db
        .select()
        .from(tasks)
        .where(eq(tasks.id, preArchivedTaskId))
        .limit(1);
      expect(preArchivedTaskRow).toBeUndefined();
      const [preArchivedEntryRow] = await db
        .select()
        .from(timeEntries)
        .where(eq(timeEntries.id, preArchivedEntryId))
        .limit(1);
      expect(preArchivedEntryRow).toBeUndefined();
    });

    it('deletes the archived allowed organization with its policy row and installation', async () => {
      const archiveRes = await request(app.getHttpServer())
        .post(`/organizations/${allowedOrgId}/archive`)
        .set('Authorization', bearer(adminToken));
      expect(archiveRes.status).toBe(200);

      const res = await request(app.getHttpServer())
        .delete(`/organizations/${allowedOrgId}`)
        .set('Authorization', bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        deletedProjects: 3,
        deletedTasks: 0,
        deletedTimeEntries: 0,
      });

      expect(await orgRow(allowedOrgId)).toBeNull();
      const [policyRow] = await db
        .select()
        .from(workspaceGitHubOrganizations)
        .where(eq(workspaceGitHubOrganizations.id, policyId))
        .limit(1);
      expect(policyRow).toBeUndefined();
      const [installationRow] = await db
        .select()
        .from(workspaceGitHubInstallations)
        .where(eq(workspaceGitHubInstallations.id, installationId))
        .limit(1);
      expect(installationRow).toBeUndefined();
    });

    it('rejects an unknown organization with 404', async () => {
      const res = await request(app.getHttpServer())
        .delete(`/organizations/${randomUUID()}`)
        .set('Authorization', bearer(adminToken));

      expect(res.status).toBe(404);
    });

    it('rejects non-admin deletion with 403', async () => {
      const res = await request(app.getHttpServer())
        .delete(`/organizations/${externalOrgId}`)
        .set('Authorization', bearer(memberToken));

      expect(res.status).toBe(403);
      const org = await orgRow(externalOrgId);
      expect(org).not.toBeNull();
    });
  });
});
