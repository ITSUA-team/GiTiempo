import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { eq, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation';
import type { DrizzleDB } from '../../db/db.types';
import * as schema from '../../db/schema';
import { pendingEmailVerifications } from '../schemas/pending-email-verifications.schema';
import { registrationEmailJobs } from '../schemas/registration-email-jobs.schema';
import type { RegistrationEmailDeliveryService } from './registration-email-delivery.service';
import {
  DEFAULT_REGISTRATION_EMAIL_WORKER_SETTINGS,
  RegistrationEmailWorkerService,
  registrationWorkerSettingsFromEnv,
  type RegistrationEmailJobRow,
} from './registration-email-worker.service';

const pgDialect = new PgDialect();
const BASE = new Date('2026-06-01T10:00:00Z');
const LEASE_MS = DEFAULT_REGISTRATION_EMAIL_WORKER_SETTINGS.leaseDurationMs;
const TOKEN_TTL_MS =
  DEFAULT_REGISTRATION_EMAIL_WORKER_SETTINGS.tokenTtlSeconds * 1_000;
const DAY_MS = 86_400_000;

// Test scripts run with cwd apps/api, where drizzle-kit keeps the SQL
// migrations that seed the throwaway test database.
const DRIZZLE_MIGRATIONS_FOLDER = resolve(process.cwd(), 'drizzle');

/**
 * Only isolated gitiempo_e2e* databases (the same allowlist as the e2e
 * suite's database guard) may host the real-database crash-recovery test.
 */
const RECOVERY_DATABASE_NAME_PATTERN = /^gitiempo_e2e(?:_[a-z0-9]+)*$/;

function workerRecoveryDatabaseUrl(): string | undefined {
  const url = process.env.DATABASE_URL;
  if (!url) return undefined;
  try {
    const databaseName = decodeURIComponent(new URL(url).pathname.slice(1));
    return RECOVERY_DATABASE_NAME_PATTERN.test(databaseName) ? url : undefined;
  } catch {
    return undefined;
  }
}

interface HarnessOptions {
  leasedRows?: RegistrationEmailJobRow[];
  userRows?: Array<{ id: string }>;
  pendingUpsertRows?: Array<{ id: string }>;
  purgePendingRows?: Array<{ id: string }>;
  purgeJobRows?: Array<{ id: string }>;
  /** Cooldown re-check results, consumed in order; the last one repeats. */
  cooldownLookups?: Array<Array<{ lastIssuedAt: Date }>>;
  handlerError?: Error;
  deliveryError?: Error;
  transactionError?: Error;
}

interface UpdateCapture {
  values: Record<string, unknown>;
  where: SQL;
}

function paramMs(value: unknown): number {
  return new Date(value as string).getTime();
}

function jobRow(
  overrides: Partial<RegistrationEmailJobRow> = {},
): RegistrationEmailJobRow {
  return {
    id: randomUUID(),
    normalizedEmail: 'user@example.com',
    status: 'pending',
    attempts: 0,
    availableAt: BASE,
    createdAt: BASE,
    processedAt: null,
    ...overrides,
  };
}

function leasedRow(
  overrides: Partial<RegistrationEmailJobRow> = {},
): RegistrationEmailJobRow {
  return jobRow({
    status: 'processing',
    attempts: 1,
    availableAt: new Date(BASE.getTime() + LEASE_MS),
    ...overrides,
  });
}

function createWorkerHarness(options: HarnessOptions = {}) {
  const claimed = options.leasedRows ?? [];
  const claimQueue = [...claimed];
  const cooldownLookups = [...(options.cooldownLookups ?? [])];
  const captured = {
    resetUpdate: null as UpdateCapture | null,
    leaseSelectWhere: null as SQL | null,
    leaseSelectForArgs: [] as Array<unknown[]>,
    leaseUpdates: [] as Array<UpdateCapture & { returning: unknown }>,
    cooldownWheres: [] as SQL[],
    advisoryLocks: [] as SQL[],
    userLookupWhere: null as SQL | null,
    pendingInsertValues: [] as Array<Record<string, unknown>>,
    pendingConflictConfigs: [] as Array<Record<string, unknown>>,
    deliveries: [] as Array<{ email: unknown; token: unknown }>,
    jobUpdates: [] as UpdateCapture[],
    purgeWheres: [] as Array<{ table: unknown; where: SQL }>,
  };

  // Each cycle leases one row at a time (F12), so a claim is consumed once and
  // the pool drains across the runOnce lease loop.
  const leaseSelectLimit = vi.fn(async () => {
    const next = claimQueue.shift();
    return next ? [next] : [];
  });
  const leaseSelectFor = vi.fn((...args: unknown[]) => {
    captured.leaseSelectForArgs.push(args);
    return { limit: leaseSelectLimit };
  });
  const leaseSelectOrderBy = vi.fn(() => ({ for: leaseSelectFor }));
  const leaseSelectWhere = vi.fn((where: SQL) => {
    captured.leaseSelectWhere = where;
    return { orderBy: leaseSelectOrderBy };
  });

  const cooldownLimit = vi.fn(async () =>
    cooldownLookups.length > 1
      ? cooldownLookups.shift()!
      : (cooldownLookups[0] ?? []),
  );
  const cooldownSelectWhere = vi.fn((where: SQL) => {
    captured.cooldownWheres.push(where);
    return { limit: cooldownLimit };
  });

  // The issuance transaction selects pending_email_verifications; the lease
  // transaction selects registration_email_jobs.
  const txSelect = vi.fn(() => ({
    from: (table: unknown) => ({
      where:
        table === pendingEmailVerifications
          ? cooldownSelectWhere
          : leaseSelectWhere,
    }),
  }));
  const txExecute = vi.fn(async (query: SQL) => {
    captured.advisoryLocks.push(query);
  });

  const leaseUpdateReturning = vi.fn(async () => options.leasedRows ?? []);
  const txSet = vi.fn((values: Record<string, unknown>) => {
    if ('availableAt' in values) {
      return {
        where: (where: SQL) => {
          captured.leaseUpdates.push({
            values,
            where,
            returning: undefined,
          });
          return Object.assign(Promise.resolve(undefined), {
            returning: leaseUpdateReturning,
          });
        },
      };
    }
    return {
      where: (where: SQL) => {
        captured.resetUpdate = { values, where };
        return Promise.resolve(undefined);
      },
    };
  });
  const txUpdate = vi.fn(() => ({ set: txSet }));

  const userLimit = vi.fn(async () => options.userRows ?? []);
  const userWhere = vi.fn((where: SQL) => {
    captured.userLookupWhere = where;
    return { limit: userLimit };
  });
  const userSelect = vi.fn(() => ({ from: () => ({ where: userWhere }) }));

  const pendingReturning = vi.fn(async () => {
    if (options.handlerError) throw options.handlerError;
    return options.pendingUpsertRows ?? [];
  });
  const pendingConflict = vi.fn((config: Record<string, unknown>) => {
    captured.pendingConflictConfigs.push(config);
    return { returning: pendingReturning };
  });
  const pendingValues = vi.fn((values: Record<string, unknown>) => {
    captured.pendingInsertValues.push(values);
    return { onConflictDoUpdate: pendingConflict };
  });
  const pendingInsert = vi.fn(() => ({ values: pendingValues }));

  const dbUpdateSet = vi.fn((values: Record<string, unknown>) => ({
    where: (where: SQL) => {
      captured.jobUpdates.push({ values, where });
      return Promise.resolve(undefined);
    },
  }));

  const purgePendingReturning = vi.fn(
    async () => options.purgePendingRows ?? [],
  );
  const purgeJobsReturning = vi.fn(async () => options.purgeJobRows ?? []);
  const deleteFn = vi.fn((table: unknown) => ({
    where: (where: SQL) => {
      captured.purgeWheres.push({ table, where });
      return Object.assign(Promise.resolve(undefined), {
        returning:
          table === pendingEmailVerifications
            ? purgePendingReturning
            : purgeJobsReturning,
      });
    },
  }));

  const transaction = vi.fn(
    async (callback: (tx: unknown) => Promise<unknown>) => {
      if (options.transactionError) throw options.transactionError;
      return callback({
        execute: txExecute,
        select: txSelect,
        update: txUpdate,
        insert: pendingInsert,
      });
    },
  );

  const db = {
    select: userSelect,
    update: () => ({ set: dbUpdateSet }),
    insert: pendingInsert,
    delete: deleteFn,
    transaction,
  } as unknown as DrizzleDB;

  const delivery = {
    deliver: vi.fn(async (input: { email: string; token: string }) => {
      captured.deliveries.push(input);
      if (options.deliveryError) throw options.deliveryError;
    }),
  } as unknown as RegistrationEmailDeliveryService;

  const worker = new RegistrationEmailWorkerService(db, delivery);
  const loggerLogSpy = vi.spyOn(worker['logger'], 'log');
  const loggerWarnSpy = vi.spyOn(worker['logger'], 'warn');
  const loggerErrorSpy = vi.spyOn(worker['logger'], 'error');

  return {
    captured,
    db,
    delivery,
    worker,
    spies: {
      leaseSelectFor,
      leaseSelectLimit,
      leaseUpdateReturning,
      cooldownLimit,
      cooldownSelectWhere,
      txExecute,
      userLimit,
      pendingValues,
      pendingReturning,
      dbUpdateSet,
      purgePendingReturning,
      purgeJobsReturning,
      transaction,
      loggerLog: loggerLogSpy,
      loggerWarn: loggerWarnSpy,
      loggerError: loggerErrorSpy,
    },
  };
}

function loggedEventNames(
  harness: ReturnType<typeof createWorkerHarness>,
): string[] {
  const payloads = [
    ...harness.spies.loggerLog.mock.calls,
    ...harness.spies.loggerWarn.mock.calls,
  ].flat();
  return payloads.flatMap((payload) => {
    const event = (payload as { event?: unknown } | undefined)?.event;
    return typeof event === 'string' ? [event] : [];
  });
}

describe('RegistrationEmailWorkerService', () => {
  let harness: ReturnType<typeof createWorkerHarness>;

  beforeEach(() => {
    harness = createWorkerHarness();
  });

  describe('lease and crash recovery', () => {
    it('resumes rows left in-flight by a crashed worker and completes them', async () => {
      const crashed = jobRow({
        status: 'processing',
        attempts: 2,
        availableAt: new Date(BASE.getTime() - 1_000),
      });
      harness = createWorkerHarness({
        leasedRows: [crashed],
        pendingUpsertRows: [{ id: 'pending-1' }],
      });

      await harness.worker.runOnce(BASE);

      const reset = harness.captured.resetUpdate;
      expect(reset).toEqual({
        values: { status: 'pending' },
        where: expect.anything(),
      });
      const resetRendered = pgDialect.sqlToQuery(reset!.where);
      expect(resetRendered.params[0]).toBe('processing');
      expect(paramMs(resetRendered.params[1])).toBe(BASE.getTime());

      const leaseRendered = pgDialect.sqlToQuery(
        harness.captured.leaseSelectWhere!,
      );
      expect(leaseRendered.params[0]).toBe('pending');
      expect(paramMs(leaseRendered.params[1])).toBe(BASE.getTime());
      expect(harness.spies.leaseSelectFor).toHaveBeenCalledWith('update', {
        skipLocked: true,
      });

      const lease = harness.captured.leaseUpdates[0];
      expect(lease.values).toMatchObject({
        status: 'processing',
        availableAt: new Date(BASE.getTime() + LEASE_MS),
      });
      expect(pgDialect.sqlToQuery(lease.values.attempts as SQL).sql).toContain(
        '"attempts" + 1',
      );
      expect(harness.spies.leaseUpdateReturning).toHaveBeenCalledTimes(1);
      // One job is leased per transaction (F12), so each claim targets a
      // single row.
      expect(harness.spies.leaseSelectLimit).toHaveBeenCalledWith(1);

      const [mark] = harness.captured.jobUpdates;
      expect(mark.values).toEqual({
        status: 'processed',
        processedAt: BASE,
      });
      const markRendered = pgDialect.sqlToQuery(mark.where);
      expect(markRendered.params[0]).toBe(crashed.id);
      expect(markRendered.params[1]).toBe('processing');
      expect(Number(markRendered.params[2])).toBe(2);

      expect(harness.spies.userLimit).toHaveBeenCalledTimes(1);
    });

    it('leaves the queue untouched when no rows are due', async () => {
      await harness.worker.runOnce(BASE);

      expect(harness.captured.jobUpdates).toEqual([]);
      expect(harness.spies.leaseSelectLimit).toHaveBeenCalledTimes(1);
      expect(harness.spies.leaseUpdateReturning).not.toHaveBeenCalled();
      expect(harness.spies.userLimit).not.toHaveBeenCalled();
      expect(harness.spies.pendingValues).not.toHaveBeenCalled();
    });

    it('stops leasing after the leaseBatchSize cap with rows left queued', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow(), leasedRow(), leasedRow()],
      });
      const worker = new RegistrationEmailWorkerService(
        harness.db,
        harness.delivery,
        { leaseBatchSize: 2 },
      );

      await worker.runOnce(BASE);

      // Three due rows are queued, but the F12 cycle cap stops the lease
      // loop after the second request: the third row is left for the next
      // cycle instead of being leased in the same batch.
      expect(harness.spies.leaseSelectLimit).toHaveBeenCalledTimes(2);
      expect(harness.spies.leaseSelectFor).toHaveBeenCalledTimes(2);
      expect(harness.spies.leaseSelectFor).toHaveBeenCalledWith('update', {
        skipLocked: true,
      });
      expect(harness.captured.leaseUpdates).toHaveLength(2);
      expect(harness.spies.userLimit).toHaveBeenCalledTimes(2);
      expect(
        harness.captured.jobUpdates.map((update) => update.values),
      ).toEqual([
        { status: 'processed', processedAt: BASE },
        { status: 'processed', processedAt: BASE },
      ]);
    });
  });

  describe('retry policy', () => {
    it('requeues a failing job with its first backoff delay', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow({ attempts: 1 })],
        handlerError: new Error('upsert failed'),
      });

      await harness.worker.runOnce(BASE);

      expect(harness.captured.jobUpdates).toEqual([
        {
          values: {
            status: 'pending',
            availableAt: new Date(BASE.getTime() + 30_000),
          },
          where: expect.anything(),
        },
      ]);
      const rendered = pgDialect.sqlToQuery(
        harness.captured.jobUpdates[0].where,
      );
      expect(rendered.params[1]).toBe('processing');
      expect(Number(rendered.params[2])).toBe(1);
    });

    it('doubles the backoff delay on every subsequent retry', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow({ attempts: 3 })],
        handlerError: new Error('upsert failed'),
      });

      await harness.worker.runOnce(BASE);

      expect(harness.captured.jobUpdates[0].values).toEqual({
        status: 'pending',
        availableAt: new Date(BASE.getTime() + 120_000),
      });
    });

    it('caps the backoff delay at the configured maximum', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow({ attempts: 3 })],
        handlerError: new Error('upsert failed'),
      });
      const worker = new RegistrationEmailWorkerService(
        harness.db,
        harness.delivery,
        {
          backoffMaxMs: 45_000,
          maxAttempts: 10,
        },
      );

      await worker.runOnce(BASE);

      expect(harness.captured.jobUpdates[0].values.availableAt).toEqual(
        new Date(BASE.getTime() + 45_000),
      );
    });

    it('marks a job failed once attempts are exhausted', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow({ attempts: 6 })],
        handlerError: new Error('upsert failed'),
      });

      await harness.worker.runOnce(BASE);

      expect(harness.captured.jobUpdates).toEqual([
        {
          values: { status: 'failed', processedAt: BASE },
          where: expect.anything(),
        },
      ]);
    });
  });

  describe('verification policy', () => {
    it('skips addresses with a local account without touching verification state', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow()],
        userRows: [{ id: 'user-1' }],
      });

      await harness.worker.runOnce(BASE);

      expect(harness.spies.pendingValues).not.toHaveBeenCalled();
      expect(harness.captured.deliveries).toEqual([]);
      expect(loggedEventNames(harness)).toContain(
        'registration_email.skipped_existing',
      );
      const skipExisting = harness.spies.loggerWarn.mock.calls
        .map((call) => call[0] as Record<string, unknown>)
        .find((entry) => entry.event === 'registration_email.skipped_existing');
      expect(skipExisting?.emailReference).toMatch(/^[0-9a-f]{32}$/);
      expect(JSON.stringify(skipExisting)).not.toContain('user@example.com');
      expect(harness.captured.jobUpdates).toEqual([
        {
          values: { status: 'processed', processedAt: BASE },
          where: expect.anything(),
        },
      ]);
      const lookup = pgDialect.sqlToQuery(harness.captured.userLookupWhere!);
      expect(lookup.sql).toContain('lower(btrim(');
      expect(lookup.params[0]).toBe('user@example.com');
    });

    it('issues a superseding verification for an unregistered address', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow()],
        pendingUpsertRows: [{ id: 'pending-1' }],
      });

      await harness.worker.runOnce(BASE);

      // The cooldown is reserved inside the issuance transaction (F11): the
      // upsert stamps last_issued_at up front instead of leaving the row
      // unstamped until after the SMTP send.
      const values = harness.captured.pendingInsertValues[0];
      expect(values).toEqual({
        normalizedEmail: 'user@example.com',
        tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        lastIssuedAt: BASE,
        updatedAt: BASE,
        expiresAt: new Date(BASE.getTime() + TOKEN_TTL_MS),
      });

      const conflict = harness.captured.pendingConflictConfigs[0];
      expect(conflict.target).toBe(pendingEmailVerifications.normalizedEmail);
      expect(conflict.set).toEqual({
        tokenHash: values.tokenHash,
        expiresAt: new Date(BASE.getTime() + TOKEN_TTL_MS),
        lastIssuedAt: BASE,
        consumedAt: null,
        updatedAt: BASE,
      });
      // Defense-in-depth gate kept on the upsert beneath the advisory lock.
      const gate = pgDialect.sqlToQuery(conflict.setWhere as SQL);
      expect(gate.params[0]).toBe(
        new Date(BASE.getTime() - 60_000).toISOString(),
      );

      // The issuance runs in a transaction guarded by a per-address pg
      // advisory lock keyed on the normalized email.
      const lock = pgDialect.sqlToQuery(harness.captured.advisoryLocks[0]!);
      expect(lock.sql).toContain('pg_advisory_xact_lock');
      expect(lock.params[0]).toBe(
        createHash('md5').update('user@example.com').digest().readInt32BE(0),
      );

      const cooldown = pgDialect.sqlToQuery(
        harness.captured.cooldownWheres[0]!,
      );
      expect(cooldown.sql).toContain('"normalized_email" =');
      expect(cooldown.params[0]).toBe('user@example.com');
      expect(harness.spies.cooldownLimit).toHaveBeenCalledWith(1);

      const [mark] = harness.captured.jobUpdates;
      expect(mark.values).toEqual({
        status: 'processed',
        processedAt: BASE,
      });
    });

    it('kills the previous token by writing a fresh hash on each issuance', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow()],
        pendingUpsertRows: [{ id: 'pending-1' }],
      });
      await harness.worker.runOnce(BASE);
      const firstHash = harness.captured.pendingInsertValues[0]
        .tokenHash as string;

      const secondHarness = createWorkerHarness({
        leasedRows: [leasedRow()],
        pendingUpsertRows: [{ id: 'pending-1' }],
      });
      await secondHarness.worker.runOnce(BASE);
      const secondHash = secondHarness.captured.pendingInsertValues[0]
        .tokenHash as string;

      expect(firstHash).not.toBe(secondHash);
      expect(secondHarness.captured.pendingInsertValues[0].tokenHash).toBe(
        secondHash,
      );
    });

    it('skips a resend while a stamp inside the cooldown window is observed under the advisory lock', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow()],
        pendingUpsertRows: [{ id: 'pending-1' }],
        cooldownLookups: [[{ lastIssuedAt: BASE }]],
      });

      await harness.worker.runOnce(BASE);

      // The re-check under the per-address advisory lock sees a stamp fresher
      // than the cutoff, so the upsert never runs and nothing is sent.
      expect(harness.spies.pendingValues).not.toHaveBeenCalled();
      expect(harness.captured.deliveries).toEqual([]);
      const events = loggedEventNames(harness);
      expect(events).toContain('registration_email.skipped_cooldown');
      expect(events).not.toContain('registration_email.delivered');
      expect(harness.captured.jobUpdates).toEqual([
        {
          values: { status: 'processed', processedAt: BASE },
          where: expect.anything(),
        },
      ]);
    });

    it('serializes concurrent issuances for one address so only the first delivers', async () => {
      const concurrent = createWorkerHarness({
        pendingUpsertRows: [{ id: 'pending-1' }],
        // Both issuances run against the same address: the first re-check
        // finds no row and issues; the second observes the upsert's fresh
        // stamp inside the cooldown window and skips.
        cooldownLookups: [[], [{ lastIssuedAt: BASE }]],
      });
      const issue = () =>
        concurrent.worker['issueSupersedingVerification'](
          'user@example.com',
          BASE,
        );

      await Promise.all([issue(), issue()]);

      // Both issuances passed through the advisory lock, but only the first
      // reached the upsert and the send; the second was suppressed instead of
      // invalidating the first link.
      expect(concurrent.spies.txExecute).toHaveBeenCalledTimes(2);
      expect(concurrent.spies.cooldownLimit).toHaveBeenCalledTimes(2);
      expect(concurrent.spies.pendingValues).toHaveBeenCalledTimes(1);
      expect(concurrent.captured.deliveries).toHaveLength(1);
      const events = loggedEventNames(concurrent);
      expect(events).toContain('registration_email.delivered');
      expect(events).toContain('registration_email.skipped_cooldown');

      // Order invariant (F11): inside each issuance transaction the advisory
      // lock is acquired BEFORE the cooldown re-check. invocationCallOrder is
      // a global monotonic counter across the mock tracks, so only a lock
      // taken ahead of every re-check keeps the re-check trustworthy; moving
      // the re-check ahead of the lock would let a late issuer observe a
      // stamp from before the serialization point and double-send.
      const lockOrders = concurrent.spies.txExecute.mock.invocationCallOrder;
      const recheckOrders =
        concurrent.spies.cooldownSelectWhere.mock.invocationCallOrder;
      expect(lockOrders).toHaveLength(2);
      expect(recheckOrders).toHaveLength(2);
      expect(Math.max(...lockOrders)).toBeLessThan(Math.min(...recheckOrders));
    });
  });

  describe('email delivery', () => {
    it('delivers the completion link with the issued token and marks processed', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow()],
        pendingUpsertRows: [{ id: 'pending-1' }],
      });
      await harness.worker.runOnce(BASE);

      expect(harness.captured.deliveries).toEqual([
        {
          email: 'user@example.com',
          token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        },
      ]);
      const rawToken = harness.captured.deliveries[0]!.token as string;
      const tokenHash = createHash('sha256').update(rawToken).digest('hex');
      expect(harness.captured.pendingInsertValues[0]!.tokenHash).toBe(
        tokenHash,
      );
      expect(
        harness.captured.jobUpdates.map((update) => update.values),
      ).toEqual([{ status: 'processed', processedAt: BASE }]);
      expect(loggedEventNames(harness)).toContain(
        'registration_email.delivered',
      );
    });

    it('records skipped_cooldown and sends nothing when the upsert gate suppresses the send', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow()],
        pendingUpsertRows: [],
      });

      await harness.worker.runOnce(BASE);

      // Fallback gate: with no earlier stamp around, the re-check passes, so
      // an empty RETURNING from the guarded upsert is what suppresses the
      // send.
      expect(harness.spies.pendingValues).toHaveBeenCalledTimes(1);
      expect(harness.captured.deliveries).toEqual([]);
      const events = loggedEventNames(harness);
      expect(events).toContain('registration_email.skipped_cooldown');
      expect(events).not.toContain('registration_email.delivered');
      expect(harness.captured.jobUpdates.at(-1)?.values).toEqual({
        status: 'processed',
        processedAt: BASE,
      });
      const conflict = harness.captured.pendingConflictConfigs[0];
      const gate = pgDialect.sqlToQuery(conflict.setWhere as SQL);
      expect(paramMs(gate.params[0])).toBe(BASE.getTime() - 60_000);
    });

    it('logs delivery_failed and re-queues the job when delivery throws', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow()],
        pendingUpsertRows: [{ id: 'pending-1' }],
        deliveryError: new Error('smtp down'),
      });

      await harness.worker.runOnce(BASE);

      const events = loggedEventNames(harness);
      expect(events).toContain('registration_email.delivery_failed');
      expect(events).not.toContain('registration_email.delivered');
      // The failed send re-opens the cooldown (resets the stamp) before the
      // job is re-queued, so the backoff retry can re-issue (F11).
      const deliveryToken = harness.captured.deliveries[0]!.token as string;
      const tokenHash = createHash('sha256')
        .update(deliveryToken)
        .digest('hex');
      const [reset, requeue] = harness.captured.jobUpdates;
      expect(reset.values).toEqual({
        lastIssuedAt: new Date(0),
        updatedAt: BASE,
      });
      const resetRendered = pgDialect.sqlToQuery(reset.where);
      expect(resetRendered.params[0]).toBe('pending-1');
      expect(resetRendered.params[1]).toBe(tokenHash);
      expect(requeue.values).toEqual({
        status: 'pending',
        availableAt: new Date(BASE.getTime() + 30_000),
      });
    });

    it('delivers on the backoff retry after a failed send instead of losing it to the cooldown', async () => {
      const failed = createWorkerHarness({
        leasedRows: [leasedRow({ attempts: 1 })],
        pendingUpsertRows: [{ id: 'pending-1' }],
        deliveryError: new Error('smtp down'),
      });
      await failed.worker.runOnce(BASE);

      // The cooldown is reserved up front (the upsert stamps last_issued_at),
      // so concurrent issuances are blocked while the slow send runs; a
      // failed send then re-opens the gate by resetting the stamp to the
      // epoch marker.
      const values = failed.captured.pendingInsertValues[0];
      expect(values.lastIssuedAt).toEqual(BASE);
      expect(failed.captured.pendingConflictConfigs[0].set).toHaveProperty(
        'lastIssuedAt',
        BASE,
      );
      const [reset] = failed.captured.jobUpdates;
      expect(reset.values).toEqual({
        lastIssuedAt: new Date(0),
        updatedAt: BASE,
      });
      const resetRendered = pgDialect.sqlToQuery(reset.where);
      const failedToken = failed.captured.deliveries[0]!.token as string;
      expect(resetRendered.params[1]).toBe(
        createHash('sha256').update(failedToken).digest('hex'),
      );
      expect(failed.captured.jobUpdates.at(-1)?.values).toEqual({
        status: 'pending',
        availableAt: new Date(BASE.getTime() + 30_000),
      });
      expect(loggedEventNames(failed)).not.toContain(
        'registration_email.delivered',
      );

      const retryAt = new Date(BASE.getTime() + 30_000);
      const retry = createWorkerHarness({
        leasedRows: [leasedRow({ attempts: 2, availableAt: retryAt })],
        pendingUpsertRows: [{ id: 'pending-1' }],
        // The retry observes the row the failed send left behind: the epoch
        // not-yet-issued marker.
        cooldownLookups: [[{ lastIssuedAt: new Date(0) }]],
      });
      await retry.worker.runOnce(retryAt);

      // The epoch marker is not inside the cooldown window: the re-check
      // passes and the retry re-issues and delivers.
      const retryGate = pgDialect.sqlToQuery(
        retry.captured.pendingConflictConfigs[0].setWhere as SQL,
      );
      expect(new Date(0).getTime()).toBeLessThanOrEqual(
        paramMs(retryGate.params[0] as string),
      );
      expect(retry.spies.pendingValues).toHaveBeenCalledTimes(1);
      expect(retry.captured.deliveries).toEqual([
        {
          email: 'user@example.com',
          token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        },
      ]);
      expect(retry.captured.jobUpdates.map((update) => update.values)).toEqual([
        { status: 'processed', processedAt: retryAt },
      ]);
    });

    it('marks the job failed once delivery errors exhaust the attempts', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow({ attempts: 6 })],
        pendingUpsertRows: [{ id: 'pending-1' }],
        deliveryError: new Error('smtp down'),
      });

      await harness.worker.runOnce(BASE);

      expect(harness.captured.jobUpdates.at(-1)?.values).toEqual({
        status: 'failed',
        processedAt: BASE,
      });
      const events = loggedEventNames(harness);
      expect(events).toContain('registration_email.delivery_failed');
      expect(events).toContain('registration_email.job_failed');
    });

    it('never logs raw tokens or unsanitized links', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow()],
        pendingUpsertRows: [{ id: 'pending-1' }],
      });
      await harness.worker.runOnce(BASE);

      const rawToken = harness.captured.deliveries[0]!.token as string;
      expect(rawToken.length).toBeGreaterThan(10);
      const logPayloads = JSON.stringify([
        ...harness.spies.loggerLog.mock.calls,
        ...harness.spies.loggerWarn.mock.calls,
        ...harness.spies.loggerError.mock.calls,
      ]);
      expect(logPayloads).not.toContain(rawToken);
      expect(logPayloads).not.toContain('/register/complete/');
    });
  });

  describe('retention purge', () => {
    it('purges terminal and consumed/expired rows past the retention cutoff', async () => {
      harness = createWorkerHarness({
        purgePendingRows: [{ id: 'p-1' }, { id: 'p-2' }],
        purgeJobRows: [{ id: 'j-1' }],
      });

      const summary = await harness.worker.purgeRetention(BASE);

      expect(summary).toEqual({
        pendingEmailVerifications: 2,
        registrationEmailJobs: 1,
      });
      const cutoff = BASE.getTime() - 30 * DAY_MS;

      const [pendingPurge, jobPurge] = harness.captured.purgeWheres;
      expect(pendingPurge.table).toBe(pendingEmailVerifications);
      const pendingRendered = pgDialect.sqlToQuery(pendingPurge.where);
      expect(pendingRendered.sql).toContain('"consumed_at" is not null');
      expect(pendingRendered.sql).toContain('"expires_at" <=');
      expect(paramMs(pendingRendered.params[0])).toBe(cutoff);
      expect(paramMs(pendingRendered.params[1])).toBe(cutoff);

      expect(jobPurge.table).toBe(registrationEmailJobs);
      const jobRendered = pgDialect.sqlToQuery(jobPurge.where);
      expect(jobRendered.sql).toContain('"processed_at" <=');
      expect(jobRendered.params[0]).toBe('processed');
      expect(jobRendered.params[1]).toBe('failed');
      expect(paramMs(jobRendered.params[2])).toBe(cutoff);
    });

    it('runs from the worker loop only after the purge interval elapses', async () => {
      harness = createWorkerHarness();
      const worker = new RegistrationEmailWorkerService(
        harness.db,
        harness.delivery,
        {
          purgeIntervalMs: 10_000,
        },
      );

      await worker.runOnce(BASE);
      expect(harness.spies.purgePendingReturning).not.toHaveBeenCalled();

      await worker.runOnce(new Date(BASE.getTime() + 20_000));
      expect(harness.spies.purgePendingReturning).toHaveBeenCalledTimes(1);
      expect(harness.spies.purgeJobsReturning).toHaveBeenCalledTimes(1);
    });

    it('supports disabling the purge', async () => {
      const worker = new RegistrationEmailWorkerService(
        harness.db,
        harness.delivery,
        {
          purgeIntervalMs: 0,
        },
      );

      await worker.runOnce(BASE);
      await worker.runOnce(new Date(BASE.getTime() + DAY_MS));

      expect(harness.spies.purgePendingReturning).not.toHaveBeenCalled();
      expect(harness.spies.purgeJobsReturning).not.toHaveBeenCalled();
    });
  });

  describe('lifecycle', () => {
    it('polls after start and stops with module destroy', async () => {
      vi.useFakeTimers();
      try {
        harness = createWorkerHarness();
        harness.worker.onModuleInit();

        await vi.advanceTimersByTimeAsync(0);
        expect(harness.spies.leaseSelectLimit).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(3_000);
        expect(harness.spies.leaseSelectLimit).toHaveBeenCalledTimes(2);

        await harness.worker.onModuleDestroy();
        await vi.advanceTimersByTimeAsync(30_000);
        expect(harness.spies.leaseSelectLimit).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps polling when a cycle fails', async () => {
      vi.useFakeTimers();
      try {
        harness = createWorkerHarness({
          transactionError: new Error('pool exhausted'),
        });
        harness.worker.onModuleInit();

        await vi.advanceTimersByTimeAsync(0);
        await vi.advanceTimersByTimeAsync(3_000);

        expect(harness.spies.transaction).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

const describeWithRecoveryDatabase = workerRecoveryDatabaseUrl()
  ? describe
  : describe.skip;

describeWithRecoveryDatabase(
  'RegistrationEmailWorkerService crash recovery against a real database',
  () => {
    // The test runs against a throwaway database on the same server as the
    // provided DATABASE_URL: it is migrated from scratch, so neither the dev
    // database nor the shared e2e database is touched, then dropped.
    const recoveryDatabaseName = `gitiempo_e2e_worker_recovery_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    let adminPool: Pool;
    let pool: Pool;
    let db: DrizzleDB;

    beforeAll(async () => {
      const databaseUrl = workerRecoveryDatabaseUrl()!;
      const adminUrl = new URL(databaseUrl);
      adminUrl.pathname = '/postgres';
      adminPool = new Pool({
        connectionString: adminUrl.toString(),
        connectionTimeoutMillis: 5_000,
      });
      await adminPool.query(`CREATE DATABASE "${recoveryDatabaseName}"`);

      const recoveryUrl = new URL(databaseUrl);
      recoveryUrl.pathname = `/${recoveryDatabaseName}`;
      pool = new Pool({
        connectionString: recoveryUrl.toString(),
        connectionTimeoutMillis: 5_000,
      });
      db = drizzle(pool, { schema });
      await migrate(db, { migrationsFolder: DRIZZLE_MIGRATIONS_FOLDER });
    }, 120_000);

    afterAll(async () => {
      await pool.end();
      await adminPool.query(
        `DROP DATABASE "${recoveryDatabaseName}" WITH (FORCE)`,
      );
      await adminPool.end();
    });

    it('transitions a stale processing row to pending and delivers its verification email', async () => {
      const runAt = new Date();
      const email = `worker-recovery-${randomUUID()}@example.com`;
      await db.insert(registrationEmailJobs).values({
        normalizedEmail: email,
        status: 'processing',
        attempts: 1,
        availableAt: new Date(runAt.getTime() - LEASE_MS),
        createdAt: runAt,
      });

      const deliveries: Array<{ email: string; token: string }> = [];
      const delivery = {
        deliver: async (input: { email: string; token: string }) => {
          deliveries.push(input);
        },
      } as unknown as RegistrationEmailDeliveryService;

      const worker = new RegistrationEmailWorkerService(db, delivery, {
        purgeIntervalMs: 0,
      });
      await worker.runOnce(runAt);

      // The stale lease was reset inside the cycle (otherwise the row could
      // not have been claimed) and completed with one attempt bumped onto it.
      const [job] = await db
        .select()
        .from(registrationEmailJobs)
        .where(eq(registrationEmailJobs.normalizedEmail, email));
      expect(job.status).toBe('processed');
      expect(job.attempts).toBe(2);
      expect(job.processedAt).toEqual(runAt);

      const [pending] = await db
        .select()
        .from(pendingEmailVerifications)
        .where(eq(pendingEmailVerifications.normalizedEmail, email));
      expect(pending.tokenHash).toBe(
        createHash('sha256').update(deliveries[0]!.token).digest('hex'),
      );
      // The issuance stamped the cooldown up front (F11) and the successful
      // delivery leaves it closed.
      expect(pending.lastIssuedAt).toEqual(runAt);
      expect(pending.expiresAt).toEqual(
        new Date(runAt.getTime() + TOKEN_TTL_MS),
      );
      expect(pending.consumedAt).toBeNull();

      expect(deliveries).toEqual([
        { email, token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) },
      ]);
    });
  },
);

describe('registrationWorkerSettingsFromEnv', () => {
  const makeConfig = (values: Record<string, string | number>) =>
    ({
      get: (key: string) => values[key],
    }) as unknown as ConfigService<Env, true>;

  it('maps verified env values onto worker settings', () => {
    expect(
      registrationWorkerSettingsFromEnv(
        makeConfig({
          REGISTRATION_VERIFICATION_TOKEN_TTL: '12h',
          REGISTRATION_VERIFICATION_RESEND_COOLDOWN_SECONDS: 90,
          REGISTRATION_VERIFICATION_RETENTION_DAYS: 7,
        }),
      ),
    ).toEqual({
      tokenTtlSeconds: 43_200,
      resendCooldownSeconds: 90,
      retentionDays: 7,
    });
  });

  it('parses bare-second and day durations for the token TTL', () => {
    const bareSeconds = registrationWorkerSettingsFromEnv(
      makeConfig({ REGISTRATION_VERIFICATION_TOKEN_TTL: '7200' }),
    );
    expect(bareSeconds.tokenTtlSeconds).toBe(7_200);

    const days = registrationWorkerSettingsFromEnv(
      makeConfig({ REGISTRATION_VERIFICATION_TOKEN_TTL: '30d' }),
    );
    expect(days.tokenTtlSeconds).toBe(2_592_000);
  });

  it('rejects an invalid token TTL duration', () => {
    expect(() =>
      registrationWorkerSettingsFromEnv(
        makeConfig({ REGISTRATION_VERIFICATION_TOKEN_TTL: 'soon' }),
      ),
    ).toThrow(/REGISTRATION_VERIFICATION_TOKEN_TTL/);
  });
});
