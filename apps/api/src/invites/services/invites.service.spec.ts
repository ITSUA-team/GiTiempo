import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import {
  ForbiddenException,
  GoneException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import * as dbSchema from '../../db/schema';
import type { DrizzleDB } from '../../db/db.types';
import { workspaceMembers } from '../../members/schemas/workspace-members.schema';
import { users } from '../../users/schemas/users.schema';
import { workspaces } from '../../workspaces/schemas/workspaces.schema';
import { invites as invitesTable } from '../schemas/invites.schema';
import { SHA256_HEX_DIGEST_PATTERN } from './invite-token-format';
import { InvitesService } from './invites.service';

// Test scripts run with cwd apps/api, where drizzle-kit keeps the SQL
// migrations that seed the throwaway test database.
const DRIZZLE_MIGRATIONS_FOLDER = resolve(process.cwd(), 'drizzle');

/**
 * Only isolated gitiempo_e2e* databases (the same allowlist as the e2e
 * suite's database guard) may host the real-database resend-serialization
 * test.
 */
const RESEND_RACE_DATABASE_NAME_PATTERN = /^gitiempo_e2e(?:_[a-z0-9]+)*$/;

function resendRaceDatabaseUrl(): string | undefined {
  const url = process.env.DATABASE_URL;
  if (!url) return undefined;
  try {
    const databaseName = decodeURIComponent(new URL(url).pathname.slice(1));
    return RESEND_RACE_DATABASE_NAME_PATTERN.test(databaseName)
      ? url
      : undefined;
  } catch {
    return undefined;
  }
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function collectSqlText(node: unknown): string {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(collectSqlText).join('');
  if (node === null || typeof node !== 'object') {
    return node === null || node === undefined ? '' : String(node);
  }
  const candidates = node as { queryChunks?: unknown[]; value?: unknown };
  if (Array.isArray(candidates.queryChunks)) {
    return candidates.queryChunks
      .map((chunk) => collectSqlText(chunk))
      .join('');
  }
  if (
    typeof candidates.value === 'string' ||
    typeof candidates.value === 'number' ||
    typeof candidates.value === 'boolean'
  ) {
    return String(candidates.value);
  }
  if (Array.isArray(candidates.value)) {
    return candidates.value.map(collectSqlText).join('');
  }
  if (typeof (node as { name?: unknown }).name === 'string') {
    return (node as { name: string }).name;
  }
  return '';
}

const pendingInvite = {
  id: 'invite-1',
  workspaceId: 'workspace-1',
  email: 'new.user@example.com',
  token: sha256Hex('invite-token'),
  invitedBy: 'admin-1',
  role: 'member',
  status: 'pending',
  expiresAt: new Date('2099-01-01T00:00:00Z'),
  createdAt: new Date('2026-01-01T00:00:00Z'),
};

const acceptedUser = {
  id: 'user-1',
  firebaseUid: 'new-user-uid',
  email: 'new.user@example.com',
  displayName: 'New User',
  avatarUrl: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

function makeUsersService() {
  return {
    upsertFromFirebase: vi.fn().mockResolvedValue(acceptedUser),
  };
}

function makeConfig() {
  return {
    get: vi.fn((key: string) => {
      if (key === 'USER_SPA_URL') return 'http://localhost:5173';
      return undefined;
    }),
  };
}

function selectRows(rows: unknown[]) {
  const limit = vi.fn().mockResolvedValue(rows);
  const whereArgs: unknown[] = [];
  const where = vi.fn((condition: unknown) => {
    whereArgs.push(condition);
    return { limit };
  });
  const from = vi.fn().mockReturnValue({ where });
  return { from, whereArgs };
}

function makeService(options: {
  identityEmail: string;
  googleSubject?: string;
  verificationError?: Error;
  invite?: Partial<typeof pendingInvite>;
  digestLookupMisses?: boolean;
}) {
  const inviteRow = { ...pendingInvite, ...options.invite };
  const insertMembershipValues = vi.fn().mockResolvedValue(undefined);
  const updateInviteWhere = vi.fn().mockResolvedValue(undefined);
  const tx = {
    select: vi
      .fn()
      .mockReturnValueOnce(selectRows([inviteRow]))
      .mockReturnValueOnce(selectRows([])),
    insert: vi.fn((table) => {
      if (table === workspaceMembers) return { values: insertMembershipValues };
      throw new Error('Unexpected table insert');
    }),
    update: vi.fn().mockReturnValue({
      set: vi.fn().mockReturnValue({ where: updateInviteWhere }),
    }),
  };
  const digestSelect = selectRows(
    options.digestLookupMisses ? [] : [inviteRow],
  );
  const fallbackSelect = selectRows([inviteRow]);
  const digestLookupChain = vi
    .fn()
    .mockReturnValueOnce(digestSelect)
    .mockReturnValueOnce(fallbackSelect);
  const db = {
    select: options.digestLookupMisses
      ? digestLookupChain
      : vi.fn().mockReturnValue(digestSelect),
    transaction: vi.fn((callback) => callback(tx)),
  };
  const firebase = {
    generatePasswordSetupLink: vi.fn(),
    getOrCreateInvitedUserByEmail: vi.fn(),
  };
  const usersService = makeUsersService();
  const config = makeConfig();
  const delivery = { deliver: vi.fn() };
  const auth = {
    prepareInvitationIdentity: vi.fn(async (email: string) =>
      firebase.getOrCreateInvitedUserByEmail(email),
    ),
    acceptInviteIdentity: vi.fn(async (_decoded, persist) =>
      persist(tx, acceptedUser),
    ),
    verifyFirebaseIdentity: options.verificationError
      ? vi.fn().mockRejectedValue(options.verificationError)
      : vi.fn().mockResolvedValue({
          decoded: {
            uid: acceptedUser.firebaseUid,
            email: options.identityEmail,
            name: acceptedUser.displayName,
          },
          googleSubject: options.googleSubject,
        }),
  };
  return {
    service: new InvitesService(
      db as never,
      firebase as never,
      config as never,
      delivery as never,
      auth as never,
    ),
    db,
    firebase,
    usersService,
    insertMembershipValues,
    updateInviteWhere,
    auth,
    dbSelectWhereArgs: digestSelect.whereArgs,
    fallbackWhereArgs: fallbackSelect.whereArgs,
  };
}

function deliveredRawToken(delivery: { deliver: ReturnType<typeof vi.fn> }) {
  const delivered = delivery.deliver.mock.calls[0]?.[0] as
    | { inviteUrl?: string }
    | undefined;
  const token = delivered?.inviteUrl
    ? new URL(delivered.inviteUrl).searchParams.get('token')
    : null;
  if (!token) throw new Error('Expected raw token in delivered invite URL');
  return token;
}

function deliveredRawTokens(delivery: { deliver: ReturnType<typeof vi.fn> }) {
  return delivery.deliver.mock.calls.map((call) => {
    const { inviteUrl } = call[0] as { inviteUrl: string };
    const token = new URL(inviteUrl).searchParams.get('token');
    if (!token) throw new Error('Expected raw token in delivered invite URL');
    return token;
  });
}

describe('InvitesService', () => {
  it('rejects invite acceptance when Firebase email does not match', async () => {
    const { service, db } = makeService({
      identityEmail: 'other@example.com',
    });

    await expect(
      service.acceptInvite({
        token: 'invite-token',
        firebaseIdToken: 'firebase-token',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('creates membership and accepts the invite for a matching identity', async () => {
    const { service, auth, insertMembershipValues, updateInviteWhere } =
      makeService({ identityEmail: 'New.User@Example.com' });

    await service.acceptInvite({
      token: 'invite-token',
      firebaseIdToken: 'firebase-token',
    });

    expect(insertMembershipValues).toHaveBeenCalledWith({
      workspaceId: pendingInvite.workspaceId,
      userId: acceptedUser.id,
      role: pendingInvite.role,
    });
    expect(auth.acceptInviteIdentity).toHaveBeenCalledOnce();
    expect(updateInviteWhere).toHaveBeenCalled();
  });

  it('accepts a missing-email Google Firebase identity when the verified Google proof supplies the invited email', async () => {
    const { service, auth, insertMembershipValues } = makeService({
      identityEmail: 'new.user@example.com',
      googleSubject: 'google-subject-1',
    });

    await service.acceptInvite({
      token: 'invite-token',
      firebaseIdToken: 'firebase-token-without-email',
      googleIdToken: 'verified-google-proof',
    });

    expect(auth.verifyFirebaseIdentity).toHaveBeenCalledWith(
      'firebase-token-without-email',
      'verified-google-proof',
    );
    expect(auth.acceptInviteIdentity).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'new.user@example.com' }),
      expect.any(Function),
      'google-subject-1',
    );
    expect(insertMembershipValues).toHaveBeenCalledOnce();
  });

  it('rejects a mismatched Google proof before it changes invite state', async () => {
    const { service, db, insertMembershipValues, updateInviteWhere } =
      makeService({
        identityEmail: 'new.user@example.com',
        verificationError: new UnauthorizedException('Unauthorized'),
      });

    await expect(
      service.acceptInvite({
        token: 'invite-token',
        firebaseIdToken: 'firebase-token-without-email',
        googleIdToken: 'mismatched-google-proof',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(db.transaction).not.toHaveBeenCalled();
    expect(insertMembershipValues).not.toHaveBeenCalled();
    expect(updateInviteWhere).not.toHaveBeenCalled();
  });

  it('accepts a password identity without a Google proof', async () => {
    const { service, auth } = makeService({
      identityEmail: 'new.user@example.com',
    });

    await service.acceptInvite({
      token: 'invite-token',
      firebaseIdToken: 'password-firebase-token',
    });

    expect(auth.verifyFirebaseIdentity).toHaveBeenCalledWith(
      'password-firebase-token',
      undefined,
    );
    expect(auth.acceptInviteIdentity).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'new.user@example.com' }),
      expect.any(Function),
      undefined,
    );
  });

  it('resolves acceptance lookups by hashing the presented raw token', async () => {
    const { service, dbSelectWhereArgs } = makeService({
      identityEmail: 'new.user@example.com',
    });

    await service.acceptInvite({
      token: 'invite-token',
      firebaseIdToken: 'password-firebase-token',
    });

    const lookupSql = dbSelectWhereArgs
      .map((arg) => collectSqlText(arg))
      .join('');
    expect(lookupSql).toContain(sha256Hex('invite-token'));
    expect(lookupSql).toContain('token');
    expect(lookupSql).not.toContain('invite-token');
  });

  it('resolves a plaintext token through the legacy fallback bound to the 0039 legacy predicate', async () => {
    const { service, dbSelectWhereArgs, fallbackWhereArgs } = makeService({
      identityEmail: 'new.user@example.com',
      digestLookupMisses: true,
    });

    await service.acceptInvite({
      token: 'invite-token',
      firebaseIdToken: 'password-firebase-token',
    });

    const digestSql = dbSelectWhereArgs
      .map((arg) => collectSqlText(arg))
      .join('');
    expect(digestSql).toContain(sha256Hex('invite-token'));

    const fallbackSql = fallbackWhereArgs
      .map((arg) => collectSqlText(arg))
      .join('');
    expect(fallbackSql).toContain('invite-token');
    // 0039's conversion predicate restricts the legacy read: a row already
    // holding a sha-256 digest is excluded, so presenting a converted row's
    // stored digest can never resolve through the fallback.
    expect(fallbackSql).toContain('!~');
    expect(fallbackSql).toContain(SHA256_HEX_DIGEST_PATTERN);
  });
});

describe('InvitesService createInvite', () => {
  function makeCreateEnv(options?: {
    deliveryError?: boolean;
    linkError?: boolean;
    reuseExistingUser?: boolean;
    provisioningError?: boolean;
  }) {
    const updateSetWhere = vi.fn().mockResolvedValue(undefined);

    const insertReturning = vi.fn().mockResolvedValue([
      {
        id: 'invite-new',
        workspaceId: 'workspace-1',
        email: 'user@example.com',
        token: sha256Hex('returned-row-token'),
        invitedBy: 'admin-1',
        role: 'member',
        status: 'pending',
        expiresAt: new Date('2099-01-01T00:00:00Z'),
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    ]);
    const insertValues = vi
      .fn()
      .mockReturnValue({ returning: insertReturning });

    const emptyLimit = vi.fn().mockResolvedValue([]);
    const emptyWhere = vi.fn().mockReturnValue({ limit: emptyLimit });
    const emptyFrom = vi.fn().mockReturnValue({ where: emptyWhere });
    const emptySelect = { from: emptyFrom };

    const workspaceLimit = vi
      .fn()
      .mockResolvedValue([{ name: 'Test Workspace' }]);
    const workspaceWhere = vi.fn().mockReturnValue({ limit: workspaceLimit });
    const workspaceFrom = vi.fn().mockReturnValue({ where: workspaceWhere });
    const workspaceSelect = { from: workspaceFrom };

    const db = {
      select: vi
        .fn()
        .mockReturnValueOnce(emptySelect)
        .mockReturnValueOnce(workspaceSelect),
      insert: vi.fn().mockReturnValue({ values: insertValues }),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({ where: updateSetWhere }),
      }),
    };

    const delivery = {
      deliver: options?.deliveryError
        ? vi.fn().mockRejectedValue(new Error('SMTP failed'))
        : vi.fn().mockResolvedValue(undefined),
    };
    const firebase = {
      generatePasswordSetupLink: options?.linkError
        ? vi
            .fn()
            .mockRejectedValue(
              new Error('Failed to generate Firebase password setup link'),
            )
        : vi.fn().mockResolvedValue('https://firebase.test/reset'),
      getOrCreateInvitedUserByEmail: options?.provisioningError
        ? vi
            .fn()
            .mockRejectedValue(
              new Error('Failed to provision invited Firebase user'),
            )
        : vi.fn().mockResolvedValue({
            uid: 'firebase-invitee',
            email: 'user@example.com',
            isExistingUser: options?.reuseExistingUser ?? false,
          }),
      verifyIdToken: vi.fn(),
    };
    const config = makeConfig();
    const auth = {
      prepareInvitationIdentity: vi.fn(async (email: string) =>
        firebase.getOrCreateInvitedUserByEmail(email),
      ),
    };

    const service = new InvitesService(
      db as never,
      firebase as never,
      config as never,
      delivery as never,
      auth as never,
    );

    return {
      service,
      db,
      delivery,
      firebase,
      updateSetWhere,
      auth,
      insertValues,
    };
  }

  it('expires invite when delivery fails', async () => {
    const { service, delivery, firebase, updateSetWhere } = makeCreateEnv({
      deliveryError: true,
    });

    await expect(
      service.createInvite('workspace-1', 'admin-1', {
        email: 'user@example.com',
        role: 'member',
      }),
    ).rejects.toThrow('SMTP failed');

    expect(delivery.deliver).toHaveBeenCalled();
    expect(firebase.getOrCreateInvitedUserByEmail).toHaveBeenCalledWith(
      'user@example.com',
    );
    expect(firebase.generatePasswordSetupLink).toHaveBeenCalledWith(
      'user@example.com',
      `http://localhost:5173/invites/accept?token=${deliveredRawToken(delivery)}`,
    );
    expect(updateSetWhere).toHaveBeenCalled();
  });

  it('persists only the token digest and delivers the raw token in the link', async () => {
    const { service, delivery, firebase, insertValues } = makeCreateEnv();

    const result = await service.createInvite('workspace-1', 'admin-1', {
      email: 'user@example.com',
      role: 'member',
    });

    const rawToken = deliveredRawToken(delivery);
    const storedToken = (
      insertValues.mock.calls[0]?.[0] as { token: string } | undefined
    )?.token;
    if (!storedToken) throw new Error('Expected inserted invite values');

    expect(storedToken).toBe(sha256Hex(rawToken));
    expect(storedToken).toMatch(/^[0-9a-f]{64}$/);
    expect(storedToken).not.toBe(rawToken);
    expect(firebase.generatePasswordSetupLink).toHaveBeenCalledWith(
      'user@example.com',
      `http://localhost:5173/invites/accept?token=${rawToken}`,
    );
    expect(result).not.toHaveProperty('token');
  });

  it('allows retry after previous delivery failure expired the invite', async () => {
    const { service, delivery, firebase } = makeCreateEnv();

    const result = await service.createInvite('workspace-1', 'admin-1', {
      email: 'user@example.com',
      role: 'member',
    });

    expect(firebase.getOrCreateInvitedUserByEmail).toHaveBeenCalledWith(
      'user@example.com',
    );
    expect(firebase.generatePasswordSetupLink).toHaveBeenCalledWith(
      'user@example.com',
      `http://localhost:5173/invites/accept?token=${deliveredRawToken(delivery)}`,
    );
    expect(delivery.deliver).toHaveBeenCalled();
    expect(result).toMatchObject({
      email: 'user@example.com',
      status: 'pending',
    });
  });

  it('reuses an existing Firebase user before invite delivery', async () => {
    const { service, firebase, delivery } = makeCreateEnv({
      reuseExistingUser: true,
    });

    await service.createInvite('workspace-1', 'admin-1', {
      email: 'user@example.com',
      role: 'member',
    });

    expect(firebase.getOrCreateInvitedUserByEmail).toHaveBeenCalledWith(
      'user@example.com',
    );
    expect(delivery.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'user@example.com',
        inviteUrl: `http://localhost:5173/invites/accept?token=${deliveredRawToken(delivery)}`,
        passwordSetupUrl: 'https://firebase.test/reset',
      }),
    );
  });

  it('expires invite when Firebase provisioning fails', async () => {
    const { service, updateSetWhere } = makeCreateEnv({
      provisioningError: true,
    });

    await expect(
      service.createInvite('workspace-1', 'admin-1', {
        email: 'user@example.com',
        role: 'member',
      }),
    ).rejects.toThrow('Failed to provision invited Firebase user');

    expect(updateSetWhere).toHaveBeenCalled();
  });

  it('expires invite when password setup link generation fails', async () => {
    const { service, updateSetWhere } = makeCreateEnv({ linkError: true });

    await expect(
      service.createInvite('workspace-1', 'admin-1', {
        email: 'user@example.com',
        role: 'member',
      }),
    ).rejects.toThrow('Failed to generate Firebase password setup link');

    expect(updateSetWhere).toHaveBeenCalled();
  });
});

describe('InvitesService resendInvite', () => {
  // The resend flow runs one transaction per attempt that holds the row lock
  // through delivery:
  // 1. db.select -> workspace lookup
  // 2. db.transaction -> tx select (FOR UPDATE) + tx rotate + delivery
  // 3. commit on success, rollback on any failure; there is no separate
  //    restore write, the rollback is the recovery.
  // The mock replays real commit semantics: a rotation lands in the stored
  // digest only when its transaction succeeds.
  function makeResendEnv(options?: {
    commitError?: Error;
    deliveryError?: boolean;
    inviteOverrides?: Partial<typeof pendingInvite>;
    reuseExistingUser?: boolean;
  }) {
    const storedDigest = { value: pendingInvite.token };
    const pendingDigest = { token: null as string | null };
    const cycle: string[] = [];

    const lockedInviteRow = {
      ...pendingInvite,
      ...options?.inviteOverrides,
    };

    const lockedLimit = vi.fn().mockResolvedValue([lockedInviteRow]);
    const lockedFor = vi.fn().mockReturnValue({ limit: lockedLimit });
    const lockedWhere = vi.fn().mockReturnValue({ for: lockedFor });
    const lockedFrom = vi.fn().mockReturnValue({ where: lockedWhere });
    const lockedSelect = vi.fn().mockReturnValue({ from: lockedFrom });

    const txUpdateReturning = vi
      .fn()
      .mockResolvedValue([{ ...lockedInviteRow }]);
    const txUpdateWhere = vi
      .fn()
      .mockReturnValue({ returning: txUpdateReturning });
    const txUpdateSet = vi.fn((values: { token: string }) => {
      pendingDigest.token = values.token;
      cycle.push(`rotate:${values.token}`);
      return { where: txUpdateWhere };
    });
    const txUpdate = vi.fn().mockReturnValue({ set: txUpdateSet });
    const tx = {
      select: lockedSelect,
      update: txUpdate,
    };

    const transaction = vi.fn((callback: (tx: unknown) => Promise<unknown>) => {
      cycle.push('begin');
      return callback(tx).then(
        (result) => {
          if (options?.commitError) {
            pendingDigest.token = null;
            cycle.push('rollback');
            throw options.commitError;
          }
          if (pendingDigest.token) {
            storedDigest.value = pendingDigest.token;
            pendingDigest.token = null;
          }
          cycle.push('commit');
          return result;
        },
        (error) => {
          pendingDigest.token = null;
          cycle.push('rollback');
          throw error;
        },
      );
    });

    const workspaceLimit = vi
      .fn()
      .mockResolvedValue([{ name: 'Test Workspace' }]);
    const workspaceWhere = vi.fn().mockReturnValue({ limit: workspaceLimit });
    const workspaceFrom = vi.fn().mockReturnValue({ where: workspaceWhere });

    // The recovery path is the transaction rollback itself; a restore UPDATE
    // outside the transaction would defeat the invariant, so the mock fails
    // loudly if one is ever attempted.
    const restoreUpdate = vi.fn(() => {
      throw new Error('Resend recovery must not write outside the transaction');
    });

    const db = {
      select: vi.fn().mockReturnValue({ from: workspaceFrom }),
      transaction,
      update: restoreUpdate,
    };

    const delivery = {
      deliver: vi.fn(() => {
        const attempt = options?.deliveryError
          ? Promise.reject(new Error('SMTP failed'))
          : Promise.resolve(undefined);
        return attempt.then(
          () => {
            cycle.push('deliver-ok');
            return undefined;
          },
          (error) => {
            cycle.push('deliver-fail');
            throw error;
          },
        );
      }),
    };
    const firebase = {
      generatePasswordSetupLink: vi
        .fn()
        .mockResolvedValue('https://firebase.test/reset'),
      getOrCreateInvitedUserByEmail: vi
        .fn()
        .mockImplementation(async (email: string) => ({
          uid: 'firebase-invitee',
          email,
          isExistingUser: options?.reuseExistingUser ?? false,
        })),
      verifyIdToken: vi.fn(),
    };
    const config = makeConfig();
    const auth = {
      prepareInvitationIdentity: vi.fn(async (email: string) =>
        firebase.getOrCreateInvitedUserByEmail(email),
      ),
    };

    return {
      db,
      delivery,
      firebase,
      service: new InvitesService(
        db as never,
        firebase as never,
        config as never,
        delivery as never,
        auth as never,
      ),
      lockedFor,
      transaction,
      txUpdateSet,
      storedDigest,
      cycle,
      restoreUpdate,
    };
  }

  // Unlike makeResendEnv, each resend call gets its own locked transaction.
  // The transactions are chained FIFO exactly like the row lock serializes
  // them across API instances: a resend's locked read only starts once the
  // previous cycle committed or rolled back, so it never observes another
  // attempt's in-flight rotation.
  function makeSerializedResendEnv(options?: {
    commitError?: Error;
    deliveryOutcomes?: Array<'ok' | 'fail'>;
  }) {
    const storedDigest = { value: pendingInvite.token };
    const cycle: string[] = [];
    const lockedTokens: string[] = [];
    const pendingTokens: (string | null)[] = [];
    let deliveryCallCount = 0;
    let lastCycle: Promise<unknown> = Promise.resolve();

    function makeLockedTx(txIndex: number) {
      const lockedLimit = vi
        .fn()
        .mockImplementation(() =>
          Promise.resolve([{ ...pendingInvite, token: storedDigest.value }]),
        );
      const lockedFor = vi.fn().mockReturnValue({ limit: lockedLimit });
      const lockedWhere = vi.fn().mockReturnValue({ for: lockedFor });

      const updateReturning = vi.fn().mockResolvedValue([{ ...pendingInvite }]);
      const updateWhere = vi
        .fn()
        .mockReturnValue({ returning: updateReturning });
      const updateSet = vi.fn((values: { token: string }) => {
        pendingTokens[txIndex] = values.token;
        cycle.push(`rotate:${values.token}`);
        return { where: updateWhere };
      });

      return {
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockReturnValue({ where: lockedWhere }),
        }),
        update: vi.fn().mockReturnValue({ set: updateSet }),
      };
    }

    const transaction = vi.fn((callback: (tx: unknown) => Promise<unknown>) => {
      const txIndex = pendingTokens.length;
      pendingTokens.push(null);
      let run: Promise<unknown>;
      if (txIndex === 0) {
        run = Promise.resolve().then(() => {
          cycle.push(`begin#${txIndex}`);
          lockedTokens.push(storedDigest.value);
          return callback(makeLockedTx(txIndex));
        });
      } else {
        run = lastCycle.then(() => {
          cycle.push(`begin#${txIndex}`);
          lockedTokens.push(storedDigest.value);
          return callback(makeLockedTx(txIndex));
        });
      }
      const commitStep = run.then(
        (result) => {
          if (options?.commitError) {
            cycle.push(`rollback#${txIndex}`);
            throw options.commitError;
          }
          const rotated = pendingTokens[txIndex];
          if (rotated) storedDigest.value = rotated;
          cycle.push(`commit#${txIndex}`);
          return result;
        },
        (error) => {
          cycle.push(`rollback#${txIndex}`);
          throw error;
        },
      );
      lastCycle = commitStep.catch(() => undefined);
      return commitStep;
    });

    const workspaceLimit = vi
      .fn()
      .mockResolvedValue([{ name: 'Test Workspace' }]);
    const workspaceWhere = vi.fn().mockReturnValue({ limit: workspaceLimit });

    // A restore UPDATE outside the transaction would defeat the rollback
    // recovery; the mock fails the test if one is ever attempted.
    const restoreUpdate = vi.fn(() => {
      throw new Error('Resend recovery must not write outside the transaction');
    });

    const db = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({ where: workspaceWhere }),
      }),
      transaction,
      update: restoreUpdate,
    };

    const delivery = {
      deliver: vi.fn(() => {
        const outcome = options?.deliveryOutcomes?.[deliveryCallCount] ?? 'ok';
        deliveryCallCount++;
        return new Promise<void>((resolve, reject) => {
          if (outcome === 'fail') {
            cycle.push('deliver-fail');
            reject(new Error('SMTP failed'));
          } else {
            cycle.push('deliver-ok');
            resolve(undefined);
          }
        });
      }),
    };
    const firebase = {
      generatePasswordSetupLink: vi
        .fn()
        .mockResolvedValue('https://firebase.test/reset'),
      getOrCreateInvitedUserByEmail: vi
        .fn()
        .mockImplementation(async (email: string) => ({
          uid: 'firebase-invitee',
          email,
          isExistingUser: false,
        })),
      verifyIdToken: vi.fn(),
    };
    const config = makeConfig();
    const auth = {
      prepareInvitationIdentity: vi.fn(async (email: string) =>
        firebase.getOrCreateInvitedUserByEmail(email),
      ),
    };

    return {
      service: new InvitesService(
        db as never,
        firebase as never,
        config as never,
        delivery as never,
        auth as never,
      ),
      delivery,
      storedDigest,
      cycle,
      lockedTokens,
      restoreUpdate,
    };
  }

  it('delivers a fresh token and swaps the stored digest on success', async () => {
    const {
      service,
      delivery,
      firebase,
      lockedFor,
      transaction,
      txUpdateSet,
      storedDigest,
      cycle,
    } = makeResendEnv();

    const result = await service.resendInvite('workspace-1', 'invite-1');

    const freshToken = deliveredRawToken(delivery);
    expect(freshToken).not.toBe('invite-token');
    expect(firebase.getOrCreateInvitedUserByEmail).toHaveBeenCalledWith(
      'new.user@example.com',
    );
    expect(firebase.generatePasswordSetupLink).toHaveBeenCalledWith(
      'new.user@example.com',
      `http://localhost:5173/invites/accept?token=${freshToken}`,
    );
    expect(delivery.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'new.user@example.com',
        inviteUrl: `http://localhost:5173/invites/accept?token=${freshToken}`,
        passwordSetupUrl: 'https://firebase.test/reset',
        workspaceName: 'Test Workspace',
      }),
    );
    expect(transaction).toHaveBeenCalledOnce();
    expect(lockedFor).toHaveBeenCalledWith('update');
    const setValues =
      (txUpdateSet.mock.calls[0]?.[0] as { token: string } | undefined) ?? null;
    if (!setValues) throw new Error('Expected stored digest update');
    expect(setValues.token).toBe(sha256Hex(freshToken));
    expect(setValues.token).not.toBe(pendingInvite.token);
    expect(result).toMatchObject({
      id: 'invite-1',
      status: 'pending',
      email: 'new.user@example.com',
    });

    // The digest rotation and the email delivery both happen inside the open
    // transaction, in that order, and only then does the commit land.
    expect(cycle).toEqual([
      'begin',
      `rotate:${sha256Hex(freshToken)}`,
      'deliver-ok',
      'commit',
    ]);
    expect(storedDigest.value).toBe(sha256Hex(freshToken));
  });

  it('reuses an existing Firebase user before resend delivery', async () => {
    const { service, delivery, firebase } = makeResendEnv({
      reuseExistingUser: true,
    });

    await service.resendInvite('workspace-1', 'invite-1');

    expect(firebase.getOrCreateInvitedUserByEmail).toHaveBeenCalledWith(
      'new.user@example.com',
    );
    expect(delivery.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'new.user@example.com',
        inviteUrl: `http://localhost:5173/invites/accept?token=${deliveredRawToken(delivery)}`,
      }),
    );
  });

  it('returns not found when the invite is not pending', async () => {
    const { service, txUpdateSet } = makeResendEnv({
      inviteOverrides: { status: 'accepted' },
    });

    await expect(
      service.resendInvite('workspace-1', 'invite-1'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(txUpdateSet).not.toHaveBeenCalled();
  });

  it('returns gone for expired pending invites', async () => {
    const { service, delivery, txUpdateSet } = makeResendEnv({
      inviteOverrides: { expiresAt: new Date('2020-01-01T00:00:00Z') },
    });

    await expect(
      service.resendInvite('workspace-1', 'invite-1'),
    ).rejects.toBeInstanceOf(GoneException);

    expect(delivery.deliver).not.toHaveBeenCalled();
    expect(txUpdateSet).not.toHaveBeenCalled();
  });

  it('rolls the rotation back when resend delivery fails so the delivered link keeps working', async () => {
    const {
      service,
      firebase,
      delivery,
      transaction,
      restoreUpdate,
      storedDigest,
      cycle,
    } = makeResendEnv({ deliveryError: true });

    await expect(
      service.resendInvite('workspace-1', 'invite-1'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(firebase.getOrCreateInvitedUserByEmail).toHaveBeenCalledWith(
      'new.user@example.com',
    );
    expect(deliveredRawToken(delivery)).not.toBe('invite-token');
    expect(delivery.deliver).toHaveBeenCalled();

    // The rotation was rolled back together with the failed delivery, so the
    // stored digest still matches the previously delivered link and the
    // resend can be retried. No restore UPDATE may run outside the
    // transaction.
    expect(transaction).toHaveBeenCalledOnce();
    expect(restoreUpdate).not.toHaveBeenCalled();
    expect(cycle).toEqual([
      'begin',
      `rotate:${sha256Hex(deliveredRawToken(delivery))}`,
      'deliver-fail',
      'rollback',
    ]);
    expect(storedDigest.value).toBe(pendingInvite.token);
  });

  it('keeps the stored digest usable when the rotation commit fails after successful delivery', async () => {
    const { service, delivery, storedDigest, cycle } = makeResendEnv({
      commitError: new Error('connection reset during commit'),
    });

    await expect(
      service.resendInvite('workspace-1', 'invite-1'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    // The email went out, but the rotation never committed: the transaction
    // was rolled back, so the previously delivered link still resolves (the
    // freshly mailed one does not) and a retry rotates again.
    expect(deliveredRawToken(delivery)).not.toBe('invite-token');
    expect(cycle).toEqual([
      'begin',
      `rotate:${sha256Hex(deliveredRawToken(delivery))}`,
      'deliver-ok',
      'rollback',
    ]);
    expect(storedDigest.value).toBe(pendingInvite.token);
  });

  it('returns not found when the invite is accepted concurrently so no dead link is mailed', async () => {
    const { service, delivery, txUpdateSet } = makeResendEnv({
      inviteOverrides: { status: 'accepted' },
    });

    await expect(
      service.resendInvite('workspace-1', 'invite-1'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(delivery.deliver).not.toHaveBeenCalled();
    expect(txUpdateSet).not.toHaveBeenCalled();
  });

  it('returns not found when the invite is cancelled concurrently so no dead link is mailed', async () => {
    const { service, delivery, txUpdateSet } = makeResendEnv({
      inviteOverrides: { status: 'expired' },
    });

    await expect(
      service.resendInvite('workspace-1', 'invite-1'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(delivery.deliver).not.toHaveBeenCalled();
    expect(txUpdateSet).not.toHaveBeenCalled();
  });

  // Two resends race while the invite stays pending. The serialized row lock
  // makes the second cycle start only after the first committed, so the last
  // delivered-and-committed link wins by design: the older emailed link stops
  // resolving once the later commit lands, deterministically.
  it('keeps both concurrent resends successful so only the latest delivered link stays valid', async () => {
    const { service, delivery, storedDigest, cycle, lockedTokens } =
      makeSerializedResendEnv({ deliveryOutcomes: ['ok', 'ok'] });

    const outcomes = await Promise.allSettled([
      service.resendInvite('workspace-1', 'invite-1'),
      service.resendInvite('workspace-1', 'invite-1'),
    ]);

    for (const outcome of outcomes) {
      if (outcome.status === 'rejected') throw outcome.reason;
      expect(outcome.value).toMatchObject({
        id: 'invite-1',
        status: 'pending',
      });
    }
    expect(delivery.deliver).toHaveBeenCalledTimes(2);
    const deliveredTokens = deliveredRawTokens(delivery);
    expect(new Set(deliveredTokens).size).toBe(2);
    expect(deliveredTokens).not.toContain('invite-token');

    // Serialized cycles: the second lock was acquired after the first commit,
    // so its rotation applied on top of the first resend's digest, never on
    // top of the original.
    expect(cycle).toEqual([
      'begin#0',
      `rotate:${sha256Hex(deliveredTokens[0]!)}`,
      'deliver-ok',
      'commit#0',
      'begin#1',
      `rotate:${sha256Hex(deliveredTokens[1]!)}`,
      'deliver-ok',
      'commit#1',
    ]);
    expect(lockedTokens).toEqual([
      pendingInvite.token,
      sha256Hex(deliveredTokens[0]!),
    ]);

    // Chosen behavior, asserted explicitly: the latest successful resend
    // wins, so exactly the second delivered link still resolves.
    expect(storedDigest.value).toBe(sha256Hex(deliveredTokens[1]!));
    expect(storedDigest.value).not.toBe(sha256Hex(deliveredTokens[0]!));
  });

  // The review's exact ordering: A rotates, fails its delivery first and
  // skips restoration; B fails next. With the cycle serialized under the row
  // lock, B's locked read begins only after A rolled back, so B never
  // observes A's undelivered digest and could not restore it — the invite
  // keeps its original usable link instead.
  it('ends with the original usable link when overlapping resends fail in the A-then-B order', async () => {
    const { service, delivery, storedDigest, cycle, lockedTokens } =
      makeSerializedResendEnv({ deliveryOutcomes: ['fail', 'fail'] });
    const errorLogSpy = vi.spyOn(service['logger'], 'error');

    const outcomes = await Promise.allSettled([
      service.resendInvite('workspace-1', 'invite-1'),
      service.resendInvite('workspace-1', 'invite-1'),
    ]);

    for (const outcome of outcomes) {
      expect(outcome.status).toBe('rejected');
      if (outcome.status === 'rejected') {
        expect(outcome.reason).toBeInstanceOf(ServiceUnavailableException);
        expect(outcome.reason.message).toBe('Invite delivery failed');
      }
    }
    // The underlying SMTP error stays in the server-side log payload and is
    // never exposed to the client through the fixed message above.
    expect(errorLogSpy).toHaveBeenCalledTimes(2);
    expect(errorLogSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'invite.resend_transaction_failed',
        error: 'SMTP failed',
      }),
    );
    expect(delivery.deliver).toHaveBeenCalledTimes(2);
    const deliveredTokens = deliveredRawTokens(delivery);

    expect(cycle).toEqual([
      'begin#0',
      `rotate:${sha256Hex(deliveredTokens[0]!)}`,
      'deliver-fail',
      'rollback#0',
      'begin#1',
      `rotate:${sha256Hex(deliveredTokens[1]!)}`,
      'deliver-fail',
      'rollback#1',
    ]);
    // B's locked read saw the original digest, not A's undelivered rotation.
    expect(lockedTokens).toEqual([pendingInvite.token, pendingInvite.token]);
    expect(storedDigest.value).toBe(pendingInvite.token);
  });

  it('starts the surviving resend from the original link after a failed resend rolled back first', async () => {
    const { service, delivery, storedDigest, lockedTokens } =
      makeSerializedResendEnv({ deliveryOutcomes: ['fail', 'ok'] });

    const outcomes = await Promise.allSettled([
      service.resendInvite('workspace-1', 'invite-1'),
      service.resendInvite('workspace-1', 'invite-1'),
    ]);

    const [failed, delivered] = outcomes;
    if (failed.status !== 'rejected') {
      throw new Error('Expected the first resend to fail its delivery');
    }
    if (delivered.status !== 'fulfilled') {
      throw new Error('Expected the second resend to deliver');
    }
    expect(failed.reason).toBeInstanceOf(ServiceUnavailableException);
    expect(delivered.value).toMatchObject({
      id: 'invite-1',
      status: 'pending',
    });

    const deliveredTokens = deliveredRawTokens(delivery);
    // The first resend's undelivered digest never persisted: the surviving
    // resend rotated from the original digest and its link resolves.
    expect(lockedTokens).toEqual([pendingInvite.token, pendingInvite.token]);
    expect(storedDigest.value).toBe(sha256Hex(deliveredTokens[1]!));
    expect(storedDigest.value).not.toBe(sha256Hex(deliveredTokens[0]!));
  });

  // The missing fourth ordering: A delivers and fully commits before B rotates
  // at all; B then fails its delivery. B's rollback must leave A's committed
  // digest stored, so A's link — the last delivered-and-committed one — stays
  // alive while the freshly mailed B link resolves to nothing.
  it('keeps the first resend committed digest when the second delivery fails after it commits', async () => {
    const { service, delivery, storedDigest, cycle, lockedTokens } =
      makeSerializedResendEnv({ deliveryOutcomes: ['ok', 'fail'] });

    const outcomes = await Promise.allSettled([
      service.resendInvite('workspace-1', 'invite-1'),
      service.resendInvite('workspace-1', 'invite-1'),
    ]);

    const [delivered, failed] = outcomes;
    if (delivered.status !== 'fulfilled') {
      throw new Error('Expected the first resend to deliver and commit');
    }
    if (failed.status !== 'rejected') {
      throw new Error('Expected the second resend to fail its delivery');
    }
    expect(delivered.value).toMatchObject({
      id: 'invite-1',
      status: 'pending',
    });
    expect(failed.reason).toBeInstanceOf(ServiceUnavailableException);
    expect(failed.reason.message).toBe('Invite delivery failed');

    expect(delivery.deliver).toHaveBeenCalledTimes(2);
    const deliveredTokens = deliveredRawTokens(delivery);
    expect(new Set(deliveredTokens).size).toBe(2);

    expect(cycle).toEqual([
      'begin#0',
      `rotate:${sha256Hex(deliveredTokens[0]!)}`,
      'deliver-ok',
      'commit#0',
      'begin#1',
      `rotate:${sha256Hex(deliveredTokens[1]!)}`,
      'deliver-fail',
      'rollback#1',
    ]);
    // B's locked read started only after A committed, so it saw A's digest.
    expect(lockedTokens).toEqual([
      pendingInvite.token,
      sha256Hex(deliveredTokens[0]!),
    ]);
    expect(storedDigest.value).toBe(sha256Hex(deliveredTokens[0]!));
    expect(storedDigest.value).not.toBe(sha256Hex(deliveredTokens[1]!));
  });
});

// The serialized-resend unit harness above bakes the locking premise into a
// FIFO mock, so it cannot prove the row-lock serialization itself. This block
// drives two concurrent resends through a real PostgreSQL pool and is
// skip-guarded like RegistrationEmailWorkerService's recovery-database tests:
// it runs only when DATABASE_URL points at an isolated gitiempo_e2e*
// database, because it creates and drops a throwaway database.
const describeWithResendRaceDatabase = resendRaceDatabaseUrl()
  ? describe
  : describe.skip;

describeWithResendRaceDatabase(
  'InvitesService resendInvite FOR UPDATE serialization against a real database',
  () => {
    // The test runs against a throwaway database on the same server as the
    // provided DATABASE_URL: it is migrated from scratch, so neither the dev
    // database nor the shared e2e database is touched, then dropped.
    const raceDatabaseName = `gitiempo_e2e_invite_resend_race_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    let adminPool: Pool;
    let pool: Pool;
    let db: DrizzleDB;
    let workspaceId: string;
    let inviteId: string;

    beforeAll(async () => {
      const databaseUrl = resendRaceDatabaseUrl()!;
      const adminUrl = new URL(databaseUrl);
      adminUrl.pathname = '/postgres';
      adminPool = new Pool({
        connectionString: adminUrl.toString(),
        connectionTimeoutMillis: 5_000,
      });
      await adminPool.query(`CREATE DATABASE "${raceDatabaseName}"`);

      const raceUrl = new URL(databaseUrl);
      raceUrl.pathname = `/${raceDatabaseName}`;
      pool = new Pool({
        connectionString: raceUrl.toString(),
        connectionTimeoutMillis: 5_000,
      });
      db = drizzle(pool, { schema: dbSchema });
      await migrate(db, { migrationsFolder: DRIZZLE_MIGRATIONS_FOLDER });

      const [admin] = await db
        .insert(users)
        .values({
          firebaseUid: `resend-race-${randomUUID()}`,
          email: `resend-race-admin-${randomUUID()}@example.com`,
        })
        .returning();
      const [workspace] = await db
        .insert(workspaces)
        .values({ name: 'Resend race workspace' })
        .returning();
      const [invite] = await db
        .insert(invitesTable)
        .values({
          workspaceId: workspace!.id,
          email: `resend-race-invitee-${randomUUID()}@example.com`,
          token: sha256Hex('resend-race-original-token'),
          invitedBy: admin!.id,
          role: 'member',
          status: 'pending',
          expiresAt: new Date('2099-01-01T00:00:00Z'),
        })
        .returning();
      workspaceId = workspace!.id;
      inviteId = invite!.id;
    }, 120_000);

    afterAll(async () => {
      await pool.end();
      await adminPool.query(`DROP DATABASE "${raceDatabaseName}" WITH (FORCE)`);
      await adminPool.end();
    });

    it('serializes two concurrent resends through the invite row lock so only the latest delivered link stays valid', async () => {
      const deliveredRawTokens: string[] = [];
      let notifyFirstDeliveryStarted!: () => void;
      const firstDeliveryStarted = new Promise<void>((resolve) => {
        notifyFirstDeliveryStarted = resolve;
      });
      let releaseStalledDelivery!: () => void;
      const stalledDeliveryReleased = new Promise<void>((resolve) => {
        releaseStalledDelivery = resolve;
      });

      const delivery = {
        deliver: vi.fn(async (input: { inviteUrl: string }) => {
          const token = new URL(input.inviteUrl).searchParams.get('token');
          if (!token) {
            throw new Error('Expected raw token in delivered invite URL');
          }
          deliveredRawTokens.push(token);
          if (deliveredRawTokens.length === 1) {
            notifyFirstDeliveryStarted();
            await stalledDeliveryReleased;
          }
        }),
      };
      const firebase = {
        generatePasswordSetupLink: vi
          .fn()
          .mockResolvedValue('https://firebase.test/reset'),
      };
      const config = {
        get: (key: string) =>
          key === 'USER_SPA_URL' ? 'http://localhost:5173' : undefined,
      };
      const auth = {
        prepareInvitationIdentity: vi.fn().mockResolvedValue(undefined),
      };
      const service = new InvitesService(
        db as never,
        firebase as never,
        config as never,
        delivery as never,
        auth as never,
      );

      const pendingOutcomes = Promise.allSettled([
        service.resendInvite(workspaceId, inviteId),
        service.resendInvite(workspaceId, inviteId),
      ]);

      await firstDeliveryStarted;
      // The first resend still holds the invite row FOR UPDATE lock through
      // its stalled delivery. Without that serialization the second resend
      // would rotate and deliver within milliseconds of being issued; give it
      // a settle window and expect no second delivery, no matter how slow
      // this event loop is.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(deliveredRawTokens).toHaveLength(1);

      releaseStalledDelivery();
      const outcomes = await pendingOutcomes;

      // Both requests settle in well-formed shapes (200 responses here; a
      // failing delivery would surface as the fixed-message 503).
      for (const outcome of outcomes) {
        if (outcome.status === 'rejected') throw outcome.reason;
        expect(outcome.value).toMatchObject({
          id: inviteId,
          status: 'pending',
        });
      }

      expect(deliveredRawTokens).toHaveLength(2);
      expect(new Set(deliveredRawTokens).size).toBe(2);
      expect(deliveredRawTokens).not.toContain('resend-race-original-token');

      // The second resend rotated only after the first committed, so the last
      // delivered link is exactly the one that still resolves.
      const [stored] = await db
        .select({ token: invitesTable.token })
        .from(invitesTable)
        .where(eq(invitesTable.id, inviteId));
      expect(stored?.token).toBe(sha256Hex(deliveredRawTokens[1]!));
      expect(stored?.token).not.toBe(sha256Hex(deliveredRawTokens[0]!));
      expect(stored?.token).not.toBe(sha256Hex('resend-race-original-token'));
    });
  },
);
