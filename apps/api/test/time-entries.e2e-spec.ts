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
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { GithubInstallationsService } from '../src/github/services/github-installations.service';
import { DRIZZLE } from '../src/db/db.constants';
import type { DrizzleDB } from '../src/db/db.types';
import {
  projectAssignments,
  githubConnections,
  projectExternalRefs,
  projects,
  taskExternalRefs,
  tasks,
  timeEntries,
  users,
  workspaceGitHubOrganizations,
  workspaceOrganizations,
  workspaces,
} from '../src/db/schema';
import { bearer, login } from './helpers/auth';
import { getSeededAdminWorkspace } from './helpers/seeded-workspace';
import { seedAllowedGitHubOrganization } from './helpers/allowed-github-organization';

const githubInstallations = {
  assertCurrent: vi.fn().mockResolvedValue(undefined),
  prepareIssue: vi.fn(
    async (
      _user: unknown,
      owner: string,
      repo: string,
      issueNumber: number,
    ) => ({
      associationId: 'e2e-installation',
      authorizationVersion: 1,
      issue: {
        id: `issue-${owner}-${repo}-${issueNumber}`,
        number: issueNumber,
        title: `GitHub issue ${issueNumber} in ${owner}/${repo}`,
      },
      organizationLogin: owner,
      repository: {
        fullName: `${owner}/${repo}`,
        id: `repo-${owner}-${repo}`,
        name: repo,
        owner,
      },
    }),
  ),
  verifyBoard: vi.fn().mockResolvedValue(true),
};

describe('Time entries (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDB;
  let adminToken: string;
  let memberToken: string;
  let pmToken: string;
  let otherMemberToken: string;
  let workspaceId: string;
  let platformProjectId: string;
  let platformTaskId: string;
  let memberUserId: string;
  let otherMemberUserId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(GithubInstallationsService)
      .useValue(githubInstallations)
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    db = app.get<DrizzleDB>(DRIZZLE);
    await cleanupGitHubFixtures();

    const { workspace } = await getSeededAdminWorkspace(db);
    workspaceId = workspace.id;

    const [platformProject] = await db
      .select()
      .from(projects)
      .where(eq(projects.name, 'Internal Platform'))
      .limit(1);
    if (!platformProject) throw new Error('Expected seeded platform project');
    platformProjectId = platformProject.id;

    const [platformTask] = await db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.workspaceId, workspaceId),
          eq(tasks.projectId, platformProjectId),
          eq(tasks.title, 'Set up API project foundation'),
        ),
      )
      .limit(1);
    if (!platformTask) throw new Error('Expected seeded platform task');
    platformTaskId = platformTask.id;

    const [member] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.firebaseUid, 'seed-user-2'))
      .limit(1);
    const [otherMember] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.firebaseUid, 'seed-user-3'))
      .limit(1);
    if (!member || !otherMember) throw new Error('Expected seeded members');
    memberUserId = member.id;
    otherMemberUserId = otherMember.id;

    adminToken = (await login(app)).accessToken;
    pmToken = (await login(app, 'test:seed-user-1:alice@gitiempo.dev:Alice'))
      .accessToken;
    memberToken = (await login(app, 'test:seed-user-2:bob@gitiempo.dev:Bob'))
      .accessToken;
    otherMemberToken = (
      await login(app, 'test:seed-user-3:carol@gitiempo.dev:Carol')
    ).accessToken;
  });

  afterEach(async () => {
    await db
      .delete(githubConnections)
      .where(eq(githubConnections.userId, memberUserId));
    await db
      .delete(timeEntries)
      .where(eq(timeEntries.workspaceId, workspaceId));
    await cleanupGitHubFixtures();
    githubInstallations.assertCurrent.mockReset();
    githubInstallations.assertCurrent.mockResolvedValue(undefined);
    githubInstallations.prepareIssue.mockReset();
    githubInstallations.prepareIssue.mockImplementation(
      async (_user, owner, repo, issueNumber) => ({
        associationId: 'e2e-installation',
        authorizationVersion: 1,
        issue: {
          id: `issue-${owner}-${repo}-${issueNumber}`,
          number: issueNumber,
          title: `GitHub issue ${issueNumber} in ${owner}/${repo}`,
        },
        organizationLogin: owner,
        repository: {
          fullName: `${owner}/${repo}`,
          id: `repo-${owner}-${repo}`,
          name: repo,
          owner,
        },
      }),
    );
    githubInstallations.verifyBoard.mockReset();
    githubInstallations.verifyBoard.mockResolvedValue(true);
  });

  async function cleanupGitHubFixtures(): Promise<void> {
    await db
      .delete(taskExternalRefs)
      .where(like(taskExternalRefs.externalKey, 'gitiempo-test/%'));
    await db
      .delete(projectExternalRefs)
      .where(like(projectExternalRefs.externalKey, 'gitiempo-test/%'));
    // Delete fixture tasks by project, not title: a GitHub task keeps its
    // issue title, so a title filter misses it and blocks the project delete.
    const fixtureProjects = await db
      .select({ id: projects.id })
      .from(projects)
      .where(
        or(
          like(projects.name, 'gitiempo-test/%'),
          like(projects.name, 'Search task search %'),
          like(projects.name, 'Other %'),
        ),
      );
    const fixtureProjectIds = fixtureProjects.map((row) => row.id);
    if (fixtureProjectIds.length > 0) {
      const fixtureTasks = await db
        .select({ id: tasks.id })
        .from(tasks)
        .where(inArray(tasks.projectId, fixtureProjectIds));
      const fixtureTaskIds = fixtureTasks.map((row) => row.id);
      if (fixtureTaskIds.length > 0) {
        await db
          .delete(timeEntries)
          .where(inArray(timeEntries.taskId, fixtureTaskIds));
        await db
          .delete(taskExternalRefs)
          .where(inArray(taskExternalRefs.taskId, fixtureTaskIds));
        await db.delete(tasks).where(inArray(tasks.id, fixtureTaskIds));
      }
      await db.delete(projects).where(inArray(projects.id, fixtureProjectIds));
    }
    await db.delete(workspaces).where(like(workspaces.name, 'Foreign %'));
  }

  afterAll(async () => {
    await app.close();
  });

  it('starts saved public GitHub tasks after disconnect without changing history', async () => {
    const { taskId } = await createSavedGitHubTask('public', false);
    const historyId = await createStoredEntry(
      memberUserId,
      taskId,
      '2026-05-01T10:00:00.000Z',
      '2026-05-01T10:30:00.000Z',
    );
    await db.insert(githubConnections).values({
      userId: memberUserId,
      githubUserId: 'saved-timer-test',
      login: 'saved-timer-test',
      accessTokenEncrypted: 'fixture-access',
      refreshTokenEncrypted: 'fixture-refresh',
    });
    const disconnected = await request(app.getHttpServer())
      .delete('/github/connection')
      .set('Authorization', bearer(memberToken));
    expect(disconnected.status).toBe(200);
    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start')
      .set('Authorization', bearer(memberToken))
      .send({ taskId });
    expect(started.status).toBe(201);
    expect(started.body).toMatchObject({ taskId, source: 'web' });
    const entries = await db
      .select({ id: timeEntries.id })
      .from(timeEntries)
      .where(eq(timeEntries.taskId, taskId));
    expect(entries.map((entry) => entry.id).sort()).toEqual(
      [historyId, started.body.id].sort(),
    );
    const current = await request(app.getHttpServer())
      .get('/time-entries/current')
      .set('Authorization', bearer(memberToken));
    expect(current.body.timeEntry?.id).toBe(started.body.id);
    expect(githubInstallations.prepareIssue).not.toHaveBeenCalled();
    const [connection] = await db
      .select()
      .from(githubConnections)
      .where(eq(githubConnections.userId, memberUserId));
    expect(connection).toBeUndefined();
    expect(disconnected.body.disconnected).toBe(true);
    expect(
      await db
        .select({ id: taskExternalRefs.id })
        .from(taskExternalRefs)
        .where(eq(taskExternalRefs.taskId, taskId)),
    ).toHaveLength(1);
  });

  it.each(
    (['public', 'private'] as const).flatMap((visibility) =>
      (['connected', 'disconnected', 'absent', 'expired'] as const).map(
        (connectionState) => ({ visibility, connectionState }),
      ),
    ),
  )(
    'starts assigned saved $visibility GitHub work with a $connectionState connection and preserves stopping after access loss',
    async ({ visibility, connectionState }) => {
      if (connectionState !== 'absent') {
        await db.insert(githubConnections).values({
          userId: memberUserId,
          githubUserId: 'saved-timer-test',
          login: 'saved-timer-test',
          connected: connectionState !== 'disconnected',
          accessTokenEncrypted:
            connectionState === 'disconnected' ? null : 'fixture-access',
          refreshTokenEncrypted:
            connectionState === 'disconnected' ? null : 'fixture-refresh',
          tokenExpiresAt:
            connectionState === 'expired'
              ? new Date('2000-01-01')
              : new Date('2099-01-01'),
        });
      }
      const { projectId, taskId } = await createSavedGitHubTask(
        visibility,
        true,
      );
      const started = await request(app.getHttpServer())
        .post('/time-entries/timer/start')
        .set('Authorization', bearer(memberToken))
        .send({ taskId, description: 'Saved issue work' });
      expect(started.status).toBe(201);
      expect(started.body).toMatchObject({
        taskId,
        projectId,
        source: 'web',
        description: 'Saved issue work',
        isBillable: false,
      });
      const conflicting = await request(app.getHttpServer())
        .post('/time-entries/timer/start')
        .set('Authorization', bearer(memberToken))
        .send({ taskId });
      expect(conflicting.status).toBe(409);
      const disconnected = await request(app.getHttpServer())
        .delete('/github/connection')
        .set('Authorization', bearer(memberToken));
      expect(disconnected.status).toBe(200);
      await db
        .delete(projectAssignments)
        .where(
          and(
            eq(projectAssignments.projectId, projectId),
            eq(projectAssignments.userId, memberUserId),
          ),
        );
      const stopped = await request(app.getHttpServer())
        .post('/time-entries/timer/stop')
        .set('Authorization', bearer(memberToken))
        .send({ expectedTimerId: started.body.id });
      expect(stopped.status).toBe(200);
      expect(stopped.body).toMatchObject({
        id: started.body.id,
        taskId,
        description: 'Saved issue work',
        isBillable: false,
      });
      expect(stopped.body.endedAt).toBeTruthy();
      expect(stopped.body.durationSeconds).toBeGreaterThanOrEqual(0);
      const restarted = await request(app.getHttpServer())
        .post('/time-entries/timer/start')
        .set('Authorization', bearer(memberToken))
        .send({ taskId });
      expect(restarted.status).toBe(visibility === 'private' ? 404 : 201);
      const entries = await db
        .select({ id: timeEntries.id })
        .from(timeEntries)
        .where(eq(timeEntries.taskId, taskId));
      const expectedIds = [started.body.id];
      if (visibility === 'public') expectedIds.push(restarted.body.id);
      expect(entries.map((entry) => entry.id).sort()).toEqual(
        expectedIds.sort(),
      );
    },
  );

  it.each(['admin', 'pm'] as const)(
    'preserves %s public-project access without assignment',
    async (role) => {
      const { taskId } = await createSavedGitHubTask('public', false);
      const started = await request(app.getHttpServer())
        .post('/time-entries/timer/start')
        .set('Authorization', bearer(role === 'admin' ? adminToken : pmToken))
        .send({ taskId });
      expect(started.status).toBe(201);
    },
  );

  it('allows an unassigned member to start both linked and manual tasks in the same public project', async () => {
    const { projectId, taskId } = await createSavedGitHubTask('public', false);
    await db.insert(githubConnections).values({
      userId: memberUserId,
      githubUserId: 'saved-timer-test',
      login: 'saved-timer-test',
      accessTokenEncrypted: 'fixture-access',
      refreshTokenEncrypted: 'fixture-refresh',
    });
    const linked = await request(app.getHttpServer())
      .post('/time-entries/timer/start')
      .set('Authorization', bearer(memberToken))
      .send({ taskId });
    expect(linked.status).toBe(201);
    expect(linked.body.taskId).toBe(taskId);

    const stopped = await request(app.getHttpServer())
      .post('/time-entries/timer/stop')
      .set('Authorization', bearer(memberToken))
      .send({ expectedTimerId: linked.body.id });
    expect(stopped.status).toBe(200);
    const manualTaskId = await createTask(
      projectId,
      'Manual task in GitHub project',
    );
    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start')
      .set('Authorization', bearer(memberToken))
      .send({ taskId: manualTaskId });
    expect(started.status).toBe(201);
    expect(started.body.taskId).toBe(manualTaskId);
  });

  async function createSavedGitHubTask(
    visibility: 'public' | 'private',
    assigned: boolean,
  ) {
    const name = `gitiempo-test/saved-${randomUUID()}`;
    const [project] = await db
      .insert(projects)
      .values({ workspaceId, name, visibility })
      .returning();
    if (!project) throw new Error('Expected saved GitHub fixture project');
    const taskId = await createTask(project.id, 'Saved GitHub issue', false);
    // A board mapping alone is enough: linkage belongs to the task, not a repository parent.
    await db.insert(projectExternalRefs).values({
      workspaceId,
      projectId: project.id,
      provider: 'github',
      externalType: 'project',
      externalKey: name,
      externalUrl: `https://github.com/orgs/gitiempo-test/projects/1`,
    });
    await db.insert(taskExternalRefs).values({
      workspaceId,
      projectId: project.id,
      taskId,
      provider: 'github',
      externalType: 'issue',
      externalKey: `${name}#1`,
      externalUrl: `https://github.com/${name}/issues/1`,
    });
    if (assigned)
      await db.insert(projectAssignments).values({
        workspaceId,
        projectId: project.id,
        userId: memberUserId,
        assignedBy: memberUserId,
      });
    return { projectId: project.id, taskId };
  }

  it('creates manual entries and lists own entries with filters', async () => {
    const first = await createManualEntry(memberToken, {
      startedAt: '2026-05-01T10:00:00.000Z',
      endedAt: '2026-05-01T10:30:00.000Z',
      description: 'Focused work',
      isBillable: false,
    });
    await createManualEntry(memberToken, {
      startedAt: '2026-05-02T10:00:00.000Z',
      endedAt: '2026-05-02T10:30:00.000Z',
    });

    expect(first.status).toBe(201);
    expect(first.body.source).toBe('manual');
    expect(first.body.durationSeconds).toBe(1800);
    expect(first.body.isBillable).toBe(false);

    const list = await request(app.getHttpServer())
      .get('/time-entries')
      .query({
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-02T00:00:00.000Z',
        projectId: platformProjectId,
        taskId: platformTaskId,
        page: 1,
        limit: 10,
      })
      .set('Authorization', bearer(memberToken));

    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].id).toBe(first.body.id);
    expect(list.body.meta.total).toBe(1);
  });

  it('inherits task billable defaults for manual and timer entries', async () => {
    const suffix = randomUUID().slice(0, 8);
    const taskId = await createTask(
      platformProjectId,
      `Search task search Billable Defaults ${suffix}`,
      false,
    );

    const inheritedManual = await request(app.getHttpServer())
      .post('/time-entries')
      .set('Authorization', bearer(memberToken))
      .send({
        taskId,
        startedAt: '2026-05-01T10:00:00.000Z',
        endedAt: '2026-05-01T10:30:00.000Z',
      });
    expect(inheritedManual.status).toBe(201);
    expect(inheritedManual.body.isBillable).toBe(false);

    const overrideManual = await request(app.getHttpServer())
      .post('/time-entries')
      .set('Authorization', bearer(memberToken))
      .send({
        taskId,
        startedAt: '2026-05-01T11:00:00.000Z',
        endedAt: '2026-05-01T11:30:00.000Z',
        isBillable: true,
      });
    expect(overrideManual.status).toBe(201);
    expect(overrideManual.body.isBillable).toBe(true);

    const startedTimer = await request(app.getHttpServer())
      .post('/time-entries/timer/start')
      .set('Authorization', bearer(memberToken))
      .send({ taskId });
    expect(startedTimer.status).toBe(201);
    expect(startedTimer.body.isBillable).toBe(false);

    const stoppedTimer = await request(app.getHttpServer())
      .post('/time-entries/timer/stop')
      .set('Authorization', bearer(memberToken));
    expect(stoppedTimer.status).toBe(200);
  });

  it('searches own entries by task title with filters and pagination', async () => {
    const suffix = randomUUID().slice(0, 8);
    const [otherProject] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: `Search task search project ${suffix}`,
        visibility: 'public',
      })
      .returning({ id: projects.id });
    if (!otherProject) throw new Error('Expected search project');

    const deployTaskId = await createTask(
      platformProjectId,
      `Search task search Deploy Pipeline ${suffix}`,
    );
    const docsTaskId = await createTask(
      platformProjectId,
      `Search task search Docs Cleanup ${suffix}`,
    );
    const otherProjectTaskId = await createTask(
      otherProject.id,
      `Search task search Deploy Archive ${suffix}`,
    );

    const deployEntryId = await createStoredEntry(
      memberUserId,
      deployTaskId,
      '2026-05-01T10:00:00.000Z',
      '2026-05-01T10:30:00.000Z',
    );
    await createStoredEntry(
      memberUserId,
      docsTaskId,
      '2026-05-02T10:00:00.000Z',
      '2026-05-02T10:30:00.000Z',
    );
    await createStoredEntry(
      memberUserId,
      otherProjectTaskId,
      '2026-05-03T10:00:00.000Z',
      '2026-05-03T10:30:00.000Z',
    );
    await createStoredEntry(
      otherMemberUserId,
      deployTaskId,
      '2026-05-04T10:00:00.000Z',
      '2026-05-04T10:30:00.000Z',
    );

    const partial = await request(app.getHttpServer())
      .get('/time-entries')
      .query({ search: 'Deploy', page: 1, limit: 10 })
      .set('Authorization', bearer(memberToken));
    expect(partial.status).toBe(200);
    expect(partial.body.items).toHaveLength(2);
    expect(partial.body.meta.total).toBe(2);
    expect(
      partial.body.items.map(
        (item: { task: { title: string } }) => item.task.title,
      ),
    ).toEqual(
      expect.arrayContaining([
        `Search task search Deploy Pipeline ${suffix}`,
        `Search task search Deploy Archive ${suffix}`,
      ]),
    );

    const caseInsensitive = await request(app.getHttpServer())
      .get('/time-entries')
      .query({ search: 'dEpLoY', page: 1, limit: 10 })
      .set('Authorization', bearer(memberToken));
    expect(caseInsensitive.status).toBe(200);
    expect(caseInsensitive.body.meta.total).toBe(2);

    const noMatch = await request(app.getHttpServer())
      .get('/time-entries')
      .query({ search: `Missing ${suffix}`, page: 1, limit: 10 })
      .set('Authorization', bearer(memberToken));
    expect(noMatch.status).toBe(200);
    expect(noMatch.body.items).toHaveLength(0);
    expect(noMatch.body.meta.total).toBe(0);
    expect(noMatch.body.meta.totalPages).toBe(0);

    const composed = await request(app.getHttpServer())
      .get('/time-entries')
      .query({
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-02T00:00:00.000Z',
        projectId: platformProjectId,
        search: 'deploy',
        page: 1,
        limit: 10,
      })
      .set('Authorization', bearer(memberToken));
    expect(composed.status).toBe(200);
    expect(composed.body.items).toHaveLength(1);
    expect(composed.body.items[0].id).toBe(deployEntryId);
    expect(composed.body.meta.total).toBe(1);

    const paginated = await request(app.getHttpServer())
      .get('/time-entries')
      .query({ search: 'deploy', page: 1, limit: 1 })
      .set('Authorization', bearer(memberToken));
    expect(paginated.status).toBe(200);
    expect(paginated.body.items).toHaveLength(1);
    expect(paginated.body.meta.total).toBe(2);
    expect(paginated.body.meta.totalPages).toBe(2);
  });

  it('allows own completed entry get/update/delete and hides other users entries', async () => {
    const created = await createManualEntry(memberToken, {
      startedAt: '2026-05-01T10:00:00.000Z',
      endedAt: '2026-05-01T11:00:00.000Z',
    });
    expect(created.status).toBe(201);

    const hidden = await request(app.getHttpServer())
      .get(`/time-entries/${created.body.id}`)
      .set('Authorization', bearer(otherMemberToken));
    expect(hidden.status).toBe(404);

    const own = await request(app.getHttpServer())
      .get(`/time-entries/${created.body.id}`)
      .set('Authorization', bearer(memberToken));
    expect(own.status).toBe(200);

    const updated = await request(app.getHttpServer())
      .patch(`/time-entries/${created.body.id}`)
      .set('Authorization', bearer(memberToken))
      .send({
        description: 'Updated note',
        endedAt: '2026-05-01T11:30:00.000Z',
        isBillable: true,
      });
    expect(updated.status).toBe(200);
    expect(updated.body.description).toBe('Updated note');
    expect(updated.body.durationSeconds).toBe(5400);

    const deleted = await request(app.getHttpServer())
      .delete(`/time-entries/${created.body.id}`)
      .set('Authorization', bearer(memberToken));
    expect(deleted.status).toBe(204);

    const afterDelete = await request(app.getHttpServer())
      .get(`/time-entries/${created.body.id}`)
      .set('Authorization', bearer(memberToken));
    expect(afterDelete.status).toBe(404);
  });

  it('allows moving a completed entry to another visible active task', async () => {
    const suffix = randomUUID().slice(0, 8);
    const nextTaskId = await createTask(
      platformProjectId,
      `Search task search Move Entry ${suffix}`,
    );
    const created = await createManualEntry(memberToken, {
      startedAt: '2026-05-01T10:00:00.000Z',
      endedAt: '2026-05-01T11:00:00.000Z',
    });
    expect(created.status).toBe(201);

    const updated = await request(app.getHttpServer())
      .patch(`/time-entries/${created.body.id}`)
      .set('Authorization', bearer(memberToken))
      .send({ taskId: nextTaskId });

    expect(updated.status).toBe(200);
    expect(updated.body.taskId).toBe(nextTaskId);
    expect(updated.body.task.title).toBe(
      `Search task search Move Entry ${suffix}`,
    );
    expect(updated.body.projectId).toBe(platformProjectId);
    expect(updated.body.durationSeconds).toBe(3600);
  });

  it('rejects moving a completed entry to an invisible private task', async () => {
    const suffix = randomUUID().slice(0, 8);
    const [privateProject] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: `Other Private ${suffix}`,
        visibility: 'private',
      })
      .returning({ id: projects.id });
    if (!privateProject) throw new Error('Expected private project');

    const hiddenTaskId = await createTask(
      privateProject.id,
      `Search task search Hidden Move ${suffix}`,
    );
    const created = await createManualEntry(memberToken, {
      startedAt: '2026-05-01T10:00:00.000Z',
      endedAt: '2026-05-01T11:00:00.000Z',
    });
    expect(created.status).toBe(201);

    const updated = await request(app.getHttpServer())
      .patch(`/time-entries/${created.body.id}`)
      .set('Authorization', bearer(memberToken))
      .send({ taskId: hiddenTaskId });

    expect(updated.status).toBe(404);

    const own = await request(app.getHttpServer())
      .get(`/time-entries/${created.body.id}`)
      .set('Authorization', bearer(memberToken));
    expect(own.status).toBe(200);
    expect(own.body.taskId).toBe(platformTaskId);
  });

  it('rejects moving a completed entry to inactive work', async () => {
    const suffix = randomUUID().slice(0, 8);
    const inactiveTaskId = await createTask(
      platformProjectId,
      `Search task search Inactive Move ${suffix}`,
    );
    await db
      .update(tasks)
      .set({ isActive: false })
      .where(eq(tasks.id, inactiveTaskId));

    const created = await createManualEntry(memberToken, {
      startedAt: '2026-05-01T10:00:00.000Z',
      endedAt: '2026-05-01T11:00:00.000Z',
    });
    expect(created.status).toBe(201);

    const updated = await request(app.getHttpServer())
      .patch(`/time-entries/${created.body.id}`)
      .set('Authorization', bearer(memberToken))
      .send({ taskId: inactiveTaskId });

    expect(updated.status).toBe(422);

    const own = await request(app.getHttpServer())
      .get(`/time-entries/${created.body.id}`)
      .set('Authorization', bearer(memberToken));
    expect(own.status).toBe(200);
    expect(own.body.taskId).toBe(platformTaskId);
  });

  it('rejects manual and running timers for closed tasks', async () => {
    const suffix = randomUUID().slice(0, 8);
    const closedTaskId = await createTask(
      platformProjectId,
      `Search task search Closed Track ${suffix}`,
    );
    await db
      .update(tasks)
      .set({ status: 'closed' })
      .where(eq(tasks.id, closedTaskId));

    const manual = await request(app.getHttpServer())
      .post('/time-entries')
      .set('Authorization', bearer(memberToken))
      .send({
        endedAt: '2026-05-01T11:00:00.000Z',
        startedAt: '2026-05-01T10:00:00.000Z',
        taskId: closedTaskId,
      });
    expect(manual.status).toBe(422);

    const timer = await request(app.getHttpServer())
      .post('/time-entries/timer/start')
      .set('Authorization', bearer(memberToken))
      .send({ taskId: closedTaskId });
    expect(timer.status).toBe(422);

    const closedTaskEntries = await db
      .select({ id: timeEntries.id })
      .from(timeEntries)
      .where(
        and(
          eq(timeEntries.workspaceId, workspaceId),
          eq(timeEntries.taskId, closedTaskId),
        ),
      );
    expect(closedTaskEntries).toHaveLength(0);
  });

  it('supports current timer, start conflict, and stop lifecycle', async () => {
    const emptyCurrent = await request(app.getHttpServer())
      .get('/time-entries/current')
      .set('Authorization', bearer(memberToken));
    expect(emptyCurrent.status).toBe(200);
    expect(emptyCurrent.body.timeEntry).toBeNull();

    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start')
      .set('Authorization', bearer(memberToken))
      .send({ taskId: platformTaskId });
    expect(started.status).toBe(201);
    expect(started.body.source).toBe('web');
    expect(started.body.endedAt).toBeNull();

    const current = await request(app.getHttpServer())
      .get('/time-entries/current')
      .set('Authorization', bearer(memberToken));
    expect(current.status).toBe(200);
    expect(current.body.timeEntry.id).toBe(started.body.id);
    expect(current.body.timeEntry.githubIssue).toBeNull();

    const conflict = await request(app.getHttpServer())
      .post('/time-entries/timer/start')
      .set('Authorization', bearer(memberToken))
      .send({ taskId: platformTaskId });
    expect(conflict.status).toBe(409);

    const stopped = await request(app.getHttpServer())
      .post('/time-entries/timer/stop')
      .set('Authorization', bearer(memberToken))
      .send({ expectedTimerId: started.body.id });
    expect(stopped.status).toBe(200);
    expect(stopped.body.endedAt).toBeTruthy();
    expect(stopped.body.durationSeconds).toBeGreaterThan(0);

    const stopAgain = await request(app.getHttpServer())
      .post('/time-entries/timer/stop')
      .set('Authorization', bearer(memberToken))
      .send({ expectedTimerId: started.body.id });
    expect(stopAgain.status).toBe(409);

    const legacyStopWithoutTimer = await request(app.getHttpServer())
      .post('/time-entries/timer/stop')
      .set('Authorization', bearer(memberToken));
    expect(legacyStopWithoutTimer.status).toBe(404);
  });

  it('allows task and description updates but rejects interval and delete for running entries before stop', async () => {
    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start')
      .set('Authorization', bearer(memberToken))
      .send({ taskId: platformTaskId });
    expect(started.status).toBe(201);

    const suffix = randomUUID().slice(0, 8);
    const nextTaskId = await createTask(
      platformProjectId,
      `Search task search Running Move ${suffix}`,
    );

    const reassign = await request(app.getHttpServer())
      .patch(`/time-entries/${started.body.id}`)
      .set('Authorization', bearer(memberToken))
      .send({ taskId: nextTaskId });
    expect(reassign.status).toBe(200);
    expect(reassign.body.id).toBe(started.body.id);
    expect(reassign.body.taskId).toBe(nextTaskId);
    expect(reassign.body.task.title).toBe(
      `Search task search Running Move ${suffix}`,
    );
    expect(reassign.body.endedAt).toBeNull();

    const updateDescription = await request(app.getHttpServer())
      .patch(`/time-entries/${started.body.id}`)
      .set('Authorization', bearer(memberToken))
      .send({ description: 'Running note' });
    expect(updateDescription.status).toBe(200);
    expect(updateDescription.body.id).toBe(started.body.id);
    expect(updateDescription.body.description).toBe('Running note');
    expect(updateDescription.body.endedAt).toBeNull();

    const updateInterval = await request(app.getHttpServer())
      .patch(`/time-entries/${started.body.id}`)
      .set('Authorization', bearer(memberToken))
      .send({ startedAt: '2026-05-01T10:00:00.000Z' });
    expect(updateInterval.status).toBe(409);

    const current = await request(app.getHttpServer())
      .get('/time-entries/current')
      .set('Authorization', bearer(memberToken));
    expect(current.status).toBe(200);
    expect(current.body.timeEntry.id).toBe(started.body.id);
    expect(current.body.timeEntry.taskId).toBe(nextTaskId);
    expect(current.body.timeEntry.description).toBe('Running note');

    const remove = await request(app.getHttpServer())
      .delete(`/time-entries/${started.body.id}`)
      .set('Authorization', bearer(memberToken));
    expect(remove.status).toBe(409);
  });

  it('allows task reassignment when the timer stops before the update arrives', async () => {
    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start')
      .set('Authorization', bearer(memberToken))
      .send({ taskId: platformTaskId });
    expect(started.status).toBe(201);

    const stopped = await request(app.getHttpServer())
      .post('/time-entries/timer/stop')
      .set('Authorization', bearer(memberToken));
    expect(stopped.status).toBe(200);
    expect(stopped.body.id).toBe(started.body.id);
    expect(stopped.body.endedAt).not.toBeNull();

    const suffix = randomUUID().slice(0, 8);
    const nextTaskId = await createTask(
      platformProjectId,
      `Search task search Stopped Move ${suffix}`,
    );

    const reassign = await request(app.getHttpServer())
      .patch(`/time-entries/${started.body.id}`)
      .set('Authorization', bearer(memberToken))
      .send({ taskId: nextTaskId });
    expect(reassign.status).toBe(200);
    expect(reassign.body.id).toBe(started.body.id);
    expect(reassign.body.taskId).toBe(nextTaskId);
    expect(reassign.body.task.title).toBe(
      `Search task search Stopped Move ${suffix}`,
    );
    expect(reassign.body.endedAt).toBe(stopped.body.endedAt);
    expect(reassign.body.durationSeconds).toBe(stopped.body.durationSeconds);
  });

  it('lists visible project time entries as read-only team data', async () => {
    const created = await createManualEntry(memberToken, {
      startedAt: '2026-05-01T10:00:00.000Z',
      endedAt: '2026-05-01T11:00:00.000Z',
    });
    expect(created.status).toBe(201);

    const suffix = randomUUID().slice(0, 8);
    const visibleTaskId = await createTask(
      platformProjectId,
      `Search task search Team Visible ${suffix}`,
    );
    const hiddenTaskId = await createTask(
      platformProjectId,
      `Search task search Team Hidden ${suffix}`,
    );
    const visibleEntryId = await createStoredEntry(
      memberUserId,
      visibleTaskId,
      '2026-05-03T10:00:00.000Z',
      '2026-05-03T10:30:00.000Z',
    );
    await createStoredEntry(
      memberUserId,
      hiddenTaskId,
      '2026-05-04T10:00:00.000Z',
      '2026-05-04T10:30:00.000Z',
    );

    const adminList = await request(app.getHttpServer())
      .get(`/projects/${platformProjectId}/time-entries`)
      .set('Authorization', bearer(adminToken));
    expect(adminList.status).toBe(200);
    expect(
      adminList.body.items.map((item: { id: string }) => item.id),
    ).toContain(created.body.id);

    const assignedList = await request(app.getHttpServer())
      .get(`/projects/${platformProjectId}/time-entries`)
      .set('Authorization', bearer(memberToken));
    expect(assignedList.status).toBe(200);
    expect(
      assignedList.body.items.map((item: { id: string }) => item.id),
    ).toContain(created.body.id);

    const searchedList = await request(app.getHttpServer())
      .get(`/projects/${platformProjectId}/time-entries`)
      .query({ search: 'visible' })
      .set('Authorization', bearer(memberToken));
    expect(searchedList.status).toBe(200);
    expect(searchedList.body.items).toHaveLength(1);
    expect(searchedList.body.items[0].id).toBe(visibleEntryId);

    const unassignedList = await request(app.getHttpServer())
      .get(`/projects/${platformProjectId}/time-entries`)
      .query({ search: 'visible' })
      .set('Authorization', bearer(otherMemberToken));
    expect(unassignedList.status).toBe(404);
  });

  it('returns project total seconds from completed entries only', async () => {
    const created = await createManualEntry(memberToken, {
      startedAt: '2026-05-01T10:00:00.000Z',
      endedAt: '2026-05-01T11:00:00.000Z',
    });
    expect(created.status).toBe(201);

    const running = await request(app.getHttpServer())
      .post('/time-entries/timer/start')
      .set('Authorization', bearer(memberToken))
      .send({ taskId: platformTaskId });
    expect(running.status).toBe(201);

    const project = await request(app.getHttpServer())
      .get(`/projects/${platformProjectId}`)
      .set('Authorization', bearer(memberToken));
    expect(project.status).toBe(200);
    expect(project.body.totalSeconds).toBe(3600);
  });

  it('returns current user project summary with calendar tracked hours', async () => {
    const now = new Date();
    const startedAt = new Date(now.getTime() - 1000);
    const endedAt = new Date(now.getTime() + 1000);
    const created = await createManualEntry(memberToken, {
      startedAt: startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
    });
    expect(created.status).toBe(201);

    const summary = await request(app.getHttpServer())
      .get('/projects/my-summary')
      .set('Authorization', bearer(memberToken));
    expect(summary.status).toBe(200);
    expect(summary.body.visibleProjects).toBeGreaterThanOrEqual(1);
    expect(summary.body.trackedHoursWeek).toBeGreaterThan(0);
    expect(summary.body.trackedHoursMonth).toBeGreaterThan(0);
  });

  it('anchors the owner to the connected organization casing', async () => {
    // Connected org's canonical login is mixed-case; the extension sends it
    // lowercased. The stored task key must use the connected canonical form.
    await db
      .delete(workspaceGitHubOrganizations)
      .where(eq(workspaceGitHubOrganizations.normalizedLogin, 'gitiempo-test'));
    // Drop an entity left behind by an earlier fixture pass in this workspace.
    await db
      .delete(workspaceOrganizations)
      .where(
        and(
          eq(workspaceOrganizations.workspaceId, workspaceId),
          sql`lower(${workspaceOrganizations.normalizedLogin}) = 'gitiempo-test'`,
        ),
      );
    await seedAllowedGitHubOrganization(db, {
      workspaceId,
      organizationLogin: 'Gitiempo-Test',
      normalizedLogin: 'gitiempo-test',
      createdByUserId: otherMemberUserId,
    });

    const suffix = randomUUID().slice(0, 8);
    const githubRepo = `gitiempo-test/repo-${suffix}`;
    const issueNumber = 88;

    try {
      await createGitHubRepositoryRef(githubRepo, platformProjectId);
      const started = await request(app.getHttpServer())
        .post('/time-entries/timer/start-from-github')
        .set('Authorization', bearer(adminToken))
        .send({ githubRepo, issueNumber });
      expect(started.status).toBe(201);

      await request(app.getHttpServer())
        .post('/time-entries/timer/stop')
        .set('Authorization', bearer(adminToken));

      const [taskRef] = await db
        .select({ externalKey: taskExternalRefs.externalKey })
        .from(taskExternalRefs)
        .where(eq(taskExternalRefs.taskId, started.body.task.id))
        .limit(1);
      // Owner canonicalized to the connected org; repo/issue preserved.
      expect(taskRef?.externalKey).toBe(
        `Gitiempo-Test/repo-${suffix}#${issueNumber}`,
      );
    } finally {
      await db
        .delete(workspaceGitHubOrganizations)
        .where(
          eq(workspaceGitHubOrganizations.normalizedLogin, 'gitiempo-test'),
        );
    }
  });

  async function readTaskProjectId(taskId: string): Promise<string> {
    const [row] = await db
      .select({ projectId: tasks.projectId })
      .from(tasks)
      .where(eq(tasks.id, taskId))
      .limit(1);
    if (!row) throw new Error('Expected the materialized task');

    return row.projectId;
  }

  async function seedBoardProject(
    suffix: string,
  ): Promise<{ boardId: string; projectId: string }> {
    const boardId = `PVT_board_${suffix}`;
    const [boardProject] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: `gitiempo-test/Board ${suffix}`,
        color: null,
      })
      .returning({ id: projects.id });

    await db.insert(projectExternalRefs).values({
      workspaceId,
      projectId: boardProject!.id,
      provider: 'github',
      externalType: 'project',
      externalKey: boardId,
      externalUrl: `https://github.com/orgs/gitiempo-test/projects/1`,
      metadata: { githubProjectOwner: 'gitiempo-test' },
      syncedAt: new Date(),
    });

    return { boardId, projectId: boardProject!.id };
  }

  async function dropBoardProject(projectId: string): Promise<void> {
    await db
      .delete(projectExternalRefs)
      .where(eq(projectExternalRefs.projectId, projectId));
    const seeded = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.projectId, projectId));
    const taskIds = seeded.map((row) => row.id);
    if (taskIds.length > 0) {
      await db.delete(timeEntries).where(inArray(timeEntries.taskId, taskIds));
      await db
        .delete(taskExternalRefs)
        .where(inArray(taskExternalRefs.taskId, taskIds));
      await db.delete(tasks).where(inArray(tasks.id, taskIds));
    }
    await db.delete(projects).where(eq(projects.id, projectId));
  }

  it('uses the verified mapped board without creating a repository project', async () => {
    const suffix = randomUUID().slice(0, 8);
    const { boardId, projectId } = await seedBoardProject(suffix);
    const githubRepo = `gitiempo-test/repo-${suffix}`;

    try {
      const started = await request(app.getHttpServer())
        .post('/time-entries/timer/start-from-github')
        .set('Authorization', bearer(adminToken))
        .send({
          githubProjectId: boardId,
          githubRepo,
          issueNumber: 12,
        });
      expect(started.status).toBe(201);

      await request(app.getHttpServer())
        .post('/time-entries/timer/stop')
        .set('Authorization', bearer(adminToken));

      expect(await readTaskProjectId(started.body.task.id)).toBe(projectId);
      const created = await db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.name, githubRepo));
      expect(created).toHaveLength(0);
    } finally {
      await dropBoardProject(projectId);
    }
  });

  it('uses one verified mapped board for issues from multiple repositories', async () => {
    const suffix = randomUUID().slice(0, 8);
    const { boardId, projectId } = await seedBoardProject(suffix);
    const firstRepo = `gitiempo-test/first-${suffix}`;
    const secondRepo = `gitiempo-test/second-${suffix}`;

    try {
      const taskProjectIds: string[] = [];

      for (const [index, githubRepo] of [firstRepo, secondRepo].entries()) {
        const started = await request(app.getHttpServer())
          .post('/time-entries/timer/start-from-github')
          .set('Authorization', bearer(adminToken))
          .send({
            githubProjectId: boardId,
            githubRepo,
            issueNumber: 20 + index,
          });
        expect(started.status).toBe(201);

        await request(app.getHttpServer())
          .post('/time-entries/timer/stop')
          .set('Authorization', bearer(adminToken));

        taskProjectIds.push(await readTaskProjectId(started.body.task.id));
      }

      expect(taskProjectIds).toEqual([projectId, projectId]);
    } finally {
      await dropBoardProject(projectId);
    }
  });

  it('rejects an absent mapping without materializing tracking records', async () => {
    const suffix = randomUUID().slice(0, 8);
    const githubRepo = `gitiempo-test/no-map-${suffix}`;

    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', bearer(adminToken))
      .send({ githubRepo, issueNumber: 31 });

    expect(started.status).toBe(409);
    expect(started.body.code).toBe('github_project_mapping_required');
    const created = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.title, `GitHub issue 31 in ${githubRepo}`));
    expect(created).toHaveLength(0);
  });

  it('rejects an ambiguous verified board mapping without writes', async () => {
    const suffix = randomUUID().slice(0, 8);
    const first = await seedBoardProject(`first-${suffix}`);
    const second = await seedBoardProject(`second-${suffix}`);
    const githubRepo = `gitiempo-test/ambiguous-${suffix}`;

    try {
      const started = await request(app.getHttpServer())
        .post('/time-entries/timer/start-from-github')
        .set('Authorization', bearer(adminToken))
        .send({ githubRepo, issueNumber: 32 });

      expect(started.status).toBe(409);
      expect(started.body.code).toBe('github_project_mapping_ambiguous');
      const created = await db
        .select({ id: tasks.id })
        .from(tasks)
        .where(eq(tasks.title, `GitHub issue 32 in ${githubRepo}`));
      expect(created).toHaveLength(0);
    } finally {
      await dropBoardProject(first.projectId);
      await dropBoardProject(second.projectId);
    }
  });

  it('rejects forged board hints that installation verification does not confirm', async () => {
    const suffix = randomUUID().slice(0, 8);
    const { boardId, projectId } = await seedBoardProject(suffix);
    const githubRepo = `gitiempo-test/forged-board-${suffix}`;
    githubInstallations.verifyBoard.mockResolvedValueOnce(false);

    try {
      const started = await request(app.getHttpServer())
        .post('/time-entries/timer/start-from-github')
        .set('Authorization', bearer(adminToken))
        .send({ githubProjectId: boardId, githubRepo, issueNumber: 33 });

      expect(started.status).toBe(409);
      expect(started.body.code).toBe('github_project_mapping_required');
      expect(githubInstallations.verifyBoard).toHaveBeenCalledWith(
        expect.anything(),
        boardId,
      );
    } finally {
      await dropBoardProject(projectId);
    }
  });

  it('does not write tracking records when installation freshness fails at the transaction boundary', async () => {
    const suffix = randomUUID().slice(0, 8);
    const githubRepo = `gitiempo-test/disconnected-${suffix}`;
    await createGitHubRepositoryRef(githubRepo, platformProjectId);
    githubInstallations.assertCurrent.mockRejectedValueOnce(
      new Error('installation disconnected'),
    );

    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', bearer(adminToken))
      .send({ githubRepo, issueNumber: 34 });

    expect(started.status).toBe(500);
    const created = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.title, `GitHub issue 34 in ${githubRepo}`));
    expect(created).toHaveLength(0);
  });

  it('rechecks a revoked assignment after provider lookup without partial writes', async () => {
    const suffix = randomUUID().slice(0, 8);
    const githubRepo = `gitiempo-test/revoked-${suffix}`;
    const [project] = await db
      .insert(projects)
      .values({ workspaceId, name: `gitiempo-test/Revoked ${suffix}` })
      .returning({ id: projects.id });
    if (!project) throw new Error('Expected revocation fixture project');
    await createGitHubRepositoryRef(githubRepo, project.id);
    await db.insert(projectAssignments).values({
      workspaceId,
      projectId: project.id,
      userId: memberUserId,
      assignedBy: memberUserId,
    });
    githubInstallations.prepareIssue.mockImplementationOnce(
      async (_user, owner, repo, issueNumber) => {
        await db
          .delete(projectAssignments)
          .where(
            and(
              eq(projectAssignments.projectId, project.id),
              eq(projectAssignments.userId, memberUserId),
            ),
          );
        return {
          associationId: 'e2e-installation',
          authorizationVersion: 1,
          issue: {
            id: `issue-${owner}-${repo}-${issueNumber}`,
            number: issueNumber,
            title: `GitHub issue ${issueNumber} in ${owner}/${repo}`,
          },
          organizationLogin: owner,
          repository: {
            fullName: `${owner}/${repo}`,
            id: `repo-${owner}-${repo}`,
            name: repo,
            owner,
          },
        };
      },
    );

    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', bearer(memberToken))
      .send({ githubRepo, issueNumber: 35 });

    expect(started.status).toBe(403);
    expect(started.body.code).toBe('project_assignment_required');
    const created = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.title, `GitHub issue 35 in ${githubRepo}`));
    expect(created).toHaveLength(0);
  });

  it('serializes simultaneous GitHub starts without duplicate issue materialization', async () => {
    const suffix = randomUUID().slice(0, 8);
    const githubRepo = `gitiempo-test/simultaneous-${suffix}`;
    const issueNumber = 36;
    await createGitHubRepositoryRef(githubRepo, platformProjectId);

    const [first, second] = await Promise.all([
      request(app.getHttpServer())
        .post('/time-entries/timer/start-from-github')
        .set('Authorization', bearer(adminToken))
        .send({ githubRepo, issueNumber }),
      request(app.getHttpServer())
        .post('/time-entries/timer/start-from-github')
        .set('Authorization', bearer(adminToken))
        .send({ githubRepo, issueNumber }),
    ]);

    expect([first.status, second.status].sort()).toEqual([201, 409]);
    const refs = await db
      .select({ taskId: taskExternalRefs.taskId })
      .from(taskExternalRefs)
      .where(eq(taskExternalRefs.externalKey, `${githubRepo}#${issueNumber}`));
    expect(refs).toHaveLength(1);
    await request(app.getHttpServer())
      .post('/time-entries/timer/stop')
      .set('Authorization', bearer(adminToken));
  });

  it('stops an owned timer without calling GitHub after provider access fails', async () => {
    const suffix = randomUUID().slice(0, 8);
    const githubRepo = `gitiempo-test/stop-outage-${suffix}`;
    await createGitHubRepositoryRef(githubRepo, platformProjectId);
    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', bearer(adminToken))
      .send({ githubRepo, issueNumber: 37 });
    expect(started.status).toBe(201);

    githubInstallations.prepareIssue.mockClear();
    githubInstallations.prepareIssue.mockRejectedValueOnce(
      new Error('provider unavailable'),
    );
    const stopped = await request(app.getHttpServer())
      .post('/time-entries/timer/stop')
      .set('Authorization', bearer(adminToken));

    expect(stopped.status).toBe(200);
    expect(githubInstallations.prepareIssue).not.toHaveBeenCalled();
  });

  it('prefers the repository project over the board that lists the issue', async () => {
    const suffix = randomUUID().slice(0, 8);
    const { boardId, projectId } = await seedBoardProject(suffix);
    const githubRepo = `gitiempo-test/repo-${suffix}`;
    const [repositoryProject] = await db
      .insert(projects)
      .values({ workspaceId, name: githubRepo, color: null })
      .returning({ id: projects.id });

    await db.insert(projectExternalRefs).values({
      workspaceId,
      projectId: repositoryProject!.id,
      provider: 'github',
      externalType: 'repository',
      externalKey: githubRepo,
      externalUrl: `https://github.com/${githubRepo}`,
      metadata: { githubRepo },
      syncedAt: new Date(),
    });

    try {
      const started = await request(app.getHttpServer())
        .post('/time-entries/timer/start-from-github')
        .set('Authorization', bearer(adminToken))
        .send({
          githubProjectId: boardId,
          githubRepo,
          issueNumber: 13,
        });
      expect(started.status).toBe(201);

      await request(app.getHttpServer())
        .post('/time-entries/timer/stop')
        .set('Authorization', bearer(adminToken));

      expect(await readTaskProjectId(started.body.task.id)).toBe(
        repositoryProject!.id,
      );
    } finally {
      await dropBoardProject(projectId);
    }
  });

  it('keeps tracking an issue in the project that already holds it', async () => {
    const suffix = randomUUID().slice(0, 8);
    const { boardId, projectId } = await seedBoardProject(suffix);
    const githubRepo = `gitiempo-test/repo-${suffix}`;

    try {
      const [boardTask] = await db
        .insert(tasks)
        .values({
          workspaceId,
          projectId,
          title: 'Sticky issue',
          status: 'open',
        })
        .returning({ id: tasks.id });

      await db.insert(taskExternalRefs).values({
        workspaceId,
        projectId,
        taskId: boardTask!.id,
        provider: 'github',
        externalType: 'issue',
        externalKey: `${githubRepo}#14`,
        externalUrl: `https://github.com/${githubRepo}/issues/14`,
        metadata: { githubRepo, issueNumber: 14 },
        syncedAt: new Date(),
      });

      const [repositoryProject] = await db
        .insert(projects)
        .values({ workspaceId, name: githubRepo, color: null })
        .returning({ id: projects.id });
      await db.insert(projectExternalRefs).values({
        workspaceId,
        projectId: repositoryProject!.id,
        provider: 'github',
        externalType: 'repository',
        externalKey: githubRepo,
        externalUrl: `https://github.com/${githubRepo}`,
        metadata: { githubRepo },
        syncedAt: new Date(),
      });

      const started = await request(app.getHttpServer())
        .post('/time-entries/timer/start-from-github')
        .set('Authorization', bearer(adminToken))
        .send({
          githubProjectId: boardId,
          githubRepo,
          issueNumber: 14,
        });

      expect(started.status).toBe(201);
      expect(await readTaskProjectId(started.body.task.id)).toBe(projectId);

      await request(app.getHttpServer())
        .post('/time-entries/timer/stop')
        .set('Authorization', bearer(adminToken));
    } finally {
      const repositoryProjects = await db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.name, githubRepo));

      for (const repositoryProject of repositoryProjects) {
        await dropBoardProject(repositoryProject.id);
      }

      await dropBoardProject(projectId);
    }
  });

  it('preserves the GitHub owner/repo casing from the extension', async () => {
    // The extension used to lowercase the owner, which split one issue into two
    // tasks. It must now store GitHub's real casing so it matches the app path.
    const suffix = randomUUID().slice(0, 8);
    // Prefix stays lowercase so the fixture cleanup matches; the tail carries
    // the mixed casing under test.
    const githubRepo = `gitiempo-test/Repo-CamelCase-${suffix}`;
    const issueNumber = 77;

    await createGitHubRepositoryRef(githubRepo, platformProjectId);
    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', bearer(adminToken))
      .send({ githubRepo, issueNumber });
    expect(started.status).toBe(201);

    await request(app.getHttpServer())
      .post('/time-entries/timer/stop')
      .set('Authorization', bearer(adminToken));

    const [taskRef] = await db
      .select({ externalKey: taskExternalRefs.externalKey })
      .from(taskExternalRefs)
      .where(eq(taskExternalRefs.externalKey, `${githubRepo}#${issueNumber}`))
      .limit(1);
    // Stored verbatim, not lowercased.
    expect(taskRef?.externalKey).toBe(`${githubRepo}#${issueNumber}`);
  });

  it('materializes an issue task in an existing repository project', async () => {
    const suffix = randomUUID().slice(0, 8);
    const githubRepo = `gitiempo-test/repo-${suffix}`;
    const issueNumber = 123;

    await createGitHubRepositoryRef(githubRepo, platformProjectId);
    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', bearer(adminToken))
      .send({
        githubRepo,
        issueNumber,
      });
    expect(started.status).toBe(201);
    expect(started.body.source).toBe('extension');
    expect(started.body.projectId).toBe(platformProjectId);
    expect(started.body.task.title).toBe(
      `GitHub issue ${issueNumber} in ${githubRepo}`,
    );
    expect(started.body.githubIssue).toEqual({ githubRepo, issueNumber });

    const current = await request(app.getHttpServer())
      .get('/time-entries/current')
      .set('Authorization', bearer(adminToken));
    expect(current.status).toBe(200);
    expect(current.body.timeEntry.githubIssue).toEqual({
      githubRepo,
      issueNumber,
    });

    const [taskRef] = await db
      .select()
      .from(taskExternalRefs)
      .where(
        and(
          eq(taskExternalRefs.workspaceId, workspaceId),
          eq(taskExternalRefs.provider, 'github'),
          eq(taskExternalRefs.externalType, 'issue'),
          eq(taskExternalRefs.externalKey, `${githubRepo}#${issueNumber}`),
        ),
      )
      .limit(1);
    expect(taskRef?.taskId).toBe(started.body.taskId);
  });

  it('starts GitHub timers with existing task billable defaults', async () => {
    const suffix = randomUUID().slice(0, 8);
    const githubRepo = `gitiempo-test/existing-billable-${suffix}`;
    const issueNumber = 777;
    const taskId = await createTask(
      platformProjectId,
      `Search task search GitHub Billable ${suffix}`,
      false,
    );
    await createGitHubRefs(githubRepo, issueNumber, taskId);

    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', bearer(memberToken))
      .send({
        githubRepo,
        issueNumber,
      });

    expect(started.status).toBe(201);
    expect(started.body.taskId).toBe(taskId);
    expect(started.body.isBillable).toBe(false);
  });

  it('routes lowercase and uppercase issue starts to one GitHub project', async () => {
    const suffix = randomUUID().slice(0, 8);
    const canonicalGitHubRepo = `gitiempo-test/Mixed-Case-${suffix}`;
    const lowercaseGitHubRepo = canonicalGitHubRepo.toLowerCase();
    const issueNumber = 778;

    await createGitHubRepositoryRef(canonicalGitHubRepo, platformProjectId);

    const lowercaseStarted = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', bearer(adminToken))
      .send({
        githubRepo: lowercaseGitHubRepo,
        issueNumber,
      });

    expect(lowercaseStarted.status).toBe(201);

    await request(app.getHttpServer())
      .post('/time-entries/timer/stop')
      .set('Authorization', bearer(adminToken));

    const uppercaseStarted = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', bearer(adminToken))
      .send({
        githubRepo: canonicalGitHubRepo,
        issueNumber,
      });

    expect(uppercaseStarted.status).toBe(201);
    expect(uppercaseStarted.body.projectId).toBe(
      lowercaseStarted.body.projectId,
    );
    expect(uppercaseStarted.body.taskId).toBe(lowercaseStarted.body.taskId);

    expect(uppercaseStarted.body.projectId).toBe(platformProjectId);

    const taskRefs = await db
      .select({ externalKey: taskExternalRefs.externalKey })
      .from(taskExternalRefs)
      .where(
        and(
          eq(taskExternalRefs.workspaceId, workspaceId),
          eq(taskExternalRefs.provider, 'github'),
          eq(taskExternalRefs.externalType, 'issue'),
          or(
            eq(
              taskExternalRefs.externalKey,
              `${canonicalGitHubRepo}#${issueNumber}`,
            ),
            eq(
              taskExternalRefs.externalKey,
              `${lowercaseGitHubRepo}#${issueNumber}`,
            ),
          ),
        ),
      );
    expect(taskRefs).toHaveLength(1);
  });

  it('creates GitHub issue tasks from the mapped project billable default', async () => {
    const suffix = randomUUID().slice(0, 8);
    const githubRepo = `gitiempo-test/lazy-billable-${suffix}`;
    const issueNumber = 778;

    const [project] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: githubRepo,
        visibility: 'public',
        defaultBillableForTasks: false,
      })
      .returning();
    if (!project) throw new Error('Expected GitHub project');

    await db.insert(projectExternalRefs).values({
      workspaceId,
      projectId: project.id,
      provider: 'github',
      externalType: 'repository',
      externalKey: githubRepo,
      externalUrl: `https://github.com/${githubRepo}`,
      metadata: { githubRepo },
      syncedAt: new Date(),
    });

    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', bearer(adminToken))
      .send({
        githubRepo,
        issueNumber,
      });

    expect(started.status).toBe(201);
    expect(started.body.projectId).toBe(project.id);
    expect(started.body.isBillable).toBe(false);

    const [createdTask] = await db
      .select({ value: tasks.defaultBillableForTimeEntries })
      .from(tasks)
      .where(eq(tasks.id, started.body.taskId))
      .limit(1);
    expect(createdTask?.value).toBe(false);
  });

  it('rejects an unassigned member for a private mapped GitHub issue', async () => {
    const suffix = randomUUID().slice(0, 8);
    const githubRepo = `gitiempo-test/existing-${suffix}`;
    const issueNumber = 321;

    await createGitHubRefs(githubRepo, issueNumber, platformTaskId);

    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', bearer(otherMemberToken))
      .send({
        githubRepo,
        issueNumber,
      });
    expect(started.status).toBe(403);
    expect(started.body.code).toBe('project_assignment_required');
    expect(started.body.message).toBe(
      'You are not assigned to this project. Contact your workspace administrator or project manager to get access and start tracking time.',
    );

    const [assignment] = await db
      .select()
      .from(projectAssignments)
      .where(
        and(
          eq(projectAssignments.projectId, platformProjectId),
          eq(projectAssignments.userId, otherMemberUserId),
        ),
      )
      .limit(1);
    expect(assignment).toBeUndefined();
  });

  it('allows a public managed GitHub start and reference repeat without assignment', async () => {
    const githubRepo = `gitiempo-test/public-${randomUUID().slice(0, 8)}`;
    const [project] = await db
      .insert(projects)
      .values({ workspaceId, name: githubRepo, visibility: 'public' })
      .returning({ id: projects.id });
    if (!project) throw new Error('Expected public fixture project');
    await createGitHubRepositoryRef(githubRepo, project.id);

    const issueNumber = 322;
    const context = {
      githubRepo,
      issueNumber,
      issueTitle: 'Browser title',
      issueUrl: `https://github.com/${githubRepo}/issues/${issueNumber}`,
    };
    const auth = bearer(otherMemberToken);
    const capability = await request(app.getHttpServer())
      .post('/time-entries/timer/capability')
      .set('Authorization', auth)
      .send(context);
    expect(capability.status).toBe(200);
    expect(capability.body).toEqual({
      canStartTracking: true,
      accessScope: 'project',
      reason: null,
    });
    expect(
      await db
        .select({ id: tasks.id })
        .from(tasks)
        .where(eq(tasks.projectId, project.id)),
    ).toEqual([]);

    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', auth)
      .send({ githubRepo, issueNumber });
    expect(started.status).toBe(201);
    expect(started.body).toMatchObject({
      projectId: project.id,
      source: 'extension',
    });

    const conflicting = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github-reference')
      .set('Authorization', auth)
      .send(context);
    expect(conflicting.status).toBe(409);

    const stopped = await request(app.getHttpServer())
      .post('/time-entries/timer/stop')
      .set('Authorization', auth)
      .send({ expectedTimerId: started.body.id });
    expect(stopped.status).toBe(200);

    const repeated = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github-reference')
      .set('Authorization', auth)
      .send(context);
    expect(repeated.status).toBe(201);
    expect(repeated.body.taskId).toBe(started.body.taskId);
    expect(
      await db
        .select({ id: tasks.id })
        .from(tasks)
        .where(eq(tasks.projectId, project.id)),
    ).toEqual([{ id: started.body.taskId }]);
    expect(
      await db
        .select()
        .from(projectAssignments)
        .where(eq(projectAssignments.projectId, project.id)),
    ).toEqual([]);
  });

  it('rechecks public-to-private access between GitHub capability and start', async () => {
    const githubRepo = `gitiempo-test/public-${randomUUID().slice(0, 8)}`;
    const [project] = await db
      .insert(projects)
      .values({ workspaceId, name: githubRepo, visibility: 'public' })
      .returning({ id: projects.id });
    if (!project) throw new Error('Expected public fixture project');
    await createGitHubRepositoryRef(githubRepo, project.id);

    const issueNumber = 323;
    const context = {
      githubRepo,
      issueNumber,
      issueTitle: 'Browser title',
      issueUrl: `https://github.com/${githubRepo}/issues/${issueNumber}`,
    };
    const auth = bearer(otherMemberToken);
    const capability = await request(app.getHttpServer())
      .post('/time-entries/timer/capability')
      .set('Authorization', auth)
      .send(context);
    expect(capability.status).toBe(200);
    expect(capability.body.canStartTracking).toBe(true);

    await db
      .update(projects)
      .set({ visibility: 'private' })
      .where(eq(projects.id, project.id));

    const denied = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github-reference')
      .set('Authorization', auth)
      .send(context);
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('project_assignment_required');

    expect(
      await db.select().from(tasks).where(eq(tasks.projectId, project.id)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(taskExternalRefs)
        .where(eq(taskExternalRefs.projectId, project.id)),
    ).toEqual([]);
    const current = await request(app.getHttpServer())
      .get('/time-entries/current')
      .set('Authorization', auth);
    expect(current.status).toBe(200);
    expect(current.body.timeEntry).toBeNull();
    expect(
      await db
        .select()
        .from(projectAssignments)
        .where(eq(projectAssignments.projectId, project.id)),
    ).toEqual([]);
  });

  it('allows assigned users to reuse existing GitHub refs', async () => {
    const suffix = randomUUID().slice(0, 8);
    const githubRepo = `gitiempo-test/assigned-${suffix}`;
    const issueNumber = 654;

    await createGitHubRefs(githubRepo, issueNumber, platformTaskId);

    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', bearer(memberToken))
      .send({
        githubRepo,
        issueNumber,
      });
    expect(started.status).toBe(201);
    expect(started.body.projectId).toBe(platformProjectId);
    expect(started.body.taskId).toBe(platformTaskId);

    const assignments = await db
      .select()
      .from(projectAssignments)
      .where(
        and(
          eq(projectAssignments.projectId, platformProjectId),
          eq(projectAssignments.userId, memberUserId),
        ),
      );
    expect(assignments).toHaveLength(1);
  });

  it('rejects GitHub refs that point to closed tasks', async () => {
    const suffix = randomUUID().slice(0, 8);
    const githubRepo = `gitiempo-test/closed-${suffix}`;
    const issueNumber = 456;
    const closedTaskId = await createTask(
      platformProjectId,
      `Search task search Closed GitHub ${suffix}`,
    );

    await db
      .update(tasks)
      .set({ status: 'closed' })
      .where(eq(tasks.id, closedTaskId));
    await createGitHubRefs(githubRepo, issueNumber, closedTaskId);

    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', bearer(memberToken))
      .send({
        githubRepo,
        issueNumber,
      });

    expect(started.status).toBe(422);

    const closedTaskEntries = await db
      .select({ id: timeEntries.id })
      .from(timeEntries)
      .where(eq(timeEntries.taskId, closedTaskId));
    expect(closedTaskEntries).toHaveLength(0);
  });

  it('rejects GitHub refs that point outside the current workspace', async () => {
    const suffix = randomUUID().slice(0, 8);
    const githubRepo = `gitiempo-test/mismatched-${suffix}`;
    const issueNumber = 987;
    const [foreignWorkspace] = await db
      .insert(workspaces)
      .values({ name: `Foreign ${suffix}` })
      .returning();
    if (!foreignWorkspace) throw new Error('Expected foreign workspace');

    const [foreignProject] = await db
      .insert(projects)
      .values({ workspaceId: foreignWorkspace.id, name: githubRepo })
      .returning();
    if (!foreignProject) throw new Error('Expected foreign project');

    await db.insert(projectExternalRefs).values({
      workspaceId,
      projectId: foreignProject.id,
      provider: 'github',
      externalType: 'repository',
      externalKey: githubRepo,
      externalUrl: `https://github.com/${githubRepo}`,
      metadata: { githubRepo },
      syncedAt: new Date(),
    });

    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', bearer(adminToken))
      .send({
        githubRepo,
        issueNumber,
      });
    expect(started.status).toBe(404);
  });

  it('uses the canonical issue task before a conflicting repository mapping', async () => {
    const suffix = randomUUID().slice(0, 8);
    const githubRepo = `gitiempo-test/wrong-project-${suffix}`;
    const issueNumber = 753;
    const [otherProject] = await db
      .insert(projects)
      .values({ workspaceId, name: `Other ${suffix}` })
      .returning();
    if (!otherProject) throw new Error('Expected other project');

    const [otherTask] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId: otherProject.id,
        title: 'Other project issue',
      })
      .returning();
    if (!otherTask) throw new Error('Expected other task');

    await db.insert(projectExternalRefs).values({
      workspaceId,
      projectId: platformProjectId,
      provider: 'github',
      externalType: 'repository',
      externalKey: githubRepo,
      externalUrl: `https://github.com/${githubRepo}`,
      metadata: { githubRepo },
      syncedAt: new Date(),
    });

    await db.insert(taskExternalRefs).values({
      workspaceId,
      projectId: otherProject.id,
      taskId: otherTask.id,
      provider: 'github',
      externalType: 'issue',
      externalKey: `${githubRepo}#${issueNumber}`,
      externalUrl: `https://github.com/${githubRepo}/issues/${issueNumber}`,
      metadata: { githubRepo, issueNumber },
      syncedAt: new Date(),
    });

    const started = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', bearer(adminToken))
      .send({
        githubRepo,
        issueNumber,
      });
    expect(started.status).toBe(201);
    expect(started.body.taskId).toBe(otherTask.id);
    expect(started.body.projectId).toBe(otherProject.id);
  });

  async function createManualEntry(
    token: string,
    overrides: {
      startedAt: string;
      endedAt: string;
      description?: string;
      isBillable?: boolean;
    },
  ) {
    return request(app.getHttpServer())
      .post('/time-entries')
      .set('Authorization', bearer(token))
      .send({
        taskId: platformTaskId,
        ...overrides,
      });
  }

  async function createTask(
    projectId: string,
    title: string,
    defaultBillableForTimeEntries = true,
  ): Promise<string> {
    const [task] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId,
        title,
        defaultBillableForTimeEntries,
      })
      .returning({ id: tasks.id });
    if (!task) throw new Error('Expected created task');
    return task.id;
  }

  async function createStoredEntry(
    userId: string,
    taskId: string,
    startedAtValue: string,
    endedAtValue: string,
  ): Promise<string> {
    const startedAt = new Date(startedAtValue);
    const endedAt = new Date(endedAtValue);
    const durationSeconds = Math.floor(
      (endedAt.getTime() - startedAt.getTime()) / 1000,
    );
    const [entry] = await db
      .insert(timeEntries)
      .values({
        workspaceId,
        taskId,
        userId,
        startedAt,
        endedAt,
        durationSeconds,
        source: 'manual',
      })
      .returning({ id: timeEntries.id });
    if (!entry) throw new Error('Expected created time entry');
    return entry.id;
  }

  async function createGitHubRefs(
    githubRepo: string,
    issueNumber: number,
    taskId: string,
  ): Promise<void> {
    const issueKey = `${githubRepo}#${issueNumber}`;

    await db.insert(projectExternalRefs).values({
      workspaceId,
      projectId: platformProjectId,
      provider: 'github',
      externalType: 'repository',
      externalKey: githubRepo,
      externalUrl: `https://github.com/${githubRepo}`,
      metadata: { githubRepo },
      syncedAt: new Date(),
    });

    await db.insert(taskExternalRefs).values({
      workspaceId,
      projectId: platformProjectId,
      taskId,
      provider: 'github',
      externalType: 'issue',
      externalKey: issueKey,
      externalUrl: `https://github.com/${githubRepo}/issues/${issueNumber}`,
      metadata: { githubRepo, issueNumber },
      syncedAt: new Date(),
    });
  }

  async function createGitHubRepositoryRef(
    githubRepo: string,
    projectId: string,
  ): Promise<void> {
    await db.insert(projectExternalRefs).values({
      workspaceId,
      projectId,
      provider: 'github',
      externalType: 'repository',
      externalKey: githubRepo,
      externalUrl: `https://github.com/${githubRepo}`,
      metadata: { githubRepo },
      syncedAt: new Date(),
    });
  }
});
