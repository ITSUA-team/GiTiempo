import { describe, expect, it } from 'vitest';
import { SHA256_HEX_DIGEST_PATTERN } from '../services/invite-token-format';
import {
  applyInviteTokenHashMigration,
  readInviteTokenHashMigrationStatements,
} from './backfill-invite-token-hashes';

describe('invite token hash backfill', () => {
  it('splits the committed 0039 file into the pgcrypto and conversion statements', () => {
    const statements = readInviteTokenHashMigrationStatements();
    expect(statements).toHaveLength(2);
    expect(statements[0]).toContain('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    expect(statements[1]).toContain('UPDATE "invites"');
    // The conversion statement is the single source of truth; its predicate
    // must match the reader's legacy-row pattern exactly.
    expect(statements[1]).toContain(SHA256_HEX_DIGEST_PATTERN);
  });

  it('reports converted rows and succeeds when no legacy plaintext rows remain', async () => {
    const executed: { text: string; values?: unknown[] }[] = [];
    const converted = await applyInviteTokenHashMigration(
      async (text, values) => {
        executed.push({ text, values });
        if (text.startsWith('SELECT count(*)'))
          return { rows: [{ remaining: 0 }] };
        return text.startsWith('UPDATE') ? { rowCount: 4 } : {};
      },
    );

    expect(converted).toBe(4);
    expect(executed).toHaveLength(3);
    expect(executed[2]?.values).toEqual([SHA256_HEX_DIGEST_PATTERN]);
  });

  it('fails loudly when legacy plaintext rows remain after the conversion', async () => {
    await expect(
      applyInviteTokenHashMigration(async (text) =>
        text.startsWith('SELECT count(*)')
          ? { rows: [{ remaining: 2 }] }
          : { rowCount: 0 },
      ),
    ).rejects.toThrow(
      /verification failed: 2 legacy plaintext row\(s\) would remain; transaction rolled back/,
    );
  });

  it('fails loudly when the verification count query returns no row at all', async () => {
    await expect(
      applyInviteTokenHashMigration(async (text) =>
        text.startsWith('SELECT count(*)') ? {} : { rowCount: 3 },
      ),
    ).rejects.toThrow(
      /verification failed: unknown legacy plaintext row\(s\) would remain; transaction rolled back/,
    );
  });
});
