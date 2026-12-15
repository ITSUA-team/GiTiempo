import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, gte, inArray, lt, or } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { DRIZZLE } from '../src/db/db.constants';
import type { DrizzleDB } from '../src/db/db.types';
import {
  projects,
  tasks,
  timeEntries,
  users,
  workspaceOrganizations,
} from '../src/db/schema';
import { bearer, login } from './helpers/auth';
import { getSeededAdminWorkspace } from './helpers/seeded-workspace';

const DATE_FROM = '2027-03-01T00:00:00.000Z';
const DATE_TO = '2027-04-01T00:00:00.000Z';
const PROBE_PROJECT_NAME = 'Reports Probe Project';
// Organization-filter fixtures live in a dedicated April window so the
// March-window totals asserted by the other tests stay untouched.
const ORG_DATE_FROM = '2027-04-01T00:00:00.000Z';
const ORG_DATE_TO = '2027-05-01T00:00:00.000Z';
const ORG_ALPHA_PROJECT_NAME = 'Reports Org Alpha Project';
const ORG_BETA_PROJECT_NAME = 'Reports Org Beta Project';

interface SeededEntry {
  taskId: string;
  userId: string;
  startedAt: string;
  durationSeconds: number;
  isBillable: boolean;
}

describe('Reports (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDB;
  let adminToken: string;
  let pmToken: string;
  let memberToken: string;
  let workspaceId: string;
  let platformProjectId: string;
  let clientProjectId: string;
  let probeProjectId: string;
  let orgAlphaId: string;
  let orgBetaId: string;
  let orgAlphaProjectId: string;
  let orgBetaProjectId: string;
  let platformApiTaskId: string;
  let platformReviewTaskId: string;
  let clientTaskId: string;
  let probeTaskId: string;
  let bobUserId: string;
  let carolUserId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    db = app.get<DrizzleDB>(DRIZZLE);

    const { workspace } = await getSeededAdminWorkspace(db);
    workspaceId = workspace.id;
    await cleanupFixtures();

    platformProjectId = await findProjectId('Internal Platform');
    clientProjectId = await findProjectId('Demo Client');
    platformApiTaskId = await findTaskId(
      platformProjectId,
      'Set up API project foundation',
    );
    platformReviewTaskId = await findTaskId(
      platformProjectId,
      'Review workspace authorization flows',
    );
    clientTaskId = await findTaskId(
      clientProjectId,
      'Draft onboarding checklist',
    );
    bobUserId = await findUserId('seed-user-2');
    carolUserId = await findUserId('seed-user-3');

    // Active private project the seeded PM (alice) is NOT assigned to; its
    // entries must stay outside every PM report while admins see them.
    const [probeProject] = await db
      .insert(projects)
      .values({
        workspaceId,
        name: PROBE_PROJECT_NAME,
        visibility: 'private',
        isActive: true,
      })
      .returning({ id: projects.id });
    probeProjectId = probeProject!.id;
    const [probeTask] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId: probeProjectId,
        title: 'Reports probe task',
      })
      .returning({ id: tasks.id });
    probeTaskId = probeTask!.id;

    const seededEntries: SeededEntry[] = [
      // Internal Platform: bob on two tasks, carol on one
      {
        taskId: platformApiTaskId,
        userId: bobUserId,
        startedAt: '2027-03-02T10:00:00.000Z',
        durationSeconds: 3600,
        isBillable: true,
      },
      {
        taskId: platformReviewTaskId,
        userId: bobUserId,
        startedAt: '2027-03-03T10:00:00.000Z',
        durationSeconds: 7200,
        isBillable: true,
      },
      {
        taskId: platformApiTaskId,
        userId: carolUserId,
        startedAt: '2027-03-04T10:00:00.000Z',
        durationSeconds: 1800,
        isBillable: false,
      },
      // Demo Client: carol only
      {
        taskId: clientTaskId,
        userId: carolUserId,
        startedAt: '2027-03-05T10:00:00.000Z',
        durationSeconds: 5400,
        isBillable: true,
      },
      // Probe project outside PM scope: bob
      {
        taskId: probeTaskId,
        userId: bobUserId,
        startedAt: '2027-03-06T10:00:00.000Z',
        durationSeconds: 900,
        isBillable: true,
      },
    ];
    await db.insert(timeEntries).values(
      seededEntries.map((entry) => ({
        workspaceId,
        taskId: entry.taskId,
        userId: entry.userId,
        source: 'manual' as const,
        startedAt: new Date(entry.startedAt),
        endedAt: new Date(
          new Date(entry.startedAt).getTime() + entry.durationSeconds * 1000,
        ),
        durationSeconds: entry.durationSeconds,
        isBillable: entry.isBillable,
      })),
    );
    // Running entry inside the window must not contribute anywhere.
    await db.insert(timeEntries).values({
      workspaceId,
      taskId: platformApiTaskId,
      userId: bobUserId,
      source: 'web' as const,
      startedAt: new Date('2027-03-07T10:00:00.000Z'),
      endedAt: null,
      durationSeconds: null,
      isBillable: true,
    });

    // Organization-filter fixtures: two workspace orgs with one project each.
    // Alpha is public (PM-visible); beta is private and unassigned, so it sits
    // outside PM scope exactly like the probe project above.
    const [orgAlpha] = await db
      .insert(workspaceOrganizations)
      .values({ workspaceId, classification: 'manual' })
      .returning({ id: workspaceOrganizations.id });
    const [orgBeta] = await db
      .insert(workspaceOrganizations)
      .values({ workspaceId, classification: 'manual' })
      .returning({ id: workspaceOrganizations.id });
    orgAlphaId = orgAlpha!.id;
    orgBetaId = orgBeta!.id;

    const [orgAlphaProject] = await db
      .insert(projects)
      .values({
        workspaceId,
        organizationId: orgAlphaId,
        name: ORG_ALPHA_PROJECT_NAME,
        visibility: 'public',
        isActive: true,
      })
      .returning({ id: projects.id });
    orgAlphaProjectId = orgAlphaProject!.id;
    const [orgBetaProject] = await db
      .insert(projects)
      .values({
        workspaceId,
        organizationId: orgBetaId,
        name: ORG_BETA_PROJECT_NAME,
        visibility: 'private',
        isActive: true,
      })
      .returning({ id: projects.id });
    orgBetaProjectId = orgBetaProject!.id;

    const [orgAlphaTask] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId: orgAlphaProjectId,
        title: 'Reports org alpha task',
      })
      .returning({ id: tasks.id });
    const [orgBetaTask] = await db
      .insert(tasks)
      .values({
        workspaceId,
        projectId: orgBetaProjectId,
        title: 'Reports org beta task',
      })
      .returning({ id: tasks.id });

    await db.insert(timeEntries).values([
      {
        workspaceId,
        taskId: orgAlphaTask!.id,
        userId: bobUserId,
        source: 'manual' as const,
        startedAt: new Date('2027-04-02T10:00:00.000Z'),
        endedAt: new Date('2027-04-02T11:00:00.000Z'),
        durationSeconds: 3600,
        isBillable: true,
      },
      {
        workspaceId,
        taskId: orgBetaTask!.id,
        userId: bobUserId,
        source: 'manual' as const,
        startedAt: new Date('2027-04-03T10:00:00.000Z'),
        endedAt: new Date('2027-04-03T12:00:00.000Z'),
        durationSeconds: 7200,
        isBillable: false,
      },
    ]);

    adminToken = (await login(app)).accessToken;
    pmToken = (await login(app, 'test:seed-user-1:alice@gitiempo.dev:Alice'))
      .accessToken;
    memberToken = (await login(app, 'test:seed-user-2:bob@gitiempo.dev:Bob'))
      .accessToken;
  });

  afterAll(async () => {
    await cleanupFixtures();
    await app.close();
  });

  // Fixtures live in dedicated 2027-03 and 2027-04 windows so seeded demo
  // entries stay untouched; cleanup removes exactly those windows plus the
  // probe and organization projects.
  async function cleanupFixtures(): Promise<void> {
    await db
      .delete(timeEntries)
      .where(
        and(
          eq(timeEntries.workspaceId, workspaceId),
          gte(timeEntries.startedAt, new Date(DATE_FROM)),
          lt(timeEntries.startedAt, new Date(DATE_TO)),
        ),
      );
    await db
      .delete(timeEntries)
      .where(
        and(
          eq(timeEntries.workspaceId, workspaceId),
          gte(timeEntries.startedAt, new Date(ORG_DATE_FROM)),
          lt(timeEntries.startedAt, new Date(ORG_DATE_TO)),
        ),
      );
    const probe = await db
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.workspaceId, workspaceId),
          or(
            eq(projects.name, PROBE_PROJECT_NAME),
            eq(projects.name, ORG_ALPHA_PROJECT_NAME),
            eq(projects.name, ORG_BETA_PROJECT_NAME),
          ),
        ),
      );
    for (const project of probe) {
      await db.delete(tasks).where(eq(tasks.projectId, project.id));
      await db.delete(projects).where(eq(projects.id, project.id));
    }
    // Org rows go last: projects reference them with ON DELETE restrict. Only
    // the fixture organizations are removed so seeded workspace orgs survive.
    await db
      .delete(workspaceOrganizations)
      .where(inArray(workspaceOrganizations.id, [orgAlphaId, orgBetaId]));
  }

  async function findProjectId(name: string): Promise<string> {
    const [row] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(eq(projects.workspaceId, workspaceId), eq(projects.name, name)),
      )
      .limit(1);
    if (!row) throw new Error(`Expected seeded project ${name}`);
    return row.id;
  }

  async function findTaskId(projectId: string, title: string): Promise<string> {
    const [row] = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.projectId, projectId), eq(tasks.title, title)))
      .limit(1);
    if (!row) throw new Error(`Expected seeded task ${title}`);
    return row.id;
  }

  async function findUserId(firebaseUid: string): Promise<string> {
    const [row] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.firebaseUid, firebaseUid))
      .limit(1);
    if (!row) throw new Error(`Expected seeded user ${firebaseUid}`);
    return row.id;
  }

  function getReport(token: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post('/reports/time')
      .set('Authorization', bearer(token))
      .send({ dateFrom: DATE_FROM, dateTo: DATE_TO, ...body });
  }

  function getOrgReport(token: string, body: Record<string, unknown>) {
    return getReport(token, {
      dateFrom: ORG_DATE_FROM,
      dateTo: ORG_DATE_TO,
      ...body,
    });
  }

  it('keeps single-level project grouping behavior', async () => {
    const res = await getReport(adminToken, {});

    expect(res.status).toBe(200);
    expect(res.body.groupBy).toEqual(['project']);
    const platform = res.body.items.find(
      (item: { project: { id: string } | null }) =>
        item.project?.id === platformProjectId,
    );
    expect(platform).toMatchObject({
      task: null,
      user: null,
      totalSeconds: 12600,
      billableSeconds: 10800,
      nonBillableSeconds: 1800,
      entryCount: 3,
    });
    // running entry contributes nowhere
    expect(res.body.summary.totalSeconds).toBe(18900);
  });

  it('returns multi-level leaf rows carrying identity for the full path', async () => {
    const res = await getReport(adminToken, {
      groupBy: ['project', 'user', 'task'],
    });

    expect(res.status).toBe(200);
    expect(res.body.groupBy).toEqual(['project', 'user', 'task']);
    for (const item of res.body.items) {
      expect(item.project).not.toBeNull();
      expect(item.user).not.toBeNull();
      expect(item.task).not.toBeNull();
    }
    const bobApi = res.body.items.find(
      (item: {
        project: { id: string };
        user: { id: string };
        task: { id: string };
      }) =>
        item.project.id === platformProjectId &&
        item.user.id === bobUserId &&
        item.task.id === platformApiTaskId,
    );
    expect(bobApi).toMatchObject({
      totalSeconds: 3600,
      billableSeconds: 3600,
      entryCount: 1,
    });
  });

  it('paginates by top-level group and returns complete subtrees', async () => {
    const res = await getReport(adminToken, {
      groupBy: ['project', 'user'],
      page: 1,
      limit: 1,
      sortBy: 'totalSeconds',
      sortOrder: 'desc',
    });

    expect(res.status).toBe(200);
    // three projects have entries for the admin in the window
    expect(res.body.meta).toMatchObject({ page: 1, limit: 1, total: 3 });
    // heaviest project is Internal Platform (12600s): both member rows arrive
    const projectIds = new Set(
      res.body.items.map(
        (item: { project: { id: string } }) => item.project.id,
      ),
    );
    expect([...projectIds]).toEqual([platformProjectId]);
    expect(res.body.items).toHaveLength(2);
    const totals = res.body.items
      .map((item: { totalSeconds: number }) => item.totalSeconds)
      .sort((a: number, b: number) => a - b);
    expect(totals).toEqual([1800, 10800]);
    // summary still covers all filtered entries, not just the page
    expect(res.body.summary.totalSeconds).toBe(18900);
  });

  it('keeps PM-scoped multi-level reports inside assigned projects', async () => {
    const res = await getReport(pmToken, { groupBy: ['project', 'user'] });

    expect(res.status).toBe(200);
    const projectIds = new Set(
      res.body.items.map(
        (item: { project: { id: string } }) => item.project.id,
      ),
    );
    expect(projectIds.has(probeProjectId)).toBe(false);
    expect(res.body.meta.total).toBe(2);
    expect(res.body.summary.totalSeconds).toBe(18000);
  });

  it('aggregates rows and summary totals across multiple project ids', async () => {
    const res = await getReport(adminToken, {
      groupBy: ['project'],
      projectIds: [platformProjectId, clientProjectId],
    });

    expect(res.status).toBe(200);
    const rows = res.body.items.map(
      (item: { project: { id: string }; totalSeconds: number }) => ({
        id: item.project.id,
        totalSeconds: item.totalSeconds,
      }),
    );
    expect(rows).toContainEqual({
      id: platformProjectId,
      totalSeconds: 12600,
    });
    expect(rows).toContainEqual({ id: clientProjectId, totalSeconds: 5400 });
    expect(rows).toHaveLength(2);
    expect(res.body.meta).toMatchObject({ total: 2 });
    expect(res.body.summary).toMatchObject({
      totalSeconds: 18000,
      billableSeconds: 16200,
      nonBillableSeconds: 1800,
      entryCount: 4,
    });
  });

  it('accepts an empty projectIds array like omitting the filter', async () => {
    const res = await getReport(adminToken, {
      groupBy: ['project'],
      projectIds: [],
    });

    expect(res.status).toBe(200);
    const ids = res.body.items.map(
      (item: { project: { id: string } }) => item.project.id,
    );
    expect(ids).toEqual(
      expect.arrayContaining([
        platformProjectId,
        clientProjectId,
        probeProjectId,
      ]),
    );
    expect(res.body.summary).toMatchObject({
      totalSeconds: 18900,
      billableSeconds: 17100,
      nonBillableSeconds: 1800,
      entryCount: 5,
    });
  });

  it('silently drops out-of-scope project ids for pm reports', async () => {
    const res = await getReport(pmToken, {
      groupBy: ['project'],
      projectIds: [platformProjectId, probeProjectId],
    });

    expect(res.status).toBe(200);
    const ids = res.body.items.map(
      (item: { project: { id: string } }) => item.project.id,
    );
    expect(ids).toEqual([platformProjectId]);
    expect(res.body.summary).toMatchObject({
      totalSeconds: 12600,
      billableSeconds: 10800,
      nonBillableSeconds: 1800,
      entryCount: 3,
    });
  });

  it('returns an empty report when a pm asks for only out-of-scope project ids', async () => {
    const res = await getReport(pmToken, {
      groupBy: ['project'],
      projectIds: [probeProjectId],
    });

    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([]);
    expect(res.body.summary).toMatchObject({
      totalSeconds: 0,
      billableSeconds: 0,
      nonBillableSeconds: 0,
      entryCount: 0,
    });
  });

  it('rejects a non-uuid value in projectIds', async () => {
    const res = await getReport(adminToken, {
      groupBy: ['project'],
      projectIds: ['not-a-uuid'],
    });

    expect(res.status).toBe(400);
  });

  it('filters entries to projects in the requested organization', async () => {
    const res = await getOrgReport(adminToken, {
      groupBy: ['project'],
      organizationIds: [orgAlphaId],
    });

    expect(res.status).toBe(200);
    const ids = res.body.items.map(
      (item: { project: { id: string } }) => item.project.id,
    );
    expect(ids).toEqual([orgAlphaProjectId]);
    expect(res.body.summary).toMatchObject({
      totalSeconds: 3600,
      billableSeconds: 3600,
      nonBillableSeconds: 0,
      entryCount: 1,
    });
  });

  it('aggregates rows across projects in any of the requested organizations', async () => {
    const res = await getOrgReport(adminToken, {
      groupBy: ['project'],
      organizationIds: [orgAlphaId, orgBetaId],
    });

    expect(res.status).toBe(200);
    const ids = res.body.items.map(
      (item: { project: { id: string } }) => item.project.id,
    );
    expect(ids).toHaveLength(2);
    expect(ids).toEqual(
      expect.arrayContaining([orgAlphaProjectId, orgBetaProjectId]),
    );
    expect(res.body.summary).toMatchObject({
      totalSeconds: 10800,
      billableSeconds: 3600,
      nonBillableSeconds: 7200,
      entryCount: 2,
    });
  });

  it('combines project and organization filters as AND conditions', async () => {
    const combined = await getOrgReport(adminToken, {
      groupBy: ['project'],
      projectIds: [orgAlphaProjectId],
      organizationIds: [orgAlphaId, orgBetaId],
    });

    expect(combined.status).toBe(200);
    const combinedIds = combined.body.items.map(
      (item: { project: { id: string } }) => item.project.id,
    );
    // Both filters must hold: the beta org project is narrowed away by the
    // project list, so only the alpha project survives.
    expect(combinedIds).toEqual([orgAlphaProjectId]);
    expect(combined.body.summary).toMatchObject({
      totalSeconds: 3600,
      entryCount: 1,
    });

    // A project without an organization never matches an organization filter.
    const disjoint = await getOrgReport(adminToken, {
      groupBy: ['project'],
      projectIds: [platformProjectId],
      organizationIds: [orgAlphaId],
    });

    expect(disjoint.status).toBe(200);
    expect(disjoint.body.items).toEqual([]);
    expect(disjoint.body.summary).toMatchObject({
      totalSeconds: 0,
      entryCount: 0,
    });
  });

  it('silently drops out-of-scope organization projects for pm reports', async () => {
    const res = await getOrgReport(pmToken, {
      groupBy: ['project'],
      organizationIds: [orgAlphaId, orgBetaId],
    });

    expect(res.status).toBe(200);
    const ids = res.body.items.map(
      (item: { project: { id: string } }) => item.project.id,
    );
    // Beta's project is private and the PM is not assigned to it, so the
    // organization filter alone cannot widen the PM scope back to it.
    expect(ids).toEqual([orgAlphaProjectId]);
    expect(res.body.summary).toMatchObject({
      totalSeconds: 3600,
      entryCount: 1,
    });
  });

  it('returns an empty report when a pm asks for only out-of-scope organization ids', async () => {
    const res = await getOrgReport(pmToken, {
      groupBy: ['project'],
      organizationIds: [orgBetaId],
    });

    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([]);
    expect(res.body.summary).toMatchObject({
      totalSeconds: 0,
      entryCount: 0,
    });
  });

  it('rejects a non-uuid value in organizationIds', async () => {
    const res = await getOrgReport(adminToken, {
      groupBy: ['project'],
      organizationIds: ['not-a-uuid'],
    });

    expect(res.status).toBe(400);
  });

  it('rejects invalid grouping paths', async () => {
    const duplicated = await getReport(adminToken, {
      groupBy: ['project', 'project'],
    });
    const unknown = await getReport(adminToken, {
      groupBy: ['project', 'week'],
    });

    expect(duplicated.status).toBe(400);
    expect(unknown.status).toBe(400);
  });

  it('groups the whole report by billable status', async () => {
    const res = await getReport(adminToken, { groupBy: ['billable'] });

    expect(res.status).toBe(200);
    expect(res.body.groupBy).toEqual(['billable']);
    // Admin scope: billable 10800+5400+900 = 17100, non-billable 1800.
    expect(res.body.items).toHaveLength(2);
    const billable = res.body.items.find(
      (item: { billable: string | null }) => item.billable === 'billable',
    );
    const nonBillable = res.body.items.find(
      (item: { billable: string | null }) => item.billable === 'nonBillable',
    );
    expect(billable).toMatchObject({
      billable: 'billable',
      project: null,
      totalSeconds: 17100,
      billableSeconds: 17100,
    });
    expect(nonBillable).toMatchObject({
      billable: 'nonBillable',
      totalSeconds: 1800,
      nonBillableSeconds: 1800,
    });
  });

  it('splits each project into billable and non-billable sub-groups', async () => {
    const res = await getReport(adminToken, {
      groupBy: ['project', 'billable'],
    });

    expect(res.status).toBe(200);
    const platformRows = res.body.items.filter(
      (item: { project: { id: string } | null }) =>
        item.project?.id === platformProjectId,
    );
    const billable = platformRows.find(
      (row: { billable: string | null }) => row.billable === 'billable',
    );
    const nonBillable = platformRows.find(
      (row: { billable: string | null }) => row.billable === 'nonBillable',
    );

    expect(billable).toMatchObject({
      billable: 'billable',
      totalSeconds: 10800,
      billableSeconds: 10800,
      nonBillableSeconds: 0,
      entryCount: 2,
    });
    expect(nonBillable).toMatchObject({
      billable: 'nonBillable',
      totalSeconds: 1800,
      billableSeconds: 0,
      nonBillableSeconds: 1800,
      entryCount: 1,
    });
  });

  it('rejects member report access', async () => {
    const report = await getReport(memberToken, {});
    expect(report.status).toBe(403);
  });

  function sampleReportDocument() {
    return {
      columns: ['NAME', 'HOURS', 'BILLABLE', 'BILL %'],
      filters: 'Projects: All · Members: All · Grouping: Project',
      footerNote: 'Generated with GiTiempo · Mar 1, 2027',
      masthead: { tag: 'TIME REPORT', wordmark: 'GiTiempo' },
      period: 'Mar 1, 2027 – Apr 1, 2027 · Workspace',
      rows: [
        {
          billable: '10h 00m',
          detail: null,
          hours: '12h 30m',
          isLeaf: true,
          label: 'Internal Platform',
          level: 0,
          share: '80%',
        },
      ],
      stats: [
        { label: 'TRACKED HOURS', value: '12h 30m' },
        { label: 'BILLABLE', value: '10h 00m · 80%' },
      ],
      title: 'Time report',
      total: {
        billable: '10h 00m',
        hours: '12h 30m',
        label: 'Total',
        share: '80%',
      },
    };
  }

  it('styles a client-built report document into a PDF', async () => {
    const res = await request(app.getHttpServer())
      .post('/reports/time/export/pdf')
      .set('Authorization', bearer(adminToken))
      .send({ document: sampleReportDocument() })
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    expect(res.status).toBe(200);
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('rejects report-document rendering for members', async () => {
    const res = await request(app.getHttpServer())
      .post('/reports/time/export/pdf')
      .set('Authorization', bearer(memberToken))
      .send({ document: sampleReportDocument() });

    expect(res.status).toBe(403);
  });

  it('rejects a report document that violates the bounded schema', async () => {
    const res = await request(app.getHttpServer())
      .post('/reports/time/export/pdf')
      .set('Authorization', bearer(adminToken))
      .send({
        document: {
          ...sampleReportDocument(),
          rows: [
            {
              billable: '0h 00m',
              detail: null,
              hours: '0h 00m',
              isLeaf: true,
              // Over the 300-char label cap → schema rejects before rendering.
              label: 'x'.repeat(301),
              level: 0,
              share: '0%',
            },
          ],
        },
      });

    expect(res.status).toBe(400);
  });
});
