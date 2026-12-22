import { getTableColumns } from 'drizzle-orm';
import {
  index,
  integer,
  pgTable,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

export const REGISTRATION_EMAIL_JOB_STATUSES = [
  'pending',
  'processing',
  'processed',
  'failed',
] as const;

export type RegistrationEmailJobStatus =
  (typeof REGISTRATION_EMAIL_JOB_STATUSES)[number];

/**
 * Durable record of an accepted step-1 registration email request. Deliberately
 * free of foreign keys: the address may not have an account yet, so delivery
 * must not depend on account rows. The worker leases rows via SELECT ... FOR
 * UPDATE SKIP LOCKED on (status, available_at).
 */
export const registrationEmailJobs = pgTable(
  'registration_email_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    normalizedEmail: varchar('normalized_email', { length: 255 }).notNull(),
    status: varchar('status', { length: 16 })
      .$type<RegistrationEmailJobStatus>()
      .default('pending')
      .notNull(),
    attempts: integer('attempts').default(0).notNull(),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (table) => [
    index('registration_email_jobs_status_available_at_idx').on(
      table.status,
      table.availableAt,
    ),
    index('registration_email_jobs_normalized_email_idx').on(
      table.normalizedEmail,
    ),
  ],
);

export const registrationEmailJobRowSelection = getTableColumns(
  registrationEmailJobs,
);
