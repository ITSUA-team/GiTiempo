import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { SHA256_HEX_DIGEST_PATTERN } from '../services/invite-token-format';

// 0039 is a data-only conversion that ships outside the drizzle journal: schema
// migrations run before the API image swap, but this statement must run only
// while the digest+legacy reader image is serving, so `db:migrate` never
// applies it and the deploy workflow invokes this backfill post-rollout
// instead. See docs/deployment.md (API Release Order and Rollback).
const MIGRATION_FILE = resolve(
  process.cwd(),
  'drizzle/0039_hash_invite_tokens.sql',
);
const STATEMENT_BREAKPOINT = '--> statement-breakpoint';

export function readInviteTokenHashMigrationStatements(
  filePath: string = MIGRATION_FILE,
): string[] {
  return readFileSync(filePath, 'utf8')
    .split(STATEMENT_BREAKPOINT)
    .map((statement) =>
      statement
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('--'))
        .join('\n')
        .trim(),
    )
    .filter((statement) => statement.length > 0);
}

interface StatementResult {
  rows?: unknown[];
  rowCount?: number | null;
}

type StatementRunner = (
  text: string,
  values?: unknown[],
) => Promise<StatementResult>;

export async function applyInviteTokenHashMigration(
  query: StatementRunner,
): Promise<number> {
  let converted = 0;
  for (const statement of readInviteTokenHashMigrationStatements()) {
    const result = await query(statement);
    converted += result.rowCount ?? 0;
  }

  const remaining = await query(
    'SELECT count(*)::int AS remaining FROM "invites" WHERE "token" !~ $1',
    [SHA256_HEX_DIGEST_PATTERN],
  );
  const remainingCount = (
    remaining.rows?.[0] as { remaining: number } | undefined
  )?.remaining;
  // A missing count row is just as inconclusive as a positive count: fail fast
  // rather than reporting success on absent data.
  if (remainingCount === undefined || remainingCount > 0) {
    throw new Error(
      `Invite token hashing verification failed: ${remainingCount ?? 'unknown'} legacy plaintext row(s) would remain; transaction rolled back.`,
    );
  }
  return converted;
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      'DATABASE_URL is required to run the invite token backfill.',
    );
  }

  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const converted = await applyInviteTokenHashMigration((text, values) =>
        client.query(text, values),
      );
      await client.query('COMMIT');
      console.log(
        `[invite-token-hash-backfill] hashed ${converted} invite token(s); no legacy plaintext rows remain.`,
      );
    } catch (error) {
      // A connection that died mid-transaction cannot roll back either: keep
      // the original error intact instead of masking it with the ROLLBACK
      // failure.
      try {
        await client.query('ROLLBACK');
      } catch {
        // The original error is rethrown below regardless.
      }
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

if (
  process.argv[1]?.endsWith('backfill-invite-token-hashes.ts') ||
  process.argv[1]?.endsWith('backfill-invite-token-hashes.js')
) {
  main().catch((error) => {
    console.error('[invite-token-hash-backfill] failed:', error);
    process.exit(1);
  });
}
