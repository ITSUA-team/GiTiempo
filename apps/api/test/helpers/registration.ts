import type { INestApplication } from '@nestjs/common';
import { expect } from 'vitest';
import type { DrizzleDB } from '../../src/db/db.types';
import { pendingEmailVerifications } from '../../src/db/schema';
import request from 'supertest';
import { sha256Hex } from '../../src/commons/utils/crypto';

let forwardedForCounter = 1;

interface RegistrationPayload {
  [field: string]: unknown;
  email: string;
  fullName: string;
  workspaceName: string;
  password?: string;
}

function nextForwardedFor(): string {
  const high = Math.floor(forwardedForCounter / 250) % 250;
  const low = forwardedForCounter++ % 250 || 1;
  return `10.41.${low}.${high + 1}`;
}

/**
 * Drives the step-1 endpoint, then seeds the pending verification with a
 * known raw token. The worker-issued token is only observable through real
 * SMTP, so the seeded row (superseding anything the worker issued) keeps the
 * flow hermetic.
 */
export function registerEmailRequest(
  app: INestApplication,
  db: DrizzleDB,
  payload: RegistrationPayload,
) {
  const token = payload.email.replace(/[^a-z0-9._@-]/gi, '');
  const step1 = request(app.getHttpServer())
    .post('/auth/register')
    .set('X-Forwarded-For', nextForwardedFor())
    .send({ email: payload.email });
  return step1.then(async (response) => {
    expect(response.status).toBe(202);
    const now = new Date();
    await db
      .insert(pendingEmailVerifications)
      .values({
        normalizedEmail: payload.email.toLowerCase(),
        tokenHash: sha256Hex(token),
        expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
        consumedAt: null,
        lastIssuedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      // A worker tick may have issued its own (unobservable) token for the
      // address between the step-1 call and this seed; supersede it in place.
      .onConflictDoUpdate({
        target: pendingEmailVerifications.normalizedEmail,
        set: {
          tokenHash: sha256Hex(token),
          expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
          consumedAt: null,
          lastIssuedAt: now,
          updatedAt: now,
        },
      });
    return { token, step1Body: response.body as unknown };
  });
}

/**
 * Submits the completion request for a seeded verification token.
 */
export function completeRegistration(
  app: INestApplication,
  token: string,
  payload: RegistrationPayload,
) {
  return request(app.getHttpServer())
    .post('/auth/complete-registration')
    .set('X-Forwarded-For', nextForwardedFor())
    .send({
      token,
      fullName: payload.fullName,
      workspaceName: payload.workspaceName,
      password: payload.password ?? 'password123',
      ownerAcknowledgement: true,
    });
}

export async function registerThroughVerification(
  app: INestApplication,
  db: DrizzleDB,
  payload: RegistrationPayload,
) {
  const { token } = await registerEmailRequest(app, db, payload);
  return completeRegistration(app, token, payload);
}

/**
 * Seeds a pending verification row directly, for flows that only need a
 * claimable token without running the step-1 endpoint.
 */
export async function seedPendingVerification(
  db: DrizzleDB,
  email: string,
  token: string,
  overrides: {
    expiresAt?: Date;
    consumedAt?: Date | null;
    lastIssuedAt?: Date;
  } = {},
): Promise<void> {
  const now = new Date();
  await db.insert(pendingEmailVerifications).values({
    normalizedEmail: email.toLowerCase(),
    tokenHash: sha256Hex(token),
    expiresAt: overrides.expiresAt ?? new Date(now.getTime() + 60 * 60 * 1000),
    consumedAt: overrides.consumedAt ?? null,
    lastIssuedAt: overrides.lastIssuedAt ?? now,
    createdAt: now,
    updatedAt: now,
  });
}
