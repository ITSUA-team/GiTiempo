import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { DRIZZLE } from '../src/db/db.constants';
import type { DrizzleDB } from '../src/db/db.types';
import { users } from '../src/db/schema';
import { seedPendingVerification } from './helpers/registration';

/** Verifies auth throttles trip before login or registration can complete. */
describe('Auth throttling (e2e)', () => {
  let app: INestApplication;
  let db: DrizzleDB;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    db = app.get<DrizzleDB>(DRIZZLE);
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects rapid-fire /auth/login bursts with 429', async () => {
    const server = app.getHttpServer();

    // Send invalid requests sequentially so 400/401 stay distinguishable from
    // 429 without supertest socket races.
    const statuses: number[] = [];
    for (let i = 0; i < 20; i++) {
      const res = await request(server).post('/auth/login').send({});
      statuses.push(res.status);
    }

    for (const status of statuses) {
      expect([400, 401, 429]).toContain(status);
    }
    expect(statuses.some((s) => s === 429)).toBe(true);
  });

  it('rejects rapid-fire /auth/register bursts with 429 and the shared rate-limited code', async () => {
    const server = app.getHttpServer();
    const suffix =
      Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const responses: Array<{ email: string; status: number; code?: string }> =
      [];

    for (let i = 0; i < 7; i++) {
      const email = `throttle.${suffix}.${i}@example.com`;
      const res = await request(server).post('/auth/register').send({ email });
      responses.push({ code: res.body.code, email, status: res.status });
    }

    for (const response of responses) {
      expect([202, 429]).toContain(response.status);
    }
    expect(
      responses.filter((response) => response.status === 202),
    ).toHaveLength(5);

    const throttled = responses.find((response) => response.status === 429);
    expect(throttled).toBeDefined();
    if (!throttled) {
      throw new Error('Expected the register throttle to reject one request');
    }
    expect(throttled.code).toBe('rate_limited');

    const [throttledUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, throttled.email))
      .limit(1);
    expect(throttledUser).toBeUndefined();
  });

  it('rejects the 11th /auth/complete-registration attempt within a minute with 429', async () => {
    const server = app.getHttpServer();
    const email = `complete-throttle.${Date.now().toString(36)}@example.com`;
    const token = `complete-throttle.${randomUUID()}`;
    await seedPendingVerification(db, email, token);

    // Throttle accounting is per-IP, so the burst shares one bucket. The
    // first attempt consumes the token and the remaining attempts meet the
    // uniform invalid-token error while the bucket fills.
    const completion = {
      token,
      fullName: 'Throttle Owner',
      workspaceName: 'Throttle Workspace',
      password: 'password123',
      ownerAcknowledgement: true,
    };
    const responses: Array<{ status: number; code?: string }> = [];
    for (let i = 0; i < 11; i++) {
      const res = await request(server)
        .post('/auth/complete-registration')
        .send(completion);
      responses.push({ code: res.body.code, status: res.status });
    }

    for (const response of responses.slice(0, 10)) {
      expect([200, 400]).toContain(response.status);
    }
    const throttled = responses[10];
    if (!throttled) {
      throw new Error('Expected the 11th completion attempt to be recorded');
    }
    expect(throttled.status).toBe(429);
    expect(throttled.code).toBe('rate_limited');
  });

  it('rejects the 31st /auth/registration/verification preview within a minute with 429', async () => {
    const server = app.getHttpServer();
    const email = `preview-throttle.${Date.now().toString(36)}@example.com`;
    const token = `preview-throttle.${randomUUID()}`;
    await seedPendingVerification(db, email, token);

    const responses: Array<{ status: number; code?: string }> = [];
    for (let i = 0; i < 31; i++) {
      const res = await request(server).get(
        `/auth/registration/verification/${token}`,
      );
      responses.push({ code: res.body.code, status: res.status });
    }

    for (const response of responses.slice(0, 30)) {
      expect(response.status).toBe(200);
    }
    const throttled = responses[30];
    if (!throttled) {
      throw new Error('Expected the 31st preview attempt to be recorded');
    }
    expect(throttled.status).toBe(429);
    expect(throttled.code).toBe('rate_limited');
  });
});
