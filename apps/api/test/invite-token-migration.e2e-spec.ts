import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray, or } from 'drizzle-orm';
import { Pool, type PoolClient } from 'pg';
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
import { SHA256_HEX_DIGEST_PATTERN } from '../src/invites/services/invite-token-format';
import { readInviteTokenHashMigrationStatements } from '../src/invites/scripts/backfill-invite-token-hashes';

/**
 * E2E coverage for the invite token hashing rollout (0039 + dual reader):
 *
 * 1. A schema sandbox runs the ACTUAL 0039 SQL file end to end, proving its
 *    predicate: only legacy plaintext rows convert, digest-shaped rows are
 *    untouched, and repeating the statements cannot double-hash. The sandbox
 *    keeps unrelated fixtures in the shared E2E database out of reach.
 * 2. The running API is exercised against rows in both shapes: an original
 *    link still resolves after conversion, a converted row is never matched
 *    as plaintext via its stored digest, and an unconverted legacy row keeps
 *    resolving until the post-deploy backfill converts it.
 */

const MIGRATION_0039 = readFileSync(
  resolve(process.cwd(), 'drizzle/0039_hash_invite_tokens.sql'),
  'utf8',
);

const SHA256_HEX_DIGEST = /^[0-9a-f]{64}$/;

describe('Invite token hashing rollout 0039 (e2e)', () => {
  describe('0039 SQL file against a schema sandbox', () => {
    let pool: Pool;
    let client: PoolClient;
    let schema: string;

    interface SandboxRow {
      id: string;
      kind: 'legacy-pending' | 'legacy-accepted' | 'already-digest';
      rawToken: string;
    }

    const rows: SandboxRow[] = [
      {
        id: randomUUID(),
        kind: 'legacy-pending',
        rawToken: `plaintext-${randomUUID()}`,
      },
      {
        id: randomUUID(),
        kind: 'legacy-accepted',
        rawToken: `plaintext-${randomUUID()}`,
      },
      {
        id: randomUUID(),
        kind: 'already-digest',
        rawToken: `token-${randomUUID()}`,
      },
    ];

    async function run0039Statements(): Promise<void> {
      // The sandbox executes exactly what the production backfill executes:
      // the runner's own splitter (comment stripping included), not a local
      // re-implementation that can drift from it.
      const statements = readInviteTokenHashMigrationStatements();
      await client.query('BEGIN');
      try {
        for (const statement of statements) {
          await client.query(statement);
        }
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }

    async function sandboxTokens(): Promise<Map<string, string>> {
      const result = await client.query<{ id: string; token: string }>(
        'SELECT id::text AS id, token FROM "invites" WHERE id = ANY($1::uuid[])',
        [rows.map((row) => row.id)],
      );
      const tokens = new Map<string, string>();
      for (const row of result.rows) tokens.set(row.id, row.token);
      return tokens;
    }

    beforeAll(async () => {
      pool = new Pool({ connectionString: process.env.DATABASE_URL });
      client = await pool.connect();
      schema = `invite_token_hash_migration_${randomUUID().replaceAll('-', '')}`;
      await client.query(`CREATE SCHEMA "${schema}"`);
      await client.query(`SET search_path TO "${schema}", public`);
      await client.query(`
        CREATE TABLE "invites" (
          "id" uuid PRIMARY KEY,
          "token" varchar(255) NOT NULL,
          CONSTRAINT "invites_token_unique" UNIQUE ("token")
        )
      `);
      for (const row of rows) {
        const token =
          row.kind === 'already-digest'
            ? sha256Hex(row.rawToken)
            : row.rawToken;
        await client.query(
          'INSERT INTO "invites" ("id", "token") VALUES ($1, $2)',
          [row.id, token],
        );
      }
    }, 30_000);

    afterAll(async () => {
      if (client) {
        await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        client.release();
      }
      await pool?.end();
    });

    it('binds the migration predicate to the reader legacy pattern', () => {
      const match = MIGRATION_0039.match(/"token"\s*!~\s*'([^']+)'/);
      expect(match).toBeTruthy();
      expect(match![1]).toBe(SHA256_HEX_DIGEST_PATTERN);
    });

    it('converts only legacy rows and leaves digest-shaped rows untouched', async () => {
      await run0039Statements();

      const tokens = await sandboxTokens();
      expect(tokens.size).toBe(rows.length);
      for (const row of rows) {
        const token = tokens.get(row.id);
        expect(token).toBe(sha256Hex(row.rawToken));
        if (row.kind !== 'already-digest') {
          // The legacy plaintext token was replaced by its digest.
          expect(token).not.toBe(row.rawToken);
        }
      }
      expect(new Set(tokens.values()).size).toBe(rows.length);
    });

    it('cannot double-hash on a second pass so replayed backfills stay idempotent', async () => {
      await run0039Statements();
      const afterFirstPass = await sandboxTokens();

      await run0039Statements();
      const afterSecondPass = await sandboxTokens();

      expect([...afterSecondPass.entries()]).toEqual([
        ...afterFirstPass.entries(),
      ]);
      for (const row of rows) {
        expect(afterSecondPass.get(row.id)).toBe(sha256Hex(row.rawToken));
      }
    });
  });

  describe('dual reader against the running API', () => {
    let app: INestApplication;
    let db: DrizzleDB;
    let workspaceId: string;
    let adminUserId: string;

    let convertedInviteId: string;
    let convertedRawToken: string;
    let convertedEmail: string;
    let legacyRawToken: string;
    let legacyEmail: string;
    let digestOnlyInviteId: string;
    let digestOnlyStoredDigest: string;
    const inviteIds: string[] = [];
    const acceptedUsers: Array<{ id: string; firebaseUid: string }> = [];

    async function seedInvite(
      storedToken: string,
      email: string,
    ): Promise<string> {
      const [row] = await db
        .insert(invites)
        .values({
          workspaceId,
          email,
          token: storedToken,
          invitedBy: adminUserId,
          role: 'member',
          status: 'pending',
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        })
        .returning();
      const inviteId = row!.id;
      inviteIds.push(inviteId);
      return inviteId;
    }

    async function acceptInvite(
      rawToken: string,
      email: string,
    ): Promise<string> {
      const inviteeUid = `invitee-${randomUUID()}`;
      const accept = await request(app.getHttpServer())
        .post('/invites/accept')
        .send({
          token: rawToken,
          firebaseIdToken: `test:${inviteeUid}:${email}:Invitee`,
        });
      expect(accept.status).toBe(204);

      const [user] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);
      expect(user).toBeDefined();
      acceptedUsers.push({ id: user!.id, firebaseUid: inviteeUid });

      const membership = await db
        .select({ workspaceId: workspaceMembers.workspaceId })
        .from(workspaceMembers)
        .where(eq(workspaceMembers.userId, user!.id));
      expect(membership).toEqual([{ workspaceId }]);

      return user!.id;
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

      // A converted row is what the post-deploy backfill leaves behind: the
      // digest is stored and only the raw token was ever delivered. A legacy
      // row is what the replaced image could still write during the rollout
      // overlap window.
      convertedRawToken = `plaintext-${randomUUID()}`;
      convertedEmail = `migration-converted-${randomUUID()}@example.com`;
      convertedInviteId = await seedInvite(
        sha256Hex(convertedRawToken),
        convertedEmail,
      );

      legacyRawToken = `plaintext-${randomUUID()}`;
      legacyEmail = `migration-legacy-${randomUUID()}@example.com`;
      await seedInvite(legacyRawToken, legacyEmail);

      digestOnlyStoredDigest = sha256Hex(`plaintext-${randomUUID()}`);
      digestOnlyInviteId = await seedInvite(
        digestOnlyStoredDigest,
        `migration-digest-only-${randomUUID()}@example.com`,
      );
    }, 60_000);

    afterEach(async () => {
      if (!db || acceptedUsers.length === 0) return;
      const userIds = acceptedUsers.map((user) => user.id);
      const firebaseUids = acceptedUsers.map((user) => user.firebaseUid);
      await db
        .delete(workspaceMembers)
        .where(inArray(workspaceMembers.userId, userIds));
      await db
        .delete(refreshTokens)
        .where(inArray(refreshTokens.userId, userIds));
      await db
        .delete(firebaseSubjectBindings)
        .where(inArray(firebaseSubjectBindings.userId, userIds));
      await db
        .delete(firebaseIdentityReservations)
        .where(
          or(
            inArray(firebaseIdentityReservations.firebaseUid, firebaseUids),
            inArray(firebaseIdentityReservations.normalizedEmail, [
              convertedEmail,
              legacyEmail,
            ]),
          ),
        );
      await db.delete(users).where(inArray(users.id, userIds));
      acceptedUsers.length = 0;
      await db
        .update(invites)
        .set({ status: 'pending' })
        .where(inArray(invites.id, inviteIds));
    });

    afterAll(async () => {
      if (db) {
        await db.delete(invites).where(inArray(invites.id, inviteIds));
      }
      await app?.close();
    });

    it('resolves the original raw link of a converted row through the digest reader', async () => {
      await acceptInvite(convertedRawToken, convertedEmail);

      const [row] = await db
        .select({ status: invites.status })
        .from(invites)
        .where(eq(invites.id, convertedInviteId));
      expect(row?.status).toBe('accepted');
    });

    it('never resolves a converted row when its stored digest is presented as the token', async () => {
      const acceptWithDigest = await request(app.getHttpServer())
        .post('/invites/accept')
        .send({
          // The stored digest itself must not act as a credential: the legacy
          // fallback is bound to 0039's predicate and cannot match a row that
          // already holds a sha-256 digest.
          token: digestOnlyStoredDigest,
          firebaseIdToken: 'test:x:ignored@example.com',
        });
      expect(acceptWithDigest.status).toBe(404);

      const [row] = await db
        .select({ token: invites.token, status: invites.status })
        .from(invites)
        .where(eq(invites.id, digestOnlyInviteId));
      expect(row?.token).toBe(digestOnlyStoredDigest);
      expect(row?.token).toMatch(SHA256_HEX_DIGEST);
      expect(row?.status).toBe('pending');
    });

    it('resolves an unconverted legacy row through the legacy plaintext fallback', async () => {
      await acceptInvite(legacyRawToken, legacyEmail);
    });
  });
});
