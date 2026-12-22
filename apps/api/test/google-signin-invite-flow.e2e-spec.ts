import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { eq, or } from 'drizzle-orm';
import { AppModule } from '../src/app.module';
import { TokenService } from '../src/auth/services/token.service';
import { GoogleIdTokenVerifier } from '../src/auth/services/google-id-token-verifier.service';
import { InviteDeliveryService } from '../src/invites/services/invite-delivery.service';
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
import { bearer, login } from './helpers/auth';
import { sha256Hex } from './helpers/invite-token';
import { getSeededAdminWorkspace } from './helpers/seeded-workspace';

/**
 * Cross-flow check: a real invite is created through the admin API, accepted
 * with its raw token via the digest lookup, and the invited Google identity
 * then signs in on its own to reach protected endpoints.
 */

type GoogleProof = { email: string; subject: string };

let loginCounter = 1;

describe('Google sign-in after a real invite is created and accepted (e2e)', () => {
  const delivery = { deliver: vi.fn() };
  const verifier = {
    verify: vi.fn<() => Promise<GoogleProof>>(),
  };

  let app: INestApplication;
  let db: DrizzleDB;
  let tokens: TokenService;
  let workspaceId: string;
  let inviteeEmail: string;
  let inviteeUserId: string | null = null;
  let inviteeFirebaseUid: string | null = null;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(InviteDeliveryService)
      .useValue(delivery)
      .overrideProvider(GoogleIdTokenVerifier)
      .useValue(verifier)
      .compile();
    app = moduleFixture.createNestApplication();
    app.getHttpAdapter().getInstance().set('trust proxy', true);
    await app.init();
    db = app.get<DrizzleDB>(DRIZZLE);
    tokens = app.get(TokenService);

    const { workspace } = await getSeededAdminWorkspace(db);
    workspaceId = workspace.id;
    inviteeEmail = `google-invitee-${randomUUID()}@example.test`;
  });

  afterAll(async () => {
    if (db) {
      await db.delete(invites).where(eq(invites.email, inviteeEmail));
      if (inviteeUserId) {
        await db
          .delete(workspaceMembers)
          .where(eq(workspaceMembers.userId, inviteeUserId));
        await db
          .delete(refreshTokens)
          .where(eq(refreshTokens.userId, inviteeUserId));
        await db
          .delete(firebaseSubjectBindings)
          .where(eq(firebaseSubjectBindings.userId, inviteeUserId));
        await db.delete(users).where(eq(users.id, inviteeUserId));
      }
      await db
        .delete(firebaseIdentityReservations)
        .where(
          or(
            eq(
              firebaseIdentityReservations.firebaseUid,
              inviteeFirebaseUid ?? '',
            ),
            eq(firebaseIdentityReservations.normalizedEmail, inviteeEmail),
          ),
        );
    }
    await app?.close();
  });

  it('turns an invited Google identity into a working session', async () => {
    const subject = `google-subject-${randomUUID()}`;
    inviteeFirebaseUid = `google-alias-${randomUUID().slice(0, 8)}`;
    const googleIdToken = 'google-id-token';
    const firebaseIdToken = `test:${inviteeFirebaseUid}:${inviteeEmail}:Google Invitee:provider=google.com:google-subject=${subject}:claim-email=absent:live-email=absent`;
    verifier.verify.mockResolvedValue({ email: inviteeEmail, subject });

    const adminTokens = await login(app);

    const created = await request(app.getHttpServer())
      .post('/invites')
      .set('Authorization', bearer(adminTokens.accessToken))
      .send({ email: inviteeEmail, role: 'member' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      email: inviteeEmail,
      status: 'pending',
    });

    const delivered = delivery.deliver.mock.calls[0]?.[0] as
      | { inviteUrl?: string }
      | undefined;
    const rawToken = delivered?.inviteUrl
      ? new URL(delivered.inviteUrl).searchParams.get('token')
      : null;
    if (!rawToken) {
      throw new Error('Expected raw token in delivered invite URL');
    }

    const [stored] = await db
      .select({ token: invites.token, status: invites.status })
      .from(invites)
      .where(eq(invites.email, inviteeEmail));
    expect(stored).toEqual({
      token: sha256Hex(rawToken),
      status: 'pending',
    });

    const accepted = await request(app.getHttpServer())
      .post('/invites/accept')
      .send({ token: rawToken, firebaseIdToken, googleIdToken });
    expect(accepted.status).toBe(204);

    const googleSession = await request(app.getHttpServer())
      .post('/auth/login')
      .set('X-Forwarded-For', `10.479.0.${loginCounter++}`)
      .send({ firebaseIdToken, googleIdToken });
    expect(googleSession.status).toBe(200);
    const pair = googleSession.body as {
      accessToken: string;
      refreshToken: string;
      accessTokenExpiresIn: number;
    };
    expect(pair.accessToken).toBeTruthy();
    expect(pair.refreshToken).toBeTruthy();

    const claims = tokens.verifyAccess(pair.accessToken);
    expect(claims.workspaceId).toBe(workspaceId);
    expect(claims.role).toBe('member');

    const [invitee] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, inviteeEmail));
    if (!invitee) throw new Error('Expected created invitee user');
    expect(claims.sub).toBe(invitee.id);
    inviteeUserId = invitee.id;

    const membership = await db
      .select({ workspaceId: workspaceMembers.workspaceId })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, invitee.id));
    expect(membership).toEqual([{ workspaceId }]);

    const me = await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', bearer(pair.accessToken));
    expect(me.status).toBe(200);
    expect(me.body.email).toBe(inviteeEmail);

    const [inviteRow] = await db
      .select({ status: invites.status })
      .from(invites)
      .where(eq(invites.email, inviteeEmail));
    expect(inviteRow).toEqual({ status: 'accepted' });
  });
});
