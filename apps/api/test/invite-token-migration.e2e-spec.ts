import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray, or, sql } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { DRIZZLE } from '../src/db/db.constants';
import type { DrizzleDB } from '../src/db/db.types';
import {
  firebaseIdentityReservations,
  firebaseSubjectBindings,
  invites,
  refreshTokens,
  users,
  workspaceMembers,
} from '../src/db/schema';
import { getSeededAdminWorkspace } from './helpers/seeded-workspace';
import { sha256Hex } from './helpers/invite-token';

/**
 * Upgrade test for 0039: plaintext tokens must be rewritable in place as
 * sha-256 hex digests while the raw tokens stay resolvable through the digest
 * lookup, so links distributed before the migration keep working. The digest
 * transform is applied only to the rows this suite seeds so the shared E2E
 * database is not re-hashed behind other suites.
 */

const SHA256_HEX_DIGEST = /^[0-9a-f]{64}$/;

describe('Invite token hashing migration 0039 (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDB;
  let workspaceId: string;
  let adminUserId: string;

  let pendingInviteId: string;
  let pendingRawToken: string;
  let pendingEmail: string;
  const inviteIds: string[] = [];
  let acceptedUserId: string | null = null;
  let acceptedUserFirebaseUid: string | null = null;

  function seedInvite(input: {
    status: 'pending' | 'accepted';
  }): Promise<{ inviteId: string; rawToken: string; email: string }> {
    const email = `migration-${input.status}-${randomUUID()}@example.com`;
    const rawToken = `plaintext-${randomUUID()}`;
    return db
      .insert(invites)
      .values({
        workspaceId,
        email,
        token: rawToken,
        invitedBy: adminUserId,
        role: 'member',
        status: input.status,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      })
      .returning({ id: invites.id })
      .then((rows) => {
        const row = rows[0];
        if (!row) throw new Error('Expected seeded invite');
        inviteIds.push(row.id);
        return { inviteId: row.id, rawToken, email };
      });
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    db = app.get<DrizzleDB>(DRIZZLE);

    const { admin, workspace } = await getSeededAdminWorkspace(db);
    workspaceId = workspace.id;
    adminUserId = admin.id;

    // The running service stores digests, so the pre-0039 plaintext shape can
    // only exist through direct seeding: one pending invite whose raw link is
    // later accepted, and one non-pending row to prove the statement is
    // status-agnostic.
    const pending = await seedInvite({ status: 'pending' });
    pendingInviteId = pending.inviteId;
    pendingRawToken = pending.rawToken;
    pendingEmail = pending.email;
    await seedInvite({ status: 'accepted' });

    // Replay the idempotent extension setup as the migrator would, but apply
    // the migration's digest transform only to the rows seeded by this suite:
    // running the raw UPDATE would re-hash every invite in the shared E2E
    // database, including fixtures owned by other suites.
    await db.execute(sql.raw('CREATE EXTENSION IF NOT EXISTS pgcrypto'));
    await db
      .update(invites)
      .set({ token: sql`encode(digest(${invites.token}, 'sha256'), 'hex')` })
      .where(inArray(invites.id, inviteIds));
  }, 60_000);

  afterAll(async () => {
    if (db) {
      if (acceptedUserId) {
        await db
          .delete(workspaceMembers)
          .where(eq(workspaceMembers.userId, acceptedUserId));
        await db
          .delete(refreshTokens)
          .where(eq(refreshTokens.userId, acceptedUserId));
        await db
          .delete(firebaseSubjectBindings)
          .where(eq(firebaseSubjectBindings.userId, acceptedUserId));
        await db
          .delete(firebaseIdentityReservations)
          .where(
            or(
              eq(
                firebaseIdentityReservations.firebaseUid,
                acceptedUserFirebaseUid ?? '',
              ),
              eq(firebaseIdentityReservations.normalizedEmail, pendingEmail),
            ),
          );
        await db.delete(users).where(eq(users.id, acceptedUserId));
      }
      if (inviteIds.length) {
        await db.delete(invites).where(inArray(invites.id, inviteIds));
      }
    }
    await app?.close();
  });

  it('re-hashes every seeded plaintext token in place as a sha-256 hex digest', async () => {
    const rows = await db
      .select({ id: invites.id, token: invites.token, status: invites.status })
      .from(invites)
      .where(inArray(invites.id, inviteIds));

    expect(rows).toHaveLength(inviteIds.length);
    for (const row of rows) {
      expect(row.token).toMatch(SHA256_HEX_DIGEST);
      expect(row.token).not.toMatch(/^plaintext-/);
    }
    expect(new Set(rows.map((row) => row.token)).size).toBe(inviteIds.length);
  });

  it('keeps the migrated digest deterministic so the raw token resolves through the digest lookup', async () => {
    const [row] = await db
      .select({ token: invites.token })
      .from(invites)
      .where(eq(invites.id, pendingInviteId));
    expect(row?.token).toBe(sha256Hex(pendingRawToken));

    const lookup = await db
      .select({ id: invites.id })
      .from(invites)
      .where(eq(invites.token, sha256Hex(pendingRawToken)));
    expect(lookup.map((candidate) => candidate.id)).toContain(pendingInviteId);
  });

  it('accepts the invitation with its original raw token after the migration', async () => {
    const inviteeUid = `invitee-${randomUUID()}`;
    const accept = await request(app.getHttpServer())
      .post('/invites/accept')
      .send({
        token: pendingRawToken,
        firebaseIdToken: `test:${inviteeUid}:${pendingEmail}:Invitee`,
      });
    expect(accept.status).toBe(204);

    const [user] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, pendingEmail))
      .limit(1);
    if (!user) throw new Error('Expected accepted invitee user');
    acceptedUserId = user.id;
    acceptedUserFirebaseUid = inviteeUid;

    const membership = await db
      .select({ workspaceId: workspaceMembers.workspaceId })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, user.id));
    expect(membership).toEqual([{ workspaceId }]);

    const acceptedInvite = await db
      .select({ status: invites.status })
      .from(invites)
      .where(eq(invites.id, pendingInviteId));
    expect(acceptedInvite).toEqual([{ status: 'accepted' }]);
  });

  it('rejects a stale raw token that never existed', async () => {
    const accept = await request(app.getHttpServer())
      .post('/invites/accept')
      .send({
        token: 'plaintext-stale',
        firebaseIdToken: 'test:x:x@example.com',
      });
    expect(accept.status).toBe(404);
  });
});
