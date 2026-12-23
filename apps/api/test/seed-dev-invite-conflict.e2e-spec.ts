import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DrizzleDB } from '../src/db/db.types';
import * as schema from '../src/db/schema';
import {
  DEFAULT_WORKSPACE_ID,
  DEV_INVITE_ID,
  DEV_INVITE_TOKEN_DIGEST,
  main as runSeed,
} from '../src/db/seed';
import { invites, workspaces } from '../src/db/schema';
import { sha256Hex } from './helpers/invite-token';
import { getSeededAdminWorkspace } from './helpers/seeded-workspace';

/**
 * Regression coverage for the seed's dev-invite repair path.
 *
 * ON CONFLICT (id) cannot repair a foreign row holding the dev token digest
 * under a different id, so the seed first deletes foreign digest holders and
 * then upserts the canonical id. Both statements must run atomically so a
 * failure cannot leave the canonical invite deleted or half-restored.
 *
 * The spec corrupts the seeded state in the shared e2e database, re-runs the
 * seed in-process, and asserts the exact final state.
 */
describe('Seed dev invite conflict repair (e2e)', () => {
  let pool: Pool;
  let db: DrizzleDB;
  let adminUserId: string;
  let helperWorkspaceId: string;
  let conflictingInviteId: string;
  let thirdPartyInviteId: string;
  let thirdPartyInviteBefore: typeof invites.$inferSelect;

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    db = drizzle(pool, { schema });

    const { admin } = await getSeededAdminWorkspace(db);
    adminUserId = admin.id;

    const [helperWorkspace] = await db
      .insert(workspaces)
      .values({ name: 'Seed invite conflict helper' })
      .returning();
    helperWorkspaceId = helperWorkspace!.id;

    conflictingInviteId = randomUUID();
    thirdPartyInviteId = randomUUID();

    // The canonical row holds the digest and cannot coexist with a foreign
    // digest holder (invites_token_unique), so corrupting it means pointing it
    // at a foreign workspace AND moving its token away from the digest —
    // exactly the shape ON CONFLICT (id) alone cannot repair.
    const tampered = await db
      .update(invites)
      .set({
        workspaceId: helperWorkspaceId,
        token: sha256Hex(`tampered-${randomUUID()}`),
      })
      .where(eq(invites.id, DEV_INVITE_ID))
      .returning({ id: invites.id });
    expect(tampered).toHaveLength(1);

    await db.insert(invites).values({
      id: conflictingInviteId,
      workspaceId: DEFAULT_WORKSPACE_ID,
      email: `seed-conflict-${randomUUID()}@example.com`,
      token: DEV_INVITE_TOKEN_DIGEST,
      invitedBy: adminUserId,
      role: 'member',
      status: 'pending',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    await db.insert(invites).values({
      id: thirdPartyInviteId,
      workspaceId: DEFAULT_WORKSPACE_ID,
      email: `seed-third-party-${randomUUID()}@example.com`,
      token: sha256Hex(`third-party-${randomUUID()}`),
      invitedBy: adminUserId,
      role: 'member',
      status: 'pending',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    const [thirdPartyRow] = await db
      .select()
      .from(invites)
      .where(eq(invites.id, thirdPartyInviteId));
    thirdPartyInviteBefore = thirdPartyRow!;
  }, 30_000);

  afterAll(async () => {
    if (db) {
      // The foreign digest holder must leave before the digest can return to
      // the canonical row (invites_token_unique).
      if (conflictingInviteId) {
        await db.delete(invites).where(eq(invites.id, conflictingInviteId));
      }
      if (thirdPartyInviteId) {
        await db.delete(invites).where(eq(invites.id, thirdPartyInviteId));
      }
      await db
        .update(invites)
        .set({
          workspaceId: DEFAULT_WORKSPACE_ID,
          token: DEV_INVITE_TOKEN_DIGEST,
        })
        .where(eq(invites.id, DEV_INVITE_ID));
      if (helperWorkspaceId) {
        await db.delete(workspaces).where(eq(workspaces.id, helperWorkspaceId));
      }
    }
    await pool?.end();
  });

  it('re-runs the seed to repair the canonical invite and leaves unrelated invites untouched', async () => {
    await runSeed();

    const digestRows = await db
      .select()
      .from(invites)
      .where(eq(invites.token, DEV_INVITE_TOKEN_DIGEST));
    expect(digestRows).toHaveLength(1);

    const [canonical] = digestRows;
    expect(canonical!.id).toBe(DEV_INVITE_ID);
    expect(canonical!.workspaceId).toBe(DEFAULT_WORKSPACE_ID);

    const [conflictingRow] = await db
      .select()
      .from(invites)
      .where(eq(invites.id, conflictingInviteId));
    expect(conflictingRow).toBeUndefined();

    const [thirdPartyRow] = await db
      .select()
      .from(invites)
      .where(eq(invites.id, thirdPartyInviteId));
    expect(thirdPartyRow).toEqual(thirdPartyInviteBefore);
  });
});
