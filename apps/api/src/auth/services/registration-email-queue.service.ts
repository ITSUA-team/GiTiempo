import { Inject, Injectable, Logger } from '@nestjs/common';
import { DRIZZLE } from '../../db/db.constants';
import type { DrizzleDB } from '../../db/db.types';
import { registrationEmailJobs } from '../schemas/registration-email-jobs.schema';
import { createRegistrationUnavailable } from './registration-error-factories';

/**
 * Durable enqueue for accepted step-1 registration requests (design D1).
 * Every address state performs the identical insert; the service never
 * consults account or verification tables — all state discrimination is
 * deferred to the worker (D5, D6). Any queue failure surfaces as the shared
 * registration-unavailable error so the controller can answer the generic
 * `503` for every address state (D4).
 */
@Injectable()
export class RegistrationEmailQueueService {
  private readonly logger = new Logger(RegistrationEmailQueueService.name);

  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async enqueue(normalizedEmail: string): Promise<void> {
    try {
      await this.db.insert(registrationEmailJobs).values({
        normalizedEmail,
        status: 'pending',
        attempts: 0,
        availableAt: new Date(),
      });
    } catch (error) {
      this.logger.error({
        event: 'registration_email.enqueue_failed',
        error: error instanceof Error ? error.message : String(error),
      });
      throw createRegistrationUnavailable();
    }
  }
}
