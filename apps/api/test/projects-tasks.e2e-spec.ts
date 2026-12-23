import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { and, eq, inArray, like, or, sql } from 'drizzle-orm';
import {
  batchProjectTasksResponseSchema,
  type BatchProjectTasksResult,
  type TaskResponse,
} from '@gitiempo/shared';
import type { Pool } from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { TokenService } from '../src/auth/services/token.service';
import type { AuthUser } from '../src/auth/types/auth-user';
import { DRIZZLE, PG_POOL } from '../src/db/db.constants';
import type { DrizzleDB } from '../src/db/db.types';
import { GithubService } from '../src/github/services/github.service';
import { TasksService } from '../src/tasks/services/tasks.service';
import {
  projectAssignments,
  projectExternalRefs,
  projects,
  tasks,
  taskExternalRefs,
  timeEntries,
  users,
  workspaceMembers,
  workspaces,
} from '../src/db/schema';
import { bearer, login } from './helpers/auth';
import { getSeededAdminWorkspace } from './helpers/seeded-workspace';

const TEST_PROJECT_NAME_PREFIXES = [
  'PM Created ',
  'Admin Created ',
  'Description ',
  'GitHub Detail ',
  'Summary Detail ',
  'Empty Summary ',
  'Unassigned ',
  'PM Active State ',
  'Admin Archive ',
  'Delete Private ',
  'Inactive Task Parent ',
  'Inactive Public ',
  'Inactive Admin ',
  'Public Access ',
  'PM Public ',
  'No Members ',
  'Billable Defaults ',
  'Billable Auth ',
  'Billable Private ',
  'Rounding Create ',
  'Rounding Inherit ',
  'Rounding Update ',
  'Rounding Clear ',
  'Rounding Invalid ',
  'Batch Task Read ',
] as const;

const TEST_TASK_TITLE_PREFIXES = [
  'Admin Visible Active ',
  'Admin Visible Inactive ',
  'Summary Task ',
  'Member Task',
  'Delete Unused ',
  'Delete Invisible ',
  'Delete Completed ',
  'Delete Running ',
  'Delete Linked ',
  'Close Running ',
  'Archive Running ',
  'Inactive Project Task ',
  'Visible Active ',
  'Visible Inactive ',
  'Inactive Public Task ',
  'Inactive Admin Task ',
  'Public Task',
  'Billable Inherit ',
  'Billable Override ',
  'Billable Auth Task ',
  'Billable Private Task ',
] as const;

describe('Projects and tasks (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDB;
  let adminToken: string;
  let pmToken: string;
  let memberToken: string;
  let otherMemberToken: string;
  let workspaceId: string;
  let platformProjectId: string;
  let clientProjectId: string;
  let archivedProjectId: string;
  let adminUserId: string;
  let aliceUserId: string;
  let bobUserId: string;
  let carolUserId: string;
  let github: GithubService;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    db = app.get<DrizzleDB>(DRIZZLE);
    github = app.get(GithubService);

    const { workspace } = await getSeededAdminWorkspace(db);
    workspaceId = workspace.id;

    const [platformProject] = await db
      .select()
      .from(projects)
      .where(eq(projects.name, 'Internal Platform'))
      .limit(1);
    const [clientProject] = await db
      .select()
      .from(projects)
      .where(eq(projects.name, 'Demo Client'))
      .limit(1);
    const [archivedProject] = await db
      .select()
      .from(projects)
      .where(eq(projects.name, 'Archived Initiative'))
      .limit(1);
    if (!platformProject || !clientProject || !archivedProject) {
      throw new Error('Expected seeded projects');
    }
    platformProjectId = platformProject.id;
    clientProjectId = clientProject.id;
    archivedProjectId = archivedProject.id;

    const [admin] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.firebaseUid, 'admin-uid'))
      .limit(1);
    if (!admin) throw new Error('Expected seeded admin user');
    adminUserId = admin.id;

    const [alice] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.firebaseUid, 'seed-user-1'))
      .limit(1);
    if (!alice) throw new Error('Expected seeded Alice user');
    aliceUserId = alice.id;

    const [bob] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.firebaseUid, 'seed-user-2'))
      .limit(1);
    if (!bob) throw new Error('Expected seeded Bob user');
    bobUserId = bob.id;

    const [carol] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.firebaseUid, 'seed-user-3'))
      .limit(1);
    if (!carol) throw new Error('Expected seeded Carol user');
    carolUserId = carol.id;

    adminToken = (await login(app)).accessToken;
    pmToken = (await login(app, 'test:seed-user-1:alice@gitiempo.dev:Alice'))
      .accessToken;
    memberToken = (await login(app, 'test:seed-user-2:bob@gitiempo.dev:Bob'))
      .accessToken;
    otherMemberToken = (
      await login(app, 'test:seed-user-3:carol@gitiempo.dev:Carol')
    ).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await cleanupTestFixtures();
  });

  async function cleanupTestFixtures(): Promise<void> {
    const testProjects = await db
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.workspaceId, workspaceId),
          or(
            ...TEST_PROJECT_NAME_PREFIXES.map((prefix) =>
              like(projects.name, `${prefix}%`),
            ),
          ),
        ),
      );

    const testProjectIds = testProjects.map((project) => project.id);
    const taskConditions = [
      ...TEST_TASK_TITLE_PREFIXES.map((prefix) =>
        like(tasks.title, `${prefix}%`),
      ),
    ];

    if (testProjectIds.length > 0) {
      taskConditions.push(inArray(tasks.projectId, testProjectIds));
    }

    const testTasks = taskConditions.length
      ? await db
          .select({ id: tasks.id })
          .from(tasks)
          .where(and(eq(tasks.workspaceId, workspaceId), or(...taskConditions)))
      : [];

    const testTaskIds = testTasks.map((task) => task.id);

    if (testTaskIds.length > 0) {
      await db
        .delete(timeEntries)
        .where(inArray(timeEntries.taskId, testTaskIds));
      await db
        .delete(taskExternalRefs)
        .where(inArray(taskExternalRefs.taskId, testTaskIds));
      await db.delete(tasks).where(inArray(tasks.id, testTaskIds));
    }

    if (testProjectIds.length > 0) {
      await db
        .delete(projectExternalRefs)
        .where(inArray(projectExternalRefs.projectId, testProjectIds));
      await db
        .delete(projectAssignments)
        .where(inArray(projectAssignments.projectId, testProjectIds));
      await db.delete(projects).where(inArray(projects.id, testProjectIds));
    }
  }

  async function createGitHubBackedProject(options: {
    defaultBillableForTasks?: boolean;
    isActive?: boolean;
    namePrefix: string;
    visibility?: 'private' | 'public';
  }): Promise<{ projectId: string; repoKey: string }> {
    const repoKey = `octo-org/${randomUUID()}`;
    const [project] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: `${options.namePrefix} ${randomUUID()}`,
        visibility: options.visibility ?? 'public',
        isActive: options.isActive ?? true,
        defaultBillableForTasks: options.defaultBillableForTasks ?? true,
      })
      .returning({ id: projects.id });
    if (!project) throw new Error('Expected GitHub-backed project');

    await db.insert(projectExternalRefs).values({
      workspaceId,
      projectId: project.id,
      provider: 'github',
      externalType: 'repository',
      externalKey: repoKey,
      externalUrl: `https://github.com/${repoKey}`,
      metadata: { githubRepo: repoKey },
      syncedAt: new Date(),
    });

    return { projectId: project.id, repoKey };
  }

  async function createBatchProject(
    options: Partial<typeof projects.$inferInsert> = {},
  ) {
    const [project] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: `Batch Task Read ${randomUUID()}`,
        ...options,
      })
      .returning();
    if (!project) throw new Error('Expected batch test project');
    return project;
  }

  async function createBatchTask(
    projectId: string,
    options: Partial<typeof tasks.$inferInsert> = {},
  ) {
    const [task] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId,
        title: `Batch task ${randomUUID()}`,
        ...options,
      })
      .returning();
    if (!task) throw new Error('Expected batch test task');
    return task;
  }

  async function batchRead(token: string, projectIds: string[]) {
    const response = await request(app.getHttpServer())
      .post('/tasks/batch-read')
      .set('Authorization', bearer(token))
      .send({ projectIds });
    expect(response.status).toBe(200);
    return batchProjectTasksResponseSchema.parse(response.body).results;
  }

  async function expectIndividualParity(
    result: BatchProjectTasksResult,
    token: string,
  ) {
    const response = await request(app.getHttpServer())
      .get(`/projects/${result.projectId}/tasks`)
      .set('Authorization', bearer(token));
    if ('unavailable' in result) {
      expect(response.status).toBe(404);
      return;
    }
    expect(response.status).toBe(200);
    expect(result.tasks).toHaveLength((response.body as TaskResponse[]).length);
    expect(result.tasks).toEqual(expect.arrayContaining(response.body));
  }

  it('batch-reads mixed available, empty and unavailable projects with individual-read parity', async () => {
    const managed = await createBatchProject({ visibility: 'public' });
    const empty = await createBatchProject({ visibility: 'public' });
    const assigned = await createBatchProject({
      trackingMode: 'external-reference',
    });
    const ownTime = await createBatchProject({
      trackingMode: 'external-reference',
    });
    const peerOnly = await createBatchProject({
      trackingMode: 'external-reference',
    });
    const regularPrivate = await createBatchProject();
    const inactive = await createBatchProject({
      visibility: 'public',
      isActive: false,
    });
    const inactiveOwnTimeTaskProject = await createBatchProject({
      trackingMode: 'external-reference',
    });
    const visible = await createBatchTask(managed.id);
    const assignedSibling = await createBatchTask(assigned.id);
    const closed = await createBatchTask(ownTime.id, { status: 'closed' });
    const running = await createBatchTask(ownTime.id);
    const hidden = await createBatchTask(ownTime.id);
    const inactiveTask = await createBatchTask(ownTime.id, { isActive: false });
    const peer = await createBatchTask(peerOnly.id);
    const privateTask = await createBatchTask(regularPrivate.id);
    const archived = await createBatchTask(inactiveOwnTimeTaskProject.id, {
      isActive: false,
    });
    await db.insert(projectAssignments).values({
      workspaceId,
      projectId: assigned.id,
      userId: bobUserId,
      assignedBy: adminUserId,
    });
    await db.insert(taskExternalRefs).values({
      workspaceId,
      projectId: ownTime.id,
      taskId: closed.id,
      provider: 'github',
      externalType: 'issue',
      externalKey: `batch-owner/repo-${randomUUID()}#42`,
    });
    const completed = (taskId: string, userId: string) => ({
      workspaceId,
      taskId,
      userId,
      startedAt: new Date('2026-03-01T09:00:00Z'),
      endedAt: new Date('2026-03-01T10:00:00Z'),
      durationSeconds: 3600,
    });
    await db.insert(timeEntries).values([
      completed(visible.id, bobUserId),
      completed(closed.id, bobUserId),
      {
        ...completed(closed.id, bobUserId),
        startedAt: new Date('2026-03-01T08:00:00Z'),
        durationSeconds: 7200,
      },
      completed(inactiveTask.id, bobUserId),
      completed(hidden.id, carolUserId),
      completed(peer.id, carolUserId),
      completed(privateTask.id, bobUserId),
      completed(archived.id, bobUserId),
    ]);
    await db.insert(timeEntries).values({
      workspaceId,
      taskId: running.id,
      userId: bobUserId,
      startedAt: new Date('2026-03-02T09:00:00Z'),
    });
    const [foreignWorkspace] = await db
      .insert(workspaces)
      .values({
        name: `Batch Task Read foreign ${randomUUID()}`,
      })
      .returning();
    if (!foreignWorkspace) throw new Error('Expected foreign workspace');
    const foreignProject = await createBatchProject({
      workspaceId: foreignWorkspace.id,
      visibility: 'public',
    });
    try {
      const missing = randomUUID();
      const projectIds = [
        foreignProject.id,
        ownTime.id,
        missing,
        empty.id.toUpperCase(),
        managed.id,
        assigned.id,
        peerOnly.id,
        regularPrivate.id,
        inactive.id,
        inactiveOwnTimeTaskProject.id,
      ];
      const results = await batchRead(memberToken, projectIds);
      const byId = new Map(results.map((group) => [group.projectId, group]));
      expect(byId.size).toBe(projectIds.length);
      expect(byId.get(ownTime.id)).toEqual({
        projectId: ownTime.id,
        accessScope: 'own-time',
        tasks: expect.arrayContaining([
          expect.objectContaining({
            id: closed.id,
            status: 'closed',
            capabilities: { canManageTasks: false },
            githubIssue: expect.objectContaining({ issueNumber: 42 }),
          }),
          expect.objectContaining({ id: running.id }),
        ]),
      });
      const ownResult = byId.get(ownTime.id);
      expect(
        ownResult && 'tasks' in ownResult ? ownResult.tasks : [],
      ).toHaveLength(2);
      expect(byId.get(empty.id)).toEqual({
        projectId: empty.id,
        accessScope: 'project',
        tasks: [],
      });
      expect(byId.get(inactiveOwnTimeTaskProject.id)).toEqual({
        projectId: inactiveOwnTimeTaskProject.id,
        accessScope: 'own-time',
        tasks: [],
      });
      expect(byId.get(assigned.id)).toMatchObject({
        projectId: assigned.id,
        accessScope: 'project',
        tasks: [
          { id: assignedSibling.id, capabilities: { canManageTasks: true } },
        ],
      });
      for (const id of [
        foreignProject.id,
        missing,
        peerOnly.id,
        regularPrivate.id,
        inactive.id,
      ]) {
        expect(byId.get(id)).toEqual({ projectId: id, unavailable: true });
      }
      for (const result of results) {
        await expectIndividualParity(result, memberToken);
      }

      // A current admin needs no assignment or personal time.
      const adminResults = await batchRead(adminToken, [
        ownTime.id,
        inactive.id,
        foreignProject.id,
        missing,
      ]);
      for (const result of adminResults) {
        await expectIndividualParity(result, adminToken);
      }
      expect(adminResults[0]).toMatchObject({
        accessScope: 'project',
        tasks: expect.arrayContaining([
          expect.objectContaining({ id: hidden.id }),
        ]),
      });

      // Personal history becomes a grant only for external-reference projects.
      await db.insert(projectAssignments).values({
        workspaceId,
        projectId: regularPrivate.id,
        userId: bobUserId,
        assignedBy: adminUserId,
      });
      await db
        .insert(timeEntries)
        .values(completed(assignedSibling.id, bobUserId));
      for (const result of await batchRead(memberToken, [
        assigned.id,
        regularPrivate.id,
      ])) {
        expect(result).toMatchObject({ accessScope: 'project' });
      }
      await db
        .delete(projectAssignments)
        .where(
          and(
            eq(projectAssignments.userId, bobUserId),
            inArray(projectAssignments.projectId, [
              assigned.id,
              regularPrivate.id,
            ]),
          ),
        );
      expect(
        await batchRead(memberToken, [assigned.id, regularPrivate.id]),
      ).toEqual([
        {
          projectId: assigned.id,
          accessScope: 'own-time',
          tasks: [
            expect.objectContaining({
              id: assignedSibling.id,
              capabilities: { canManageTasks: false },
            }),
          ],
        },
        { projectId: regularPrivate.id, unavailable: true },
      ]);
      await db.insert(timeEntries).values(completed(peer.id, bobUserId));
      expect(await batchRead(memberToken, [peerOnly.id])).toEqual([
        {
          projectId: peerOnly.id,
          accessScope: 'own-time',
          tasks: [expect.objectContaining({ id: peer.id })],
        },
      ]);
    } finally {
      await db.delete(projects).where(eq(projects.id, foreignProject.id));
      await db.delete(workspaces).where(eq(workspaces.id, foreignWorkspace.id));
    }
  });

  it.each(['admin', 'assignment', 'public'] as const)(
    'preserves the independent %s full-access grant when personal time exists',
    async (grant) => {
      const project = await createBatchProject({
        visibility: grant === 'public' ? 'public' : 'private',
        trackingMode: grant === 'public' ? 'managed' : 'external-reference',
      });
      const personalTask = await createBatchTask(project.id);
      const sibling = await createBatchTask(project.id, { status: 'closed' });
      const archived = await createBatchTask(project.id, { isActive: false });
      const userId = grant === 'admin' ? adminUserId : bobUserId;
      const token = grant === 'admin' ? adminToken : memberToken;
      if (grant === 'assignment') {
        await db.insert(projectAssignments).values({
          workspaceId,
          projectId: project.id,
          userId,
          assignedBy: adminUserId,
        });
      }
      await db.insert(timeEntries).values({
        workspaceId,
        taskId: personalTask.id,
        userId,
        startedAt: new Date('2026-03-01T09:00:00Z'),
        endedAt: new Date('2026-03-01T10:00:00Z'),
        durationSeconds: 3600,
      });

      const results = await batchRead(token, [project.id]);
      expect(results).toEqual([
        {
          projectId: project.id,
          accessScope: 'project',
          tasks: expect.arrayContaining([
            expect.objectContaining({
              id: personalTask.id,
              accessScope: 'project',
              capabilities: { canManageTasks: true },
            }),
            expect.objectContaining({
              id: sibling.id,
              status: 'closed',
              accessScope: 'project',
              capabilities: { canManageTasks: true },
            }),
          ]),
        },
      ]);
      const result = results[0]!;
      if ('unavailable' in result) throw new Error('Expected full access');
      expect(result.tasks).toHaveLength(2);
      expect(result.tasks.map((task) => task.id)).not.toContain(archived.id);
      await expectIndividualParity(result, token);
    },
  );

  it('preserves the HTTP individual list defaults and includeInactive behavior with full and own-time access', async () => {
    const publicProject = await createBatchProject({ visibility: 'public' });
    const ownTimeProject = await createBatchProject({
      visibility: 'private',
      trackingMode: 'external-reference',
    });
    const inactiveProject = await createBatchProject({
      visibility: 'public',
      isActive: false,
    });
    const inaccessibleProject = await createBatchProject({
      visibility: 'private',
      trackingMode: 'managed',
    });
    const publicActive = await createBatchTask(publicProject.id);
    const publicInactive = await createBatchTask(publicProject.id, {
      isActive: false,
    });
    const ownActive = await createBatchTask(ownTimeProject.id);
    const ownInactive = await createBatchTask(ownTimeProject.id, {
      isActive: false,
    });
    const peerInactive = await createBatchTask(ownTimeProject.id, {
      isActive: false,
    });
    const completed = (taskId: string, userId: string) => ({
      workspaceId,
      taskId,
      userId,
      startedAt: new Date('2026-03-01T09:00:00Z'),
      endedAt: new Date('2026-03-01T10:00:00Z'),
      durationSeconds: 3600,
    });
    await db
      .insert(timeEntries)
      .values([
        completed(ownActive.id, bobUserId),
        completed(ownInactive.id, bobUserId),
        completed(peerInactive.id, carolUserId),
      ]);

    for (const { project, active, archived, accessScope } of [
      {
        project: publicProject,
        active: publicActive,
        archived: publicInactive,
        accessScope: 'project',
      },
      {
        project: ownTimeProject,
        active: ownActive,
        archived: ownInactive,
        accessScope: 'own-time',
      },
    ]) {
      const endpoint = `/projects/${project.id}/tasks`;
      const read = (query = '') =>
        request(app.getHttpServer())
          .get(endpoint + query)
          .set('Authorization', bearer(memberToken));
      const defaults = await read();
      const explicitFalse = await read('?includeInactive=false');
      const includeInactive = await read('?includeInactive=true');
      for (const response of [defaults, explicitFalse, includeInactive]) {
        expect(response.status).toBe(200);
        expect(Array.isArray(response.body)).toBe(true);
      }
      expect(defaults.body).toEqual([
        expect.objectContaining({ id: active.id, isActive: true, accessScope }),
      ]);
      expect(explicitFalse.body).toEqual(defaults.body);
      expect(includeInactive.body).toHaveLength(2);
      expect(includeInactive.body).toEqual(
        expect.arrayContaining([
          ...defaults.body,
          expect.objectContaining({
            id: archived.id,
            isActive: false,
            accessScope,
            capabilities: { canManageTasks: accessScope === 'project' },
          }),
        ]),
      );
      expect(await batchRead(memberToken, [project.id])).toEqual([
        { projectId: project.id, accessScope, tasks: defaults.body },
      ]);
    }

    for (const projectId of [
      inactiveProject.id,
      inaccessibleProject.id,
      randomUUID(),
    ]) {
      const response = await request(app.getHttpServer())
        .get(`/projects/${projectId}/tasks?includeInactive=true`)
        .set('Authorization', bearer(memberToken));
      expect(response.status).toBe(404);
      expect(await batchRead(memberToken, [projectId])).toEqual([
        { projectId, unavailable: true },
      ]);
    }
  });

  it('rejects malformed batch input and invalid credentials', async () => {
    const valid = { projectIds: [platformProjectId] };
    for (const body of [
      {},
      { projectIds: [] },
      { projectIds: ['invalid'] },
      { projectIds: [platformProjectId, platformProjectId.toUpperCase()] },
      { ...valid, includeInactive: true },
    ]) {
      const response = await request(app.getHttpServer())
        .post('/tasks/batch-read')
        .set('Authorization', bearer(adminToken))
        .send(body);
      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({
        statusCode: 400,
        error: 'BadRequest',
        message: 'Validation failed',
        details: expect.any(Array),
      });
      expect(response.body).not.toHaveProperty('results');
    }
    for (const token of [undefined, 'invalid']) {
      const req = request(app.getHttpServer()).post('/tasks/batch-read');
      if (token) req.set('Authorization', bearer(token));
      expect((await req.send(valid)).status).toBe(401);
    }
  });

  it('rejects an oversized batch body with 413 before reading task lists', async () => {
    const batch = vi.spyOn(app.get(TasksService), 'batchReadProjectTasks');
    const response = await request(app.getHttpServer())
      .post('/tasks/batch-read')
      .set('Authorization', bearer(adminToken))
      .send({ projectIds: Array.from({ length: 30_000 }, () => randomUUID()) });

    expect(response.status).toBe(413);
    expect(response.body).toMatchObject({
      statusCode: 413,
      error: 'Payload Too Large',
      message: 'Request body is too large',
    });
    expect(response.body).not.toHaveProperty('results');
    expect(batch).not.toHaveBeenCalled();
  });

  it('reads membership at the data snapshot even after authentication', async () => {
    const uid = `batch-reader-${randomUUID()}`;
    const [reader] = await db
      .insert(users)
      .values({
        firebaseUid: uid,
        email: `${uid}@example.com`,
      })
      .returning();
    if (!reader) throw new Error('Expected reader user');
    const user: AuthUser = {
      sub: reader.id,
      email: reader.email,
      firebaseUid: uid,
      workspaceId,
      role: 'admin',
    };
    const token = app.get(TokenService).signAccess(user);
    const project = await createBatchProject();
    await createBatchTask(project.id);
    const service = app.get(TasksService);
    const actual = service.batchReadProjectTasks.bind(service);
    try {
      await db
        .insert(workspaceMembers)
        .values({ workspaceId, userId: reader.id, role: 'admin' });
      expect(await batchRead(token, [project.id])).toMatchObject([
        { accessScope: 'project' },
      ]);

      vi.spyOn(service, 'batchReadProjectTasks').mockImplementationOnce(
        async (actor, input) => {
          await db
            .update(workspaceMembers)
            .set({ role: 'member' })
            .where(
              and(
                eq(workspaceMembers.workspaceId, workspaceId),
                eq(workspaceMembers.userId, actor.sub),
              ),
            );
          return actual(actor, input);
        },
      );
      expect(await batchRead(token, [project.id])).toEqual([
        { projectId: project.id, unavailable: true },
      ]);
      vi.spyOn(service, 'batchReadProjectTasks').mockImplementationOnce(
        async (actor, input) => {
          await db
            .delete(workspaceMembers)
            .where(
              and(
                eq(workspaceMembers.workspaceId, workspaceId),
                eq(workspaceMembers.userId, actor.sub),
              ),
            );
          return actual(actor, input);
        },
      );
      const response = await request(app.getHttpServer())
        .post('/tasks/batch-read')
        .set('Authorization', bearer(token))
        .send({ projectIds: [project.id] });
      expect(response.status).toBe(401);
      expect(response.body).not.toHaveProperty('results');
    } finally {
      await db
        .delete(workspaceMembers)
        .where(eq(workspaceMembers.userId, reader.id));
      await db.delete(users).where(eq(users.id, reader.id));
    }
  });

  it('uses one database statement for 1, 11 and 50 projects and fails the whole batch on query error', async () => {
    const seeds = await db
      .insert(projects)
      .values(
        Array.from({ length: 50 }, () => ({
          workspaceId,
          name: `Batch Task Read ${randomUUID()}`,
        })),
      )
      .returning({ id: projects.id });
    await db.insert(tasks).values(
      seeds.map(({ id }) => ({
        workspaceId,
        projectId: id,
        title: `Batch task ${randomUUID()}`,
      })),
    );
    const pool = app.get<Pool>(PG_POOL);
    const query = vi.spyOn(pool, 'query');
    const service = app.get(TasksService);
    const user = app.get(TokenService).verifyAccess(adminToken);
    for (const count of [1, 11, 50]) {
      query.mockClear();
      const results = batchProjectTasksResponseSchema.parse(
        await service.batchReadProjectTasks(user, {
          projectIds: seeds.slice(0, count).map(({ id }) => id),
        }),
      ).results;
      expect(results).toHaveLength(count);
      expect(
        results.every((group) => 'tasks' in group && group.tasks.length === 1),
      ).toBe(true);
      expect(query).toHaveBeenCalledTimes(1);
    }
    const actual = service.batchReadProjectTasks.bind(service);
    const batch = vi
      .spyOn(service, 'batchReadProjectTasks')
      .mockImplementationOnce((actor, input) => {
        query.mockClear();
        query.mockRejectedValueOnce(new Error('test database failure'));
        return actual(actor, input);
      });
    const response = await request(app.getHttpServer())
      .post('/tasks/batch-read')
      .set('Authorization', bearer(adminToken))
      .send({ projectIds: seeds.map(({ id }) => id) });
    expect(batch).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(500);
    expect(response.body).not.toHaveProperty('results');
  });

  it('lists all projects for admin and only assigned active projects for members', async () => {
    const adminRes = await request(app.getHttpServer())
      .get('/projects')
      .set('Authorization', bearer(adminToken));
    expect(adminRes.status).toBe(200);
    expect(
      adminRes.body.some(
        (project: { id: string }) => project.id === archivedProjectId,
      ),
    ).toBe(true);
    const platform = adminRes.body.find(
      (project: { id: string }) => project.id === platformProjectId,
    );
    expect(platform).toMatchObject({
      description: expect.any(String),
      visibility: 'private',
      source: 'manual',
    });
    expect(typeof platform.defaultBillableForTasks).toBe('boolean');
    expect(typeof platform.totalSeconds).toBe('number');

    const memberRes = await request(app.getHttpServer())
      .get('/projects')
      .set('Authorization', bearer(memberToken));
    expect(memberRes.status).toBe(200);
    expect(
      memberRes.body.map((project: { id: string }) => project.id),
    ).toContain(platformProjectId);
    expect(
      memberRes.body.map((project: { id: string }) => project.id),
    ).not.toContain(clientProjectId);
    expect(
      memberRes.body.map((project: { id: string }) => project.id),
    ).not.toContain(archivedProjectId);
  });

  it('auto-assigns a PM to projects they create', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(pmToken))
      .send({ name: `PM Created ${randomUUID()}` });
    expect(createRes.status).toBe(201);
    expect(createRes.body.visibility).toBe('private');
    expect(createRes.body.source).toBe('manual');
    expect(createRes.body.totalSeconds).toBe(0);
    // PM is auto-assigned, so the create response must reflect that immediately
    expect(Array.isArray(createRes.body.members)).toBe(true);
    expect(createRes.body.members).toHaveLength(1);

    const [assignment] = await db
      .select()
      .from(projectAssignments)
      .where(eq(projectAssignments.projectId, createRes.body.id))
      .limit(1);
    expect(assignment?.userId).toBeTruthy();
    expect(assignment?.assignedBy).toBe(assignment?.userId);
  });

  it('admin createProject returns empty members array (no assignments)', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({ name: `Admin Created ${randomUUID()}` });
    expect(createRes.status).toBe(201);
    expect(Array.isArray(createRes.body.members)).toBe(true);
    expect(createRes.body.members).toHaveLength(0);
  });

  it('creates, updates, and clears project descriptions', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({
        name: `Description ${randomUUID()}`,
        description: 'Initial project description',
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.description).toBe('Initial project description');

    const updateRes = await request(app.getHttpServer())
      .patch(`/projects/${createRes.body.id}`)
      .set('Authorization', bearer(adminToken))
      .send({ description: 'Updated project description' });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.description).toBe('Updated project description');

    const clearRes = await request(app.getHttpServer())
      .patch(`/projects/${createRes.body.id}`)
      .set('Authorization', bearer(adminToken))
      .send({ description: null });
    expect(clearRes.status).toBe(200);
    expect(clearRes.body.description).toBeNull();

    const getRes = await request(app.getHttpServer())
      .get(`/projects/${createRes.body.id}`)
      .set('Authorization', bearer(adminToken));
    expect(getRes.status).toBe(200);
    expect(getRes.body.description).toBeNull();
  });

  it('saves billable defaults and backfills only on explicit request', async () => {
    const createProject = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({
        name: `Billable Defaults ${randomUUID()}`,
        defaultBillableForTasks: false,
      });
    expect(createProject.status).toBe(201);
    expect(createProject.body.defaultBillableForTasks).toBe(false);

    const getProject = await request(app.getHttpServer())
      .get(`/projects/${createProject.body.id}`)
      .set('Authorization', bearer(adminToken));
    expect(getProject.status).toBe(200);
    expect(getProject.body.defaultBillableForTasks).toBe(false);

    const inheritedTask = await request(app.getHttpServer())
      .post(`/projects/${createProject.body.id}/tasks`)
      .set('Authorization', bearer(adminToken))
      .send({ title: `Billable Inherit ${randomUUID()}` });
    expect(inheritedTask.status).toBe(201);
    expect(inheritedTask.body.defaultBillableForTimeEntries).toBe(false);

    const overrideTask = await request(app.getHttpServer())
      .post(`/projects/${createProject.body.id}/tasks`)
      .set('Authorization', bearer(adminToken))
      .send({
        title: `Billable Override ${randomUUID()}`,
        defaultBillableForTimeEntries: true,
      });
    expect(overrideTask.status).toBe(201);
    expect(overrideTask.body.defaultBillableForTimeEntries).toBe(true);

    const startedAt = new Date('2026-06-01T09:00:00.000Z');
    const endedAt = new Date('2026-06-01T10:00:00.000Z');
    await db.insert(timeEntries).values([
      {
        workspaceId,
        taskId: inheritedTask.body.id,
        userId: adminUserId,
        startedAt,
        endedAt,
        durationSeconds: 3600,
        isBillable: false,
      },
      {
        workspaceId,
        taskId: overrideTask.body.id,
        userId: adminUserId,
        startedAt,
        endedAt,
        durationSeconds: 3600,
        isBillable: false,
      },
    ]);

    const updateProject = await request(app.getHttpServer())
      .patch(`/projects/${createProject.body.id}`)
      .set('Authorization', bearer(adminToken))
      .send({ defaultBillableForTasks: true });
    expect(updateProject.status).toBe(200);
    expect(updateProject.body.defaultBillableForTasks).toBe(true);

    const taskRowsBeforeBackfill = await db
      .select({ id: tasks.id, value: tasks.defaultBillableForTimeEntries })
      .from(tasks)
      .where(inArray(tasks.id, [inheritedTask.body.id, overrideTask.body.id]));
    expect(taskRowsBeforeBackfill).toEqual(
      expect.arrayContaining([
        { id: inheritedTask.body.id, value: false },
        { id: overrideTask.body.id, value: true },
      ]),
    );

    const entryRowsBeforeBackfill = await db
      .select({ isBillable: timeEntries.isBillable })
      .from(timeEntries)
      .where(
        inArray(timeEntries.taskId, [
          inheritedTask.body.id,
          overrideTask.body.id,
        ]),
      );
    expect(entryRowsBeforeBackfill.map((entry) => entry.isBillable)).toEqual([
      false,
      false,
    ]);

    const backfill = await request(app.getHttpServer())
      .post(`/projects/${createProject.body.id}/billable-default/backfill`)
      .set('Authorization', bearer(adminToken))
      .send({ updateTasks: true, updateTimeEntries: true });
    expect(backfill.status).toBe(200);
    expect(backfill.body).toEqual({ tasksUpdated: 2, timeEntriesUpdated: 2 });

    const taskRowsAfterBackfill = await db
      .select({ value: tasks.defaultBillableForTimeEntries })
      .from(tasks)
      .where(inArray(tasks.id, [inheritedTask.body.id, overrideTask.body.id]));
    expect(taskRowsAfterBackfill.map((task) => task.value)).toEqual([
      true,
      true,
    ]);

    const entryRowsAfterBackfill = await db
      .select({ isBillable: timeEntries.isBillable })
      .from(timeEntries)
      .where(
        inArray(timeEntries.taskId, [
          inheritedTask.body.id,
          overrideTask.body.id,
        ]),
      );
    expect(entryRowsAfterBackfill.map((entry) => entry.isBillable)).toEqual([
      true,
      true,
    ]);
  });

  it('stores an explicit time rounding step on create', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({
        name: `Rounding Create ${randomUUID()}`,
        timeRoundingStepMinutes: 5,
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.timeRoundingStepMinutes).toBe(5);

    const getRes = await request(app.getHttpServer())
      .get(`/projects/${createRes.body.id}`)
      .set('Authorization', bearer(adminToken));
    expect(getRes.status).toBe(200);
    expect(getRes.body.timeRoundingStepMinutes).toBe(5);
  });

  it('creates projects without a time rounding step as inherit (null)', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({ name: `Rounding Inherit ${randomUUID()}` });
    expect(createRes.status).toBe(201);
    expect(createRes.body.timeRoundingStepMinutes).toBeNull();

    const getRes = await request(app.getHttpServer())
      .get(`/projects/${createRes.body.id}`)
      .set('Authorization', bearer(adminToken));
    expect(getRes.status).toBe(200);
    expect(getRes.body.timeRoundingStepMinutes).toBeNull();
  });

  it('updates project time rounding step from one value to another', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({
        name: `Rounding Update ${randomUUID()}`,
        timeRoundingStepMinutes: 5,
      });
    expect(createRes.status).toBe(201);

    const updateRes = await request(app.getHttpServer())
      .patch(`/projects/${createRes.body.id}`)
      .set('Authorization', bearer(adminToken))
      .send({ timeRoundingStepMinutes: 15 });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.timeRoundingStepMinutes).toBe(15);

    const getRes = await request(app.getHttpServer())
      .get(`/projects/${createRes.body.id}`)
      .set('Authorization', bearer(adminToken));
    expect(getRes.status).toBe(200);
    expect(getRes.body.timeRoundingStepMinutes).toBe(15);
  });

  it('clears project time rounding step back to inherit (null)', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({
        name: `Rounding Clear ${randomUUID()}`,
        timeRoundingStepMinutes: 5,
      });
    expect(createRes.status).toBe(201);

    const clearRes = await request(app.getHttpServer())
      .patch(`/projects/${createRes.body.id}`)
      .set('Authorization', bearer(adminToken))
      .send({ timeRoundingStepMinutes: null });
    expect(clearRes.status).toBe(200);
    expect(clearRes.body.timeRoundingStepMinutes).toBeNull();

    const getRes = await request(app.getHttpServer())
      .get(`/projects/${createRes.body.id}`)
      .set('Authorization', bearer(adminToken));
    expect(getRes.status).toBe(200);
    expect(getRes.body.timeRoundingStepMinutes).toBeNull();
  });

  it('rejects invalid project time rounding steps', async () => {
    const zeroRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({
        name: `Rounding Invalid ${randomUUID()}`,
        timeRoundingStepMinutes: 0,
      });
    expect(zeroRes.status).toBe(400);

    const nonIntegerRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({
        name: `Rounding Invalid ${randomUUID()}`,
        timeRoundingStepMinutes: 2.5,
      });
    expect(nonIntegerRes.status).toBe(400);

    const tooLargeRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({
        name: `Rounding Invalid ${randomUUID()}`,
        timeRoundingStepMinutes: 61,
      });
    expect(tooLargeRes.status).toBe(400);
  });

  it('rejects invalid project time rounding steps on update', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({
        name: `Rounding Update Invalid ${randomUUID()}`,
        timeRoundingStepMinutes: 5,
      });
    expect(createRes.status).toBe(201);

    for (const step of [0, 61]) {
      const res = await request(app.getHttpServer())
        .patch(`/projects/${createRes.body.id}`)
        .set('Authorization', bearer(adminToken))
        .send({ timeRoundingStepMinutes: step });
      expect(res.status).toBe(400);
    }
  });

  it('rejects project billable backfills without project update permission', async () => {
    const [project] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: `Billable Auth ${randomUUID()}`,
        defaultBillableForTasks: true,
      })
      .returning();
    if (!project) throw new Error('Expected project');

    const [task] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId: project.id,
        title: `Billable Auth Task ${randomUUID()}`,
        defaultBillableForTimeEntries: false,
      })
      .returning();
    if (!task) throw new Error('Expected task');

    const [entry] = await db
      .insert(timeEntries)
      .values({
        workspaceId,
        taskId: task.id,
        userId: adminUserId,
        startedAt: new Date('2026-06-01T09:00:00.000Z'),
        endedAt: new Date('2026-06-01T10:00:00.000Z'),
        durationSeconds: 3600,
        isBillable: false,
      })
      .returning({ id: timeEntries.id });
    if (!entry) throw new Error('Expected entry');

    const backfill = await request(app.getHttpServer())
      .post(`/projects/${project.id}/billable-default/backfill`)
      .set('Authorization', bearer(memberToken))
      .send({ updateTasks: true, updateTimeEntries: true });
    expect(backfill.status).toBe(403);

    const [unchangedTask] = await db
      .select({ value: tasks.defaultBillableForTimeEntries })
      .from(tasks)
      .where(eq(tasks.id, task.id))
      .limit(1);
    const [unchangedEntry] = await db
      .select({ value: timeEntries.isBillable })
      .from(timeEntries)
      .where(eq(timeEntries.id, entry.id))
      .limit(1);
    expect(unchangedTask?.value).toBe(false);
    expect(unchangedEntry?.value).toBe(false);
  });

  it('rejects task billable backfills for invisible tasks', async () => {
    const [project] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: `Billable Private ${randomUUID()}`,
        visibility: 'private',
      })
      .returning();
    if (!project) throw new Error('Expected project');

    const [task] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId: project.id,
        title: `Billable Private Task ${randomUUID()}`,
        defaultBillableForTimeEntries: true,
      })
      .returning();
    if (!task) throw new Error('Expected task');

    const [entry] = await db
      .insert(timeEntries)
      .values({
        workspaceId,
        taskId: task.id,
        userId: adminUserId,
        startedAt: new Date('2026-06-01T09:00:00.000Z'),
        endedAt: new Date('2026-06-01T10:00:00.000Z'),
        durationSeconds: 3600,
        isBillable: false,
      })
      .returning({ id: timeEntries.id });
    if (!entry) throw new Error('Expected entry');

    const backfill = await request(app.getHttpServer())
      .post(`/tasks/${task.id}/billable-default/backfill`)
      .set('Authorization', bearer(otherMemberToken))
      .send({ updateTimeEntries: true });
    expect(backfill.status).toBe(404);

    const [unchangedEntry] = await db
      .select({ value: timeEntries.isBillable })
      .from(timeEntries)
      .where(eq(timeEntries.id, entry.id))
      .limit(1);
    expect(unchangedEntry?.value).toBe(false);
  });

  it('returns provider summaries for manual and GitHub-linked project details', async () => {
    const manualRes = await request(app.getHttpServer())
      .get(`/projects/${platformProjectId}`)
      .set('Authorization', bearer(adminToken));
    expect(manualRes.status).toBe(200);
    expect(manualRes.body.providerSummary).toEqual({
      source: 'manual',
      externalType: null,
      externalKey: null,
      externalUrl: null,
    });

    const [githubProject] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: `GitHub Detail ${randomUUID()}`,
        description: 'GitHub linked project',
        visibility: 'public',
      })
      .returning();
    if (!githubProject) throw new Error('Expected GitHub project');

    const externalKey = `gitiempo/admin-web-${randomUUID()}`;

    await db.insert(projectExternalRefs).values({
      workspaceId,
      projectId: githubProject.id,
      provider: 'github',
      externalType: 'repository',
      externalKey,
      externalUrl: 'https://github.com/gitiempo/admin-web',
    });

    const githubRes = await request(app.getHttpServer())
      .get(`/projects/${githubProject.id}`)
      .set('Authorization', bearer(adminToken));
    expect(githubRes.status).toBe(200);
    expect(githubRes.body.providerSummary).toEqual({
      source: 'github',
      externalType: 'repository',
      externalKey,
      externalUrl: 'https://github.com/gitiempo/admin-web',
    });
  });

  it('returns tracked and assigned-member summaries for project details', async () => {
    const [summaryProject] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: `Summary Detail ${randomUUID()}`,
        description: 'Summary project',
        visibility: 'private',
      })
      .returning();
    if (!summaryProject) throw new Error('Expected summary project');

    await db.insert(projectAssignments).values([
      {
        workspaceId,
        projectId: summaryProject.id,
        userId: aliceUserId,
        assignedBy: adminUserId,
      },
      {
        workspaceId,
        projectId: summaryProject.id,
        userId: bobUserId,
        assignedBy: adminUserId,
      },
      {
        workspaceId,
        projectId: summaryProject.id,
        userId: carolUserId,
        assignedBy: adminUserId,
      },
    ]);

    const [task] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId: summaryProject.id,
        title: `Summary Task ${randomUUID()}`,
      })
      .returning();
    if (!task) throw new Error('Expected summary task');

    await db.insert(timeEntries).values([
      {
        workspaceId,
        taskId: task.id,
        userId: aliceUserId,
        startedAt: new Date('2026-05-01T09:00:00.000Z'),
        endedAt: new Date('2026-05-01T10:00:00.000Z'),
        durationSeconds: 3600,
        isBillable: true,
      },
      {
        workspaceId,
        taskId: task.id,
        userId: bobUserId,
        startedAt: new Date('2026-05-02T09:00:00.000Z'),
        endedAt: new Date('2026-05-02T09:30:00.000Z'),
        durationSeconds: 1800,
        isBillable: false,
      },
    ]);
    const [runningEntry] = await db
      .insert(timeEntries)
      .values({
        workspaceId,
        taskId: task.id,
        userId: aliceUserId,
        startedAt: new Date('2026-05-03T09:00:00.000Z'),
      })
      .returning({ id: timeEntries.id });
    if (!runningEntry) throw new Error('Expected running entry');

    const res = await request(app.getHttpServer())
      .get(`/projects/${summaryProject.id}`)
      .set('Authorization', bearer(adminToken));
    expect(res.status).toBe(200);
    expect(res.body.trackedSummary).toEqual({
      totalSeconds: 5400,
      billableSeconds: 3600,
      billableShare: 3600 / 5400,
      lastActivityAt: '2026-05-02T09:00:00.000Z',
    });
    expect(res.body.assignedMembersSummary.count).toBe(3);
    expect(res.body.assignedMembersSummary.previewMembers).toHaveLength(3);
    expect(res.body.assignedMembersSummary.remainingCount).toBe(0);

    const emptyProject = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({ name: `Empty Summary ${randomUUID()}` });
    expect(emptyProject.status).toBe(201);

    const emptyRes = await request(app.getHttpServer())
      .get(`/projects/${emptyProject.body.id}`)
      .set('Authorization', bearer(adminToken));
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.trackedSummary).toEqual({
      totalSeconds: 0,
      billableSeconds: 0,
      billableShare: null,
      lastActivityAt: null,
    });

    await db.delete(timeEntries).where(eq(timeEntries.id, runningEntry.id));
  });

  it('allows admin assignment management for PMs and members', async () => {
    const createAssignment = await request(app.getHttpServer())
      .post(`/projects/${clientProjectId}/assignments`)
      .set('Authorization', bearer(adminToken))
      .send({ userId: bobUserId });
    expect(createAssignment.status).toBe(201);
    expect(createAssignment.body.userId).toBe(bobUserId);

    const listAssignments = await request(app.getHttpServer())
      .get(`/projects/${clientProjectId}/assignments`)
      .set('Authorization', bearer(adminToken));
    expect(listAssignments.status).toBe(200);
    expect(
      listAssignments.body.some(
        (assignment: { userId: string }) => assignment.userId === bobUserId,
      ),
    ).toBe(true);

    const deleteAssignment = await request(app.getHttpServer())
      .delete(`/projects/${clientProjectId}/assignments/${bobUserId}`)
      .set('Authorization', bearer(adminToken));
    expect(deleteAssignment.status).toBe(204);
  });

  it('prevents PM updates outside assigned project visibility', async () => {
    const [unassignedProject] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: `Unassigned ${randomUUID()}`,
        isActive: true,
      })
      .returning();
    if (!unassignedProject) throw new Error('Expected unassigned project');

    const res = await request(app.getHttpServer())
      .patch(`/projects/${unassignedProject.id}`)
      .set('Authorization', bearer(pmToken))
      .send({ name: 'Nope' });
    expect(res.status).toBe(404);
  });

  it('prevents PMs from changing project active state', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(pmToken))
      .send({ name: `PM Active State ${randomUUID()}` });
    expect(createRes.status).toBe(201);

    const updateRes = await request(app.getHttpServer())
      .patch(`/projects/${createRes.body.id}`)
      .set('Authorization', bearer(pmToken))
      .send({ isActive: false });
    expect(updateRes.status).toBe(403);

    const [project] = await db
      .select({ isActive: projects.isActive })
      .from(projects)
      .where(eq(projects.id, createRes.body.id))
      .limit(1);
    expect(project?.isActive).toBe(true);
  });

  it('allows admins to archive and unarchive projects through patch', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({ name: `Admin Archive ${randomUUID()}` });
    expect(createRes.status).toBe(201);

    const archiveRes = await request(app.getHttpServer())
      .patch(`/projects/${createRes.body.id}`)
      .set('Authorization', bearer(adminToken))
      .send({ isActive: false });
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.body.isActive).toBe(false);

    const unarchiveRes = await request(app.getHttpServer())
      .patch(`/projects/${createRes.body.id}`)
      .set('Authorization', bearer(adminToken))
      .send({ isActive: true });
    expect(unarchiveRes.status).toBe(200);
    expect(unarchiveRes.body.isActive).toBe(true);
  });

  it('stops running timers on the project when an admin archives it', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({ name: `Admin Archive ${randomUUID()}` });
    expect(createRes.status).toBe(201);
    const projectId = createRes.body.id as string;

    const assignRes = await request(app.getHttpServer())
      .post(`/projects/${projectId}/assignments`)
      .set('Authorization', bearer(adminToken))
      .send({ userId: bobUserId });
    expect(assignRes.status).toBe(201);

    const taskRes = await request(app.getHttpServer())
      .post(`/projects/${projectId}/tasks`)
      .set('Authorization', bearer(memberToken))
      .send({ title: `Archive Running ${randomUUID()}` });
    expect(taskRes.status).toBe(201);

    const otherProjectRes = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({ name: `Admin Archive ${randomUUID()}` });
    expect(otherProjectRes.status).toBe(201);
    const otherAssignRes = await request(app.getHttpServer())
      .post(`/projects/${otherProjectRes.body.id}/assignments`)
      .set('Authorization', bearer(adminToken))
      .send({ userId: carolUserId });
    expect(otherAssignRes.status).toBe(201);

    const otherTaskRes = await request(app.getHttpServer())
      .post(`/projects/${otherProjectRes.body.id}/tasks`)
      .set('Authorization', bearer(otherMemberToken))
      .send({ title: `Archive Running ${randomUUID()}` });
    expect(otherTaskRes.status).toBe(201);

    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start')
      .set('Authorization', bearer(memberToken))
      .send({ taskId: taskRes.body.id });
    expect(started.status).toBe(201);
    expect(started.body.endedAt).toBeNull();

    const otherStarted = await request(app.getHttpServer())
      .post('/time-entries/timer/start')
      .set('Authorization', bearer(otherMemberToken))
      .send({ taskId: otherTaskRes.body.id });
    expect(otherStarted.status).toBe(201);

    const archiveRes = await request(app.getHttpServer())
      .patch(`/projects/${projectId}`)
      .set('Authorization', bearer(adminToken))
      .send({ isActive: false });
    expect(archiveRes.status).toBe(200);
    expect(archiveRes.body.isActive).toBe(false);

    const current = await request(app.getHttpServer())
      .get('/time-entries/current')
      .set('Authorization', bearer(memberToken));
    expect(current.status).toBe(200);
    expect(current.body.timeEntry).toBeNull();

    const [entry] = await db
      .select({
        durationSeconds: timeEntries.durationSeconds,
        endedAt: timeEntries.endedAt,
      })
      .from(timeEntries)
      .where(eq(timeEntries.id, started.body.id))
      .limit(1);
    expect(entry?.endedAt).not.toBeNull();
    expect(entry?.durationSeconds).toBeGreaterThan(0);

    const otherCurrent = await request(app.getHttpServer())
      .get('/time-entries/current')
      .set('Authorization', bearer(otherMemberToken));
    expect(otherCurrent.status).toBe(200);
    expect(otherCurrent.body.timeEntry?.id).toBe(otherStarted.body.id);
    expect(otherCurrent.body.timeEntry?.endedAt).toBeNull();
  });

  it('allows assigned members to create and update tasks but not mutate projects', async () => {
    const createTask = await request(app.getHttpServer())
      .post(`/projects/${platformProjectId}/tasks`)
      .set('Authorization', bearer(memberToken))
      .send({ title: `Member Task ${randomUUID()}` });
    expect(createTask.status).toBe(201);

    const updateTask = await request(app.getHttpServer())
      .patch(`/tasks/${createTask.body.id}`)
      .set('Authorization', bearer(memberToken))
      .send({ title: 'Member Task Updated', status: 'closed' });
    expect(updateTask.status).toBe(200);
    expect(updateTask.body.title).toBe('Member Task Updated');
    expect(updateTask.body.status).toBe('closed');

    const projectMutation = await request(app.getHttpServer())
      .patch(`/projects/${platformProjectId}`)
      .set('Authorization', bearer(memberToken))
      .send({ name: 'Forbidden' });
    expect(projectMutation.status).toBe(403);
  });

  it('stops running timers when a task is closed', async () => {
    const createTask = await request(app.getHttpServer())
      .post(`/projects/${platformProjectId}/tasks`)
      .set('Authorization', bearer(memberToken))
      .send({ title: `Close Running ${randomUUID()}` });
    expect(createTask.status).toBe(201);

    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start')
      .set('Authorization', bearer(memberToken))
      .send({ taskId: createTask.body.id });
    expect(started.status).toBe(201);
    expect(started.body.endedAt).toBeNull();

    const closeTask = await request(app.getHttpServer())
      .patch(`/tasks/${createTask.body.id}`)
      .set('Authorization', bearer(memberToken))
      .send({ status: 'closed' });
    expect(closeTask.status).toBe(200);
    expect(closeTask.body.status).toBe('closed');

    const current = await request(app.getHttpServer())
      .get('/time-entries/current')
      .set('Authorization', bearer(memberToken));
    expect(current.status).toBe(200);
    expect(current.body.timeEntry).toBeNull();

    const [entry] = await db
      .select({
        durationSeconds: timeEntries.durationSeconds,
        endedAt: timeEntries.endedAt,
      })
      .from(timeEntries)
      .where(eq(timeEntries.id, started.body.id))
      .limit(1);
    expect(entry?.endedAt).not.toBeNull();
    expect(entry?.durationSeconds).toBeGreaterThan(0);
  });

  it('deletes visible unused tasks', async () => {
    const createTask = await request(app.getHttpServer())
      .post(`/projects/${platformProjectId}/tasks`)
      .set('Authorization', bearer(memberToken))
      .send({ title: `Delete Unused ${randomUUID()}` });
    expect(createTask.status).toBe(201);

    const deleteTask = await request(app.getHttpServer())
      .delete(`/tasks/${createTask.body.id}`)
      .set('Authorization', bearer(memberToken));
    expect(deleteTask.status).toBe(204);

    const readTask = await request(app.getHttpServer())
      .get(`/tasks/${createTask.body.id}`)
      .set('Authorization', bearer(memberToken));
    expect(readTask.status).toBe(404);
  });

  it('hides invisible tasks from delete attempts', async () => {
    const [privateProject] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: `Delete Private ${randomUUID()}`,
        visibility: 'private',
      })
      .returning();
    if (!privateProject) throw new Error('Expected private project');

    const [privateTask] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId: privateProject.id,
        title: `Delete Invisible ${randomUUID()}`,
      })
      .returning();
    if (!privateTask) throw new Error('Expected private task');

    const deleteTask = await request(app.getHttpServer())
      .delete(`/tasks/${privateTask.id}`)
      .set('Authorization', bearer(otherMemberToken));
    expect(deleteTask.status).toBe(404);

    const [stillExists] = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.id, privateTask.id))
      .limit(1);
    expect(stillExists?.id).toBe(privateTask.id);
  });

  it('rejects deleting tasks with completed time entries', async () => {
    const createTask = await request(app.getHttpServer())
      .post(`/projects/${platformProjectId}/tasks`)
      .set('Authorization', bearer(memberToken))
      .send({ title: `Delete Completed ${randomUUID()}` });
    expect(createTask.status).toBe(201);

    const entry = await request(app.getHttpServer())
      .post('/time-entries')
      .set('Authorization', bearer(memberToken))
      .send({
        taskId: createTask.body.id,
        startedAt: '2026-05-04T10:00:00.000Z',
        endedAt: '2026-05-04T10:30:00.000Z',
      });
    expect(entry.status).toBe(201);

    const deleteTask = await request(app.getHttpServer())
      .delete(`/tasks/${createTask.body.id}`)
      .set('Authorization', bearer(memberToken));
    expect(deleteTask.status).toBe(409);

    const readTask = await request(app.getHttpServer())
      .get(`/tasks/${createTask.body.id}`)
      .set('Authorization', bearer(memberToken));
    expect(readTask.status).toBe(200);
  });

  it('rejects deleting tasks with running time entries', async () => {
    const createTask = await request(app.getHttpServer())
      .post(`/projects/${platformProjectId}/tasks`)
      .set('Authorization', bearer(memberToken))
      .send({ title: `Delete Running ${randomUUID()}` });
    expect(createTask.status).toBe(201);

    const [runningEntry] = await db
      .insert(timeEntries)
      .values({
        workspaceId,
        taskId: createTask.body.id,
        userId: adminUserId,
        startedAt: new Date('2026-05-04T11:00:00.000Z'),
      })
      .returning({ id: timeEntries.id });
    if (!runningEntry) throw new Error('Expected running entry');

    const deleteTask = await request(app.getHttpServer())
      .delete(`/tasks/${createTask.body.id}`)
      .set('Authorization', bearer(memberToken));
    expect(deleteTask.status).toBe(409);

    const [stillRunning] = await db
      .select({ id: timeEntries.id, endedAt: timeEntries.endedAt })
      .from(timeEntries)
      .where(eq(timeEntries.id, runningEntry.id))
      .limit(1);
    expect(stillRunning?.id).toBe(runningEntry.id);
    expect(stillRunning?.endedAt).toBeNull();

    await db.delete(timeEntries).where(eq(timeEntries.id, runningEntry.id));
  });

  it('removes task external refs when deleting unused linked tasks', async () => {
    const createTask = await request(app.getHttpServer())
      .post(`/projects/${platformProjectId}/tasks`)
      .set('Authorization', bearer(memberToken))
      .send({ title: `Delete Linked ${randomUUID()}` });
    expect(createTask.status).toBe(201);

    const [ref] = await db
      .insert(taskExternalRefs)
      .values({
        workspaceId,
        projectId: platformProjectId,
        taskId: createTask.body.id,
        provider: 'github',
        externalType: 'issue',
        externalKey: `gitiempo/delete-${randomUUID()}`,
      })
      .returning({ id: taskExternalRefs.id });
    if (!ref) throw new Error('Expected task external ref');

    const deleteTask = await request(app.getHttpServer())
      .delete(`/tasks/${createTask.body.id}`)
      .set('Authorization', bearer(memberToken));
    expect(deleteTask.status).toBe(204);

    const [remainingRef] = await db
      .select({ id: taskExternalRefs.id })
      .from(taskExternalRefs)
      .where(eq(taskExternalRefs.id, ref.id))
      .limit(1);
    expect(remainingRef).toBeUndefined();
  });

  it('prevents task updates in inactive projects', async () => {
    const [inactiveProject] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: `Inactive Task Parent ${randomUUID()}`,
        isActive: false,
      })
      .returning();
    if (!inactiveProject) throw new Error('Expected inactive project');

    const [task] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId: inactiveProject.id,
        title: `Inactive Project Task ${randomUUID()}`,
      })
      .returning();
    if (!task) throw new Error('Expected task');

    const updateTask = await request(app.getHttpServer())
      .patch(`/tasks/${task.id}`)
      .set('Authorization', bearer(adminToken))
      .send({ title: 'Should Not Update' });
    expect(updateTask.status).toBe(422);
  });

  it('lists GitHub repository issues for a visible mapped project without mutating local data', async () => {
    const { projectId, repoKey } = await createGitHubBackedProject({
      namePrefix: 'GitHub Detail',
    });
    const [owner, repo] = repoKey.split('/');
    const listRepositoryIssues = vi
      .spyOn(github, 'listRepositoryIssues')
      .mockResolvedValue({
        items: [
          {
            id: 'issue-184',
            nodeId: 'node-184',
            number: 184,
            repository: {
              fullName: repoKey,
              name: repo,
              owner,
            },
            state: 'open',
            title: 'Timer bug',
            updatedAt: '2026-06-25T09:23:27.000Z',
            url: `https://github.com/${repoKey}/issues/184`,
          },
        ],
        pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
      });
    const [tasksBefore, entriesBefore] = await Promise.all([
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(tasks)
        .where(eq(tasks.projectId, projectId))
        .then((rows) => rows[0]?.count ?? 0),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(timeEntries)
        .then((rows) => rows[0]?.count ?? 0),
    ]);

    const response = await request(app.getHttpServer())
      .get(`/projects/${projectId}/github/issues`)
      .set('Authorization', bearer(adminToken))
      .query({ limit: 30, q: 'timer', state: 'open' });

    expect(response.status).toBe(200);
    expect(response.body.items).toHaveLength(1);
    expect(response.body.items[0]).toMatchObject({
      number: 184,
      repository: { fullName: repoKey },
      title: 'Timer bug',
    });
    expect(listRepositoryIssues).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId }),
      owner,
      repo,
      { limit: 30, q: 'timer', state: 'open' },
    );

    const [tasksAfter, entriesAfter] = await Promise.all([
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(tasks)
        .where(eq(tasks.projectId, projectId))
        .then((rows) => rows[0]?.count ?? 0),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(timeEntries)
        .then((rows) => rows[0]?.count ?? 0),
    ]);
    expect(tasksAfter).toBe(tasksBefore);
    expect(entriesAfter).toBe(entriesBefore);
  });

  it('rejects project-scoped GitHub issue browsing when the project has no GitHub mapping', async () => {
    const project = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({ name: `GitHub Detail ${randomUUID()}` });
    expect(project.status).toBe(201);

    const listRepositoryIssues = vi.spyOn(github, 'listRepositoryIssues');
    const response = await request(app.getHttpServer())
      .get(`/projects/${project.body.id}/github/issues`)
      .set('Authorization', bearer(adminToken));

    expect(response.status).toBe(404);
    expect(listRepositoryIssues).not.toHaveBeenCalled();
  });

  it('materializes and reuses a GitHub issue task through the project-scoped contract', async () => {
    const { projectId, repoKey } = await createGitHubBackedProject({
      defaultBillableForTasks: false,
      namePrefix: 'GitHub Detail',
    });
    const [owner, repo] = repoKey.split('/');
    const getRepositoryIssue = vi
      .spyOn(github, 'getRepositoryIssue')
      .mockResolvedValue({
        id: 'issue-184',
        nodeId: 'node-184',
        repository: {
          fullName: repoKey,
          name: repo,
          owner,
        },
        number: 184,
        state: 'open',
        title: 'Improve reports filters',
        updatedAt: '2026-06-25T09:23:27.000Z',
        url: `https://github.com/${repoKey}/issues/184`,
      });

    const first = await request(app.getHttpServer())
      .post('/tasks/from-github')
      .set('Authorization', bearer(adminToken))
      .send({ projectId, issueNumber: 184 });

    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      defaultBillableForTimeEntries: false,
      githubIssue: {
        githubRepo: repoKey,
        issueNumber: 184,
      },
      projectId,
      status: 'open',
      title: 'Improve reports filters',
    });
    expect(getRepositoryIssue).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId }),
      owner,
      repo,
      184,
    );

    const second = await request(app.getHttpServer())
      .post('/tasks/from-github')
      .set('Authorization', bearer(adminToken))
      .send({ projectId, issueNumber: 184 });

    expect(second.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);

    const persistedTasks = await db
      .select({
        defaultBillableForTimeEntries: tasks.defaultBillableForTimeEntries,
        id: tasks.id,
      })
      .from(tasks)
      .where(eq(tasks.projectId, projectId));
    expect(persistedTasks).toEqual([
      {
        defaultBillableForTimeEntries: false,
        id: first.body.id,
      },
    ]);

    const persistedRefs = await db
      .select({
        externalKey: taskExternalRefs.externalKey,
        taskId: taskExternalRefs.taskId,
      })
      .from(taskExternalRefs)
      .where(eq(taskExternalRefs.taskId, first.body.id));
    expect(persistedRefs).toEqual([
      {
        externalKey: `${repoKey}#184`,
        taskId: first.body.id,
      },
    ]);
  });

  it('rejects client-owned GitHub repository fields in the materialization request body', async () => {
    const { projectId } = await createGitHubBackedProject({
      namePrefix: 'GitHub Detail',
    });
    const getRepositoryIssue = vi.spyOn(github, 'getRepositoryIssue');

    const response = await request(app.getHttpServer())
      .post('/tasks/from-github')
      .set('Authorization', bearer(adminToken))
      .send({
        projectId,
        issueNumber: 184,
        githubRepo: 'octo-org/repo-name',
        issueTitle: 'Client title',
      });

    expect(response.status).toBe(400);
    expect(getRepositoryIssue).not.toHaveBeenCalled();
  });

  it('rejects closed GitHub issues before writing local task rows', async () => {
    const { projectId, repoKey } = await createGitHubBackedProject({
      namePrefix: 'GitHub Detail',
    });
    const [owner, repo] = repoKey.split('/');
    vi.spyOn(github, 'getRepositoryIssue').mockResolvedValue({
      id: 'issue-184',
      nodeId: 'node-184',
      repository: {
        fullName: repoKey,
        name: repo,
        owner,
      },
      number: 184,
      state: 'closed',
      title: 'Closed provider issue',
      updatedAt: '2026-06-25T09:23:27.000Z',
      url: `https://github.com/${repoKey}/issues/184`,
    });

    const response = await request(app.getHttpServer())
      .post('/tasks/from-github')
      .set('Authorization', bearer(adminToken))
      .send({ projectId, issueNumber: 184 });

    expect(response.status).toBe(422);

    const persistedTasks = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.projectId, projectId));
    expect(persistedTasks).toEqual([]);
  });

  it('lists only active tasks for visible active projects', async () => {
    const [activeTask] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId: platformProjectId,
        title: `Visible Active ${randomUUID()}`,
        status: 'open',
        isActive: true,
      })
      .returning();
    const [inactiveTask] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId: platformProjectId,
        title: `Visible Inactive ${randomUUID()}`,
        status: 'closed',
        isActive: false,
      })
      .returning();
    if (!activeTask || !inactiveTask) throw new Error('Expected task fixtures');

    const listTasks = await request(app.getHttpServer())
      .get(`/projects/${platformProjectId}/tasks`)
      .set('Authorization', bearer(memberToken));

    expect(listTasks.status).toBe(200);
    expect(listTasks.body.map((task: { id: string }) => task.id)).toContain(
      activeTask.id,
    );
    expect(listTasks.body.map((task: { id: string }) => task.id)).not.toContain(
      inactiveTask.id,
    );
  });

  it('lists only active tasks for admins on visible active projects', async () => {
    const [activeTask] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId: platformProjectId,
        title: `Admin Visible Active ${randomUUID()}`,
        status: 'open',
        isActive: true,
      })
      .returning();
    const [inactiveTask] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId: platformProjectId,
        title: `Admin Visible Inactive ${randomUUID()}`,
        status: 'closed',
        isActive: false,
      })
      .returning();
    if (!activeTask || !inactiveTask) throw new Error('Expected task fixtures');

    const listTasks = await request(app.getHttpServer())
      .get(`/projects/${platformProjectId}/tasks`)
      .set('Authorization', bearer(adminToken));

    expect(listTasks.status).toBe(200);
    expect(listTasks.body.map((task: { id: string }) => task.id)).toContain(
      activeTask.id,
    );
    expect(listTasks.body.map((task: { id: string }) => task.id)).not.toContain(
      inactiveTask.id,
    );
  });

  it('returns not found for non-admin task lists on inactive projects', async () => {
    const [inactiveProject] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: `Inactive Public ${randomUUID()}`,
        visibility: 'public',
        isActive: false,
      })
      .returning();
    if (!inactiveProject) throw new Error('Expected inactive project');

    const [inactiveTask] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId: inactiveProject.id,
        title: `Inactive Public Task ${randomUUID()}`,
      })
      .returning();
    if (!inactiveTask) throw new Error('Expected inactive project task');

    const listTasks = await request(app.getHttpServer())
      .get(`/projects/${inactiveProject.id}/tasks`)
      .set('Authorization', bearer(otherMemberToken));

    expect(listTasks.status).toBe(404);
  });

  it('returns not found for admin task lists on inactive projects', async () => {
    const [inactiveProject] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: `Inactive Admin ${randomUUID()}`,
        visibility: 'public',
        isActive: false,
      })
      .returning();
    if (!inactiveProject) throw new Error('Expected inactive project');

    const [inactiveTask] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId: inactiveProject.id,
        title: `Inactive Admin Task ${randomUUID()}`,
      })
      .returning();
    if (!inactiveTask) throw new Error('Expected inactive project task');

    const listTasks = await request(app.getHttpServer())
      .get(`/projects/${inactiveProject.id}/tasks`)
      .set('Authorization', bearer(adminToken));

    expect(listTasks.status).toBe(404);
  });

  it('hides project tasks from unassigned members', async () => {
    const [platformTask] = await db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.workspaceId, workspaceId),
          eq(tasks.projectId, platformProjectId),
        ),
      )
      .limit(1);
    if (!platformTask) throw new Error('Expected seeded platform task');

    const listTasks = await request(app.getHttpServer())
      .get(`/projects/${platformProjectId}/tasks`)
      .set('Authorization', bearer(otherMemberToken));
    expect(listTasks.status).toBe(404);

    const readProject = await request(app.getHttpServer())
      .get(`/projects/${platformProjectId}`)
      .set('Authorization', bearer(otherMemberToken));
    expect(readProject.status).toBe(404);
    expect(readProject.body.providerSummary).toBeUndefined();
    expect(readProject.body.trackedSummary).toBeUndefined();

    const readTask = await request(app.getHttpServer())
      .get(`/tasks/${platformTask.id}`)
      .set('Authorization', bearer(otherMemberToken));
    expect(readTask.status).toBe(404);
  });

  it('allows unassigned members to work in active public projects', async () => {
    const publicProject = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(adminToken))
      .send({ name: `Public Access ${randomUUID()}`, visibility: 'public' });
    expect(publicProject.status).toBe(201);
    expect(publicProject.body.visibility).toBe('public');

    const memberList = await request(app.getHttpServer())
      .get('/projects')
      .set('Authorization', bearer(otherMemberToken));
    expect(memberList.status).toBe(200);
    expect(
      memberList.body.map((project: { id: string }) => project.id),
    ).toContain(publicProject.body.id);

    const readProject = await request(app.getHttpServer())
      .get(`/projects/${publicProject.body.id}`)
      .set('Authorization', bearer(otherMemberToken));
    expect(readProject.status).toBe(200);

    const memberProjectMutation = await request(app.getHttpServer())
      .patch(`/projects/${publicProject.body.id}`)
      .set('Authorization', bearer(otherMemberToken))
      .send({ name: 'Still Forbidden' });
    expect(memberProjectMutation.status).toBe(403);

    const createdTask = await request(app.getHttpServer())
      .post(`/projects/${publicProject.body.id}/tasks`)
      .set('Authorization', bearer(otherMemberToken))
      .send({ title: `Public Task ${randomUUID()}` });
    expect(createdTask.status).toBe(201);

    const listedTasks = await request(app.getHttpServer())
      .get(`/projects/${publicProject.body.id}/tasks`)
      .set('Authorization', bearer(otherMemberToken));
    expect(listedTasks.status).toBe(200);
    expect(listedTasks.body.map((task: { id: string }) => task.id)).toContain(
      createdTask.body.id,
    );

    const readTask = await request(app.getHttpServer())
      .get(`/tasks/${createdTask.body.id}`)
      .set('Authorization', bearer(otherMemberToken));
    expect(readTask.status).toBe(200);
    expect(readTask.body.id).toBe(createdTask.body.id);

    const updatedTask = await request(app.getHttpServer())
      .patch(`/tasks/${createdTask.body.id}`)
      .set('Authorization', bearer(otherMemberToken))
      .send({ title: 'Public Task Updated' });
    expect(updatedTask.status).toBe(200);

    const manualEntry = await request(app.getHttpServer())
      .post('/time-entries')
      .set('Authorization', bearer(otherMemberToken))
      .send({
        taskId: createdTask.body.id,
        startedAt: '2026-05-01T10:00:00.000Z',
        endedAt: '2026-05-01T10:30:00.000Z',
      });
    expect(manualEntry.status).toBe(201);

    const projectEntries = await request(app.getHttpServer())
      .get(`/projects/${publicProject.body.id}/time-entries`)
      .set('Authorization', bearer(otherMemberToken));
    expect(projectEntries.status).toBe(200);
    expect(
      projectEntries.body.items.map((item: { id: string }) => item.id),
    ).toContain(manualEntry.body.id);

    const timer = await request(app.getHttpServer())
      .post('/time-entries/timer/start')
      .set('Authorization', bearer(otherMemberToken))
      .send({ taskId: createdTask.body.id });
    expect(timer.status).toBe(201);

    const projectWithHours = await request(app.getHttpServer())
      .get(`/projects/${publicProject.body.id}`)
      .set('Authorization', bearer(otherMemberToken));
    expect(projectWithHours.status).toBe(200);
    expect(projectWithHours.body.totalSeconds).toBe(1800);

    const stopped = await request(app.getHttpServer())
      .post('/time-entries/timer/stop')
      .set('Authorization', bearer(otherMemberToken));
    expect(stopped.status).toBe(200);
  });

  it('returns scoped management summaries with distinct public assignments', async () => {
    const publicAssigned = await request(app.getHttpServer())
      .post('/projects')
      .set('Authorization', bearer(pmToken))
      .send({ name: `PM Public ${randomUUID()}`, visibility: 'public' });
    expect(publicAssigned.status).toBe(201);

    const adminSummary = await request(app.getHttpServer())
      .get('/projects/management-summary')
      .set('Authorization', bearer(adminToken));
    expect(adminSummary.status).toBe(200);

    const activeProjects = await db
      .select({ id: projects.id, visibility: projects.visibility })
      .from(projects)
      .where(
        and(eq(projects.workspaceId, workspaceId), eq(projects.isActive, true)),
      );
    expect(adminSummary.body).toEqual({
      activeProjects: activeProjects.length,
      privateProjects: activeProjects.filter(
        (project) => project.visibility === 'private',
      ).length,
      publicProjects: activeProjects.filter(
        (project) => project.visibility === 'public',
      ).length,
    });

    const pmSummary = await request(app.getHttpServer())
      .get('/projects/management-summary')
      .set('Authorization', bearer(pmToken));
    expect(pmSummary.status).toBe(200);

    const assignments = await db
      .select({ projectId: projectAssignments.projectId })
      .from(projectAssignments)
      .where(eq(projectAssignments.userId, aliceUserId));
    const assignedIds = new Set(assignments.map((row) => row.projectId));
    const pmVisibleProjects = activeProjects.filter(
      (project) =>
        project.visibility === 'public' || assignedIds.has(project.id),
    );

    expect(pmSummary.body).toEqual({
      activeProjects: pmVisibleProjects.length,
      privateProjects: pmVisibleProjects.filter(
        (project) => project.visibility === 'private',
      ).length,
      publicProjects: pmVisibleProjects.filter(
        (project) => project.visibility === 'public',
      ).length,
    });
    expect(
      pmVisibleProjects.filter(
        (project) => project.id === publicAssigned.body.id,
      ),
    ).toHaveLength(1);
  });

  describe('members field', () => {
    let platformMemberCount: number;
    let clientMemberCount: number;
    let archivedMemberCount: number;

    beforeAll(async () => {
      // Query actual assignment counts from DB so tests are resilient to
      // other tests adding/removing assignments in the same suite run.
      const countRows = await db
        .select({
          projectId: projectAssignments.projectId,
        })
        .from(projectAssignments)
        .where(and(eq(projectAssignments.workspaceId, workspaceId)));
      platformMemberCount = countRows.filter(
        (r) => r.projectId === platformProjectId,
      ).length;
      clientMemberCount = countRows.filter(
        (r) => r.projectId === clientProjectId,
      ).length;
      archivedMemberCount = countRows.filter(
        (r) => r.projectId === archivedProjectId,
      ).length;
    });

    it('list projects returns correct members array for each project', async () => {
      const res = await request(app.getHttpServer())
        .get('/projects')
        .set('Authorization', bearer(adminToken));
      expect(res.status).toBe(200);

      const platform = res.body.find(
        (p: { id: string }) => p.id === platformProjectId,
      );
      const client = res.body.find(
        (p: { id: string }) => p.id === clientProjectId,
      );
      const archived = res.body.find(
        (p: { id: string }) => p.id === archivedProjectId,
      );

      expect(platform).toBeDefined();
      expect(Array.isArray(platform.members)).toBe(true);
      expect(platform.members).toHaveLength(platformMemberCount);

      expect(client).toBeDefined();
      expect(client.members).toHaveLength(clientMemberCount);

      expect(archived).toBeDefined();
      expect(archived.members).toHaveLength(archivedMemberCount);
    });

    it('single-project GET returns correct members array', async () => {
      const platformRes = await request(app.getHttpServer())
        .get(`/projects/${platformProjectId}`)
        .set('Authorization', bearer(adminToken));
      expect(platformRes.status).toBe(200);
      expect(platformRes.body.members).toHaveLength(platformMemberCount);

      const clientRes = await request(app.getHttpServer())
        .get(`/projects/${clientProjectId}`)
        .set('Authorization', bearer(adminToken));
      expect(clientRes.status).toBe(200);
      expect(clientRes.body.members).toHaveLength(clientMemberCount);

      const archivedRes = await request(app.getHttpServer())
        .get(`/projects/${archivedProjectId}`)
        .set('Authorization', bearer(adminToken));
      expect(archivedRes.status).toBe(200);
      expect(archivedRes.body.members).toHaveLength(archivedMemberCount);
    });

    it('members array contains correct member fields', async () => {
      const res = await request(app.getHttpServer())
        .get(`/projects/${platformProjectId}`)
        .set('Authorization', bearer(adminToken));
      expect(res.status).toBe(200);
      const members: unknown[] = res.body.members;
      if (members.length > 0) {
        const member = members[0] as Record<string, unknown>;
        expect(typeof member['userId']).toBe('string');
        expect(typeof member['role']).toBe('string');
        expect('displayName' in member).toBe(true);
        expect('email' in member).toBe(true);
        expect('avatarUrl' in member).toBe(true);
      }
    });

    it('project with no assignments returns empty members array', async () => {
      // Create a fresh project as admin (no auto-assignment)
      const createRes = await request(app.getHttpServer())
        .post('/projects')
        .set('Authorization', bearer(adminToken))
        .send({ name: `No Members ${randomUUID()}` });
      expect(createRes.status).toBe(201);

      const getRes = await request(app.getHttpServer())
        .get(`/projects/${createRes.body.id}`)
        .set('Authorization', bearer(adminToken));
      expect(getRes.status).toBe(200);
      expect(getRes.body.members).toEqual([]);
    });

    it('members array is consistent between list and single-project endpoints', async () => {
      const listRes = await request(app.getHttpServer())
        .get('/projects')
        .set('Authorization', bearer(adminToken));
      expect(listRes.status).toBe(200);

      const platformFromList = listRes.body.find(
        (p: { id: string }) => p.id === platformProjectId,
      );

      const getRes = await request(app.getHttpServer())
        .get(`/projects/${platformProjectId}`)
        .set('Authorization', bearer(adminToken));
      expect(getRes.status).toBe(200);

      expect(platformFromList.members).toHaveLength(getRes.body.members.length);
    });
  });
});
