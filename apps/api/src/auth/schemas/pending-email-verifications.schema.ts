import { getTableColumns } from 'drizzle-orm';
import {
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

/**
 * Outstanding registration verification, at most one row per normalized
 * email. Deliberately free of foreign keys: the row predates the account and
 * must keep working when no user, workspace, or membership exists yet. A
 * superseding issuance overwrites the token columns in place, killing the
 * previous token.
 */
export const pendingEmailVerifications = pgTable(
  'pending_email_verifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    normalizedEmail: varchar('normalized_email', { length: 255 }).notNull(),
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    lastIssuedAt: timestamp('last_issued_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('pending_email_verifications_normalized_email_unique').on(
      table.normalizedEmail,
    ),
    uniqueIndex('pending_email_verifications_token_hash_unique').on(
      table.tokenHash,
    ),
  ],
);

export const pendingEmailVerificationRowSelection = getTableColumns(
  pendingEmailVerifications,
);
