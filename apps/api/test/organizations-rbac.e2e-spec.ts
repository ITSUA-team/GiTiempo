import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { and, eq, inArray } from 'drizzle-orm';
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
import { AppModule } from '../src/app.module';
import { DRIZZLE } from '../src/db/db.constants';
import type { DrizzleDB } from '../src/db/db.types';
import {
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
import { normalizeGitHubLogin } from '../src/github/github-repo-key';
import { GithubAccountService } from '../src/github/services/github-account.service';
import { GithubInstallationTokenProviderService } from '../src/github/services/github-installation-token-provider.service';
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

interface ArchiveOrganizationPayload {
  organization: OrganizationSummaryPayload;
  affectedProjects: number;
  affectedTasks: number;
  stoppedRunningEntries: number;
}

interface DeleteOrganizationPayload {
  deletedProjects: number;
  deletedTasks: number;
  deletedTimeEntries: number;
}

interface ConvertToAllowedPayload {
  organization: OrganizationSummaryPayload;
  installationSetup: {
    state: string;
    installationUrl: string;
    expiresAt: string;
    existingInstallationId?: string;
  } | null;
}

// Real Nest HTTP stack, real PostgreSQL and the real guard chain. Only the
// GitHub transport and App token minting are simulated (the allow-list
// conversion spec's approach). The suite walks the whole /organizations
// surface in one sweep: admin happy paths, non-admin 403s, cross-workspace
// 404s, and the first-extension-tracking list appearance.
describe('Organizations RBAC sweep (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDB;
  let adminToken: string;
  let memberToken: string;
  let adminUserId: string;
  let memberUserId: string;
  let workspaceId: string;
  let foreignWorkspaceId: string;
  let externalOrgId: string;
  let manualOrgId: string;
  let foreignOrgId: string;

  const suffix = randomUUID();
  const slug = suffix.slice(0, 8);
  const externalLogin = `sweep-ext-${slug}`;
  const manualName = `Sweep Manual ${slug}`;
  const renamedName = `Sweep Renamed ${slug}`;
  const trackingOwner = `SweepOwner-${slug}`;

  const tokens = {
    appToken: vi.fn().mockResolvedValue('simulated-app-jwt'),
    getToken: vi.fn().mockResolvedValue('simulated-installation-token'),
    invalidate: vi.fn(),
  };
  const throttlerStorage = {
    increment: vi.fn().mockResolvedValue({
      totalHits: 0,
      timeToExpire: 60_000,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
  };

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(GithubInstallationTokenProviderService)
      .useValue(tokens)
      .overrideProvider(ThrottlerStorage)
      .useValue(throttlerStorage)
      .compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    db = app.get(DRIZZLE);
    const accounts = app.get(GithubAccountService);
    const config = app.get(ConfigService);
    config.set('GITHUB_APP_ID', '42');
    config.set('GITHUB_APP_SLUG', 'controlled-org-app');

    const adminUid = `org-rbac-admin-${suffix}`;
    const adminEmail = `${adminUid}@example.test`;
    const memberUid = `org-rbac-member-${suffix}`;
    const memberEmail = `${memberUid}@example.test`;

    const [workspace] = await db
      .insert(workspaces)
      .values({ name: `Org RBAC sweep ${suffix}` })
      .returning();
    if (!workspace) throw new Error('Failed to create the test workspace');
    workspaceId = workspace.id;

    const [foreignWorkspace] = await db
      .insert(workspaces)
      .values({ name: `Org RBAC foreign ${suffix}` })
      .returning();
    if (!foreignWorkspace) {
      throw new Error('Failed to create the foreign workspace');
    }
    foreignWorkspaceId = foreignWorkspace.id;

    const insertedUsers = await db
      .insert(users)
      .values([
        {
          firebaseUid: adminUid,
          email: adminEmail,
          displayName: 'RBAC Admin',
        },
        {
          firebaseUid: memberUid,
          email: memberEmail,
          displayName: 'RBAC Member',
        },
      ])
      .returning();
    if (insertedUsers.length !== 2) throw new Error('Failed to create users');
    adminUserId = insertedUsers[0]!.id;
    memberUserId = insertedUsers[1]!.id;

    await db.insert(workspaceMembers).values([
      { workspaceId, userId: adminUserId, role: 'admin' },
      { workspaceId, userId: memberUserId, role: 'member' },
    ]);

    const version = await accounts.getVersion(adminUserId);
    await accounts.saveOAuth(
      adminUserId,
      { githubUserId: '111', login: 'octocat', avatarUrl: null },
      {
        accessToken: 'simulated-admin-oauth',
        refreshToken: null,
        tokenExpiresAt: null,
        refreshTokenExpiresAt: null,
        scopes: ['user:email', 'read:org', 'read:project'],
      },
      version.generation,
      new Date(),
    );

    adminToken = (await login(app, `test:${adminUid}:${adminEmail}:RBAC Admin`))
      .accessToken;
    memberToken = (
      await login(app, `test:${memberUid}:${memberEmail}:RBAC Member`)
    ).accessToken;

    const [externalOrg] = await db
      .insert(workspaceOrganizations)
      .values({
        workspaceId,
        classification: 'external',
        normalizedLogin: externalLogin,
      })
      .returning();
    if (!externalOrg) {
      throw new Error('Failed to seed the external organization');
    }
    externalOrgId = externalOrg.id;

    const [externalProject] = await db
      .insert(projects)
      .values({
        workspaceId,
        organizationId: externalOrgId,
        name: `${externalLogin} Portal`,
        trackingMode: 'external-reference',
      })
      .returning();
    if (!externalProject) {
      throw new Error('Failed to seed the external organization project');
    }
    await db.insert(projectExternalRefs).values({
      workspaceId,
      projectId: externalProject.id,
      provider: 'github',
      externalType: 'repository',
      externalKey: `${externalLogin}/portal`,
      externalUrl: `https://github.com/${externalLogin}/portal`,
      metadata: { githubRepo: `${externalLogin}/portal` },
      referenceProvenance: 'user-supplied',
      syncedAt: null,
    });

    const [foreignOrg] = await db
      .insert(workspaceOrganizations)
      .values({
        workspaceId: foreignWorkspaceId,
        classification: 'external',
        normalizedLogin: `foreign-ext-${slug}`,
      })
      .returning();
    if (!foreignOrg) {
      throw new Error('Failed to seed the foreign organization');
    }
    foreignOrgId = foreignOrg.id;

    const [foreignProject] = await db
      .insert(projects)
      .values({
        workspaceId: foreignWorkspaceId,
        organizationId: foreignOrgId,
        name: `Foreign Portal ${slug}`,
      })
      .returning();
    if (!foreignProject) {
      throw new Error('Failed to seed the foreign organization project');
    }
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await db
      .delete(timeEntries)
      .where(eq(timeEntries.workspaceId, workspaceId));
    await db.delete(tasks).where(eq(tasks.workspaceId, workspaceId));
    await db
      .delete(projectExternalRefs)
      .where(
        inArray(projectExternalRefs.workspaceId, [
          workspaceId,
          foreignWorkspaceId,
        ]),
      );
    await db
      .delete(projects)
      .where(inArray(projects.workspaceId, [workspaceId, foreignWorkspaceId]));
    await db
      .delete(workspaceGitHubInstallations)
      .where(eq(workspaceGitHubInstallations.workspaceId, workspaceId));
    await db
      .delete(workspaceGitHubOrganizations)
      .where(eq(workspaceGitHubOrganizations.workspaceId, workspaceId));
    await db
      .delete(workspaceOrganizations)
      .where(
        inArray(workspaceOrganizations.workspaceId, [
          workspaceId,
          foreignWorkspaceId,
        ]),
      );
    await db
      .delete(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, workspaceId));
    await db
      .delete(workspaces)
      .where(inArray(workspaces.id, [workspaceId, foreignWorkspaceId]));
    await db
      .delete(users)
      .where(inArray(users.id, [adminUserId, memberUserId]));
    await app.close();
  });

  function http(
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    token: string,
    body?: Record<string, unknown>,
  ) {
    const req = request(app.getHttpServer())[method](path);
    if (token) req.set('Authorization', bearer(token));
    if (body !== undefined) req.send(body);
    return req;
  }

  async function listOrganizations(token: string): Promise<{
    status: number;
    body: OrganizationsListPayload;
  }> {
    const res = await http('get', '/organizations', token);
    expect(res.status).toBe(200);
    return { status: res.status, body: res.body as OrganizationsListPayload };
  }

  async function orgRow(organizationId: string) {
    const [row] = await db
      .select()
      .from(workspaceOrganizations)
      .where(eq(workspaceOrganizations.id, organizationId))
      .limit(1);
    return row ?? null;
  }

  async function organizationsIn(scopeWorkspaceId: string) {
    return db
      .select({ id: workspaceOrganizations.id })
      .from(workspaceOrganizations)
      .where(eq(workspaceOrganizations.workspaceId, scopeWorkspaceId));
  }

  async function workspacePolicyRows(scopeWorkspaceId: string) {
    return db
      .select()
      .from(workspaceGitHubOrganizations)
      .where(eq(workspaceGitHubOrganizations.workspaceId, scopeWorkspaceId));
  }

  function stubPromotableAccount(accountLogin: string) {
    const lowerLogin = accountLogin.toLowerCase();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        const parsed = new URL(url);
        const path = parsed.pathname.toLowerCase();
        if (path === '/user/orgs') {
          return Response.json([{ login: accountLogin, avatar_url: null }]);
        }
        if (path === `/user/memberships/orgs/${lowerLogin}`) {
          return Response.json({
            state: 'active',
            role: 'member',
            organization: { id: 321, login: accountLogin },
          });
        }
        if (path === `/orgs/${lowerLogin}/installation`) {
          return Response.json({}, { status: 404 });
        }
        throw new Error(`Unexpected controlled provider request: ${path}`);
      }),
    );
  }

  describe('Admin happy paths', () => {
    it("lists this workspace's organizations without foreign ones", async () => {
      const { body } = await listOrganizations(adminToken);

      const byId = new Map(body.data.map((org) => [org.id, org]));
      expect(byId.has(foreignOrgId)).toBe(false);
      expect(byId.get(externalOrgId)).toMatchObject({
        id: externalOrgId,
        displayName: externalLogin,
        canonicalLogin: externalLogin,
        classification: 'external',
        isArchived: false,
        projectCount: 1,
        activeProjectCount: 1,
        avatarUrl: null,
      });
    });

    it('creates a manual organization without GitHub linkage', async () => {
      const res = await http('post', '/organizations', adminToken, {
        displayName: manualName,
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        id: expect.any(String),
        displayName: manualName,
        canonicalLogin: null,
        classification: 'manual',
        isArchived: false,
        projectCount: 0,
        activeProjectCount: 0,
        avatarUrl: null,
      });
      manualOrgId = res.body.id as string;

      const row = await orgRow(manualOrgId);
      expect(row).toMatchObject({
        workspaceId,
        classification: 'manual',
        normalizedLogin: null,
        displayNameOverride: manualName,
        createdByUserId: adminUserId,
      });
    });

    it('renames an organization keeping the canonical login', async () => {
      const res = await http(
        'patch',
        `/organizations/${externalOrgId}`,
        adminToken,
        { displayName: renamedName },
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: externalOrgId,
        displayName: renamedName,
        canonicalLogin: externalLogin,
        classification: 'external',
        projectCount: 1,
        activeProjectCount: 1,
      });

      const row = await orgRow(externalOrgId);
      expect(row).toMatchObject({
        normalizedLogin: externalLogin,
        displayNameOverride: renamedName,
      });
    });

    it('archives the manual organization without side effects', async () => {
      const res = await http(
        'post',
        `/organizations/${manualOrgId}/archive`,
        adminToken,
      );
      expect(res.status).toBe(200);
      const payload = res.body as ArchiveOrganizationPayload;
      expect(payload.organization).toMatchObject({
        id: manualOrgId,
        classification: 'manual',
        isArchived: true,
        projectCount: 0,
        activeProjectCount: 0,
        activeTaskCount: 0,
        runningTimeEntryCount: 0,
      });
      expect(payload.affectedProjects).toBe(0);
      expect(payload.affectedTasks).toBe(0);
      expect(payload.stoppedRunningEntries).toBe(0);
    });

    it('deletes the archived organization permanently', async () => {
      const res = await http(
        'delete',
        `/organizations/${manualOrgId}`,
        adminToken,
      );
      expect(res.status).toBe(200);
      expect(res.body as DeleteOrganizationPayload).toEqual({
        deletedProjects: 0,
        deletedTasks: 0,
        deletedTimeEntries: 0,
      });

      expect(await orgRow(manualOrgId)).toBeNull();
      const { body } = await listOrganizations(adminToken);
      expect(body.data.some((org) => org.id === manualOrgId)).toBe(false);
    });

    it('promotes the external organization to allowed with a setup payload', async () => {
      stubPromotableAccount(externalLogin);

      const res = await http(
        'post',
        `/organizations/${externalOrgId}/convert-to-allowed`,
        adminToken,
      );
      expect(res.status).toBe(200);
      const payload = res.body as ConvertToAllowedPayload;
      expect(payload.organization).toMatchObject({
        id: externalOrgId,
        displayName: renamedName,
        canonicalLogin: externalLogin,
        classification: 'allowed',
      });
      expect(payload.installationSetup).toMatchObject({
        installationUrl: expect.stringMatching(
          /^https:\/\/github\.com\/apps\/controlled-org-app\/installations\/new\?state=[A-Za-z0-9_-]+$/,
        ),
      });
      expect(typeof payload.installationSetup!.state).toBe('string');
      expect(payload.installationSetup!.state.length).toBeGreaterThanOrEqual(
        32,
      );
      expect(
        Number.isNaN(Date.parse(payload.installationSetup!.expiresAt)),
      ).toBe(false);
      expect(payload.installationSetup!.existingInstallationId).toBeUndefined();

      expect((await orgRow(externalOrgId))?.classification).toBe('allowed');
      const policyRows = await workspacePolicyRows(workspaceId);
      expect(policyRows).toHaveLength(1);
      expect(policyRows[0]).toMatchObject({
        organizationLogin: externalLogin,
        normalizedLogin: externalLogin,
        organizationId: externalOrgId,
      });

      const projectRows = await db
        .select({ trackingMode: projects.trackingMode })
        .from(projects)
        .where(eq(projects.organizationId, externalOrgId));
      expect(projectRows).toHaveLength(1);
      expect(projectRows[0]?.trackingMode).toBe('external-reference');
    });

    it('unlinks the allowed organization back to external', async () => {
      const res = await http(
        'post',
        `/organizations/${externalOrgId}/unlink-allow-list`,
        adminToken,
      );
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: externalOrgId,
        displayName: renamedName,
        canonicalLogin: externalLogin,
        classification: 'external',
        projectCount: 1,
      });

      expect((await orgRow(externalOrgId))?.classification).toBe('external');
      expect(await workspacePolicyRows(workspaceId)).toHaveLength(0);

      const { body } = await listOrganizations(adminToken);
      expect(body.data.find((org) => org.id === externalOrgId)).toMatchObject({
        classification: 'external',
        projectCount: 1,
      });
    });
  });

  describe('Non-admin requests are rejected', () => {
    it('rejects listing with 403', async () => {
      const res = await http('get', '/organizations', memberToken);
      expect(res.status).toBe(403);
    });

    it('rejects manual creation with 403 and stores nothing', async () => {
      const res = await http('post', '/organizations', memberToken, {
        displayName: `Member Manual ${slug}`,
      });
      expect(res.status).toBe(403);
      const rows = await organizationsIn(workspaceId);
      expect(rows.map((row) => row.id)).toEqual([externalOrgId]);
    });

    it('rejects renaming with 403 and keeps the override', async () => {
      const res = await http(
        'patch',
        `/organizations/${externalOrgId}`,
        memberToken,
        { displayName: 'Member Rename' },
      );
      expect(res.status).toBe(403);
      expect((await orgRow(externalOrgId))?.displayNameOverride).toBe(
        renamedName,
      );
    });

    it('rejects archiving with 403 and keeps the organization active', async () => {
      const res = await http(
        'post',
        `/organizations/${externalOrgId}/archive`,
        memberToken,
      );
      expect(res.status).toBe(403);
      expect((await orgRow(externalOrgId))?.isArchived).toBe(false);
    });

    it('rejects deleting with 403 and keeps the organization', async () => {
      const res = await http(
        'delete',
        `/organizations/${externalOrgId}`,
        memberToken,
      );
      expect(res.status).toBe(403);
      expect(await orgRow(externalOrgId)).not.toBeNull();
    });

    it('rejects promotion with 403 and creates no policy row', async () => {
      const res = await http(
        'post',
        `/organizations/${externalOrgId}/convert-to-allowed`,
        memberToken,
      );
      expect(res.status).toBe(403);
      expect((await orgRow(externalOrgId))?.classification).toBe('external');
      expect(await workspacePolicyRows(workspaceId)).toHaveLength(0);
    });

    it('rejects unlinking with 403 and keeps the classification', async () => {
      const res = await http(
        'post',
        `/organizations/${externalOrgId}/unlink-allow-list`,
        memberToken,
      );
      expect(res.status).toBe(403);
      expect((await orgRow(externalOrgId))?.classification).toBe('external');
    });
  });

  describe("Another workspace's organization is out of scope", () => {
    it('rejects renaming the foreign organization with 404', async () => {
      const res = await http(
        'patch',
        `/organizations/${foreignOrgId}`,
        adminToken,
        { displayName: 'Foreign Rename' },
      );
      expect(res.status).toBe(404);
    });

    it('rejects archiving the foreign organization with 404', async () => {
      const res = await http(
        'post',
        `/organizations/${foreignOrgId}/archive`,
        adminToken,
      );
      expect(res.status).toBe(404);
    });

    it('rejects deleting the foreign organization with 404', async () => {
      const res = await http(
        'delete',
        `/organizations/${foreignOrgId}`,
        adminToken,
      );
      expect(res.status).toBe(404);
    });

    it('rejects promoting the foreign organization with 404', async () => {
      const res = await http(
        'post',
        `/organizations/${foreignOrgId}/convert-to-allowed`,
        adminToken,
      );
      expect(res.status).toBe(404);
    });

    it('rejects unlinking the foreign organization with 404', async () => {
      const res = await http(
        'post',
        `/organizations/${foreignOrgId}/unlink-allow-list`,
        adminToken,
      );
      expect(res.status).toBe(404);
    });

    it('leaves the foreign organization untouched', async () => {
      const foreignRows = await organizationsIn(foreignWorkspaceId);
      expect(foreignRows).toHaveLength(1);
      expect(await orgRow(foreignOrgId)).toMatchObject({
        workspaceId: foreignWorkspaceId,
        classification: 'external',
        isArchived: false,
        displayNameOverride: null,
      });
      expect(await workspacePolicyRows(foreignWorkspaceId)).toHaveLength(0);

      const foreignProjects = await db
        .select({ organizationId: projects.organizationId })
        .from(projects)
        .where(eq(projects.workspaceId, foreignWorkspaceId));
      expect(foreignProjects).toHaveLength(1);
      expect(foreignProjects[0]?.organizationId).toBe(foreignOrgId);
    });
  });

  describe('External organization appears after the first extension tracking', () => {
    it('lists the freshly materialized owner organization as external without admin setup', async () => {
      const ownerRepo = `${trackingOwner}/${randomUUID().slice(0, 12)}`;
      // Materialization stores the normalized (lowercase) login, so lookups
      // and display-name assertions have to use the normalized form too.
      const normalizedTrackingOwner = normalizeGitHubLogin(trackingOwner);

      const started = await http(
        'post',
        '/time-entries/timer/start-from-github-reference',
        memberToken,
        {
          githubRepo: ownerRepo,
          issueNumber: 41,
          issueTitle: 'Sweep issue',
          issueUrl: `https://github.com/${ownerRepo}/issues/41`,
        },
      );
      expect(started.status).toBe(201);

      const [entityRow] = await db
        .select()
        .from(workspaceOrganizations)
        .where(
          and(
            eq(workspaceOrganizations.workspaceId, workspaceId),
            eq(workspaceOrganizations.normalizedLogin, normalizedTrackingOwner),
          ),
        )
        .limit(1);
      expect(entityRow).toMatchObject({
        classification: 'external',
        isArchived: false,
      });

      const { body } = await listOrganizations(adminToken);
      expect(body.data.find((org) => org.id === entityRow!.id)).toMatchObject({
        displayName: normalizedTrackingOwner,
        canonicalLogin: normalizedTrackingOwner,
        classification: 'external',
        isArchived: false,
        projectCount: 1,
        activeProjectCount: 1,
        avatarUrl: null,
      });

      const [refRow] = await db
        .select({ projectId: projectExternalRefs.projectId })
        .from(projectExternalRefs)
        .where(eq(projectExternalRefs.externalKey, ownerRepo))
        .limit(1);
      expect(refRow).toBeDefined();
      const [projectRow] = await db
        .select({ organizationId: projects.organizationId })
        .from(projects)
        .where(eq(projects.id, refRow!.projectId))
        .limit(1);
      expect(projectRow?.organizationId).toBe(entityRow!.id);
    });
  });
});
