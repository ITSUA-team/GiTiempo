import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { githubTrackingErrorMessages } from '@gitiempo/shared';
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
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { DRIZZLE } from '../src/db/db.constants';
import type { DrizzleDB } from '../src/db/db.types';
import {
  projectExternalRefs,
  projects,
  taskExternalRefs,
  tasks,
  timeEntries,
  users,
  workspaces,
  workspaceMembers,
  workspaceOrganizations,
} from '../src/db/schema';
import { GithubInstallationsService } from '../src/github/services/github-installations.service';
import { DomainError } from '../src/commons/errors/domain-error';
import { bearer, login } from './helpers/auth';

describe('External GitHub extension tracking (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDB;
  let workspaceId: string;
  let memberId: string;
  let memberUid: string;
  let memberEmail: string;
  let peerId: string;
  let memberToken: string;
  let peerToken: string;
  const installations = {
    prepareIssue: vi.fn(async () => {
      throw new NotFoundException('Managed GitHub access denied');
    }),
  };
  const throttlerStorage = {
    increment: vi.fn().mockResolvedValue({
      totalHits: 0,
      timeToExpire: 60_000,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
  };

  const repo = `ExternalE2E/${randomUUID().slice(0, 12)}`;
  const issue = (
    issueNumber: number,
    githubRepo = repo,
    issueTitle = `External issue ${issueNumber}`,
  ) => ({
    githubRepo,
    issueNumber,
    issueTitle,
    issueUrl: `https://github.com/${githubRepo}/issues/${issueNumber}`,
  });

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GithubInstallationsService)
      .useValue(installations)
      .overrideProvider(ThrottlerStorage)
      .useValue(throttlerStorage)
      .compile();
    app = module.createNestApplication();
    await app.init();
    db = app.get(DRIZZLE);
  });

  beforeEach(async () => {
    installations.prepareIssue.mockClear();
    const [workspace] = await db
      .insert(workspaces)
      .values({ name: `External e2e ${randomUUID()}` })
      .returning();
    workspaceId = workspace!.id;

    const createMember = async (label: string) => {
      const uid = `external-e2e-${randomUUID()}`;
      const email = `${uid}@example.test`;
      const [user] = await db
        .insert(users)
        .values({ firebaseUid: uid, email, displayName: label })
        .returning();
      await db
        .insert(workspaceMembers)
        .values({ workspaceId, userId: user!.id, role: 'member' });
      const token = (await login(app, `test:${uid}:${email}:${label}`))
        .accessToken;
      return { id: user!.id, uid, email, token };
    };

    const member = await createMember('External member');
    const peer = await createMember('External peer');
    memberId = member.id;
    memberUid = member.uid;
    memberEmail = member.email;
    peerId = peer.id;
    memberToken = member.token;
    peerToken = peer.token;
  });

  afterEach(async () => {
    await db
      .delete(timeEntries)
      .where(eq(timeEntries.workspaceId, workspaceId));
    await db.delete(tasks).where(eq(tasks.workspaceId, workspaceId));
    await db.delete(projects).where(eq(projects.workspaceId, workspaceId));
    await db
      .delete(workspaceOrganizations)
      .where(eq(workspaceOrganizations.workspaceId, workspaceId));
    await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await db.delete(users).where(eq(users.id, memberId));
    await db.delete(users).where(eq(users.id, peerId));
  });

  afterAll(async () => {
    await app.close();
  });

  async function start(token: string, issueNumber = 41, githubRepo = repo) {
    return request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github-reference')
      .set('Authorization', bearer(token))
      .send(issue(issueNumber, githubRepo));
  }

  async function capability(token: string, issueNumber = 41) {
    return request(app.getHttpServer())
      .post('/time-entries/timer/capability')
      .set('Authorization', bearer(token))
      .send(issue(issueNumber));
  }

  async function workspaceRecordCounts() {
    const [
      projectRows,
      taskRows,
      projectRefRows,
      taskRefRows,
      entryRows,
      ownerRows,
    ] = await Promise.all([
      db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.workspaceId, workspaceId)),
      db
        .select({ id: tasks.id })
        .from(tasks)
        .where(eq(tasks.workspaceId, workspaceId)),
      db
        .select({ id: projectExternalRefs.id })
        .from(projectExternalRefs)
        .where(eq(projectExternalRefs.workspaceId, workspaceId)),
      db
        .select({ id: taskExternalRefs.id })
        .from(taskExternalRefs)
        .where(eq(taskExternalRefs.workspaceId, workspaceId)),
      db
        .select({ id: timeEntries.id })
        .from(timeEntries)
        .where(eq(timeEntries.workspaceId, workspaceId)),
      db
        .select({ id: workspaceOrganizations.id })
        .from(workspaceOrganizations)
        .where(eq(workspaceOrganizations.workspaceId, workspaceId)),
    ]);
    return [
      projectRows.length,
      taskRows.length,
      projectRefRows.length,
      taskRefRows.length,
      entryRows.length,
      ownerRows.length,
    ];
  }

  async function createManagedProject(visibility: 'private' | 'public') {
    const managedRepo = `ManagedE2E/${randomUUID().slice(0, 12)}`;
    const [managed] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: `Managed ${randomUUID()}`,
        visibility,
      })
      .returning();
    await db.insert(projectExternalRefs).values({
      workspaceId,
      projectId: managed!.id,
      provider: 'github',
      externalType: 'repository',
      externalKey: managedRepo,
    });
    return { managedRepo };
  }

  async function stop(token: string, expectedTimerId: string) {
    return request(app.getHttpServer())
      .post('/time-entries/timer/stop')
      .set('Authorization', bearer(token))
      .send({ expectedTimerId });
  }

  it('reuses an external task while exposing only each member’s own time and denying shared mutations', async () => {
    const first = await start(memberToken);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ source: 'extension', isBillable: true });
    await expect(stop(memberToken, first.body.id)).resolves.toMatchObject({
      status: 200,
    });

    const [project] = await db
      .select()
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId));
    const [task] = await db
      .select()
      .from(tasks)
      .where(eq(tasks.workspaceId, workspaceId));
    expect(project).toMatchObject({
      visibility: 'private',
      trackingMode: 'external-reference',
    });
    expect(task).toBeDefined();
    const [projectRef] = await db
      .select()
      .from(projectExternalRefs)
      .where(eq(projectExternalRefs.projectId, project!.id));
    const [taskRef] = await db
      .select()
      .from(taskExternalRefs)
      .where(eq(taskExternalRefs.taskId, task!.id));
    expect(projectRef).toMatchObject({
      referenceProvenance: 'user-supplied',
      syncedAt: null,
    });
    expect(taskRef).toMatchObject({
      referenceProvenance: 'user-supplied',
      syncedAt: null,
    });

    const peerStart = await start(peerToken);
    expect(peerStart.status).toBe(201);
    expect(peerStart.body.taskId).toBe(task!.id);
    await stop(peerToken, peerStart.body.id);

    const ownProject = await request(app.getHttpServer())
      .get(`/projects/${project!.id}`)
      .set('Authorization', bearer(memberToken));
    expect(ownProject.status).toBe(200);
    expect(ownProject.body).toMatchObject({
      accessScope: 'own-time',
      capabilities: { canManageTasks: false },
      members: [],
      assignedMembersSummary: null,
    });
    expect(ownProject.body.trackedSummary.totalSeconds).toBeGreaterThan(0);
    expect(ownProject.body.hasExistingTasks).toBeUndefined();
    expect(ownProject.body.hasExistingTimeEntries).toBeUndefined();

    const ownEntries = await request(app.getHttpServer())
      .get(`/projects/${project!.id}/time-entries`)
      .set('Authorization', bearer(memberToken));
    expect(ownEntries.status).toBe(200);
    expect(ownEntries.body.items).toHaveLength(1);
    expect(ownEntries.body.items[0].userId).toBe(memberId);
    await request(app.getHttpServer())
      .get('/projects/my-summary')
      .set('Authorization', bearer(memberToken))
      .expect(200)
      .expect(({ body }) => expect(body.visibleProjects).toBe(1));

    const peerOnlyStart = await start(peerToken, 43);
    expect(peerOnlyStart.status).toBe(201);
    await stop(peerToken, peerOnlyStart.body.id);
    const [peerOnlyTask] = await db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.workspaceId, workspaceId),
          eq(tasks.title, 'External issue 43'),
        ),
      );
    await request(app.getHttpServer())
      .get(`/tasks/${peerOnlyTask!.id}`)
      .set('Authorization', bearer(memberToken))
      .expect(404);
    const ownTasks = await request(app.getHttpServer())
      .get(`/projects/${project!.id}/tasks`)
      .set('Authorization', bearer(memberToken));
    expect(ownTasks.status).toBe(200);
    expect(ownTasks.body).toHaveLength(1);
    expect(ownTasks.body[0].id).toBe(task!.id);

    const peerTask = await request(app.getHttpServer())
      .get(`/tasks/${task!.id}`)
      .set('Authorization', bearer(peerToken));
    expect(peerTask.status).toBe(200);
    const mutate = await request(app.getHttpServer())
      .patch(`/tasks/${task!.id}`)
      .set('Authorization', bearer(memberToken))
      .send({ title: 'must not change' });
    expect(mutate.status).toBe(404);
    expect(
      await request(app.getHttpServer())
        .post(`/tasks/${task!.id}/billable-default/backfill`)
        .set('Authorization', bearer(memberToken))
        .send({ updateTimeEntries: true }),
    ).toMatchObject({ status: 404 });
    expect(
      await request(app.getHttpServer())
        .post(`/projects/${project!.id}/tasks`)
        .set('Authorization', bearer(memberToken))
        .send({ title: 'must not create' }),
    ).toMatchObject({ status: 404 });

    const memberEntry = await db
      .select({ id: timeEntries.id })
      .from(timeEntries)
      .where(
        and(
          eq(timeEntries.workspaceId, workspaceId),
          eq(timeEntries.userId, memberId),
        ),
      )
      .limit(1);
    await request(app.getHttpServer())
      .delete(`/time-entries/${memberEntry[0]!.id}`)
      .set('Authorization', bearer(memberToken))
      .expect(204);
    await request(app.getHttpServer())
      .get(`/projects/${project!.id}`)
      .set('Authorization', bearer(memberToken))
      .expect(404);
    await request(app.getHttpServer())
      .get(`/projects/${project!.id}`)
      .set('Authorization', bearer(peerToken))
      .expect(200);
  });

  it('returns an own-time capability for a new external reference without writing records', async () => {
    const before = await workspaceRecordCounts();

    const response = await capability(memberToken, 70);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      canStartTracking: true,
      accessScope: 'own-time',
      reason: null,
    });
    expect(installations.prepareIssue).not.toHaveBeenCalled();
    expect(await workspaceRecordCounts()).toEqual(before);
  });

  it('denies an inactive saved external task without writing records', async () => {
    const started = await start(memberToken, 71);
    expect(started.status).toBe(201);
    await stop(memberToken, started.body.id);
    await db
      .update(tasks)
      .set({ isActive: false })
      .where(eq(tasks.id, started.body.taskId));
    const before = await workspaceRecordCounts();

    const response = await capability(memberToken, 71);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      canStartTracking: false,
      accessScope: null,
    });
    expect(response.body.reason).toEqual(expect.any(String));
    expect(response.body.reason.length).toBeGreaterThan(0);
    expect(installations.prepareIssue).not.toHaveBeenCalled();
    expect(await workspaceRecordCounts()).toEqual(before);
  });

  it('denies a managed mapping when installation authorization fails without writing records', async () => {
    const { managedRepo } = await createManagedProject('private');
    installations.prepareIssue.mockRejectedValueOnce(
      new DomainError(
        'github_installation_required',
        githubTrackingErrorMessages.github_installation_required,
        409,
      ) as never,
    );
    const before = await workspaceRecordCounts();

    const response = await request(app.getHttpServer())
      .post('/time-entries/timer/capability')
      .set('Authorization', bearer(memberToken))
      .send(issue(72, managedRepo, 'Managed issue'));

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      canStartTracking: false,
      accessScope: null,
      reason: githubTrackingErrorMessages.github_installation_required,
    });
    expect(installations.prepareIssue).toHaveBeenCalledTimes(1);
    expect(await workspaceRecordCounts()).toEqual(before);
  });

  it.each([
    {
      visibility: 'public',
      expected: {
        canStartTracking: true,
        accessScope: 'project',
        reason: null,
      },
    },
    {
      visibility: 'private',
      expected: {
        canStartTracking: false,
        accessScope: null,
        reason: githubTrackingErrorMessages.project_assignment_required,
      },
    },
  ] as const)(
    'checks a verified $visibility managed mapping for an unassigned member without writing records',
    async ({ visibility, expected }) => {
      const { managedRepo } = await createManagedProject(visibility);
      installations.prepareIssue.mockResolvedValueOnce({
        repository: { fullName: managedRepo },
        issue: { number: 73 },
      } as never);
      const before = await workspaceRecordCounts();

      const response = await request(app.getHttpServer())
        .post('/time-entries/timer/capability')
        .set('Authorization', bearer(memberToken))
        .send(issue(73, managedRepo, 'Managed issue'));

      expect(response.status).toBe(200);
      expect(response.body).toEqual(expected);
      expect(installations.prepareIssue).toHaveBeenCalledTimes(1);
      expect(await workspaceRecordCounts()).toEqual(before);
    },
  );

  it('allows an authorized managed mapping without writing records', async () => {
    const { managedRepo } = await createManagedProject('private');
    await db
      .update(workspaceMembers)
      .set({ role: 'admin' })
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, memberId),
        ),
      );
    const adminToken = (
      await login(app, `test:${memberUid}:${memberEmail}:External admin`)
    ).accessToken;
    installations.prepareIssue.mockResolvedValueOnce({
      repository: { fullName: managedRepo },
      issue: { number: 74 },
    } as never);
    const before = await workspaceRecordCounts();

    const response = await request(app.getHttpServer())
      .post('/time-entries/timer/capability')
      .set('Authorization', bearer(adminToken))
      .send(issue(74, managedRepo, 'Managed issue'));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      canStartTracking: true,
      accessScope: 'project',
      reason: null,
    });
    expect(installations.prepareIssue).toHaveBeenCalledTimes(1);
    expect(await workspaceRecordCounts()).toEqual(before);
  });

  it('keeps a removed member from receiving capability or causing writes', async () => {
    await db
      .delete(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, memberId),
        ),
      );
    const before = await workspaceRecordCounts();

    const response = await capability(memberToken, 73);
    expect(response.status).toBe(401);

    expect(installations.prepareIssue).not.toHaveBeenCalled();
    expect(await workspaceRecordCounts()).toEqual(before);
  });

  it('never falls back to external materialization for existing managed mappings and rejects legacy access to external mappings', async () => {
    const external = await start(memberToken, 42);
    expect(external.status).toBe(201);
    await stop(memberToken, external.body.id);
    const legacy = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github')
      .set('Authorization', bearer(memberToken))
      .send({ githubRepo: repo, issueNumber: 42 });
    expect(legacy.status).toBe(404);
    expect(installations.prepareIssue).not.toHaveBeenCalled();

    const [externalProject] = await db
      .select()
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId));
    await db
      .update(workspaceMembers)
      .set({ role: 'admin' })
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, memberId),
        ),
      );
    const adminToken = (
      await login(app, `test:${memberUid}:${memberEmail}:External admin`)
    ).accessToken;
    await request(app.getHttpServer())
      .patch(`/projects/${externalProject!.id}`)
      .set('Authorization', bearer(adminToken))
      .send({ visibility: 'public' })
      .expect(422);

    const { managedRepo } = await createManagedProject('private');
    const response = await request(app.getHttpServer())
      .post('/time-entries/timer/start-from-github-reference')
      .set('Authorization', bearer(memberToken))
      .send(issue(9, managedRepo, 'Managed issue'));
    expect(response.status).toBe(404);
    expect(installations.prepareIssue).toHaveBeenCalledTimes(1);
    expect(
      await db
        .select()
        .from(projects)
        .where(eq(projects.workspaceId, workspaceId)),
    ).toHaveLength(2);
  });

  it('refuses a rename of an auto-created external-reference project while other settings stay editable', async () => {
    const started = await start(memberToken, 81);
    expect(started.status).toBe(201);
    await stop(memberToken, started.body.id);

    const [project] = await db
      .select()
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId));
    expect(project?.name).toBe(repo);
    expect(project?.description).toBeNull();

    await db
      .update(workspaceMembers)
      .set({ role: 'admin' })
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, memberId),
        ),
      );
    const adminToken = (
      await login(app, `test:${memberUid}:${memberEmail}:External admin`)
    ).accessToken;

    const renameRes = await request(app.getHttpServer())
      .patch(`/projects/${project!.id}`)
      .set('Authorization', bearer(adminToken))
      .send({ name: 'Renamed external reference' });
    expect(renameRes.status).toBe(422);
    expect(renameRes.body.message).toBe(
      'GitHub project names cannot be changed in GiTiempo',
    );

    const casingRes = await request(app.getHttpServer())
      .patch(`/projects/${project!.id}`)
      .set('Authorization', bearer(adminToken))
      .send({ name: repo.toUpperCase() });
    expect(casingRes.status).toBe(422);
    expect(casingRes.body.message).toBe(
      'GitHub project names cannot be changed in GiTiempo',
    );

    const [rejectedRow] = await db
      .select({ name: projects.name, description: projects.description })
      .from(projects)
      .where(eq(projects.id, project!.id))
      .limit(1);
    expect(rejectedRow).toEqual({ name: repo, description: null });

    const settingsRes = await request(app.getHttpServer())
      .patch(`/projects/${project!.id}`)
      .set('Authorization', bearer(adminToken))
      .send({ name: repo, description: 'External reference settings' });
    expect(settingsRes.status).toBe(200);
    expect(settingsRes.body.name).toBe(repo);
    expect(settingsRes.body.description).toBe('External reference settings');

    const [storedRef] = await db
      .select({
        provider: projectExternalRefs.provider,
        externalKey: projectExternalRefs.externalKey,
        referenceProvenance: projectExternalRefs.referenceProvenance,
      })
      .from(projectExternalRefs)
      .where(eq(projectExternalRefs.projectId, project!.id))
      .limit(1);
    expect(storedRef).toMatchObject({
      provider: 'github',
      externalKey: repo,
      referenceProvenance: 'user-supplied',
    });
  });

  it('keys the read-only name to the stored association of an explicitly imported project, not client-declared provider fields', async () => {
    const sharedName = `Imported ${randomUUID()}`;
    const renamedTo = `Renamed ${randomUUID()}`;
    const [githubProject] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: sharedName,
        visibility: 'private',
        trackingMode: 'managed',
      })
      .returning({ id: projects.id });
    const [manualProject] = await db
      .insert(projects)
      .values({ workspaceId, name: sharedName, visibility: 'private' })
      .returning({ id: projects.id });
    if (!githubProject || !manualProject) {
      throw new Error('Expected shared-name fixtures');
    }

    await db.insert(projectExternalRefs).values({
      workspaceId,
      projectId: githubProject.id,
      provider: 'github',
      externalType: 'repository',
      externalKey: `ExternalE2E/import-${randomUUID().slice(0, 12)}`,
      referenceProvenance: 'provider-verified',
      syncedAt: new Date(),
    });

    await db
      .update(workspaceMembers)
      .set({ role: 'admin' })
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, memberId),
        ),
      );
    const adminToken = (
      await login(app, `test:${memberUid}:${memberEmail}:External admin`)
    ).accessToken;

    const githubRes = await request(app.getHttpServer())
      .patch(`/projects/${githubProject.id}`)
      .set('Authorization', bearer(adminToken))
      .send({ name: renamedTo });
    expect(githubRes.status).toBe(422);
    expect(githubRes.body.message).toBe(
      'GitHub project names cannot be changed in GiTiempo',
    );

    const manualRes = await request(app.getHttpServer())
      .patch(`/projects/${manualProject.id}`)
      .set('Authorization', bearer(adminToken))
      .send({ name: renamedTo });
    expect(manualRes.status).toBe(200);
    expect(manualRes.body.name).toBe(renamedTo);

    const [rejectedRow] = await db
      .select({ name: projects.name })
      .from(projects)
      .where(eq(projects.id, githubProject.id))
      .limit(1);
    expect(rejectedRow?.name).toBe(sharedName);

    for (const unknownField of [
      { provider: 'github' },
      { source: 'github' },
    ] as const) {
      const unknownRes = await request(app.getHttpServer())
        .patch(`/projects/${manualProject.id}`)
        .set('Authorization', bearer(adminToken))
        .send({ name: renamedTo, ...unknownField });
      expect(unknownRes.status).toBe(400);
    }
  });

  async function ownerOrganizationsFor(ownerLogin: string) {
    return db
      .select()
      .from(workspaceOrganizations)
      .where(
        and(
          eq(workspaceOrganizations.workspaceId, workspaceId),
          sql`lower(${workspaceOrganizations.normalizedLogin}) = ${ownerLogin.toLowerCase()}`,
        ),
      );
  }

  it('persists the external owner organization with the first tracked repository', async () => {
    const owner = `OwnerE2E-${randomUUID().slice(0, 8)}`;
    const ownerRepo = `${owner}/${randomUUID().slice(0, 12)}`;
    const before = await workspaceRecordCounts();
    expect(before).toEqual([0, 0, 0, 0, 0, 0]);

    const started = await start(memberToken, 91, ownerRepo);
    expect(started.status).toBe(201);

    const ownerEntities = await ownerOrganizationsFor(owner);
    expect(ownerEntities).toHaveLength(1);
    expect(ownerEntities[0]).toMatchObject({
      workspaceId,
      classification: 'external',
      isArchived: false,
    });

    const [projectRow] = await db
      .select()
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId));
    expect(projectRow?.organizationId).toBe(ownerEntities[0]!.id);
  });

  it('creates at most one owner entity across concurrent starts with different casing', async () => {
    const owner = `CaseE2E-${randomUUID().slice(0, 8)}`;
    const ownerRepoSuffix = randomUUID().slice(0, 12);
    const casedRepo = `${owner}/${ownerRepoSuffix}`;
    const lowerCasedRepo = `${owner.toLowerCase()}/${ownerRepoSuffix}`;

    const [first, second] = await Promise.all([
      start(memberToken, 92, casedRepo),
      start(peerToken, 93, lowerCasedRepo),
    ]);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);

    const ownerEntities = await ownerOrganizationsFor(owner);
    expect(ownerEntities).toHaveLength(1);

    const projectRows = await db
      .select({ id: projects.id, organizationId: projects.organizationId })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId));
    expect(projectRows).toHaveLength(1);
    expect(projectRows[0]?.organizationId).toBe(ownerEntities[0]!.id);
  });

  it('grants nothing, including the owner organization, when a start conflicts with a running timer', async () => {
    const started = await start(memberToken, 95);
    expect(started.status).toBe(201);

    const before = await workspaceRecordCounts();
    expect(before).toEqual([1, 1, 1, 1, 1, 1]);

    const conflict = await start(memberToken, 96);
    expect(conflict.status).toBe(409);

    expect(await workspaceRecordCounts()).toEqual(before);
  });
});
