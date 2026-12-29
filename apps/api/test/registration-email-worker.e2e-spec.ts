import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { inArray, eq } from 'drizzle-orm';
import { AppModule } from '../src/app.module';
import { DRIZZLE } from '../src/db/db.constants';
import type { DrizzleDB } from '../src/db/db.types';
import {
  pendingEmailVerifications,
  registrationEmailJobs,
} from '../src/db/schema';
import { sha256Hex } from '../src/commons/utils/crypto';
import { RegistrationEmailDeliveryService } from '../src/auth/services/registration-email-delivery.service';
import { RegistrationEmailWorkerService } from '../src/auth/services/registration-email-worker.service';

/**
 * F11/F12 acceptance against a real database: two worker instances (the
 * multiple-production-instances case) lease and issue for the same address,
 * the per-address advisory lock plus the cooldown stamp must yield exactly
 * one delivered link, and the loser job must consume without a second email.
 * The in-process polling loop and SMTP transport are both under test control:
 * the loop is stopped and drained, and the delivery service is a fake, so
 * every worker cycle below is driven deterministically by hand.
 */

type DeliveredEmail = { email: string; token: string };

let forwardedForCounter = 1;

describe('Registration email worker concurrency across instances (e2e)', () => {
  const deliveries: DeliveredEmail[] = [];
  const delivery = {
    deliver: vi.fn(async (input: DeliveredEmail) => {
      deliveries.push(input);
    }),
  };

  let app: INestApplication;
  let db: DrizzleDB;
  const touchedEmails: string[] = [];

  function uniqueEmail(prefix: string): string {
    const email = `${prefix}-${randomUUID()}@example.com`;
    touchedEmails.push(email);
    return email;
  }

  function uniqueForwardedFor(): string {
    return `10.47.${forwardedForCounter++}.1`;
  }

  function deliveriesFor(email: string): DeliveredEmail[] {
    return deliveries.filter((entry) => entry.email === email);
  }

  /**
   * A second "instance" against the same database pool; the module-provided
   * worker shares everything except its polling loop, which stays stopped.
   */
  function manualWorker(): RegistrationEmailWorkerService {
    return new RegistrationEmailWorkerService(
      db,
      delivery as unknown as RegistrationEmailDeliveryService,
      { purgeIntervalMs: 0 },
    );
  }

  function postStep1(email: string) {
    return request(app.getHttpServer())
      .post('/auth/register')
      .set('X-Forwarded-For', uniqueForwardedFor())
      .send({ email });
  }

  async function jobsFor(email: string) {
    return db
      .select()
      .from(registrationEmailJobs)
      .where(eq(registrationEmailJobs.normalizedEmail, email));
  }

  async function pendingFor(email: string) {
    const [pending] = await db
      .select()
      .from(pendingEmailVerifications)
      .where(eq(pendingEmailVerifications.normalizedEmail, email));
    return pending;
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(RegistrationEmailDeliveryService)
      .useValue(delivery)
      .compile();
    app = moduleFixture.createNestApplication();
    app.getHttpAdapter().getInstance().set('trust proxy', true);
    await app.init();
    db = app.get<DrizzleDB>(DRIZZLE);
    // The application's own polling loop would race the manual cycles below;
    // stop it and drain any in-flight cycle so job state is observed
    // deterministically.
    await app.get(RegistrationEmailWorkerService).onModuleDestroy();
  });

  afterAll(async () => {
    // The spec's queue and verification rows must not outlive it in the
    // shared e2e database (same cleanup convention as the migration suites).
    if (db && touchedEmails.length > 0) {
      await db
        .delete(registrationEmailJobs)
        .where(inArray(registrationEmailJobs.normalizedEmail, touchedEmails));
      await db
        .delete(pendingEmailVerifications)
        .where(
          inArray(pendingEmailVerifications.normalizedEmail, touchedEmails),
        );
    }
    if (app) {
      await app.close();
    }
  });

  it('delivers exactly one verification link when two instances race the same address', async () => {
    const email = uniqueEmail('worker-race');
    const unrelatedEmail = uniqueEmail('worker-neighbor');
    // A shared E2E database can contain due jobs for other addresses.
    expect((await postStep1(unrelatedEmail)).status).toBe(202);
    expect((await postStep1(email)).status).toBe(202);
    expect((await postStep1(email)).status).toBe(202);

    await Promise.all([manualWorker().runOnce(), manualWorker().runOnce()]);

    const raceDeliveries = deliveriesFor(email);
    expect(raceDeliveries).toHaveLength(1);
    expect(deliveriesFor(unrelatedEmail)).toHaveLength(1);

    // The winner's token is the only state on the address; the loser never
    // invalidated it.
    const pending = await pendingFor(email);
    expect(pending!.tokenHash).toBe(sha256Hex(raceDeliveries[0]!.token));

    const jobs = await jobsFor(email);
    expect(jobs).toHaveLength(2);
    expect(jobs.every((job) => job.status === 'processed')).toBe(true);
  });

  it('consumes a duplicate job without resending while the cooldown stamp is open', async () => {
    const email = uniqueEmail('worker-cooldown');
    expect((await postStep1(email)).status).toBe(202);

    const worker = manualWorker();
    await worker.runOnce();
    expect(deliveriesFor(email)).toHaveLength(1);

    // A later request for the same address queues a second job; the next
    // cycle observes the stamp the first delivery wrote and consumes the job
    // silently instead of invalidating the earlier link.
    expect((await postStep1(email)).status).toBe(202);
    await worker.runOnce();

    const cooldownDeliveries = deliveriesFor(email);
    expect(cooldownDeliveries).toHaveLength(1);
    const pending = await pendingFor(email);
    expect(pending!.tokenHash).toBe(sha256Hex(cooldownDeliveries[0]!.token));

    const jobs = await jobsFor(email);
    expect(jobs).toHaveLength(2);
    expect(jobs.every((job) => job.status === 'processed')).toBe(true);
  });

  it('delivers one link per distinct address when their jobs are processed concurrently', async () => {
    const firstEmail = uniqueEmail('worker-distinct-a');
    const secondEmail = uniqueEmail('worker-distinct-b');
    expect((await postStep1(firstEmail)).status).toBe(202);
    expect((await postStep1(secondEmail)).status).toBe(202);

    // Per-address advisory locks must not over-serialize: two different
    // addresses queued together are both delivered even when two instances
    // race for them.
    await Promise.all([manualWorker().runOnce(), manualWorker().runOnce()]);

    const firstDeliveries = deliveriesFor(firstEmail);
    const secondDeliveries = deliveriesFor(secondEmail);
    expect(firstDeliveries).toHaveLength(1);
    expect(secondDeliveries).toHaveLength(1);

    const firstPending = await pendingFor(firstEmail);
    const secondPending = await pendingFor(secondEmail);
    expect(firstPending!.tokenHash).toBe(sha256Hex(firstDeliveries[0]!.token));
    expect(secondPending!.tokenHash).toBe(
      sha256Hex(secondDeliveries[0]!.token),
    );
    expect(
      (await jobsFor(firstEmail)).every((job) => job.status === 'processed'),
    ).toBe(true);
    expect(
      (await jobsFor(secondEmail)).every((job) => job.status === 'processed'),
    ).toBe(true);
  });
});
