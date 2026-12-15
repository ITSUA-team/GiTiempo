import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { and, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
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
import { AppModule } from '../src/app.module';
import { DRIZZLE } from '../src/db/db.constants';
import type { DrizzleDB } from '../src/db/db.types';
import {
  projectExternalRefs,
  projects,
  users,
  workspaceGitHubInstallations,
  workspaceGitHubOrganizations,
  workspaceMembers,
  workspaceOrganizations,
  workspaces,
} from '../src/db/schema';
import { GithubAccountService } from '../src/github/services/github-account.service';
import { GithubInstallationTokenProviderService } from '../src/github/services/github-installation-token-provider.service';
import { bearer, login } from './helpers/auth';
import { seedAllowedGitHubOrganization } from './helpers/allowed-github-organization';

interface OrganizationSummaryPayload {
  id: string;
  displayName: string;
  canonicalLogin: string | null;
  classification: 'allowed' | 'external' | 'manual';
  isArchived: boolean;
  projectCount: number;
}

// Real Nest HTTP stack, real PostgreSQL and real service flows. Only the
// GitHub transport and App token minting are simulated.
describe('Organization allow-list conversion (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDB;
  let accounts: GithubAccountService;
  let adminToken: string;
  let memberToken: string;
  let adminUserId: string;
  let memberUserId: string;
  let workspaceId: string;

  const tokens = {
    appToken: vi.fn().mockResolvedValue('simulated-app-jwt'),
    getToken: vi.fn().mockResolvedValue('simulated-installation-token'),
    invalidate: vi.fn(),
  };
  // Each test logs admin and member in fresh; the app's in-memory login
  // throttle would trip across the suite, so the storage is neutralized.
  // The throttling guard itself is covered by the dedicated spec.
  const throttlerStorage = {
    increment: vi.fn().mockResolvedValue({
      totalHits: 0,
      timeToExpire: 60_000,
      isBlocked: false,
      timeToBlockExpire: 0,
    }),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GithubInstallationTokenProviderService)
      .useValue(tokens)
      .overrideProvider(ThrottlerStorage)
      .useValue(throttlerStorage)
      .compile();
    app = module.createNestApplication();
    await app.init();
    db = app.get(DRIZZLE);
    accounts = app.get(GithubAccountService);
    const config = app.get(ConfigService);
    config.set('GITHUB_APP_ID', '42');
    config.set('GITHUB_APP_SLUG', 'controlled-org-app');
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    const suffix = randomUUID();
    const adminUid = `org-convert-admin-${suffix}`;
    const adminEmail = `${adminUid}@example.test`;
    const memberUid = `org-convert-member-${suffix}`;
    const memberEmail = `${memberUid}@example.test`;
    const [workspace] = await db
      .insert(workspaces)
      .values({ name: `Org conversion ${suffix}` })
      .returning();
    workspaceId = workspace!.id;
    const inserted = await db
      .insert(users)
      .values([
        {
          firebaseUid: adminUid,
          email: adminEmail,
          displayName: 'Conversion Admin',
        },
        {
          firebaseUid: memberUid,
          email: memberEmail,
          displayName: 'Conversion Member',
        },
      ])
      .returning();
    adminUserId = inserted[0]!.id;
    memberUserId = inserted[1]!.id;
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
    adminToken = (
      await login(app, `test:${adminUid}:${adminEmail}:Conversion Admin`)
    ).accessToken;
    memberToken = (
      await login(app, `test:${memberUid}:${memberEmail}:Conversion Member`)
    ).accessToken;
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    const workspaceProjects = await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId));
    const projectIds = workspaceProjects.map((row) => row.id);
    if (projectIds.length > 0) {
      await db
        .delete(projectExternalRefs)
        .where(inArray(projectExternalRefs.projectId, projectIds));
      await db.delete(projects).where(inArray(projects.id, projectIds));
    }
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
  });

  afterAll(async () => {
    await app?.close();
  });

  async function seedExternalOrganization(input: {
    login: string;
    withProjectRef?: boolean;
  }) {
    const [entity] = await db
      .insert(workspaceOrganizations)
      .values({
        workspaceId,
        classification: 'external',
        normalizedLogin: input.login,
      })
      .returning();
    if (!entity) throw new Error('Failed to seed the external organization');

    let projectId: string | null = null;
    if (input.withProjectRef) {
      const [project] = await db
        .insert(projects)
        .values({
          workspaceId,
          organizationId: entity.id,
          name: `${input.login} Portal`,
          trackingMode: 'external-reference',
        })
        .returning();
      projectId = project!.id;
      await db.insert(projectExternalRefs).values({
        workspaceId,
        projectId,
        provider: 'github',
        externalType: 'repository',
        externalKey: `${input.login}/portal`,
        externalUrl: `https://github.com/${input.login}/portal`,
        metadata: { githubRepo: `${input.login}/portal` },
        referenceProvenance: 'user-supplied',
        syncedAt: null,
      });
    }
    return { entity, projectId };
  }

  async function seedAllowedOrganizationWithInstallation(input: {
    login: string;
    organizationId?: string;
  }) {
    const { entity, policy } = await seedAllowedGitHubOrganization(db, {
      workspaceId,
      organizationLogin: input.login,
      normalizedLogin: input.login.toLowerCase(),
      createdByUserId: adminUserId,
    });
    await db.insert(workspaceGitHubInstallations).values({
      workspaceId,
      organizationId: input.organizationId ?? '321321',
      organizationLogin: input.login,
      normalizedOrganizationLogin: input.login.toLowerCase(),
      installationId: '420420',
      appId: '42',
      status: 'verified',
      verifiedByUserId: adminUserId,
      verifiedAt: new Date(),
    });
    return { entity, policy };
  }

  async function listOrganizations(token: string) {
    const res = await request(app.getHttpServer())
      .get('/organizations')
      .set('Authorization', bearer(token));
    expect(res.status).toBe(200);
    return res.body as { data: OrganizationSummaryPayload[] };
  }

  describe('POST /organizations/:id/convert-to-allowed', () => {
    function stubPromotableAccount(login: string) {
      const lowerLogin = login.toLowerCase();
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string | URL) => {
          const parsed = new URL(url);
          const path = parsed.pathname.toLowerCase();
          if (path === '/user/orgs') {
            return Response.json([{ login, avatar_url: null }]);
          }
          if (path === `/user/memberships/orgs/${lowerLogin}`) {
            return Response.json({
              state: 'active',
              role: 'member',
              organization: { id: 321, login },
            });
          }
          if (path === `/orgs/${lowerLogin}/installation`) {
            return Response.json({}, { status: 404 });
          }
          throw new Error(`Unexpected controlled provider request: ${path}`);
        }),
      );
    }

    function stubInaccessibleAccount(login: string) {
      const lowerLogin = login.toLowerCase();
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string | URL) => {
          const parsed = new URL(url);
          const path = parsed.pathname.toLowerCase();
          if (path === '/user/orgs') return Response.json([]);
          if (path === `/user/memberships/orgs/${lowerLogin}`) {
            return Response.json({}, { status: 404 });
          }
          if (
            path === '/user/memberships/orgs' &&
            parsed.searchParams.get('state') === 'active'
          ) {
            return Response.json([]);
          }
          throw new Error(`Unexpected controlled provider request: ${path}`);
        }),
      );
    }

    it('promotes an external organization and returns the installation setup payload', async () => {
      const { entity } = await seedExternalOrganization({
        login: 'promote-org',
        withProjectRef: true,
      });
      stubPromotableAccount('Promote-Org');

      const res = await request(app.getHttpServer())
        .post(`/organizations/${entity.id}/convert-to-allowed`)
        .set('Authorization', bearer(adminToken));

      expect(res.status).toBe(200);
      expect(res.body.organization).toMatchObject({
        id: entity.id,
        classification: 'allowed',
        canonicalLogin: 'promote-org',
      });
      expect(res.body.installationSetup).toMatchObject({
        installationUrl: expect.stringMatching(
          /^https:\/\/github.com\/apps\/controlled-org-app\/installations\/new\?state=[A-Za-z0-9_-]+$/,
        ),
      });
      expect(typeof res.body.installationSetup.state).toBe('string');
      expect(res.body.installationSetup!.state.length).toBeGreaterThanOrEqual(
        32,
      );
      expect(
        Number.isNaN(Date.parse(res.body.installationSetup!.expiresAt)),
      ).toBe(false);
      expect(res.body.installationSetup.existingInstallationId).toBeUndefined();

      const [entityRow] = await db
        .select()
        .from(workspaceOrganizations)
        .where(eq(workspaceOrganizations.id, entity.id));
      expect(entityRow?.classification).toBe('allowed');

      const policyRows = await db
        .select()
        .from(workspaceGitHubOrganizations)
        .where(eq(workspaceGitHubOrganizations.workspaceId, workspaceId));
      expect(policyRows).toHaveLength(1);
      expect(policyRows[0]).toMatchObject({
        organizationLogin: 'Promote-Org',
        normalizedLogin: 'promote-org',
        organizationId: entity.id,
      });

      // Existing external-reference projects keep their tracking mode, and
      // the stored repository ref is canonicalized in place — a second alias
      // row would violate the case-insensitive unique index.
      const [project] = await db
        .select()
        .from(projects)
        .where(eq(projects.organizationId, entity.id));
      expect(project?.trackingMode).toBe('external-reference');

      const refRows = await db
        .select()
        .from(projectExternalRefs)
        .where(eq(projectExternalRefs.projectId, project!.id));
      expect(refRows).toHaveLength(1);
      expect(refRows[0]).toMatchObject({
        externalKey: 'Promote-Org/portal',
        externalUrl: 'https://github.com/Promote-Org/portal',
        metadata: { githubRepo: 'Promote-Org/portal' },
        referenceProvenance: 'user-supplied',
      });
    });

    it('is idempotent when the organization is already allowed', async () => {
      const { entity } = await seedAllowedOrganizationWithInstallation({
        login: 'Promote-Org',
      });
      stubPromotableAccount('Promote-Org');

      const first = await request(app.getHttpServer())
        .post(`/organizations/${entity.id}/convert-to-allowed`)
        .set('Authorization', bearer(adminToken));
      expect(first.status).toBe(200);
      expect(first.body.installationSetup).toBeNull();

      const policyRows = await db
        .select()
        .from(workspaceGitHubOrganizations)
        .where(eq(workspaceGitHubOrganizations.workspaceId, workspaceId));
      expect(policyRows).toHaveLength(1);
      const installationRows = await db
        .select()
        .from(workspaceGitHubInstallations)
        .where(eq(workspaceGitHubInstallations.workspaceId, workspaceId));
      expect(installationRows).toHaveLength(1);
    });

    it('rejects promotion with 422 when the org is not visible to the admin account', async () => {
      const { entity } = await seedExternalOrganization({
        login: 'promote-org',
      });
      stubInaccessibleAccount('Promote-Org');

      const res = await request(app.getHttpServer())
        .post(`/organizations/${entity.id}/convert-to-allowed`)
        .set('Authorization', bearer(adminToken));

      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({
        code: 'organization_promotion_membership_denied',
      });

      const [entityRow] = await db
        .select()
        .from(workspaceOrganizations)
        .where(eq(workspaceOrganizations.id, entity.id));
      expect(entityRow?.classification).toBe('external');
      const policyRows = await db
        .select()
        .from(workspaceGitHubOrganizations)
        .where(eq(workspaceGitHubOrganizations.workspaceId, workspaceId));
      expect(policyRows).toHaveLength(0);
    });

    it('rejects promotion with 422 when the provider is temporarily unreachable', async () => {
      const { entity } = await seedExternalOrganization({
        login: 'promote-org',
      });
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new Error('simulated transport failure');
        }),
      );

      const res = await request(app.getHttpServer())
        .post(`/organizations/${entity.id}/convert-to-allowed`)
        .set('Authorization', bearer(adminToken));

      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({
        code: 'organization_promotion_provider_unavailable',
        message: expect.stringContaining('temporarily unavailable'),
      });
      const [entityRow] = await db
        .select()
        .from(workspaceOrganizations)
        .where(eq(workspaceOrganizations.id, entity.id));
      expect(entityRow?.classification).toBe('external');
    });

    it('rejects promotion of a manual organization with 409', async () => {
      const created = await request(app.getHttpServer())
        .post('/organizations')
        .set('Authorization', bearer(adminToken))
        .send({ displayName: 'Manual Corp' });
      expect(created.status).toBe(201);

      const res = await request(app.getHttpServer())
        .post(`/organizations/${created.body.id}/convert-to-allowed`)
        .set('Authorization', bearer(adminToken));
      expect(res.status).toBe(409);

      const [entityRow] = await db
        .select()
        .from(workspaceOrganizations)
        .where(eq(workspaceOrganizations.id, created.body.id));
      expect(entityRow?.classification).toBe('manual');
    });

    it('rejects an unknown organization with 404', async () => {
      stubPromotableAccount('Promote-Org');
      await request(app.getHttpServer())
        .post(`/organizations/${randomUUID()}/convert-to-allowed`)
        .set('Authorization', bearer(adminToken))
        .expect(404);
    });

    it('rejects a non-admin with 403', async () => {
      const { entity } = await seedExternalOrganization({
        login: 'promote-org',
      });
      stubPromotableAccount('Promote-Org');

      await request(app.getHttpServer())
        .post(`/organizations/${entity.id}/convert-to-allowed`)
        .set('Authorization', bearer(memberToken))
        .expect(403);

      const [entityRow] = await db
        .select()
        .from(workspaceOrganizations)
        .where(eq(workspaceOrganizations.id, entity.id));
      expect(entityRow?.classification).toBe('external');
    });
  });

  describe('POST /organizations/:id/unlink-allow-list', () => {
    it('demotes an allowed organization to external keeping projects and refs', async () => {
      const { entity } = await seedAllowedOrganizationWithInstallation({
        login: 'Unlink-Org',
      });
      const [externalProject] = await db
        .insert(projects)
        .values({
          workspaceId,
          organizationId: entity.id,
          name: 'Unlink External',
          trackingMode: 'external-reference',
        })
        .returning();
      await db.insert(projectExternalRefs).values({
        workspaceId,
        projectId: externalProject!.id,
        provider: 'github',
        externalType: 'repository',
        externalKey: 'Unlink-Org/external-repo',
        externalUrl: 'https://github.com/Unlink-Org/external-repo',
        metadata: { githubRepo: 'Unlink-Org/external-repo' },
        referenceProvenance: 'user-supplied',
        syncedAt: null,
      });
      const [managedProject] = await db
        .insert(projects)
        .values({
          workspaceId,
          organizationId: entity.id,
          name: 'Unlink Managed',
        })
        .returning();

      const res = await request(app.getHttpServer())
        .post(`/organizations/${entity.id}/unlink-allow-list`)
        .set('Authorization', bearer(adminToken));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: entity.id,
        classification: 'external',
        projectCount: 2,
      });

      const policyRows = await db
        .select()
        .from(workspaceGitHubOrganizations)
        .where(eq(workspaceGitHubOrganizations.workspaceId, workspaceId));
      expect(policyRows).toHaveLength(0);
      const installationRows = await db
        .select()
        .from(workspaceGitHubInstallations)
        .where(eq(workspaceGitHubInstallations.workspaceId, workspaceId));
      expect(installationRows).toHaveLength(0);

      const [entityRow] = await db
        .select()
        .from(workspaceOrganizations)
        .where(eq(workspaceOrganizations.id, entity.id));
      expect(entityRow?.classification).toBe('external');

      const [keptExternal] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, externalProject!.id));
      expect(keptExternal).toMatchObject({
        id: externalProject!.id,
        organizationId: entity.id,
        trackingMode: 'external-reference',
      });
      const [keptManaged] = await db
        .select()
        .from(projects)
        .where(eq(projects.id, managedProject!.id));
      expect(keptManaged).toMatchObject({
        id: managedProject!.id,
        organizationId: entity.id,
      });
      const keptRefs = await db
        .select()
        .from(projectExternalRefs)
        .where(eq(projectExternalRefs.projectId, externalProject!.id));
      expect(keptRefs).toHaveLength(1);

      const list = await listOrganizations(adminToken);
      const unlinked = list.data.find((org) => org.id === entity.id);
      expect(unlinked).toMatchObject({
        classification: 'external',
        projectCount: 2,
      });
    });

    it('drops the organization from the management list when no external references remain', async () => {
      const { entity } = await seedAllowedOrganizationWithInstallation({
        login: 'Unlink-Org',
      });
      // A managed project alone does not keep the demoted org listed.
      await db.insert(projects).values({
        workspaceId,
        organizationId: entity.id,
        name: 'Unlink Managed Only',
      });

      const res = await request(app.getHttpServer())
        .post(`/organizations/${entity.id}/unlink-allow-list`)
        .set('Authorization', bearer(adminToken));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: entity.id,
        classification: 'external',
        projectCount: 1,
      });

      const [entityRow] = await db
        .select()
        .from(workspaceOrganizations)
        .where(eq(workspaceOrganizations.id, entity.id));
      expect(entityRow).toMatchObject({ classification: 'external' });

      const list = await listOrganizations(adminToken);
      expect(list.data.find((org) => org.id === entity.id)).toBeUndefined();
    });

    it('can re-promote a previously unlinked organization', async () => {
      const { entity } = await seedAllowedOrganizationWithInstallation({
        login: 'Unlink-Org',
      });
      await request(app.getHttpServer())
        .post(`/organizations/${entity.id}/unlink-allow-list`)
        .set('Authorization', bearer(adminToken))
        .expect(200);

      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string | URL) => {
          const path = new URL(url).pathname;
          if (path === '/user/orgs') {
            return Response.json([{ login: 'Unlink-Org', avatar_url: null }]);
          }
          if (path === `/user/memberships/orgs/Unlink-Org`) {
            return Response.json({
              state: 'active',
              role: 'member',
              organization: { id: 321, login: 'Unlink-Org' },
            });
          }
          if (path === '/orgs/Unlink-Org/installation') {
            return Response.json({}, { status: 404 });
          }
          throw new Error(`Unexpected controlled provider request: ${path}`);
        }),
      );

      const res = await request(app.getHttpServer())
        .post(`/organizations/${entity.id}/convert-to-allowed`)
        .set('Authorization', bearer(adminToken));
      expect(res.status).toBe(200);
      expect(res.body.organization).toMatchObject({
        id: entity.id,
        classification: 'allowed',
      });

      const [entityRow] = await db
        .select()
        .from(workspaceOrganizations)
        .where(eq(workspaceOrganizations.id, entity.id));
      expect(entityRow?.classification).toBe('allowed');
      const policyRows = await db
        .select()
        .from(workspaceGitHubOrganizations)
        .where(eq(workspaceGitHubOrganizations.workspaceId, workspaceId));
      expect(policyRows).toHaveLength(1);
    });

    it('rejects unlinking an organization that is not allowed with 409', async () => {
      const [entity] = await db
        .insert(workspaceOrganizations)
        .values({
          workspaceId,
          classification: 'external',
          normalizedLogin: 'external-org',
        })
        .returning();

      await request(app.getHttpServer())
        .post(`/organizations/${entity!.id}/unlink-allow-list`)
        .set('Authorization', bearer(adminToken))
        .expect(409);
    });

    it('rejects an unknown organization with 404', async () => {
      await request(app.getHttpServer())
        .post(`/organizations/${randomUUID()}/unlink-allow-list`)
        .set('Authorization', bearer(adminToken))
        .expect(404);
    });

    it('rejects a non-admin with 403', async () => {
      const { entity } = await seedAllowedOrganizationWithInstallation({
        login: 'Unlink-Org',
      });

      await request(app.getHttpServer())
        .post(`/organizations/${entity.id}/unlink-allow-list`)
        .set('Authorization', bearer(memberToken))
        .expect(403);

      const policyRows = await db
        .select()
        .from(workspaceGitHubOrganizations)
        .where(
          and(
            eq(workspaceGitHubOrganizations.workspaceId, workspaceId),
            eq(workspaceGitHubOrganizations.organizationId, entity.id),
          ),
        );
      expect(policyRows).toHaveLength(1);
      const [entityRow] = await db
        .select()
        .from(workspaceOrganizations)
        .where(eq(workspaceOrganizations.id, entity.id));
      expect(entityRow?.classification).toBe('allowed');
    });
  });
});
