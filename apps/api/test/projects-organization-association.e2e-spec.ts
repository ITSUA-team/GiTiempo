import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { DRIZZLE } from '../src/db/db.constants';
import type { DrizzleDB } from '../src/db/db.types';
import {
  projectAssignments,
  projectExternalRefs,
  projects,
  tasks,
  timeEntries,
  users,
  workspaceMembers,
  workspaceOrganizations,
  workspaces,
} from '../src/db/schema';
import { bearer, login } from './helpers/auth';

describe('Project organization association (e2e)', () => {
  const throttlerStorage = {
    increment: vi.fn().mockResolvedValue({
      totalHits: 0,
      timeToExpire: 60_000,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
  };
  let app: INestApplication;
  let db: DrizzleDB;
  let workspaceId: string;
  let adminToken: string;
  let pmToken: string;
  let memberToken: string;
  let adminUserId: string;
  let pmUserId: string;
  let memberUserId: string;
  let orgAId: string;
  let orgBId: string;
  let orgBLogin: string;
  let orgAProjectPublicId: string;
  let orgAProjectPrivateId: string;
  let orgBProjectId: string;
  let ungroupedProjectId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ThrottlerStorage)
      .useValue(throttlerStorage)
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    db = app.get<DrizzleDB>(DRIZZLE);
  });

  beforeEach(async () => {
    const [workspace] = await db
      .insert(workspaces)
      .values({ name: `Org association e2e ${randomUUID()}` })
      .returning();
    workspaceId = workspace!.id;

    const createUser = async (
      label: string,
      role: 'admin' | 'pm' | 'member',
    ) => {
      const uid = `org-assoc-e2e-${randomUUID()}`;
      const email = `${uid}@example.test`;
      const [user] = await db
        .insert(users)
        .values({ firebaseUid: uid, email, displayName: label })
        .returning();
      await db
        .insert(workspaceMembers)
        .values({ workspaceId, userId: user!.id, role });
      return {
        id: user!.id,
        token: (await login(app, `test:${uid}:${email}:${label}`)).accessToken,
      };
    };

    ({ id: adminUserId, token: adminToken } = await createUser(
      'Org admin',
      'admin',
    ));
    ({ id: pmUserId, token: pmToken } = await createUser('Org pm', 'pm'));
    ({ id: memberUserId, token: memberToken } = await createUser(
      'Org member',
      'member',
    ));

    const [orgA] = await db
      .insert(workspaceOrganizations)
      .values({
        workspaceId,
        classification: 'manual',
        displayNameOverride: 'Alpha Org',
        createdByUserId: adminUserId,
      })
      .returning();
    orgAId = orgA!.id;

    orgBLogin = `beta-org-${randomUUID().slice(0, 8)}`;
    const [orgB] = await db
      .insert(workspaceOrganizations)
      .values({
        workspaceId,
        classification: 'external',
        normalizedLogin: orgBLogin,
      })
      .returning();
    orgBId = orgB!.id;

    const createProject = async (
      name: string,
      visibility: 'public' | 'private',
      organizationId: string | null,
    ): Promise<string> => {
      const [project] = await db
        .insert(projects)
        .values({
          workspaceId,
          name,
          visibility,
          organizationId,
        })
        .returning({ id: projects.id });
      return project!.id;
    };

    orgAProjectPublicId = await createProject(
      `OrgA Public ${randomUUID()}`,
      'public',
      orgAId,
    );
    orgAProjectPrivateId = await createProject(
      `OrgA Private ${randomUUID()}`,
      'private',
      orgAId,
    );
    orgBProjectId = await createProject(
      `OrgB Public ${randomUUID()}`,
      'public',
      orgBId,
    );
    ungroupedProjectId = await createProject(
      `Ungrouped Public ${randomUUID()}`,
      'public',
      null,
    );
  });

  afterEach(async () => {
    await db
      .delete(timeEntries)
      .where(eq(timeEntries.workspaceId, workspaceId));
    await db.delete(tasks).where(eq(tasks.workspaceId, workspaceId));
    await db
      .delete(projectExternalRefs)
      .where(eq(projectExternalRefs.workspaceId, workspaceId));
    await db
      .delete(projectAssignments)
      .where(eq(projectAssignments.workspaceId, workspaceId));
    await db.delete(projects).where(eq(projects.workspaceId, workspaceId));
    await db
      .delete(workspaceOrganizations)
      .where(eq(workspaceOrganizations.workspaceId, workspaceId));
    await db
      .delete(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, workspaceId));
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await db
      .delete(users)
      .where(inArray(users.id, [adminUserId, pmUserId, memberUserId]));
  });

  afterAll(async () => {
    await app.close();
  });

  function get(path: string, token: string) {
    return request(app.getHttpServer())
      .get(path)
      .set('Authorization', bearer(token));
  }

  it('returns every workspace project for an admin without the organization filter', async () => {
    const res = await get('/projects', adminToken);
    expect(res.status).toBe(200);
    expect(
      res.body.map((project: { id: string }) => project.id).sort(),
    ).toEqual(
      [
        orgAProjectPublicId,
        orgAProjectPrivateId,
        orgBProjectId,
        ungroupedProjectId,
      ].sort(),
    );
  });

  it('filters the admin projects list by organization', async () => {
    const res = await get(`/projects?organizationId=${orgAId}`, adminToken);
    expect(res.status).toBe(200);
    expect(
      res.body.map((project: { id: string }) => project.id).sort(),
    ).toEqual([orgAProjectPublicId, orgAProjectPrivateId].sort());
    for (const project of res.body) {
      expect(project.organization).toEqual({
        id: orgAId,
        displayName: 'Alpha Org',
        classification: 'manual',
      });
    }
  });

  it('filters the admin projects list to the organization login name for external entities', async () => {
    const res = await get(`/projects?organizationId=${orgBId}`, adminToken);
    expect(res.status).toBe(200);
    expect(res.body.map((project: { id: string }) => project.id)).toEqual([
      orgBProjectId,
    ]);
    expect(res.body[0]?.organization).toEqual({
      id: orgBId,
      displayName: orgBLogin,
      classification: 'external',
    });
  });

  it('returns only ungrouped projects for the reserved none value', async () => {
    const res = await get('/projects?organizationId=none', adminToken);
    expect(res.status).toBe(200);
    expect(res.body.map((project: { id: string }) => project.id)).toEqual([
      ungroupedProjectId,
    ]);
    expect('organization' in res.body[0]).toBe(false);
  });

  it('keeps role visibility scopes applied under the organization filter', async () => {
    const res = await get(`/projects?organizationId=${orgAId}`, memberToken);
    expect(res.status).toBe(200);
    expect(res.body.map((project: { id: string }) => project.id)).toEqual([
      orgAProjectPublicId,
    ]);
  });

  it('rejects invalid organizationId filters with 400', async () => {
    const notUuid = await get(
      '/projects?organizationId=not-a-uuid',
      adminToken,
    );
    const sentinel = await get('/projects?organizationId=all', adminToken);
    expect(notUuid.status).toBe(400);
    expect(sentinel.status).toBe(400);
  });

  it('scopes the management summary to the selected organization', async () => {
    const workspaceScope = await get(
      '/projects/management-summary',
      adminToken,
    );
    expect(workspaceScope.status).toBe(200);
    expect(workspaceScope.body).toEqual({
      activeProjects: 4,
      privateProjects: 1,
      publicProjects: 3,
    });

    const orgAScope = await get(
      `/projects/management-summary?organizationId=${orgAId}`,
      adminToken,
    );
    expect(orgAScope.status).toBe(200);
    expect(orgAScope.body).toEqual({
      activeProjects: 2,
      privateProjects: 1,
      publicProjects: 1,
    });

    const orgBScope = await get(
      `/projects/management-summary?organizationId=${orgBId}`,
      adminToken,
    );
    expect(orgBScope.status).toBe(200);
    expect(orgBScope.body).toEqual({
      activeProjects: 1,
      privateProjects: 0,
      publicProjects: 1,
    });

    const ungroupedScope = await get(
      '/projects/management-summary?organizationId=none',
      adminToken,
    );
    expect(ungroupedScope.status).toBe(200);
    expect(ungroupedScope.body).toEqual({
      activeProjects: 1,
      privateProjects: 0,
      publicProjects: 1,
    });
  });

  it('ands the organization filter with the role scope in the summary', async () => {
    const res = await get(
      `/projects/management-summary?organizationId=${orgAId}`,
      pmToken,
    );
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      activeProjects: 1,
      privateProjects: 0,
      publicProjects: 1,
    });
  });

  it('creates a project associated with an organization and returns the association', async () => {
    const res = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({ name: `Org Created ${randomUUID()}`, organizationId: orgBId });
    expect(res.status).toBe(201);
    expect(res.body.organization).toEqual({
      id: orgBId,
      displayName: orgBLogin,
      classification: 'external',
    });

    const [row] = await db
      .select({ organizationId: projects.organizationId })
      .from(projects)
      .where(eq(projects.id, res.body.id));
    expect(row?.organizationId).toBe(orgBId);
  });

  it('creates a project without an organization as ungrouped', async () => {
    const res = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({ name: `Ungrouped Created ${randomUUID()}` });
    expect(res.status).toBe(201);
    expect('organization' in res.body).toBe(false);

    const [row] = await db
      .select({ organizationId: projects.organizationId })
      .from(projects)
      .where(eq(projects.id, res.body.id));
    expect(row?.organizationId).toBeNull();
  });

  it('rejects a project creation naming an unknown organization', async () => {
    const res = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({
        name: `Unknown Org ${randomUUID()}`,
        organizationId: randomUUID(),
      });
    expect(res.status).toBe(404);
  });

  it('rejects a project creation naming an organization from another workspace', async () => {
    const [otherWorkspace] = await db
      .insert(workspaces)
      .values({ name: `Other org e2e ${randomUUID()}` })
      .returning();
    const [otherOrg] = await db
      .insert(workspaceOrganizations)
      .values({
        workspaceId: otherWorkspace!.id,
        classification: 'manual',
        displayNameOverride: 'Foreign Org',
      })
      .returning();

    const res = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({
        name: `Cross Workspace ${randomUUID()}`,
        organizationId: otherOrg!.id,
      });
    expect(res.status).toBe(404);

    await db
      .delete(workspaceOrganizations)
      .where(eq(workspaceOrganizations.workspaceId, otherWorkspace!.id));
    await db.delete(workspaces).where(eq(workspaces.id, otherWorkspace!.id));
  });

  it('rejects an invalid organizationId in the create payload', async () => {
    const res = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({ name: `Invalid Org ${randomUUID()}`, organizationId: 'none' });
    expect(res.status).toBe(400);
  });

  it('rejects a project creation naming an archived organization and creates nothing', async () => {
    const [archivedOrg] = await db
      .insert(workspaceOrganizations)
      .values({
        workspaceId,
        classification: 'external',
        normalizedLogin: `archived-org-${randomUUID().slice(0, 8)}`,
        isArchived: true,
      })
      .returning();

    const res = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({
        name: `Archived Org Project ${randomUUID()}`,
        organizationId: archivedOrg!.id,
      });
    expect(res.status).toBe(409);

    const created = await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.organizationId, archivedOrg!.id));
    expect(created).toHaveLength(0);
  });

  it('rejects reactivating a project under an archived organization and keeps it inactive', async () => {
    const [archivedOrg] = await db
      .insert(workspaceOrganizations)
      .values({
        workspaceId,
        classification: 'manual',
        displayNameOverride: 'Archived Reactivation Org',
        isArchived: true,
      })
      .returning();
    const [archivedProject] = await db
      .insert(projects)
      .values({
        workspaceId,
        organizationId: archivedOrg!.id,
        name: `Archived Org Project ${randomUUID()}`,
        isActive: false,
      })
      .returning();

    const res = await request(app.getHttpServer())
      .patch(`/projects/${archivedProject!.id}`)
      .set('Authorization', bearer(adminToken))
      .send({ isActive: true });
    expect(res.status).toBe(409);

    const [row] = await db
      .select({ isActive: projects.isActive })
      .from(projects)
      .where(eq(projects.id, archivedProject!.id));
    expect(row?.isActive).toBe(false);
  });
});
