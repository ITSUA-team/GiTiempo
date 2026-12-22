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
import { createServer, type AddressInfo, type Socket } from 'node:net';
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
import {
  REGISTRATION_EMAIL_SEND_TIMEOUT_MS,
  RegistrationEmailDeliveryService,
} from './registration-email-delivery.service';
import {
  DEFAULT_REGISTRATION_EMAIL_WORKER_SETTINGS,
  RegistrationEmailWorkerService,
  registrationWorkerSettingsFromEnv,
  type RegistrationEmailJobRow,
} from './registration-email-worker.service';

const sleep = (ms: number): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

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
  /** Lease re-assert results inside the issuance tx, consumed in order. */
  ownershipLookups?: Array<Array<{ id: string }>>;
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

/**
 * Controllable clock (F11): the worker reads this at every claim, issuance,
 * and failure instead of a cached cycle-start timestamp, so tests advance it
 * to simulate a delayed cycle.
 */
function createFakeClock(startMs: number) {
  let currentMs = startMs;
  const clock = vi.fn(() => new Date(currentMs));
  return {
    clock,
    advanceMs: (ms: number): Date => {
      currentMs += ms;
      return new Date(currentMs);
    },
    now: (): Date => new Date(currentMs),
  };
}

function createWorkerHarness(options: HarnessOptions = {}) {
  const claimed = options.leasedRows ?? [];
  const claimQueue = [...claimed];
  const cooldownLookups = [...(options.cooldownLookups ?? [])];
  const ownershipLookups = [...(options.ownershipLookups ?? [])];
  const clockState = createFakeClock(BASE.getTime());
  const captured = {
    resetUpdate: null as UpdateCapture | null,
    leaseSelectWhere: null as SQL | null,
    leaseSelectForArgs: [] as Array<unknown[]>,
    leaseUpdates: [] as UpdateCapture[],
    ownershipUpdates: [] as UpdateCapture[],
    cooldownWheres: [] as SQL[],
    advisoryLocks: [] as SQL[],
    userLookupWhere: null as SQL | null,
    pendingInsertValues: [] as Array<Record<string, unknown>>,
    pendingConflictConfigs: [] as Array<Record<string, unknown>>,
    deliveries: [] as Array<{ email: unknown; token: unknown }>,
    jobUpdates: [] as UpdateCapture[],
    purgeWheres: [] as Array<{ table: unknown; where: SQL }>,
  };

  let lastLeasedBatch: RegistrationEmailJobRow[] = [];
  // Each cycle leases one row at a time (F12), so a claim is consumed once and
  // the pool drains across the runOnce lease loop.
  const leaseSelectLimit = vi.fn(async () => {
    const next = claimQueue.shift();
    if (next) lastLeasedBatch = [next];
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

  // The claim lease update writes status + attempts + availableAt; the
  // ownership re-assert inside the issuance transaction (F11/F12) extends
  // availableAt only, so the two are told apart by their SET columns.
  const leaseUpdateReturning = vi.fn(async () => lastLeasedBatch);
  const ownershipUpdateReturning = vi.fn(async () =>
    ownershipLookups.length > 1
      ? ownershipLookups.shift()!
      : (ownershipLookups[0] ?? [{ id: 'still-owned' }]),
  );
  const txSet = vi.fn((values: Record<string, unknown>) => {
    if ('availableAt' in values && 'status' in values) {
      return {
        where: (where: SQL) => {
          captured.leaseUpdates.push({ values, where });
          return Object.assign(Promise.resolve(undefined), {
            returning: leaseUpdateReturning,
          });
        },
      };
    }
    if ('availableAt' in values) {
      return {
        where: (where: SQL) => {
          captured.ownershipUpdates.push({ values, where });
          return Object.assign(Promise.resolve(undefined), {
            returning: ownershipUpdateReturning,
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

  const deliverMock = vi.fn(async (input: { email: string; token: string }) => {
    captured.deliveries.push(input);
    if (options.deliveryError) throw options.deliveryError;
  });
  const delivery = {
    deliver: deliverMock,
  } as unknown as RegistrationEmailDeliveryService;

  const worker = new RegistrationEmailWorkerService(
    db,
    delivery,
    {},
    clockState.clock,
  );
  const loggerLogSpy = vi.spyOn(worker['logger'], 'log');
  const loggerWarnSpy = vi.spyOn(worker['logger'], 'warn');
  const loggerErrorSpy = vi.spyOn(worker['logger'], 'error');

  return {
    captured,
    clock: clockState,
    db,
    delivery,
    deliverMock,
    worker,
    spies: {
      leaseSelectFor,
      leaseSelectLimit,
      leaseUpdateReturning,
      ownershipUpdateReturning,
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

/**
 * Workers constructed outside the harness carry their own logger, so their
 * events must be captured separately; the spies must be attached before the
 * run that is meant to be observed.
 */
function captureLoggedEvents(
  worker: RegistrationEmailWorkerService,
): () => string[] {
  const logSpy = vi.spyOn(worker['logger'], 'log');
  const warnSpy = vi.spyOn(worker['logger'], 'warn');
  return () =>
    [...logSpy.mock.calls, ...warnSpy.mock.calls].flatMap((payload) => {
      const event = (payload[0] as { event?: unknown } | undefined)?.event;
      return typeof event === 'string' ? [event] : [];
    });
}

describe('RegistrationEmailWorkerService', () => {
  let harness: ReturnType<typeof createWorkerHarness>;

  beforeEach(() => {
    harness = createWorkerHarness();
  });

  describe('lease and crash recovery', () => {
    it('sizes the default lease three SMTP send ceilings wide', () => {
      // F12: the delivery service hard-bounds each send in wall-clock time;
      // the lease must comfortably outlive that ceiling or crash recovery
      // could sweep a send that is still running.
      expect(REGISTRATION_EMAIL_SEND_TIMEOUT_MS).toBeGreaterThan(0);
      expect(DEFAULT_REGISTRATION_EMAIL_WORKER_SETTINGS.leaseDurationMs).toBe(
        3 * REGISTRATION_EMAIL_SEND_TIMEOUT_MS,
      );
    });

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

      await harness.worker.runOnce();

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
      // The issuance re-asserted the lease in its own transaction (F11/F12)
      // before the send ran.
      expect(harness.spies.ownershipUpdateReturning).toHaveBeenCalledTimes(1);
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
      await harness.worker.runOnce();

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
        harness.clock.clock,
      );

      await worker.runOnce();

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
      expect(harness.spies.ownershipUpdateReturning).toHaveBeenCalledTimes(2);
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

      await harness.worker.runOnce();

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

      await harness.worker.runOnce();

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
        harness.clock.clock,
      );

      await worker.runOnce();

      expect(harness.captured.jobUpdates[0].values.availableAt).toEqual(
        new Date(BASE.getTime() + 45_000),
      );
    });

    it('marks a job failed once attempts are exhausted', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow({ attempts: 6 })],
        handlerError: new Error('upsert failed'),
      });

      await harness.worker.runOnce();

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

      await harness.worker.runOnce();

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
      const job = leasedRow();
      harness = createWorkerHarness({
        leasedRows: [job],
        pendingUpsertRows: [{ id: 'pending-1' }],
      });

      await harness.worker.runOnce();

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

      // The lease is re-asserted inside the issuance transaction (F11/F12):
      // the cooldown stamp and the renewed lease window commit atomically, so
      // a stamp is never written by a worker that lost its lease, and the
      // send that follows is protected by the extended window.
      const [ownership] = harness.captured.ownershipUpdates;
      expect(ownership.values).toEqual({
        availableAt: new Date(BASE.getTime() + LEASE_MS),
      });
      const ownershipRendered = pgDialect.sqlToQuery(ownership.where);
      expect(ownershipRendered.params[0]).toBe(job.id);
      expect(ownershipRendered.params[1]).toBe('processing');
      expect(Number(ownershipRendered.params[2])).toBe(1);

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
      await harness.worker.runOnce();
      const firstHash = harness.captured.pendingInsertValues[0]
        .tokenHash as string;

      const secondHarness = createWorkerHarness({
        leasedRows: [leasedRow()],
        pendingUpsertRows: [{ id: 'pending-1' }],
      });
      await secondHarness.worker.runOnce();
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

      await harness.worker.runOnce();

      // The re-check under the per-address advisory lock (a control-flow pin
      // here; the mocks cannot prove real lock semantics — see the
      // recovery-database and e2e tests for those) sees a stamp fresher than
      // the cutoff, so the issuance stops before the ownership check, the
      // upsert never runs and nothing is sent.
      expect(harness.spies.pendingValues).not.toHaveBeenCalled();
      expect(harness.spies.ownershipUpdateReturning).not.toHaveBeenCalled();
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
      const concurrentJob = leasedRow({ normalizedEmail: 'user@example.com' });
      const issue = () =>
        concurrent.worker['issueSupersedingVerification'](concurrentJob);

      await Promise.all([issue(), issue()]);

      // Control-flow pin, not a lock-semantics proof: the fake queues let
      // both issuances through their transactions, and what this pins is that
      // the second is suppressed at the cooldown re-check instead of reaching
      // the upsert and the send. The real per-address advisory-lock
      // serialization is covered by the recovery-database race test and the
      // e2e delayed-winner test.
      expect(concurrent.spies.txExecute).toHaveBeenCalledTimes(2);
      expect(concurrent.spies.cooldownLimit).toHaveBeenCalledTimes(2);
      expect(concurrent.spies.pendingValues).toHaveBeenCalledTimes(1);
      expect(concurrent.captured.deliveries).toHaveLength(1);
      // Only the winner reached the ownership re-assert; the suppressed
      // issuer stopped before touching the job's lease.
      expect(concurrent.spies.ownershipUpdateReturning).toHaveBeenCalledTimes(
        1,
      );
      const events = loggedEventNames(concurrent);
      expect(events).toContain('registration_email.delivered');
      expect(events).toContain('registration_email.skipped_cooldown');

      // Order invariant (F11): inside each issuance transaction the advisory
      // lock is acquired BEFORE the cooldown re-check. invocationCallOrder is
      // a global monotonic counter across the mock tracks, so only a lock
      // taken ahead of every re-check keeps the re-check trustworthy; moving
      // the re-check ahead of the lock would let a late issuer observe a
      // stamp from before the issuance point and double-send.
      const lockOrders = concurrent.spies.txExecute.mock.invocationCallOrder;
      const recheckOrders =
        concurrent.spies.cooldownSelectWhere.mock.invocationCallOrder;
      expect(lockOrders).toHaveLength(2);
      expect(recheckOrders).toHaveLength(2);
      expect(Math.max(...lockOrders)).toBeLessThan(Math.min(...recheckOrders));
    });
  });

  describe('lease fencing and delayed-cycle clocks (F11/F12)', () => {
    it('leases and stamps each job with the clock reading of its own claim during a delayed cycle', async () => {
      harness = createWorkerHarness({
        leasedRows: [
          leasedRow({ normalizedEmail: 'first@example.com' }),
          leasedRow({ normalizedEmail: 'second@example.com' }),
        ],
        pendingUpsertRows: [{ id: 'pending-1' }, { id: 'pending-2' }],
      });
      // The first send takes 65s (simulated): the fake delivery advances the
      // clock, so the second claim and issuance of the cycle must observe a
      // much later time instead of a cached cycle-start timestamp.
      harness.deliverMock.mockImplementationOnce(async (input) => {
        harness.captured.deliveries.push(input);
        harness.clock.advanceMs(65_000);
      });
      await harness.worker.runOnce();

      const [firstClaim, secondClaim] = harness.captured.leaseUpdates;
      expect(firstClaim.values.availableAt).toEqual(
        new Date(BASE.getTime() + LEASE_MS),
      );
      // The follow-up job's lease starts at its actual claim time — not 5
      // seconds overdue like a lease computed from the cycle start would be.
      expect(secondClaim.values.availableAt).toEqual(
        new Date(BASE.getTime() + 65_000 + LEASE_MS),
      );

      const [firstIssue, secondIssue] = harness.captured.pendingInsertValues;
      expect(firstIssue.lastIssuedAt).toEqual(BASE);
      expect(secondIssue.lastIssuedAt).toEqual(
        new Date(BASE.getTime() + 65_000),
      );
      expect(secondIssue.expiresAt).toEqual(
        new Date(BASE.getTime() + 65_000 + TOKEN_TTL_MS),
      );

      // Every lease renewal inside issuance is stamped from the same fresh
      // reads, so the in-flight send of each job sits inside its window.
      const [firstFence, secondFence] = harness.captured.ownershipUpdates;
      expect(firstFence.values.availableAt).toEqual(
        new Date(BASE.getTime() + LEASE_MS),
      );
      expect(secondFence.values.availableAt).toEqual(
        new Date(BASE.getTime() + 65_000 + LEASE_MS),
      );
      expect(harness.captured.deliveries).toHaveLength(2);
    });

    it('judges the cooldown against the issuance-time clock, not the cycle start', async () => {
      harness = createWorkerHarness({
        leasedRows: [
          leasedRow({ normalizedEmail: 'same@example.com' }),
          leasedRow({ normalizedEmail: 'same@example.com' }),
        ],
        pendingUpsertRows: [{ id: 'pending-1' }, { id: 'pending-2' }],
        // Two jobs for the same address in one delayed cycle: the first
        // issues and stamps; the second observes that stamp.
        cooldownLookups: [[], [{ lastIssuedAt: BASE }]],
      });
      harness.deliverMock.mockImplementationOnce(async (input) => {
        harness.captured.deliveries.push(input);
        harness.clock.advanceMs(65_000);
      });
      await harness.worker.runOnce();

      // Real time has moved 65s past the stamp while the cooldown is 60s:
      // only a fresh clock read at the second issuance can see that the
      // cooldown has elapsed. Judged against the cycle start, the same stamp
      // would have suppressed this resend and lost the email.
      expect(harness.spies.pendingValues).toHaveBeenCalledTimes(2);
      expect(harness.captured.deliveries).toHaveLength(2);
      const secondGate = pgDialect.sqlToQuery(
        harness.captured.pendingConflictConfigs[1].setWhere as SQL,
      );
      expect(paramMs(secondGate.params[0])).toBe(
        BASE.getTime() + 65_000 - 60_000,
      );
      expect(harness.captured.pendingInsertValues[1]!.lastIssuedAt).toEqual(
        new Date(BASE.getTime() + 65_000),
      );
      const events = loggedEventNames(harness);
      expect(events).not.toContain('registration_email.skipped_cooldown');
    });

    it('aborts before stamping or sending when the lease was lost to another worker', async () => {
      const job = leasedRow({ normalizedEmail: 'lost@example.com' });
      harness = createWorkerHarness({
        leasedRows: [job],
        pendingUpsertRows: [{ id: 'pending-1' }],
        // The ownership re-assert finds the row reset to pending for crash
        // recovery or re-claimed by another instance.
        ownershipLookups: [[]],
      });

      await harness.worker.runOnce();

      // No irreversible action ran: no token issued, no email, no stamp.
      expect(harness.spies.pendingValues).not.toHaveBeenCalled();
      expect(harness.captured.pendingConflictConfigs).toEqual([]);
      expect(harness.captured.deliveries).toEqual([]);
      // Lease loss is not a handler failure: nothing was written and the row
      // now belongs to reclamation or another owner, so retry accounting
      // must not run — the operator sees the lease_lost event instead of a
      // misleading job_retry_scheduled / job_failed entry.
      const events = loggedEventNames(harness);
      expect(events).toEqual(['registration_email.lease_lost']);
      const leaseLostEvent = harness.spies.loggerWarn.mock.calls
        .map(([payload]) => payload as { event?: string })
        .find((payload) => payload.event === 'registration_email.lease_lost');
      expect(leaseLostEvent).toMatchObject({
        jobId: job.id,
        normalizedEmail: 'lost@example.com',
        attempts: 1,
      });
      // No failure bookkeeping either: the attempt counter, status, and
      // available_at of the row this worker no longer owns stay untouched.
      expect(harness.captured.jobUpdates).toEqual([]);
    });

    it('asserts lease ownership inside the issuance transaction before the cooldown stamp', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow()],
        pendingUpsertRows: [{ id: 'pending-1' }],
      });
      await harness.worker.runOnce();

      // Invocation order proof: beneath the per-address advisory lock, the
      // ownership re-assert resolves before the guarded upsert runs, so the
      // stamp and the renewed lease commit as one unit.
      const lockOrder = harness.spies.txExecute.mock.invocationCallOrder[0]!;
      const ownershipOrder =
        harness.spies.ownershipUpdateReturning.mock.invocationCallOrder[0]!;
      const upsertOrder =
        harness.spies.pendingValues.mock.invocationCallOrder[0]!;
      expect(lockOrder).toBeLessThan(ownershipOrder);
      expect(ownershipOrder).toBeLessThan(upsertOrder);
    });

    it('delivers exactly one link when two workers process two queued jobs for one address', async () => {
      const shared = createWorkerHarness({
        leasedRows: [
          leasedRow({ normalizedEmail: 'race@example.com' }),
          leasedRow({ normalizedEmail: 'race@example.com' }),
        ],
        pendingUpsertRows: [{ id: 'pending-1' }],
        cooldownLookups: [[], [{ lastIssuedAt: BASE }]],
      });
      const first = new RegistrationEmailWorkerService(
        shared.db,
        shared.delivery,
        {},
        shared.clock.clock,
      );
      const second = new RegistrationEmailWorkerService(
        shared.db,
        shared.delivery,
        {},
        shared.clock.clock,
      );
      // The two extra workers log through their own logger instances; attach
      // the event spies before the race so both sides are observed.
      const firstEvents = captureLoggedEvents(first);
      const secondEvents = captureLoggedEvents(second);

      await Promise.all([first.runOnce(), second.runOnce()]);

      // Control-flow pin against mock queues, not a lock-semantics proof:
      // both workers are granted their transactions by the fakes, and the
      // single delivery here comes from the second issuance's cooldown
      // re-check observing the first stamp. The real per-address advisory
      // lock guarantee is exercised by the recovery-database and e2e tests.
      expect(shared.spies.txExecute).toHaveBeenCalledTimes(2);
      expect(shared.spies.pendingValues).toHaveBeenCalledTimes(1);
      expect(shared.captured.deliveries).toHaveLength(1);
      expect(shared.captured.ownershipUpdates).toHaveLength(1);
      const events = [...firstEvents(), ...secondEvents()];
      expect(events).toContain('registration_email.delivered');
      expect(events).toContain('registration_email.skipped_cooldown');
      // Both jobs settled as processed — the loser consumed without sending.
      expect(shared.captured.jobUpdates.map((update) => update.values)).toEqual(
        [
          { status: 'processed', processedAt: BASE },
          { status: 'processed', processedAt: BASE },
        ],
      );
    });
  });

  describe('email delivery', () => {
    it('delivers the completion link with the issued token and marks processed', async () => {
      harness = createWorkerHarness({
        leasedRows: [leasedRow()],
        pendingUpsertRows: [{ id: 'pending-1' }],
      });
      await harness.worker.runOnce();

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

      await harness.worker.runOnce();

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

      await harness.worker.runOnce();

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
      await failed.worker.runOnce();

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
      // The retry cycle runs at the backoff instant, so the clock is advanced
      // from the cycle start before the row is claimed and issued.
      retry.clock.advanceMs(30_000);
      await retry.worker.runOnce();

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

      await harness.worker.runOnce();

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
      await harness.worker.runOnce();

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
        harness.clock.clock,
      );

      await worker.runOnce();
      expect(harness.spies.purgePendingReturning).not.toHaveBeenCalled();

      harness.clock.advanceMs(20_000);
      await worker.runOnce();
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
        harness.clock.clock,
      );

      await worker.runOnce();
      harness.clock.advanceMs(DAY_MS);
      await worker.runOnce();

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

      const worker = new RegistrationEmailWorkerService(
        db,
        delivery,
        { purgeIntervalMs: 0 },
        () => runAt,
      );
      await worker.runOnce();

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

    it('delivers exactly one verification when two workers race the same address in real transactions', async () => {
      const email = `worker-race-${randomUUID()}@example.com`;
      await db.insert(registrationEmailJobs).values(
        [0, 1].map(() => ({
          normalizedEmail: email,
          status: 'pending' as const,
          attempts: 0,
          availableAt: new Date(),
          createdAt: new Date(),
        })),
      );

      const deliveries: Array<{ email: string; token: string }> = [];
      const delivery = {
        deliver: async (input: { email: string; token: string }) => {
          deliveries.push(input);
        },
      } as unknown as RegistrationEmailDeliveryService;

      const first = new RegistrationEmailWorkerService(db, delivery, {
        purgeIntervalMs: 0,
      });
      const second = new RegistrationEmailWorkerService(db, delivery, {
        purgeIntervalMs: 0,
      });
      await Promise.all([first.runOnce(), second.runOnce()]);

      // The per-address advisory lock serialized the issuances: exactly one
      // reservation won and its send is the only one; the other job consumed
      // silently instead of invalidating the winner's token.
      expect(deliveries).toHaveLength(1);
      const pending = await db
        .select()
        .from(pendingEmailVerifications)
        .where(eq(pendingEmailVerifications.normalizedEmail, email));
      expect(pending).toHaveLength(1);
      expect(pending[0]!.tokenHash).toBe(
        createHash('sha256').update(deliveries[0]!.token).digest('hex'),
      );

      const jobs = await db
        .select()
        .from(registrationEmailJobs)
        .where(eq(registrationEmailJobs.normalizedEmail, email));
      expect(jobs).toHaveLength(2);
      expect(jobs.every((row) => row.status === 'processed')).toBe(true);
      expect(jobs.every((row) => row.attempts === 1)).toBe(true);
    });

    it('keeps a reclaimed in-flight send fenced: no duplicate link and no state clobber', async () => {
      const email = `worker-reclaim-${randomUUID()}@example.com`;
      await db.insert(registrationEmailJobs).values({
        normalizedEmail: email,
        status: 'pending',
        attempts: 0,
        availableAt: new Date(),
        createdAt: new Date(),
      });

      const deliveries: Array<{ email: string; token: string }> = [];
      // A zero lease makes crash recovery reclaim the row deterministically
      // once the first send is in flight; the first send blocks until the
      // reclaim has fully landed.
      let blockNextSend = true;
      let releaseFirstSend: (() => void) | undefined;
      const firstSendReleased = new Promise<void>((resolve) => {
        releaseFirstSend = resolve;
      });
      const delivery = {
        deliver: async (input: { email: string; token: string }) => {
          deliveries.push(input);
          if (blockNextSend) {
            blockNextSend = false;
            await firstSendReleased;
          }
        },
      } as unknown as RegistrationEmailDeliveryService;

      const first = new RegistrationEmailWorkerService(db, delivery, {
        purgeIntervalMs: 0,
        leaseDurationMs: 0,
      });
      const firstCycle = first.runOnce();
      await vi.waitFor(() => expect(deliveries).toHaveLength(1));

      const second = new RegistrationEmailWorkerService(db, delivery, {
        purgeIntervalMs: 0,
        leaseDurationMs: 0,
      });
      await second.runOnce();

      // The reclaim landed while the original send was still blocked: the
      // row was re-claimed (attempts bumped) and consumed under the fresh
      // cooldown stamp the first worker wrote.
      const [midJob] = await db
        .select()
        .from(registrationEmailJobs)
        .where(eq(registrationEmailJobs.normalizedEmail, email));
      expect(midJob!.attempts).toBe(2);
      expect(midJob!.status).toBe('processed');

      releaseFirstSend!();
      await firstCycle;

      // The stale worker's guarded terminal write found attempts=2 and
      // no-oped, so no clobber happened and no second email was sent: the
      // first worker's in-flight link stays the latest valid token.
      expect(deliveries).toHaveLength(1);
      const [job] = await db
        .select()
        .from(registrationEmailJobs)
        .where(eq(registrationEmailJobs.normalizedEmail, email));
      expect(job!.status).toBe('processed');
      expect(job!.attempts).toBe(2);
      const [pending] = await db
        .select()
        .from(pendingEmailVerifications)
        .where(eq(pendingEmailVerifications.normalizedEmail, email));
      expect(pending!.tokenHash).toBe(
        createHash('sha256').update(deliveries[0]!.token).digest('hex'),
      );
    });

    it('protects an in-flight send from reclaim while its lease is valid', async () => {
      const email = `worker-protected-${randomUUID()}@example.com`;
      await db.insert(registrationEmailJobs).values({
        normalizedEmail: email,
        status: 'pending',
        attempts: 0,
        availableAt: new Date(),
        createdAt: new Date(),
      });

      const deliveries: Array<{ email: string; token: string }> = [];
      let blockNextSend = true;
      let releaseFirstSend: (() => void) | undefined;
      const firstSendReleased = new Promise<void>((resolve) => {
        releaseFirstSend = resolve;
      });
      const delivery = {
        deliver: async (input: { email: string; token: string }) => {
          deliveries.push(input);
          if (blockNextSend) {
            blockNextSend = false;
            await firstSendReleased;
          }
        },
      } as unknown as RegistrationEmailDeliveryService;

      // A 30s lease: while this send is blocked mid-flight, its lease window
      // still has tens of seconds left, matching the protective geometry the
      // production defaults guarantee via the hard send ceiling.
      const settings = { purgeIntervalMs: 0, leaseDurationMs: 30_000 };
      const first = new RegistrationEmailWorkerService(db, delivery, settings);
      const firstCycle = first.runOnce();
      await vi.waitFor(() => expect(deliveries).toHaveLength(1));

      // A second instance cycles while the first send is in flight: crash
      // recovery must not sweep the row and there must be nothing to claim.
      const second = new RegistrationEmailWorkerService(db, delivery, settings);
      await second.runOnce();

      const [midJob] = await db
        .select()
        .from(registrationEmailJobs)
        .where(eq(registrationEmailJobs.normalizedEmail, email));
      expect(midJob!.status).toBe('processing');
      expect(midJob!.attempts).toBe(1);
      expect(deliveries).toHaveLength(1);

      releaseFirstSend!();
      await firstCycle;

      // The protected send completed uninterrupted: no duplicate email, no
      // reclaim, exactly one processed attempt.
      expect(deliveries).toHaveLength(1);
      const [job] = await db
        .select()
        .from(registrationEmailJobs)
        .where(eq(registrationEmailJobs.normalizedEmail, email));
      expect(job!.status).toBe('processed');
      expect(job!.attempts).toBe(1);
      const [pending] = await db
        .select()
        .from(pendingEmailVerifications)
        .where(eq(pendingEmailVerifications.normalizedEmail, email));
      expect(pending!.tokenHash).toBe(
        createHash('sha256').update(deliveries[0]!.token).digest('hex'),
      );
    });

    it('aborts a stalled SMTP send at the delivery ceiling and requeues it for retry without mid-send reclaim', async () => {
      const email = `worker-bounded-${randomUUID()}@example.com`;
      await db.insert(registrationEmailJobs).values({
        normalizedEmail: email,
        status: 'pending',
        attempts: 0,
        availableAt: new Date(),
        createdAt: new Date(),
      });

      // A real silent SMTP server: the socket is accepted and nothing is
      // ever answered, so Nodemailer blocks on its greeting and only the
      // delivery service's hard send ceiling can end the send. A closed port
      // would fail fast with ECONNREFUSED — a send that settles immediately
      // is indistinguishable from removing the ceiling entirely.
      const acceptedSockets = new Set<Socket>();
      const silentServer = createServer((socket) => {
        acceptedSockets.add(socket);
        socket.on('error', () => undefined);
        socket.on('close', () => acceptedSockets.delete(socket));
      });
      const smtpPort = await new Promise<number>((resolve, reject) => {
        silentServer.once('error', reject);
        silentServer.listen(0, '127.0.0.1', () => {
          resolve((silentServer.address() as AddressInfo).port);
        });
      });
      const silentSmtpConfig = {
        get: (key: string) => {
          if (key === 'SMTP_HOST') return '127.0.0.1';
          if (key === 'SMTP_PORT') return smtpPort;
          if (key === 'USER_SPA_URL') return 'https://app.example.test';
          if (key === 'EMAIL_FROM') return 'noreply@example.test';
          if (key === 'NODE_ENV') return 'test';
          return undefined;
        },
      } as unknown as ConfigService<Env, true>;
      const boundedDelivery = new RegistrationEmailDeliveryService(
        silentSmtpConfig,
      );
      const sendTimeoutMs = 250;
      // Well under Nodemailer's own greeting timeout, so the delivery
      // ceiling — not an internal socket timeout — is what ends the send.
      boundedDelivery['sendTimeoutMs'] = sendTimeoutMs;

      try {
        // The lease is three ceilings wide — the same geometry the production
        // defaults guarantee — so the stalled send can never be swept.
        const workerSettings = {
          purgeIntervalMs: 0,
          leaseDurationMs: 3 * sendTimeoutMs,
          backoffBaseMs: 300,
          backoffMaxMs: 600,
          resendCooldownSeconds: 0,
        };
        const first = new RegistrationEmailWorkerService(
          db,
          boundedDelivery,
          workerSettings,
        );
        const firstWarnSpy = vi
          .spyOn(first['logger'], 'warn')
          .mockImplementation(() => undefined);
        await first.runOnce();

        // The ceiling fired, not a connect failure: the recorded failure is
        // the hard send deadline itself.
        expect(firstWarnSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            event: 'registration_email.job_retry_scheduled',
            reason: expect.stringContaining(
              `registration email send timed out after ${sendTimeoutMs}ms`,
            ),
          }),
        );

        // The send window sat far inside the lease: crash recovery never swept
        // the row — the bounded failure accounting re-queued it itself, and the
        // reserve-then-fail protocol re-opened the cooldown gate for a retry.
        const [afterFirst] = await db
          .select()
          .from(registrationEmailJobs)
          .where(eq(registrationEmailJobs.normalizedEmail, email));
        expect(afterFirst!.status).toBe('pending');
        expect(afterFirst!.attempts).toBe(1);
        expect(afterFirst!.processedAt).toBeNull();
        const [pendingAfterFirst] = await db
          .select()
          .from(pendingEmailVerifications)
          .where(eq(pendingEmailVerifications.normalizedEmail, email));
        expect(pendingAfterFirst!.lastIssuedAt!.getTime()).toBe(0);
        const hashAfterFirst = pendingAfterFirst!.tokenHash;

        // The retry only becomes available after the failed send has fully
        // settled: a second instance picks the re-queued job up once the backoff
        // elapses and re-issues a fresh token.
        await sleep(400);
        const second = new RegistrationEmailWorkerService(
          db,
          boundedDelivery,
          workerSettings,
        );
        await second.runOnce();

        const [afterRetry] = await db
          .select()
          .from(registrationEmailJobs)
          .where(eq(registrationEmailJobs.normalizedEmail, email));
        expect(afterRetry!.status).toBe('pending');
        expect(afterRetry!.attempts).toBe(2);
        const [pendingAfterRetry] = await db
          .select()
          .from(pendingEmailVerifications)
          .where(eq(pendingEmailVerifications.normalizedEmail, email));
        expect(pendingAfterRetry!.tokenHash).not.toBe(hashAfterFirst);
        expect(pendingAfterRetry!.lastIssuedAt!.getTime()).toBe(0);
      } finally {
        for (const socket of acceptedSockets) {
          socket.destroy();
        }
        await new Promise<void>((resolve) => {
          silentServer.close(() => resolve());
        });
      }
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
