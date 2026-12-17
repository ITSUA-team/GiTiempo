import { createHash, createHmac, randomBytes } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, asc, eq, inArray, isNotNull, lte, or, sql } from 'drizzle-orm';
import type { Env } from '../../config/env.validation';
import { DomainError } from '../../commons/errors/domain-error';
import { DRIZZLE } from '../../db/db.constants';
import type { DrizzleDB } from '../../db/db.types';
import { users } from '../../users/schemas/users.schema';
import { pendingEmailVerifications } from '../schemas/pending-email-verifications.schema';
import { RegistrationEmailDeliveryService } from './registration-email-delivery.service';
import {
  registrationEmailJobs,
  registrationEmailJobRowSelection,
} from '../schemas/registration-email-jobs.schema';

export interface RegistrationEmailWorkerSettings {
  /** Idle interval between worker cycles while waiting for due rows. */
  pollIntervalMs: number;
  /** Rows leased per cycle. */
  leaseBatchSize: number;
  /** How long a claimed row stays `processing` before crash recovery resets it. */
  leaseDurationMs: number;
  /** Handler failures before a row is marked `failed`. */
  maxAttempts: number;
  backoffBaseMs: number;
  /** Ceiling for the exponential retry delay. */
  backoffMaxMs: number;
  /** Delay between retention purge passes; 0 disables purging. */
  purgeIntervalMs: number;
  /** Age after which consumed/expired and terminal rows are purged. */
  retentionDays: number;
  tokenTtlSeconds: number;
  resendCooldownSeconds: number;
  /** HMAC key for the pseudonymized duplicate-registration log reference. */
  duplicateEmailPseudonymKey: string;
}

export const DEFAULT_REGISTRATION_EMAIL_WORKER_SETTINGS: RegistrationEmailWorkerSettings =
  {
    pollIntervalMs: 3_000,
    leaseBatchSize: 10,
    leaseDurationMs: 60_000,
    maxAttempts: 6,
    backoffBaseMs: 30_000,
    backoffMaxMs: 900_000,
    purgeIntervalMs: 21_600_000,
    retentionDays: 30,
    tokenTtlSeconds: 86_400,
    resendCooldownSeconds: 60,
    duplicateEmailPseudonymKey: '',
  };

export type RegistrationEmailJobRow = typeof registrationEmailJobs.$inferSelect;

type LeasedJobUpdate =
  | { status: 'processed'; processedAt: Date }
  | { status: 'failed'; processedAt: Date }
  | { status: 'pending'; availableAt: Date };

/**
 * Cooldown gate marker for pending rows with no delivered issuance yet: the
 * gate compares last_issued_at, so such a row stays claimable and a retry
 * after a failed delivery re-issues instead of being suppressed as a resend.
 */
const NOT_YET_ISSUED_AT = new Date(0);

export interface RegistrationEmailRetentionPurgeSummary {
  pendingEmailVerifications: number;
  registrationEmailJobs: number;
}

const VERIFICATION_TOKEN_BYTES = 32;
const DAY_MS = 86_400_000;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * In-process interval worker for the durable registration email queue
 * (design D1). Each cycle leases due rows with
 * `SELECT ... FOR UPDATE SKIP LOCKED`, applies the account-state policy from
 * D5 (local users table only), the resend cooldown gate from D6, and purges
 * terminal rows past the retention threshold.
 *
 * Rows left `processing` by a crashed or restarted process are reset to
 * `pending` once their lease window lapses, so the queue always resumes.
 * Handler failures re-queue the row with bounded exponential backoff up to
 * `maxAttempts`, then mark it `failed`; failed rows surface only in
 * operational logs and never change client-visible behavior.
 *
 * Issued rows deliver the completion link through
 * `RegistrationEmailDeliveryService`; delivery failures flow into the same
 * retry/failure accounting. Verification tokens and links never reach the
 * logs; the duplicate-registration skip logs only a pseudonymized HMAC
 * reference of the address, every other operational event the normalized
 * email.
 */
@Injectable()
export class RegistrationEmailWorkerService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(RegistrationEmailWorkerService.name);
  private readonly settings: RegistrationEmailWorkerSettings;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private currentRun: Promise<void> | undefined;
  private stopped = false;
  private nextPurgeDueAt: number | null = null;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly delivery: RegistrationEmailDeliveryService,
    settings: Partial<RegistrationEmailWorkerSettings> = {},
  ) {
    this.settings = {
      ...DEFAULT_REGISTRATION_EMAIL_WORKER_SETTINGS,
      ...settings,
    };
  }

  onModuleInit(): void {
    this.start();
  }

  async onModuleDestroy(): Promise<void> {
    this.stop();
    const inFlight = this.currentRun;
    if (inFlight) {
      await inFlight.catch(() => undefined);
    }
  }

  start(): void {
    this.stopped = false;
    this.scheduleNextRun(0);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  /**
   * One worker cycle: retention purge (when due), then lease and handle the
   * due rows. Exposed for tests and for manual triggering; the module
   * lifecycle drives the polling loop.
   */
  async runOnce(now: Date = new Date()): Promise<void> {
    await this.purgeIfDue(now);
    const leased = await this.leaseAvailableJobs(now);
    for (const job of leased) {
      await this.processLeasedJob(job, now);
    }
  }

  /**
   * Purges consumed/expired pending records and processed/failed job rows
   * older than the retention threshold.
   */
  async purgeRetention(
    now: Date = new Date(),
  ): Promise<RegistrationEmailRetentionPurgeSummary> {
    const cutoff = new Date(
      now.getTime() - this.settings.retentionDays * DAY_MS,
    );

    const pendingRows = await this.db
      .delete(pendingEmailVerifications)
      .where(
        or(
          and(
            isNotNull(pendingEmailVerifications.consumedAt),
            lte(pendingEmailVerifications.consumedAt, cutoff),
          ),
          lte(pendingEmailVerifications.expiresAt, cutoff),
        ),
      )
      .returning({ id: pendingEmailVerifications.id });

    const jobRows = await this.db
      .delete(registrationEmailJobs)
      .where(
        and(
          inArray(registrationEmailJobs.status, ['processed', 'failed']),
          lte(registrationEmailJobs.processedAt, cutoff),
        ),
      )
      .returning({ id: registrationEmailJobs.id });

    const summary = {
      pendingEmailVerifications: pendingRows.length,
      registrationEmailJobs: jobRows.length,
    };
    if (summary.pendingEmailVerifications || summary.registrationEmailJobs) {
      this.logger.log({
        event: 'registration_email.retention_purged',
        ...summary,
      });
    }
    return summary;
  }

  private scheduleNextRun(
    delayMs: number = this.settings.pollIntervalMs,
  ): void {
    if (this.stopped || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.tick();
    }, delayMs);
    this.timer.unref?.();
  }

  private async tick(): Promise<void> {
    if (this.stopped) return;
    const run = this.runOnce().catch((error) => {
      this.logger.error({
        event: 'registration_email.worker_cycle_failed',
        error: messageOf(error),
      });
    });
    this.currentRun = run;
    try {
      await run;
    } finally {
      if (this.currentRun === run) this.currentRun = undefined;
    }
    this.scheduleNextRun();
  }

  private async purgeIfDue(now: Date): Promise<void> {
    if (this.settings.purgeIntervalMs <= 0) return;
    if (this.nextPurgeDueAt === null) {
      this.nextPurgeDueAt = now.getTime() + this.settings.purgeIntervalMs;
      return;
    }
    if (now.getTime() < this.nextPurgeDueAt) return;
    this.nextPurgeDueAt = now.getTime() + this.settings.purgeIntervalMs;
    await this.purgeRetention(now);
  }

  private async leaseAvailableJobs(
    now: Date,
  ): Promise<RegistrationEmailJobRow[]> {
    return this.db.transaction(async (tx) => {
      await tx
        .update(registrationEmailJobs)
        .set({ status: 'pending' })
        .where(
          and(
            eq(registrationEmailJobs.status, 'processing'),
            lte(registrationEmailJobs.availableAt, now),
          ),
        );

      const claimable = await tx
        .select(registrationEmailJobRowSelection)
        .from(registrationEmailJobs)
        .where(
          and(
            eq(registrationEmailJobs.status, 'pending'),
            lte(registrationEmailJobs.availableAt, now),
          ),
        )
        .orderBy(asc(registrationEmailJobs.availableAt))
        .for('update', { skipLocked: true })
        .limit(this.settings.leaseBatchSize);

      if (claimable.length === 0) {
        return [];
      }

      return tx
        .update(registrationEmailJobs)
        .set({
          status: 'processing',
          attempts: sql`${registrationEmailJobs.attempts} + 1`,
          availableAt: new Date(now.getTime() + this.settings.leaseDurationMs),
        })
        .where(
          inArray(
            registrationEmailJobs.id,
            claimable.map((row) => row.id),
          ),
        )
        .returning(registrationEmailJobRowSelection);
    });
  }

  private async processLeasedJob(
    job: RegistrationEmailJobRow,
    now: Date,
  ): Promise<void> {
    try {
      await this.handleJob(job, now);
      await this.leaseGuardUpdate(job, {
        status: 'processed',
        processedAt: now,
      });
    } catch (error) {
      try {
        await this.recordFailure(job, now, error);
      } catch (recordError) {
        this.logger.error({
          event: 'registration_email.job_failure_unrecordable',
          normalizedEmail: job.normalizedEmail,
          error: messageOf(recordError),
        });
      }
    }
  }

  /**
   * D5: the account-state check reads the local users table only. Firebase
   * identities without a local account are still pending senders. Registered
   * addresses are resolved silently; every other address gets the
   * cooldown-gated superseding issuance below (D6).
   */
  private async handleJob(
    job: RegistrationEmailJobRow,
    now: Date,
  ): Promise<void> {
    const registeredUserId = await this.findLocalUserId(job.normalizedEmail);
    if (registeredUserId !== null) {
      // A duplicate registration attempt resolves silently in the HTTP path;
      // the only trace is this pseudonymized warn that carries no plaintext
      // address (log-hygiene rule inherited from the pre-queue register flow).
      this.logger.warn({
        event: 'registration_email.skipped_existing',
        emailReference: this.pseudonymizeEmail(job.normalizedEmail),
      });
      return;
    }
    await this.issueSupersedingVerification(job.normalizedEmail, now);
  }

  private pseudonymizeEmail(email: string): string {
    const key = this.settings.duplicateEmailPseudonymKey || 'local';
    // HMAC domain: separates this digest from other uses of the same key;
    // renamed from the retired neutral-duplicate registration action.
    return createHmac('sha256', key)
      .update('auth.register.duplicate:' + email)
      .digest('hex')
      .slice(0, 32);
  }

  private async findLocalUserId(
    normalizedEmail: string,
  ): Promise<string | null> {
    const [row] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(btrim(${users.email})) = ${normalizedEmail}`)
      .limit(1);
    return row?.id ?? null;
  }

  /**
   * D6: the upsert itself is the cooldown gate. A conflicting row still
   * inside the cooldown window keeps its state (`RETURNING` stays empty) and
   * the send is skipped without any external effect; rows past the window are
   * superseded in place, killing the previous token and any consumption.
   *
   * `last_issued_at` is stamped only after a successful delivery: stamping
   * it up front would let one transient delivery failure swallow every
   * retry into a cooldown-suppressed no-op, losing the email permanently.
   */
  private async issueSupersedingVerification(
    normalizedEmail: string,
    now: Date,
  ): Promise<void> {
    const rawToken = randomBytes(VERIFICATION_TOKEN_BYTES).toString(
      'base64url',
    );
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(
      now.getTime() + this.settings.tokenTtlSeconds * 1_000,
    );
    const cooldownCutoff = new Date(
      now.getTime() - this.settings.resendCooldownSeconds * 1_000,
    );

    const superseded = await this.db
      .insert(pendingEmailVerifications)
      .values({
        normalizedEmail,
        tokenHash,
        lastIssuedAt: NOT_YET_ISSUED_AT,
        expiresAt,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: pendingEmailVerifications.normalizedEmail,
        set: {
          tokenHash,
          expiresAt,
          consumedAt: null,
          updatedAt: now,
        },
        setWhere: lte(pendingEmailVerifications.lastIssuedAt, cooldownCutoff),
      })
      .returning({ id: pendingEmailVerifications.id });

    if (superseded.length === 0) {
      this.logger.log({
        event: 'registration_email.skipped_cooldown',
        normalizedEmail,
      });
      return;
    }

    await this.deliverVerification(normalizedEmail, rawToken);
    await this.stampDeliveredIssuance(superseded[0].id, tokenHash, now);
    this.logger.log({
      event: 'registration_email.delivered',
      normalizedEmail,
    });
  }

  /**
   * Closes the resend cooldown only for the token that was actually
   * delivered; the tokenHash guard keeps a row superseded in between from
   * being stamped by a now-stale issuance.
   */
  private async stampDeliveredIssuance(
    pendingId: string,
    tokenHash: string,
    now: Date,
  ): Promise<void> {
    await this.db
      .update(pendingEmailVerifications)
      .set({ lastIssuedAt: now, updatedAt: now })
      .where(
        and(
          eq(pendingEmailVerifications.id, pendingId),
          eq(pendingEmailVerifications.tokenHash, tokenHash),
        ),
      );
  }

  private async deliverVerification(
    normalizedEmail: string,
    rawToken: string,
  ): Promise<void> {
    try {
      await this.delivery.deliver({ email: normalizedEmail, token: rawToken });
    } catch (error) {
      this.logger.warn({
        event: 'registration_email.delivery_failed',
        normalizedEmail,
        error: messageOf(error),
      });
      throw error;
    }
  }

  private async recordFailure(
    job: RegistrationEmailJobRow,
    now: Date,
    error: unknown,
  ): Promise<void> {
    if (job.attempts >= this.settings.maxAttempts) {
      this.logger.warn({
        event: 'registration_email.job_failed',
        normalizedEmail: job.normalizedEmail,
        attempts: job.attempts,
        reason: messageOf(error),
      });
      await this.leaseGuardUpdate(job, {
        status: 'failed',
        processedAt: now,
      });
      return;
    }
    this.logger.warn({
      event: 'registration_email.job_retry_scheduled',
      normalizedEmail: job.normalizedEmail,
      attempts: job.attempts,
      reason: messageOf(error),
    });
    await this.leaseGuardUpdate(job, {
      status: 'pending',
      availableAt: new Date(now.getTime() + this.backoffDelay(job.attempts)),
    });
  }

  private backoffDelay(attempts: number): number {
    const delay = this.settings.backoffBaseMs * 2 ** (attempts - 1);
    return Math.min(delay, this.settings.backoffMaxMs);
  }

  /**
   * Terminal/retry update guarded by the leased row's identity, status and
   * attempt counter, so a lease that was reset and re-claimed elsewhere is
   * never finalized from a stale owner.
   */
  private async leaseGuardUpdate(
    job: RegistrationEmailJobRow,
    update: LeasedJobUpdate,
  ): Promise<void> {
    await this.db
      .update(registrationEmailJobs)
      .set(update)
      .where(
        and(
          eq(registrationEmailJobs.id, job.id),
          eq(registrationEmailJobs.status, 'processing'),
          eq(registrationEmailJobs.attempts, job.attempts),
        ),
      );
  }
}

export function registrationWorkerSettingsFromEnv(
  config: ConfigService<Env, true>,
): Partial<RegistrationEmailWorkerSettings> {
  return {
    tokenTtlSeconds: parseDurationSeconds(
      config.get('REGISTRATION_VERIFICATION_TOKEN_TTL', { infer: true }),
    ),
    resendCooldownSeconds: config.get(
      'REGISTRATION_VERIFICATION_RESEND_COOLDOWN_SECONDS',
      { infer: true },
    ),
    retentionDays: config.get('REGISTRATION_VERIFICATION_RETENTION_DAYS', {
      infer: true,
    }),
    duplicateEmailPseudonymKey: config.get('JWT_REFRESH_SECRET', {
      infer: true,
    }),
  };
}

function parseDurationSeconds(duration: string): number {
  const match = /^(\d+)\s*([smhd]?)$/i.exec(duration.trim());
  if (!match) {
    throw DomainError.internal(
      'invalid_duration_config',
      `Invalid duration "${duration}" for REGISTRATION_VERIFICATION_TOKEN_TTL`,
    );
  }
  const value = Number.parseInt(match[1]!, 10);
  const unit = match[2]?.toLowerCase() ?? '';
  const multipliers: Record<string, number> = {
    '': 1,
    s: 1,
    m: 60,
    h: 3_600,
    d: 86_400,
  };
  return value * multipliers[unit]!;
}
