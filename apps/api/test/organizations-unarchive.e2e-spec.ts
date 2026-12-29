import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { eq, inArray, sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import request from 'supertest';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { unarchiveOrganizationResponseSchema } from '@gitiempo/shared';
import { AppModule } from '../src/app.module';
import { DRIZZLE, PG_POOL } from '../src/db/db.constants';
import type { DrizzleDB } from '../src/db/db.types';
import { getPostgresError } from '../src/db/postgres-errors';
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
import { ProjectsService } from '../src/projects/services/projects.service';
import { OrganizationsService } from '../src/organizations/services/organizations.service';
import { bearer, login } from './helpers/auth';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function until(condition: () => Promise<boolean>) {
  const deadline = Date.now() + 5_000;
  while (!(await condition())) {
    if (Date.now() > deadline)
      throw new Error('Timed out waiting for database lock');
    await delay(10);
  }
}

describe('Organization unarchive (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDB;
  let pool: Pool;
  let workspaceId: string;
  let foreignWorkspaceId: string;
  let adminId: string;
  let memberId: string;
  let foreignAdminId: string;
  let adminToken: string;
  let memberToken: string;
  let foreignAdminToken: string;
  const ids: string[] = [];
  const createdAt = new Date('2025-01-01T00:00:00Z');

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: vi.fn().mockResolvedValue({
          totalHits: 0,
          timeToExpire: 60_000,
          isBlocked: false,
          timeToBlockExpire: 0,
        }),
      })
      .compile();
    app = module.createNestApplication();
    await app.init();
    db = app.get(DRIZZLE);
    pool = app.get(PG_POOL);
    const suffix = randomUUID();
    const spaces = await db
      .insert(workspaces)
      .values([
        { name: `Unarchive A ${suffix}` },
        { name: `Unarchive B ${suffix}` },
      ])
      .returning();
    workspaceId = spaces[0]!.id;
    foreignWorkspaceId = spaces[1]!.id;
    ids.push(workspaceId, foreignWorkspaceId);
    const seededUsers = await db
      .insert(users)
      .values(
        ['admin', 'member', 'foreign-admin'].map((role) => ({
          firebaseUid: `unarchive-${role}-${suffix}`,
          email: `unarchive-${role}-${suffix}@example.test`,
          displayName: role,
        })),
      )
      .returning();
    adminId = seededUsers[0]!.id;
    memberId = seededUsers[1]!.id;
    foreignAdminId = seededUsers[2]!.id;
    await db.insert(workspaceMembers).values([
      { workspaceId, userId: adminId, role: 'admin' },
      { workspaceId, userId: memberId, role: 'member' },
      {
        workspaceId: foreignWorkspaceId,
        userId: foreignAdminId,
        role: 'admin',
      },
    ]);
    const tokens: string[] = [];
    for (const user of seededUsers) {
      tokens.push(
        (
          await login(
            app,
            `test:${user.firebaseUid}:${user.email}:${user.displayName}`,
          )
        ).accessToken,
      );
    }
    [adminToken, memberToken, foreignAdminToken] = [
      tokens[0]!,
      tokens[1]!,
      tokens[2]!,
    ];
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (!db || ids.length === 0) return;
    await db.delete(timeEntries).where(inArray(timeEntries.workspaceId, ids));
    await db.delete(invoices).where(inArray(invoices.workspaceId, ids));
    await db.delete(tasks).where(inArray(tasks.workspaceId, ids));
    await db
      .delete(projectExternalRefs)
      .where(inArray(projectExternalRefs.workspaceId, ids));
    await db
      .delete(projectAssignments)
      .where(inArray(projectAssignments.workspaceId, ids));
    await db.delete(projects).where(inArray(projects.workspaceId, ids));
    await db
      .delete(workspaceGitHubInstallations)
      .where(inArray(workspaceGitHubInstallations.workspaceId, ids));
    await db
      .delete(workspaceGitHubOrganizations)
      .where(inArray(workspaceGitHubOrganizations.workspaceId, ids));
    await db
      .delete(workspaceOrganizations)
      .where(inArray(workspaceOrganizations.workspaceId, ids));
  });

  afterAll(async () => {
    if (!db || ids.length === 0) return;
    await db
      .delete(workspaceMembers)
      .where(inArray(workspaceMembers.workspaceId, ids));
    await db.delete(workspaces).where(inArray(workspaces.id, ids));
    await db
      .delete(users)
      .where(inArray(users.id, [adminId, memberId, foreignAdminId]));
    await app.close();
  });

  async function organization(
    input: Partial<typeof workspaceOrganizations.$inferInsert> = {},
  ) {
    const [org] = await db
      .insert(workspaceOrganizations)
      .values({
        workspaceId,
        classification: 'manual',
        displayNameOverride: `Restore ${randomUUID()}`,
        isArchived: true,
        createdAt,
        updatedAt: createdAt,
        ...input,
      })
      .returning();
    return org!;
  }

  async function project(
    orgId: string | null,
    name: string,
    input: Partial<typeof projects.$inferInsert> = {},
  ) {
    const [row] = await db
      .insert(projects)
      .values({
        workspaceId,
        organizationId: orgId,
        name,
        isActive: false,
        createdAt,
        updatedAt: createdAt,
        ...input,
      })
      .returning();
    return row!;
  }

  async function task(
    projectId: string,
    input: Partial<typeof tasks.$inferInsert> = {},
  ) {
    const [row] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId,
        title: 'Restore task',
        isActive: false,
        createdAt,
        updatedAt: createdAt,
        ...input,
      })
      .returning();
    return row!;
  }

  function restore(id: string, token = adminToken) {
    return request(app.getHttpServer())
      .post(`/organizations/${id}/unarchive`)
      .set('Authorization', bearer(token));
  }

  async function summary(id: string) {
    const res = await request(app.getHttpServer())
      .get('/organizations')
      .set('Authorization', bearer(adminToken));
    expect(res.status).toBe(200);
    return (
      res.body as { data: { id: string; inactiveTaskCount: number }[] }
    ).data.find((row) => row.id === id);
  }

  async function snapshot(workspaceIds = ids) {
    return {
      organizations: await db
        .select()
        .from(workspaceOrganizations)
        .where(inArray(workspaceOrganizations.workspaceId, workspaceIds))
        .orderBy(workspaceOrganizations.id),
      projects: await db
        .select()
        .from(projects)
        .where(inArray(projects.workspaceId, workspaceIds))
        .orderBy(projects.id),
      tasks: await db
        .select()
        .from(tasks)
        .where(inArray(tasks.workspaceId, workspaceIds))
        .orderBy(tasks.id),
      entries: await db
        .select()
        .from(timeEntries)
        .where(inArray(timeEntries.workspaceId, workspaceIds))
        .orderBy(timeEntries.id),
      invoices: await db
        .select()
        .from(invoices)
        .where(inArray(invoices.workspaceId, workspaceIds))
        .orderBy(invoices.id),
      assignments: await db
        .select()
        .from(projectAssignments)
        .where(inArray(projectAssignments.workspaceId, workspaceIds))
        .orderBy(projectAssignments.id),
      refs: await db
        .select()
        .from(projectExternalRefs)
        .where(inArray(projectExternalRefs.workspaceId, workspaceIds))
        .orderBy(projectExternalRefs.id),
      policies: await db
        .select()
        .from(workspaceGitHubOrganizations)
        .where(inArray(workspaceGitHubOrganizations.workspaceId, workspaceIds))
        .orderBy(workspaceGitHubOrganizations.id),
      installations: await db
        .select()
        .from(workspaceGitHubInstallations)
        .where(inArray(workspaceGitHubInstallations.workspaceId, workspaceIds))
        .orderBy(workspaceGitHubInstallations.id),
    };
  }

  it('counts and restores all local inactive tasks without leaking or mutating foreign rows', async () => {
    const org = await organization();
    const first = await project(org.id, 'First');
    const second = await project(org.id, 'Second');
    await task(first.id);
    await task(first.id);
    await task(second.id);
    const foreignActive = await project(org.id, 'Foreign active', {
      workspaceId: foreignWorkspaceId,
      isActive: true,
    });
    const foreignInactive = await project(org.id, 'Foreign inactive', {
      workspaceId: foreignWorkspaceId,
    });
    await task(foreignActive.id, {
      workspaceId: foreignWorkspaceId,
      isActive: true,
    });
    await task(foreignInactive.id, { workspaceId: foreignWorkspaceId });
    await task(first.id, { workspaceId: foreignWorkspaceId });
    const foreignBefore = await snapshot([foreignWorkspaceId]);
    const unrelatedOrg = await organization();
    const unrelated = await project(unrelatedOrg.id, 'Other');
    const ungrouped = await project(null, 'Ungrouped');
    const unrelatedTask = await task(unrelated.id);
    expect(await summary(org.id)).toMatchObject({
      projectCount: 2,
      activeProjectCount: 0,
      activeTaskCount: 0,
      inactiveTaskCount: 3,
    });
    const response = await restore(org.id);
    expect(response.status).toBe(200);
    expect(
      unarchiveOrganizationResponseSchema.parse(response.body),
    ).toMatchObject({
      organization: {
        isArchived: false,
        projectCount: 2,
        activeProjectCount: 2,
        activeTaskCount: 3,
        inactiveTaskCount: 0,
      },
      affectedProjects: 2,
      affectedTasks: 3,
      renamedProjects: [],
    });
    const localAfter = await snapshot([workspaceId]);
    expect(
      localAfter.projects
        .filter((row) => row.organizationId === org.id)
        .every((row) => row.isActive),
    ).toBe(true);
    expect(
      localAfter.tasks
        .filter((row) => [first.id, second.id].includes(row.projectId))
        .every((row) => row.isActive),
    ).toBe(true);
    expect(
      localAfter.organizations.find((row) => row.id === unrelatedOrg.id),
    ).toEqual(unrelatedOrg);
    expect(localAfter.projects.find((row) => row.id === unrelated.id)).toEqual(
      unrelated,
    );
    expect(localAfter.projects.find((row) => row.id === ungrouped.id)).toEqual(
      ungrouped,
    );
    expect(localAfter.tasks.find((row) => row.id === unrelatedTask.id)).toEqual(
      unrelatedTask,
    );
    expect(await snapshot([foreignWorkspaceId])).toEqual(foreignBefore);
  });

  it('returns current counts for empty organizations and existing create, rename and archive operations', async () => {
    const create = await request(app.getHttpServer())
      .post('/organizations')
      .set('Authorization', bearer(adminToken))
      .send({ displayName: 'Empty' });
    expect(create.status).toBe(201);
    expect(create.body).toMatchObject({
      projectCount: 0,
      activeProjectCount: 0,
      activeTaskCount: 0,
      inactiveTaskCount: 0,
    });
    const id = create.body.id as string;
    const rename = await request(app.getHttpServer())
      .patch(`/organizations/${id}`)
      .set('Authorization', bearer(adminToken))
      .send({ displayName: 'Empty renamed' });
    expect(rename.status).toBe(200);
    expect(rename.body).toMatchObject({ inactiveTaskCount: 0 });
    const archived = await request(app.getHttpServer())
      .post(`/organizations/${id}/archive`)
      .set('Authorization', bearer(adminToken));
    expect(archived.status).toBe(200);
    expect(archived.body).toMatchObject({
      organization: { inactiveTaskCount: 0, isArchived: true },
    });
    expect(await summary(id)).toMatchObject({
      projectCount: 0,
      inactiveTaskCount: 0,
    });
    const restored = await restore(id);
    expect(restored.status).toBe(200);
    expect(restored.body).toMatchObject({
      organization: { isArchived: false, inactiveTaskCount: 0 },
      affectedProjects: 0,
      affectedTasks: 0,
      renamedProjects: [],
    });
  });

  it('enforces UUID validation and RBAC without changes or foreign disclosure', async () => {
    const org = await organization();
    const child = await project(org.id, 'RBAC');
    await task(child.id);
    const before = await snapshot();
    expect((await restore('not-a-uuid')).status).toBe(400);
    expect(await snapshot()).toEqual(before);
    expect((await restore(org.id, memberToken)).status).toBe(403);
    expect(await snapshot()).toEqual(before);
    const foreign = await restore(org.id, foreignAdminToken);
    expect(foreign.status).toBe(404);
    expect(await snapshot()).toEqual(before);
    const missing = await restore(randomUUID(), foreignAdminToken);
    expect(missing.status).toBe(404);
    expect({ ...missing.body, requestId: undefined }).toEqual({
      ...foreign.body,
      requestId: undefined,
    });
    expect(await snapshot()).toEqual(before);
  });

  it('reactivates tasks even under an already-active project and leaves active rows unchanged', async () => {
    const org = await organization();
    const active = await project(org.id, 'Active', { isActive: true });
    const inactive = await project(org.id, 'Inactive');
    await task(active.id);
    await task(inactive.id);
    const activeTask = await task(active.id, { isActive: true });
    const res = await restore(org.id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      affectedProjects: 1,
      affectedTasks: 2,
      organization: {
        activeProjectCount: 2,
        activeTaskCount: 3,
        inactiveTaskCount: 0,
      },
    });
    const after = await snapshot();
    expect(after.projects.find((row) => row.id === active.id)).toEqual(active);
    expect(after.tasks.find((row) => row.id === activeTask.id)).toEqual(
      activeTask,
    );
    expect(after.tasks.every((row) => row.isActive)).toBe(true);
  });

  it.each(['manual', 'allowed', 'external'] as const)(
    'round trips %s organization including independent archives, preserving history and integration records',
    async (classification) => {
      const loginName =
        classification === 'manual' ? null : `${classification}-restore`;
      const org = await organization({
        classification,
        normalizedLogin: loginName,
        isArchived: false,
      });
      const active = await project(org.id, 'Current', {
        isActive: true,
        trackingMode:
          classification === 'external' ? 'external-reference' : 'managed',
        visibility: classification === 'external' ? 'private' : 'public',
        description: 'Retain description',
        defaultBillableForTasks: false,
        timeRoundingStepMinutes: 5,
      });
      const inactive = await project(org.id, 'Previously archived');
      const timerTask = await task(active.id, { isActive: true });
      const archivedTask = await task(active.id);
      await task(inactive.id);
      await db.insert(projectAssignments).values({
        workspaceId,
        projectId: active.id,
        userId: memberId,
        assignedBy: adminId,
      });
      if (loginName) {
        await db.insert(projectExternalRefs).values({
          workspaceId,
          projectId: active.id,
          provider: 'github',
          externalType: 'repository',
          externalKey: `${loginName}/repo`,
          referenceProvenance: 'user-supplied',
        });
      }
      if (classification === 'allowed') {
        await db.insert(workspaceGitHubOrganizations).values({
          workspaceId,
          organizationLogin: loginName!,
          normalizedLogin: loginName!,
          organizationId: org.id,
          createdByUserId: adminId,
        });
        await db.insert(workspaceGitHubInstallations).values({
          workspaceId,
          organizationId: '1234',
          organizationLogin: loginName!,
          normalizedOrganizationLogin: loginName!,
          installationId: '5678',
          appId: '42',
          status: 'verified',
          verifiedAt: createdAt,
          verifiedByUserId: adminId,
        });
      }
      const [invoice] = await db
        .insert(invoices)
        .values({
          workspaceId,
          projectId: active.id,
          title: 'Historical invoice',
          dateFrom: '2025-01-01',
          dateTo: '2025-01-02',
          hourlyRate: 100,
          currency: 'USD',
          createdBy: adminId,
          document: {
            project: { id: active.id, name: active.name },
            items: [{ task: timerTask.id, amount: 100 }],
          },
        })
        .returning();
      await db.insert(timeEntries).values([
        {
          workspaceId,
          taskId: timerTask.id,
          userId: adminId,
          startedAt: new Date(Date.now() - 30_000),
        },
        {
          workspaceId,
          taskId: timerTask.id,
          userId: memberId,
          startedAt: createdAt,
          endedAt: new Date(createdAt.getTime() + 3_600_000),
          durationSeconds: 3600,
          invoiceId: invoice!.id,
        },
      ]);
      const archived = await request(app.getHttpServer())
        .post(`/organizations/${org.id}/archive`)
        .set('Authorization', bearer(adminToken));
      expect(archived.status).toBe(200);
      expect(archived.body).toMatchObject({
        affectedProjects: 1,
        affectedTasks: 1,
        stoppedRunningEntries: 1,
        organization: { inactiveTaskCount: 3 },
      });
      const prior = await snapshot();
      expect(prior.entries.every((row) => row.endedAt !== null)).toBe(true);
      const response = await restore(org.id);
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        organization: {
          classification,
          isArchived: false,
          activeProjectCount: 2,
          activeTaskCount: 3,
          runningTimeEntryCount: 0,
          inactiveTaskCount: 0,
        },
        affectedProjects: 2,
        affectedTasks: 3,
        renamedProjects: [],
      });
      const after = await snapshot();
      expect(after.organizations).toEqual(
        prior.organizations.map((row) => ({
          ...row,
          isArchived: false,
          updatedAt: after.organizations[0]!.updatedAt,
        })),
      );
      expect(after.projects).toEqual(
        prior.projects.map((row) => ({
          ...row,
          isActive: true,
          updatedAt: after.projects.find((project) => project.id === row.id)!
            .updatedAt,
        })),
      );
      expect(after.tasks).toEqual(
        prior.tasks.map((row) => ({
          ...row,
          isActive: true,
          updatedAt: after.tasks.find((task) => task.id === row.id)!.updatedAt,
        })),
      );
      expect(after.entries).toEqual(prior.entries);
      expect(after.invoices).toEqual(prior.invoices);
      expect(after.assignments).toEqual(prior.assignments);
      expect(after.refs).toEqual(prior.refs);
      expect(after.policies).toEqual(prior.policies);
      expect(after.installations).toEqual(prior.installations);

      // A repeated restore must not undo new, independent archive decisions.
      const independentProject = await request(app.getHttpServer())
        .patch(`/projects/${inactive.id}`)
        .set('Authorization', bearer(adminToken))
        .send({ isActive: false });
      expect(independentProject.status).toBe(200);
      const independentTask = await request(app.getHttpServer())
        .patch(`/tasks/${archivedTask.id}`)
        .set('Authorization', bearer(adminToken))
        .send({ isActive: false });
      expect(independentTask.status).toBe(200);
      const beforeRepeat = await snapshot();
      expect(
        beforeRepeat.projects.find((p) => p.id === inactive.id),
      ).toMatchObject({
        isActive: false,
      });
      expect(
        beforeRepeat.tasks.find((t) => t.id === archivedTask.id),
      ).toMatchObject({
        isActive: false,
      });
      const repeat = await restore(org.id);
      expect(repeat.status).toBe(200);
      expect(repeat.body).toMatchObject({
        affectedProjects: 0,
        affectedTasks: 0,
        renamedProjects: [],
      });
      expect(await snapshot()).toEqual(beforeRepeat);
    },
  );

  it('keeps a name taken only by an active project in another workspace', async () => {
    const org = await organization();
    const local = await project(org.id, 'Atlas');
    await project(null, 'ATLAS', {
      workspaceId: foreignWorkspaceId,
      isActive: true,
    });
    const foreignBefore = await snapshot([foreignWorkspaceId]);

    const response = await restore(org.id);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      affectedProjects: 1,
      renamedProjects: [],
    });
    expect((await snapshot([workspaceId])).projects).toMatchObject([
      { id: local.id, name: 'Atlas', isActive: true },
    ]);
    expect(await snapshot([foreignWorkspaceId])).toEqual(foreignBefore);
  });

  it.each([
    { suffixedFirst: false, reverseInsert: false },
    { suffixedFirst: false, reverseInsert: true },
    { suffixedFirst: true, reverseInsert: false },
    { suffixedFirst: true, reverseInsert: true },
  ])(
    'reserves original names across ID and insertion orders (suffixedFirst=$suffixedFirst, reverseInsert=$reverseInsert)',
    async ({ suffixedFirst, reverseInsert }) => {
      const org = await organization();
      const activeAtlas = await project(null, 'Atlas', { isActive: true });
      const [firstId, secondId, thirdId, fourthId, fifthId] = Array.from(
        { length: 5 },
        () => randomUUID(),
      ).sort() as [string, string, string, string, string];
      const atlasId = suffixedFirst ? secondId : firstId;
      const suffixedId = suffixedFirst ? firstId : secondId;
      const values = [
        { id: atlasId, name: 'Atlas' },
        { id: suffixedId, name: 'Atlas (2)' },
        { id: thirdId, name: 'ATLAS' },
        { id: fourthId, name: 'Nova' },
        { id: fifthId, name: 'NOVA' },
      ];
      for (const row of reverseInsert ? values.slice().reverse() : values)
        await project(org.id, row.name, { id: row.id });
      const response = await restore(org.id);
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        affectedProjects: 5,
        renamedProjects: [
          { projectId: atlasId, oldName: 'Atlas', newName: 'Atlas (3)' },
          { projectId: thirdId, oldName: 'ATLAS', newName: 'ATLAS (4)' },
          { projectId: fifthId, oldName: 'NOVA', newName: 'NOVA (2)' },
        ],
      });
      const after = await snapshot();
      expect(after.projects.find((row) => row.id === activeAtlas.id)).toEqual(
        activeAtlas,
      );
      expect(after.projects.find((row) => row.id === suffixedId)?.name).toBe(
        'Atlas (2)',
      );
      expect(after.projects.find((row) => row.id === fourthId)?.name).toBe(
        'Nova',
      );
      expect(
        new Set(after.projects.map((row) => row.name.toLowerCase())).size,
      ).toBe(6);
    },
  );

  it('checks shortened candidates against active and reserved names at Unicode code-point boundaries', async () => {
    const org = await organization();
    const longName = 'A'.repeat(255);
    const active1 = await project(null, longName, { isActive: true });
    const active2 = await project(null, `${'a'.repeat(251)} (2)`, {
      isActive: true,
    });
    const duplicate = await project(org.id, longName);
    const emoji = '😀'.repeat(255);
    const active3 = await project(null, emoji, { isActive: true });
    const shortReserved = await project(org.id, `${'😀'.repeat(251)} (2)`);
    const emojiDuplicate = await project(org.id, emoji);
    const response = await restore(org.id);
    expect(response.status).toBe(200);
    expect(response.body.renamedProjects).toEqual(
      expect.arrayContaining([
        {
          projectId: duplicate.id,
          oldName: longName,
          newName: `${'A'.repeat(251)} (3)`,
        },
        {
          projectId: emojiDuplicate.id,
          oldName: emoji,
          newName: `${'😀'.repeat(251)} (3)`,
        },
      ]),
    );
    expect(response.body.renamedProjects).toHaveLength(2);
    const after = await snapshot();
    for (const row of [active1, active2, active3])
      expect(after.projects.find((p) => p.id === row.id)).toEqual(row);
    expect(after.projects.find((p) => p.id === shortReserved.id)?.name).toBe(
      shortReserved.name,
    );
    for (const [id, name] of [
      [duplicate.id, `${'A'.repeat(251)} (3)`],
      [emojiDuplicate.id, `${'😀'.repeat(251)} (3)`],
    ] as const) {
      const restored = after.projects.find((p) => p.id === id);
      expect(restored).toMatchObject({ id, name, isActive: true });
      expect(Array.from(restored!.name)).toHaveLength(255);
    }
  });

  it('restores 201 identically named projects in one update without a suffix cap', async () => {
    const org = await organization();
    const seeded = await db
      .insert(projects)
      .values(
        Array.from({ length: 201 }, () => ({
          workspaceId,
          organizationId: org.id,
          name: 'Atlas',
          isActive: false,
        })),
      )
      .returning();
    const ordered = seeded.sort((a, b) => a.id.localeCompare(b.id));
    const transaction = db.transaction.bind(db);
    let projectUpdates = 0;
    vi.spyOn(db, 'transaction').mockImplementation((fn, config) =>
      transaction(async (tx) => {
        const updates = vi.spyOn(tx, 'update');
        const result = await fn(tx);
        projectUpdates += updates.mock.calls.filter(
          ([table]) => table === projects,
        ).length;
        return result;
      }, config),
    );
    const res = await restore(org.id);
    expect(res.status).toBe(200);
    expect(projectUpdates).toBe(1);
    expect(res.body).toMatchObject({
      affectedProjects: 201,
      affectedTasks: 0,
      renamedProjects: ordered.slice(1).map((p, i) => ({
        projectId: p.id,
        oldName: 'Atlas',
        newName: `Atlas (${i + 2})`,
      })),
    });
    const after = await snapshot();
    expect(after.projects).toMatchObject(
      ordered.map((p, i) => ({
        id: p.id,
        isActive: true,
        name: i === 0 ? 'Atlas' : `Atlas (${i + 1})`,
      })),
    );
  });

  it('rolls back all changes on a mid-write failure', async () => {
    const org = await organization();
    const first = await project(org.id, 'Atlas');
    const second = await project(org.id, 'ATLAS');
    await task(first.id);
    await task(second.id);
    const before = await snapshot();
    // Inject a database error only on the last statement in the cascade.
    // Scope the temporary check to this fixture and always remove it.
    await db.execute(
      sql`alter table workspace_organizations add constraint unarchive_test_failure check (id <> ${sql.raw(`'${org.id}'`)}::uuid or is_archived)`,
    );
    try {
      const res = await restore(org.id);
      expect(res.status).toBe(500);
      expect(await snapshot()).toEqual(before);
    } finally {
      await db.execute(
        sql`alter table workspace_organizations drop constraint unarchive_test_failure`,
      );
    }
  });

  // Concurrency tests follow: they use dedicated pool connections and the
  // actual HTTP PATCH, DELETE and restore operations.
  type Release = () => Promise<void>;

  async function hold(query: string, params: string[]): Promise<Release> {
    const client = await pool.connect();
    await client.query('begin');
    try {
      await client.query(query, params);
    } catch (error) {
      await client.query('rollback');
      client.release();
      throw error;
    }
    let released = false;
    return async () => {
      if (released) return;
      released = true;
      try {
        await client.query('rollback');
      } finally {
        client.release();
      }
    };
  }

  function holdNameLock() {
    return hold('select pg_advisory_xact_lock(hashtext($1))', [
      `project-name:${workspaceId}`,
    ]);
  }

  function startRestore(id: string) {
    return restore(id).then((response) => response);
  }

  // Observe failed attempts after their real database transactions have
  // rolled back. This lets us interleave requests without guessing sleeps.
  function observeRetries(
    onRetry: (attempt: number) => Promise<void> | void = () => {},
  ) {
    const original = db.transaction.bind(db);
    let attempts = 0;
    const first = deferred();
    const spy = vi
      .spyOn(db, 'transaction')
      .mockImplementation(async (fn, config) => {
        try {
          return await original(fn, config);
        } catch (error) {
          if (
            error instanceof Error &&
            (error.constructor.name === 'OrganizationRestoreContention' ||
              getPostgresError(error)?.code === '55P03')
          ) {
            attempts += 1;
            first.resolve();
            await onRetry(attempts);
          }
          throw error;
        }
      });
    return {
      first: first.promise,
      get attempts() {
        return attempts;
      },
      stop: () => spy.mockRestore(),
    };
  }

  async function assertNoLeakedLocks(
    orgId: string,
    projectId: string,
    taskId?: string,
  ) {
    const client = await pool.connect();
    await client.query('begin');
    try {
      const lock = await client.query<{ acquired: boolean }>(
        'select pg_try_advisory_xact_lock(hashtext($1)) as acquired',
        [`project-name:${workspaceId}`],
      );
      expect(lock.rows[0]!.acquired).toBe(true);
      await client.query(
        'select id from workspace_organizations where id=$1 for update nowait',
        [orgId],
      );
      await client.query(
        'select id from projects where id=$1 for update nowait',
        [projectId],
      );
      if (taskId)
        await client.query(
          'select id from tasks where id=$1 for update nowait',
          [taskId],
        );
    } finally {
      await client.query('rollback');
      client.release();
    }
  }

  function pausePatchAfterProjectLock(projectId: string) {
    type Hook = {
      requireProjectForUpdate: (
        user: unknown,
        projectId: string,
        executor: unknown,
        lockProjectRow: boolean,
      ) => Promise<unknown>;
    };
    const service = app.get(ProjectsService) as unknown as Hook;
    const original = service.requireProjectForUpdate.bind(service);
    const locked = deferred();
    const resume = deferred();
    const spy = vi
      .spyOn(service, 'requireProjectForUpdate')
      .mockImplementation(async (...args) => {
        const result = await original(...args);
        if (args[1] === projectId && args[3]) {
          locked.resolve();
          await resume.promise;
        }
        return result;
      });
    return {
      locked: locked.promise,
      release: () => {
        resume.resolve();
        spy.mockRestore();
      },
    };
  }

  it.each([false, true])(
    'retries without retaining the name lock while a real PATCH holds a child row (exhaust=%s)',
    async (exhaust) => {
      const org = await organization();
      const [first, second] = [randomUUID(), randomUUID()].sort() as [
        string,
        string,
      ];
      const child = await project(org.id, 'Original', { id: first });
      const sibling = await project(org.id, 'Committed rename', { id: second });
      const childTask = await task(child.id);
      const siblingTask = await task(sibling.id);
      const before = await snapshot();
      const gate = pausePatchAfterProjectLock(child.id);
      const monitor = observeRetries();
      const patch = request(app.getHttpServer())
        .patch(`/projects/${child.id}`)
        .set('Authorization', bearer(adminToken))
        .send({ name: 'Committed rename' })
        .then((res) => res);
      let restoring: ReturnType<typeof startRestore> | undefined;
      try {
        await gate.locked;
        const started = Date.now();
        restoring = startRestore(org.id);
        await monitor.first;
        if (exhaust) {
          const blocked = await restoring;
          expect(blocked.status).toBe(409);
          expect(blocked.body.message).toMatch(/try again/i);
          expect(Date.now() - started).toBeLessThan(5_000);
          expect(await snapshot()).toEqual(before);
        }
        gate.release();
        expect((await patch).status).toBe(200);
        const success = exhaust ? await restore(org.id) : await restoring;
        expect(Date.now() - started).toBeLessThan(5_000);
        expect(success.status).toBe(200);
        expect(success.body).toMatchObject({
          affectedProjects: 2,
          affectedTasks: 2,
          renamedProjects: [
            {
              projectId: sibling.id,
              oldName: 'Committed rename',
              newName: 'Committed rename (2)',
            },
          ],
        });
        const after = await snapshot();
        expect(after.projects.find((row) => row.id === child.id)).toMatchObject(
          { name: 'Committed rename', isActive: true },
        );
        expect(
          after.projects.find((row) => row.id === sibling.id),
        ).toMatchObject({ name: 'Committed rename (2)', isActive: true });
        expect(
          after.tasks.find((row) => row.id === siblingTask.id)?.isActive,
        ).toBe(true);
        expect(
          after.tasks.find((row) => row.id === childTask.id)?.isActive,
        ).toBe(true);
        expect(
          new Set(after.projects.map((row) => row.name.toLowerCase())).size,
        ).toBe(after.projects.length);
      } finally {
        gate.release();
        await Promise.allSettled(restoring ? [patch, restoring] : [patch]);
        monitor.stop();
      }
      await assertNoLeakedLocks(org.id, child.id, childTask.id);
    },
  );

  it('releases the name lock on organization contention so PATCH and DELETE can finish', async () => {
    const org = await organization();
    const child = await project(org.id, 'To delete');
    await task(child.id);
    const gate = pausePatchAfterProjectLock(child.id);
    const monitor = observeRetries();
    const patch = request(app.getHttpServer())
      .patch(`/projects/${child.id}`)
      .set('Authorization', bearer(adminToken))
      .send({ name: 'Rename before delete' })
      .then((res) => res);
    let deleting: PromiseLike<request.Response> | undefined;
    let restoring: ReturnType<typeof startRestore> | undefined;
    try {
      await gate.locked;
      deleting = request(app.getHttpServer())
        .delete(`/organizations/${org.id}`)
        .set('Authorization', bearer(adminToken))
        .then((res) => res);
      await until(async () => {
        const result = await pool.query<{ waiting: boolean }>(
          `select exists(select 1 from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query like 'delete from "projects"%') as waiting`,
        );
        return result.rows[0]!.waiting;
      });
      restoring = startRestore(org.id);
      await monitor.first;
      gate.release();
      const outcomes = await Promise.all([patch, deleting, restoring]);
      expect(outcomes.map((result) => result.status)).toEqual([200, 200, 404]);
      const after = await snapshot();
      expect(after.organizations).toEqual([]);
      expect(after.projects).toEqual([]);
      expect(after.tasks).toEqual([]);
    } finally {
      gate.release();
      await Promise.allSettled([patch, deleting, restoring].filter(Boolean));
      monitor.stop();
    }
  });

  it.each(['organization', 'name', 'task'] as const)(
    'returns a bounded conflict for a held %s lock and resumes after release',
    async (kind) => {
      const org = await organization();
      const child = await project(org.id, 'Locked');
      const childTask = await task(child.id);
      const before = await snapshot();
      const acquire =
        kind === 'name'
          ? holdNameLock
          : kind === 'organization'
            ? () =>
                hold(
                  'select id from workspace_organizations where id=$1 for update',
                  [org.id],
                )
            : () =>
                hold('select id from tasks where id=$1 for update', [
                  childTask.id,
                ]);
      let release = await acquire();
      try {
        const started = Date.now();
        const response = await restore(org.id);
        expect(response.status).toBe(409);
        expect(Date.now() - started).toBeLessThan(5_000);
        expect(await snapshot()).toEqual(before);
      } finally {
        await release();
      }
      await assertNoLeakedLocks(org.id, child.id, childTask.id);

      release = await acquire();
      const monitor = observeRetries();
      const restoring = startRestore(org.id);
      try {
        await monitor.first;
        await release();
        const response = await restoring;
        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({
          affectedProjects: 1,
          affectedTasks: 1,
          organization: { isArchived: false },
        });
      } finally {
        await release();
        await Promise.allSettled([restoring]);
        monitor.stop();
      }
      await assertNoLeakedLocks(org.id, child.id, childTask.id);
    },
  );

  it('applies exactly one cascade when concurrent restores compete', async () => {
    const org = await organization();
    const child = await project(org.id, 'Atlas');
    await project(null, 'Atlas', { isActive: true });
    await task(child.id);
    const service = app.get(OrganizationsService) as unknown as {
      readOrganizationRestoreSummary: (
        executor: unknown,
        scope: unknown,
      ) => Promise<{ isArchived: boolean }>;
    };
    const original = service.readOrganizationRestoreSummary.bind(service);
    const commit = deferred();
    const retry = deferred();
    let beforeCommit = false;
    const spy = vi
      .spyOn(service, 'readOrganizationRestoreSummary')
      .mockImplementation(async (...args) => {
        const summary = await original(...args);
        // The winner sees its own writes while still holding the name lock.
        if (!summary.isArchived && !beforeCommit) {
          beforeCommit = true;
          await commit.promise;
        }
        return summary;
      });
    const monitor = observeRetries(() => retry.promise);
    const winner = startRestore(org.id);
    let competitor: ReturnType<typeof startRestore> | undefined;
    try {
      await until(async () => beforeCommit);
      competitor = startRestore(org.id);
      await until(async () => monitor.attempts > 0);
      commit.resolve();
      const first = await winner;
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({
        affectedProjects: 1,
        affectedTasks: 1,
        renamedProjects: [
          { projectId: child.id, oldName: 'Atlas', newName: 'Atlas (2)' },
        ],
      });
      const committed = await snapshot();
      retry.resolve();
      const second = await competitor;
      expect(second.status).toBe(200);
      expect(second.body).toMatchObject({
        organization: first.body.organization,
        affectedProjects: 0,
        affectedTasks: 0,
        renamedProjects: [],
      });
      expect(monitor.attempts).toBe(1);
      expect(await snapshot()).toEqual(committed);
    } finally {
      commit.resolve();
      retry.resolve();
      await Promise.allSettled([winner, competitor]);
      spy.mockRestore();
      monitor.stop();
    }
  });

  it('bypasses a held name lock for active, foreign and missing targets', async () => {
    const org = await organization({ isArchived: false });
    const child = await project(org.id, 'Leave archived');
    await task(child.id);
    const foreign = await organization({ workspaceId: foreignWorkspaceId });
    const prior = await snapshot();
    const release = await holdNameLock();
    try {
      const monitor = observeRetries();
      const active = await restore(org.id);
      expect(active.status).toBe(200);
      expect(active.body).toMatchObject({
        organization: { inactiveTaskCount: 1, isArchived: false },
        affectedProjects: 0,
        affectedTasks: 0,
        renamedProjects: [],
      });
      const missing = await restore(randomUUID());
      const foreignResult = await restore(foreign.id);
      expect(missing.status).toBe(404);
      expect(foreignResult.status).toBe(404);
      expect({ ...missing.body, requestId: undefined }).toEqual({
        ...foreignResult.body,
        requestId: undefined,
      });
      expect(monitor.attempts).toBe(0);
      expect(await snapshot()).toEqual(prior);
      monitor.stop();
    } finally {
      await release();
    }
  });

  it.each(['delete', 'activate'] as const)(
    'sees a concurrent %s at the final nonlocking read after retry exhaustion',
    async (operation) => {
      const org = await organization();
      const release = await holdNameLock();
      const monitor = observeRetries(async (attempt) => {
        if (attempt !== 8) return;
        if (operation === 'delete')
          await db
            .delete(workspaceOrganizations)
            .where(eq(workspaceOrganizations.id, org.id));
        else
          await db
            .update(workspaceOrganizations)
            .set({ isArchived: false })
            .where(eq(workspaceOrganizations.id, org.id));
      });
      try {
        const res = await restore(org.id);
        expect(monitor.attempts).toBe(8);
        expect(res.status).toBe(operation === 'delete' ? 404 : 200);
        if (operation === 'activate')
          expect(res.body).toMatchObject({
            affectedProjects: 0,
            affectedTasks: 0,
            renamedProjects: [],
            organization: { isArchived: false },
          });
      } finally {
        monitor.stop();
        await release();
      }
    },
  );
  it.each(['delete', 'activate'] as const)(
    'rechecks after concurrent %s between the initial read and row lock',
    async (operation) => {
      const org = await organization();
      const service = app.get(OrganizationsService) as unknown as {
        readOrganizationRestoreSummary: (
          executor: unknown,
          scope: unknown,
        ) => Promise<unknown>;
      };
      const original = service.readOrganizationRestoreSummary.bind(service);
      const spy = vi
        .spyOn(service, 'readOrganizationRestoreSummary')
        .mockImplementationOnce(async (...args) => {
          const summary = await original(...args);
          // The first MVCC read has finished. Commit a competing transaction
          // through a different pool connection before the locked recheck.
          if (operation === 'delete')
            await db
              .delete(workspaceOrganizations)
              .where(eq(workspaceOrganizations.id, org.id));
          else
            await db
              .update(workspaceOrganizations)
              .set({ isArchived: false })
              .where(eq(workspaceOrganizations.id, org.id));
          return summary;
        });
      try {
        const res = await restore(org.id);
        expect(res.status).toBe(operation === 'delete' ? 404 : 200);
        if (operation === 'activate')
          expect(res.body).toMatchObject({
            affectedProjects: 0,
            affectedTasks: 0,
            renamedProjects: [],
            organization: { isArchived: false },
          });
      } finally {
        spy.mockRestore();
      }
    },
  );
});
