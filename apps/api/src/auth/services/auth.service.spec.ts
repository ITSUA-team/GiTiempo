import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompleteRegistrationRequest } from '@gitiempo/shared';
import {
  AuthService,
  REGISTRATION_CONFLICT_OBSERVATION_LOCK_TIMEOUT_MS,
} from './auth.service';
import { TokenService } from './token.service';
import { FirebaseAdminAuthError } from './firebase-admin.interface';
import { IdentityReservationCoordinator } from './identity-reservation-coordinator';
import { RegistrationIdentityTakenError } from './registration-error-factories';
import {
  pendingEmailVerifications as pendingVerificationsTable,
  firebaseIdentityReservations as reservationsTable,
  firebaseSubjectBindings as bindingsTable,
  users as usersTable,
  workspaceMembers,
  workspaceSettings,
  workspaces,
} from '../../db/schema';

const envMap: Record<string, string> = {
  JWT_ACCESS_SECRET: 'x'.repeat(40),
  JWT_REFRESH_SECRET: 'y'.repeat(40),
  JWT_ACCESS_TTL: '15m',
  JWT_REFRESH_TTL: '7d',
  JWT_ISSUER: 'gitiempo-api',
  JWT_AUDIENCE: 'gitiempo-clients',
  AUTH_AGED_RESERVATION_THRESHOLD: '24h',
};

const fakeConfig = {
  get: (key: string) => envMap[key],
} as unknown as ConfigService;

const seedUserRow = {
  id: '11111111-1111-1111-1111-111111111111',
  firebaseUid: 'admin-uid',
  email: 'admin@example.com',
  displayName: 'Admin',
  avatarUrl: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

const seedMembership = {
  id: '22222222-2222-2222-2222-222222222222',
  userId: seedUserRow.id,
  workspaceId: '33333333-3333-3333-3333-333333333333',
  role: 'admin' as const,
};

const pgDialect = new PgDialect();

const completeInput: CompleteRegistrationRequest = {
  token: 'verification-token',
  fullName: 'Owner Person',
  workspaceName: 'Acme Studio',
  password: 'password123',
  ownerAcknowledgement: true,
};

const basePendingRow = {
  id: 'pending-1',
  normalizedEmail: 'owner@example.com',
  expiresAt: new Date('2026-12-18T00:00:00.000Z'),
};

function createActiveRefreshTokenRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'refresh-row',
    userId: seedUserRow.id,
    workspaceMemberId: seedMembership.id,
    workspaceId: seedMembership.workspaceId,
    familyId: 'refresh-family',
    tokenHash: 'refresh-token-hash',
    replacedBy: null,
    revokedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    ...overrides,
  };
}

function createSelectMock(queue: unknown[][]) {
  const consume = () => queue.shift() ?? [];
  const settle = () => ({
    limit: vi.fn().mockImplementation(async () => consume()),
    then: (
      resolve: (rows: unknown[]) => unknown,
      reject?: (reason: unknown) => unknown,
    ) => Promise.resolve(consume()).then(resolve, reject),
  });
  const result = () => ({
    where: vi.fn(() => ({
      for: vi.fn(() => settle()),
      orderBy: vi.fn(() => settle()),
      ...settle(),
    })),
  });
  return vi.fn(() => ({
    from: vi.fn(() => ({
      ...result(),
      innerJoin: vi.fn(() => result()),
    })),
  }));
}

interface RecordedInsert {
  table: unknown;
  values: unknown;
}

function createTransactionInsertMock(
  returningQueue: unknown[] = [],
  recordedInserts: RecordedInsert[] = [],
) {
  return vi.fn((table: unknown) => ({
    values: vi.fn((values: unknown) => {
      recordedInserts.push({ table, values });
      return {
        returning: vi.fn().mockImplementation(async () => {
          const result = returningQueue.shift() ?? [];
          if (!Array.isArray(result)) throw result;
          return result;
        }),
        onConflictDoNothing: vi.fn(async () => undefined),
      };
    }),
  }));
}

interface RecordedUpdate {
  table: unknown;
  values: unknown;
}

function createTransactionUpdateMock(
  recordedUpdates: RecordedUpdate[] = [],
  returningQueue: unknown[][] = [],
) {
  return vi.fn((table: unknown) => ({
    set: vi.fn((values: unknown) => {
      recordedUpdates.push({ table, values });
      return {
        where: vi.fn(() => ({
          returning: vi
            .fn()
            .mockImplementation(async () => returningQueue.shift() ?? []),
        })),
      };
    }),
  }));
}

describe('AuthService', () => {
  let service: AuthService;
  let tokens: TokenService;
  let db: {
    select: ReturnType<typeof createSelectMock>;
    transaction: ReturnType<typeof vi.fn>;
  };
  let firebase: {
    verifyIdToken: ReturnType<typeof vi.fn>;
    assertActiveUserByUid: ReturnType<typeof vi.fn>;
    createEmailPasswordUser: ReturnType<typeof vi.fn>;
    createUnclaimedUser: ReturnType<typeof vi.fn>;
    getUserByUid: ReturnType<typeof vi.fn>;
    deleteUser: ReturnType<typeof vi.fn>;
    confirmUidAbsent: ReturnType<typeof vi.fn>;
  };
  let repo: {
    create: ReturnType<typeof vi.fn>;
    findById: ReturnType<typeof vi.fn>;
    findByHashIncludingRevoked: ReturnType<typeof vi.fn>;
    rotateIfActive: ReturnType<typeof vi.fn>;
    deleteFamily: ReturnType<typeof vi.fn>;
    deleteById: ReturnType<typeof vi.fn>;
  };
  let users: {
    findRowByFirebaseUid: ReturnType<typeof vi.fn>;
    updateFromFirebase: ReturnType<typeof vi.fn>;
    findRowById: ReturnType<typeof vi.fn>;
  };
  let members: {
    requireActiveMembershipById: ReturnType<typeof vi.fn>;
    requireActiveMembershipForUser: ReturnType<typeof vi.fn>;
    requireActiveMembership: ReturnType<typeof vi.fn>;
    resolveActiveMembership: ReturnType<typeof vi.fn>;
    resolveActiveMembershipForUser: ReturnType<typeof vi.fn>;
  };
  let githubAccounts: {
    invalidatePendingAuthorizations: ReturnType<typeof vi.fn>;
  };
  let googleIdTokens: { verify: ReturnType<typeof vi.fn> };
  let registrationEmailQueue: {
    enqueue: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    tokens = new TokenService(fakeConfig as never);
    let transactionCount = 0;
    db = {
      select: createSelectMock([]),
      transaction: vi.fn(async (callback) => {
        const isReservationTransaction = transactionCount++ === 0;
        return callback({
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock(
            isReservationTransaction
              ? [[], []]
              : [
                  [
                    {
                      id: 'reservation-1',
                      firebaseUid: 'firebase-register-1',
                      normalizedEmail: 'owner@example.com',
                      purpose: 'registration',
                      state: 'reserved',
                    },
                  ],
                  [],
                ],
          ),
          insert: vi.fn(() => ({
            values: vi.fn(() => ({
              returning: vi.fn().mockResolvedValue([
                {
                  id: 'reservation-1',
                  firebaseUid: 'firebase-register-1',
                  normalizedEmail: 'owner@example.com',
                  state: 'reserved',
                },
              ]),
            })),
          })),
          update: vi.fn(() => ({
            set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
          })),
          delete: vi.fn(() => ({
            where: vi.fn().mockResolvedValue(undefined),
          })),
        });
      }),
    };
    firebase = {
      verifyIdToken: vi.fn(),
      assertActiveUserByUid: vi.fn().mockResolvedValue(undefined),
      createEmailPasswordUser: vi.fn(),
      createUnclaimedUser: vi.fn().mockResolvedValue(undefined),
      getUserByUid: vi.fn(),
      deleteUser: vi.fn().mockResolvedValue(undefined),
      confirmUidAbsent: vi
        .fn()
        .mockResolvedValue({ absent: true, evidence: 'auth/user-not-found' }),
    };
    repo = {
      create: vi.fn(async (input) => ({
        id: 'rt-' + Math.random().toString(16).slice(2, 10),
        userId: input.userId,
        workspaceMemberId: input.workspaceMemberId,
        workspaceId: input.workspaceId,
        familyId: input.familyId,
        tokenHash: input.tokenHash,
        replacedBy: null,
        revokedAt: null,
        expiresAt: input.expiresAt,
        createdAt: new Date(),
      })),
      findById: vi.fn(),
      findByHashIncludingRevoked: vi.fn(),
      rotateIfActive: vi.fn(
        async (_oldId: string, input: Record<string, unknown>) => ({
          newRow: {
            id: 'rt-' + Math.random().toString(16).slice(2, 10),
            userId: input.userId,
            workspaceMemberId: input.workspaceMemberId,
            workspaceId: input.workspaceId,
            familyId: input.familyId,
            tokenHash: input.tokenHash,
            replacedBy: null,
            revokedAt: null,
            expiresAt: input.expiresAt,
            createdAt: new Date(),
          },
        }),
      ),
      deleteFamily: vi.fn().mockResolvedValue(undefined),
      deleteById: vi.fn().mockResolvedValue(undefined),
    };
    users = {
      findRowByFirebaseUid: vi.fn().mockResolvedValue(seedUserRow),
      updateFromFirebase: vi.fn().mockResolvedValue(seedUserRow),
      findRowById: vi.fn().mockResolvedValue(seedUserRow),
    };
    members = {
      requireActiveMembershipById: vi.fn().mockResolvedValue(seedMembership),
      requireActiveMembershipForUser: vi.fn().mockResolvedValue(seedMembership),
      requireActiveMembership: vi.fn().mockResolvedValue(seedMembership),
      resolveActiveMembership: vi.fn().mockResolvedValue(seedMembership),
      resolveActiveMembershipForUser: vi.fn().mockResolvedValue(seedMembership),
    };
    githubAccounts = {
      invalidatePendingAuthorizations: vi.fn().mockResolvedValue(undefined),
    };
    googleIdTokens = { verify: vi.fn() };
    registrationEmailQueue = { enqueue: vi.fn().mockResolvedValue(undefined) };

    service = new AuthService(
      fakeConfig as never,
      db as never,
      firebase as never,
      tokens,
      repo as never,
      users as never,
      members as never,
      githubAccounts as never,
      googleIdTokens as never,
      registrationEmailQueue as never,
    );
  });

  describe('login', () => {
    it('rejects a Google proof whose subject is absent from the signed Firebase identities before DB work', async () => {
      firebase.verifyIdToken.mockResolvedValueOnce({
        uid: 'google-uid',
        signInProvider: 'google.com',
        email_verified: false,
        googleSubjects: ['different-subject'],
      });
      googleIdTokens.verify.mockResolvedValueOnce({
        email: 'owner@example.com',
        subject: 'google-subject',
      });

      await expect(
        service.login('test:google-uid:owner@example.com', 'proof'),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(firebase.assertActiveUserByUid).not.toHaveBeenCalled();
      expect(db.transaction).not.toHaveBeenCalled();
    });

    it('rejects an ambiguous signed Google subject list before DB work', async () => {
      firebase.verifyIdToken.mockResolvedValueOnce({
        uid: 'google-uid',
        signInProvider: 'google.com',
        email_verified: false,
        googleSubjects: ['google-subject', 'another-subject'],
      });
      googleIdTokens.verify.mockResolvedValueOnce({
        email: 'owner@example.com',
        subject: 'google-subject',
      });

      await expect(
        service.login('test:google-uid:owner@example.com', 'proof'),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(firebase.assertActiveUserByUid).not.toHaveBeenCalled();
      expect(db.transaction).not.toHaveBeenCalled();
    });

    it('passes paired Google proof to pending-registration recovery before social provisioning', async () => {
      const recovered = {
        accessToken: 'access',
        refreshToken: 'refresh',
        accessTokenExpiresIn: 60,
      };
      firebase.verifyIdToken.mockResolvedValueOnce({
        uid: 'registration-uid',
        signInProvider: 'google.com',
        email_verified: false,
        googleSubjects: ['google-subject'],
      });
      googleIdTokens.verify.mockResolvedValueOnce({
        email: 'owner@example.com',
        subject: 'google-subject',
      });
      const recovery = vi
        .spyOn(
          service as unknown as {
            recoverPendingRegistration(
              decoded: Record<string, unknown>,
              googleSubject?: string,
            ): Promise<typeof recovered | null>;
          },
          'recoverPendingRegistration',
        )
        .mockResolvedValueOnce(recovered);

      await expect(
        service.login('firebase-token', 'google-proof'),
      ).resolves.toBe(recovered);

      expect(recovery).toHaveBeenCalledWith(
        expect.objectContaining({
          uid: 'registration-uid',
          email: 'owner@example.com',
          email_verified: true,
        }),
        'google-subject',
      );
    });

    it('verifies Firebase, resolves membership, and issues a token pair', async () => {
      firebase.verifyIdToken.mockResolvedValueOnce({
        uid: 'admin-uid',
        email: 'admin@example.com',
      });

      const pair = await service.login('test:admin-uid:admin@example.com');

      expect(users.findRowByFirebaseUid).toHaveBeenCalledWith('admin-uid');
      expect(members.requireActiveMembershipForUser).toHaveBeenCalledWith(
        seedUserRow.id,
      );
      expect(users.updateFromFirebase).toHaveBeenCalledWith(seedUserRow.id, {
        firebaseUid: 'admin-uid',
        email: 'admin@example.com',
        displayName: null,
        avatarUrl: null,
      });
      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: seedMembership.workspaceId,
        }),
        undefined,
      );
      expect(repo.create).toHaveBeenCalledOnce();
      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: seedUserRow.id,
          workspaceMemberId: seedMembership.id,
          workspaceId: seedMembership.workspaceId,
        }),
        undefined,
      );
      expect(pair.accessToken).toMatch(/^eyJ/);
      expect(pair.refreshToken.length).toBeGreaterThan(20);
      expect(pair.accessTokenExpiresIn).toBe(15 * 60);

      const payload = tokens.verifyAccess(pair.accessToken);
      expect(payload.sub).toBe(seedUserRow.id);
      expect(payload.firebaseUid).toBe('admin-uid');
      expect(payload.workspaceId).toBe(seedMembership.workspaceId);
      expect(payload.role).toBe(seedMembership.role);
    });

    it('rejects Firebase users without local membership', async () => {
      firebase.verifyIdToken.mockResolvedValueOnce({
        uid: 'outside',
        email: 'outside@example.com',
      });
      users.findRowByFirebaseUid.mockResolvedValueOnce(null);

      await expect(
        service.login('test:outside:outside@example.com'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('rejects invalid Firebase tokens with 401', async () => {
      firebase.verifyIdToken.mockRejectedValueOnce(
        new UnauthorizedException('Unauthorized'),
      );

      await expect(service.login('not-a-test-token')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(users.findRowByFirebaseUid).not.toHaveBeenCalled();
      expect(repo.create).not.toHaveBeenCalled();
    });
  });

  describe('resolveActiveMemberIdsByEmails', () => {
    it('resolves every address, not only the first one that matches', async () => {
      db.select = createSelectMock([
        [{ id: seedUserRow.id }, { id: 'user-2' }],
      ]);

      await expect(
        service.resolveActiveMemberIdsByEmails([
          'personal@example.com',
          'admin@example.com',
        ]),
      ).resolves.toEqual([seedUserRow.id, 'user-2']);
    });

    it('drops a matched user that has no active membership', async () => {
      db.select = createSelectMock([
        [{ id: seedUserRow.id }, { id: 'user-2' }],
      ]);
      members.resolveActiveMembershipForUser
        .mockResolvedValueOnce(seedMembership)
        .mockResolvedValueOnce(null);

      await expect(
        service.resolveActiveMemberIdsByEmails([
          'admin@example.com',
          'former@example.com',
        ]),
      ).resolves.toEqual([seedUserRow.id]);
    });

    it('normalises and de-duplicates before querying', async () => {
      const select = createSelectMock([[{ id: seedUserRow.id }]]);
      db.select = select;

      await service.resolveActiveMemberIdsByEmails([
        ' Admin@Example.com ',
        'admin@example.com',
      ]);

      expect(select).toHaveBeenCalledTimes(1);
    });

    it('returns nothing without querying when no addresses are supplied', async () => {
      const select = createSelectMock([]);
      db.select = select;

      await expect(service.resolveActiveMemberIdsByEmails([])).resolves.toEqual(
        [],
      );
      expect(select).not.toHaveBeenCalled();
    });
  });

  /** Three transactions: reservation, confirmation, and the session commit. */
  function setupNewUserSocialProvision() {
    const socialReservationRow = {
      id: 'reservation-social-1',
      firebaseUid: 'uid-social-1',
      normalizedEmail: 'octo@example.com',
      purpose: 'github-signin',
      state: 'reserved',
    };
    const userRow = {
      id: 'user-social-1',
      firebaseUid: 'uid-social-1',
      email: 'octo@example.com',
      displayName: 'octocat',
      avatarUrl: 'https://avatars/123.png',
    };
    const workspaceRow = { id: 'workspace-social-1', name: 'Workspace' };
    const membershipRow = {
      id: 'membership-social-1',
      userId: 'user-social-1',
      workspaceId: 'workspace-social-1',
      role: 'admin',
    };
    const recordedInserts: RecordedInsert[] = [];
    const reserveTx = {
      execute: vi.fn().mockResolvedValue(undefined),
      select: createSelectMock([[]]),
      insert: createTransactionInsertMock(
        [[socialReservationRow]],
        recordedInserts,
      ),
    };
    const confirmTx = {
      execute: vi.fn().mockResolvedValue(undefined),
      update: vi.fn(() => ({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      })),
    };
    const tx = {
      execute: vi.fn().mockResolvedValue(undefined),
      select: createSelectMock([[], [], [], []]),
      insert: createTransactionInsertMock(
        [[userRow], [workspaceRow], [membershipRow]],
        recordedInserts,
      ),
      update: vi.fn(() => ({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      })),
      delete: vi.fn(() => ({
        where: vi.fn().mockResolvedValue(undefined),
      })),
    };
    const transactions = [reserveTx, confirmTx, tx];
    db.select = createSelectMock([[], [], []]);
    db.transaction.mockImplementation(async (callback) =>
      callback(transactions.shift()!),
    );
    members.resolveActiveMembershipForUser.mockResolvedValueOnce(null);
    return { tx, recordedInserts, userRow, workspaceRow, membershipRow };
  }

  /** Step-2 happy path: claimable pending row, committed reservation, and a claim transaction. */
  function setupCompleteRegistrationHappyPath() {
    const reservationRow = {
      id: 'reservation-1',
      firebaseUid: 'firebase-register-1',
      normalizedEmail: 'owner@example.com',
      purpose: 'registration',
      state: 'reserved',
    };
    db.select = createSelectMock([[{ ...basePendingRow }]]);
    const recordedInserts: RecordedInsert[] = [];
    const recordedUpdates: RecordedUpdate[] = [];
    const tx = {
      execute: vi.fn().mockResolvedValue(undefined),
      select: createSelectMock([[], [], [reservationRow], []]),
      insert: createTransactionInsertMock(
        [
          [reservationRow],
          [
            {
              id: 'user-register-1',
              firebaseUid: 'firebase-register-1',
              email: 'owner@example.com',
            },
          ],
          [
            {
              id: 'workspace-register-1',
              name: 'Acme Studio',
            },
          ],
          [
            {
              id: 'membership-register-1',
              role: 'admin',
              userId: 'user-register-1',
              workspaceId: 'workspace-register-1',
            },
          ],
        ],
        recordedInserts,
      ),
      update: createTransactionUpdateMock(recordedUpdates, [
        [{ email: basePendingRow.normalizedEmail }],
      ]),
      delete: vi.fn(() => ({
        where: vi.fn().mockResolvedValue(undefined),
      })),
    };
    db.transaction.mockImplementation(async (callback) => callback(tx));
    firebase.createEmailPasswordUser.mockResolvedValueOnce({
      uid: 'firebase-register-1',
      email: 'owner@example.com',
      displayName: 'Owner Person',
    });
    return { tx, recordedInserts, recordedUpdates, reservationRow };
  }

  /** Serves each db.transaction call from a per-call transaction object. */
  function queueTransactions(
    transactions: Array<Record<string, unknown>>,
  ): void {
    const queue = [...transactions];
    db.transaction.mockImplementation(async (callback) => {
      const tx = queue.shift();
      if (!tx) throw new Error('Unexpected extra db.transaction call');
      return callback(tx as never);
    });
  }

  /**
   * Serves each db.transaction call by either passing its transaction handle
   * to the callback or throwing the given error, mirroring a reservation
   * attempt that fails and any follow-up conflict re-check observations.
   */
  function queueTransactionOutcomes(
    outcomes: Array<Record<string, unknown> | Error>,
  ): void {
    const queue = [...outcomes];
    db.transaction.mockImplementation(async (callback) => {
      const outcome = queue.shift();
      if (!outcome) throw new Error('Unexpected extra db.transaction call');
      if (outcome instanceof Error) throw outcome;
      return callback(outcome as never);
    });
  }

  /**
   * A conflict re-check transaction reading the verification token row (its
   * results, or null for no row at all), then any in-flight identity hold.
   * Records the submitted conditions, lock clauses, and raw executed
   * statements (the lock_timeout prelude) for SQL assertions.
   */
  function recheckTransaction(
    tokenRow: Record<string, unknown> | null,
    holdRows: Record<string, unknown>[] = [],
  ) {
    const wheres: unknown[] = [];
    const locks: unknown[][] = [];
    const executed: unknown[] = [];
    const results: unknown[] =
      tokenRow === null ? [holdRows] : [[tokenRow], holdRows];
    const select = vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn((condition: unknown) => {
          wheres.push(condition);
          return {
            for: vi.fn((...lockArgs: unknown[]) => {
              locks.push(lockArgs);
              return {
                then: (resolve: (rows: unknown[]) => unknown) =>
                  Promise.resolve((results.shift() ?? []) as unknown[]).then(
                    resolve,
                  ),
              };
            }),
            limit: vi.fn().mockImplementation(async () => results.shift()),
          };
        }),
      })),
    }));
    const execute = vi.fn(async (command: unknown) => {
      executed.push(command);
    });
    const tx = { select, execute };
    return { tx, wheres, locks, executed, execute, select };
  }

  const claimableRecheckRow = () => ({
    consumedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
  });

  const consumedRecheckRow = () => ({
    consumedAt: new Date(Date.now() - 1_000),
    expiresAt: new Date(Date.now() + 60_000),
  });

  const freshHoldRow = () => ({
    id: 'hold-1',
    createdAt: new Date(),
  });

  describe('provisionSocialSession', () => {
    /** Single session transaction against an existing email-matched user. */
    function setupExistingUserSocialProvision(
      avatarSource: 'provider' | 'user',
    ) {
      const existingRow = {
        id: 'user-existing-1',
        firebaseUid: 'uid-existing-1',
        email: 'known@example.com',
        displayName: 'Old Name',
        avatarUrl: 'https://old/avatar.png',
        avatarSource,
      };
      const membershipRow = {
        id: 'membership-existing-1',
        workspaceId: 'workspace-existing-1',
        role: 'admin',
      };
      const recordedInserts: RecordedInsert[] = [];
      const recordedUpdates: RecordedUpdate[] = [];
      users.findRowById.mockResolvedValue(existingRow);
      const tx = {
        execute: vi.fn().mockResolvedValue(undefined),
        select: createSelectMock([
          [existingRow],
          [existingRow],
          [],
          [existingRow],
          [membershipRow],
        ]),
        insert: createTransactionInsertMock([], recordedInserts),
        update: createTransactionUpdateMock(recordedUpdates, [[existingRow]]),
      };
      db.select = createSelectMock([[existingRow]]);
      db.transaction.mockImplementation(async (callback) => callback(tx));
      firebase.getUserByUid.mockResolvedValue({
        disabled: false,
        emailVerified: true,
        email: 'known@example.com',
      });
      return { recordedInserts, recordedUpdates };
    }

    it('normalizes GitHub name/picture aliases into a new user profile', async () => {
      const { tx, recordedInserts } = setupNewUserSocialProvision();

      const pair = await service.provisionSocialSession({
        provider: 'github',
        email: 'octo@example.com',
        name: 'octocat',
        picture: 'https://avatars/123.png',
      });

      expect(firebase.createUnclaimedUser).toHaveBeenCalledWith({
        uid: 'uid-social-1',
        email: 'octo@example.com',
      });
      expect(firebase.assertActiveUserByUid).toHaveBeenCalledWith(
        'uid-social-1',
        'octo@example.com',
        undefined,
      );
      expect(recordedInserts.map(({ table }) => table)).toEqual([
        reservationsTable,
        usersTable,
        bindingsTable,
        workspaces,
        workspaceSettings,
        workspaceMembers,
      ]);
      expect(recordedInserts[1]?.values).toMatchObject({
        email: 'octo@example.com',
        firebaseUid: 'uid-social-1',
        displayName: 'octocat',
        avatarUrl: 'https://avatars/123.png',
      });
      expect(recordedInserts[2]?.values).toMatchObject({
        firebaseUid: 'uid-social-1',
        userId: 'user-social-1',
        providerId: 'github',
        verifiedEmail: 'octo@example.com',
      });
      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-social-1',
          workspaceMemberId: 'membership-social-1',
          workspaceId: 'workspace-social-1',
          familyId: expect.any(String),
          tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
          expiresAt: expect.any(Date),
        }),
        tx,
      );
      expect(pair.refreshToken.length).toBeGreaterThan(20);

      const payload = tokens.verifyAccess(pair.accessToken);
      expect(payload.sub).toBe('user-social-1');
      expect(payload.firebaseUid).toBe('uid-social-1');
      expect(payload.workspaceId).toBe('workspace-social-1');
      expect(payload.role).toBe('admin');
    });

    it('passes canonical Google profile fields through without a reservation', async () => {
      const recordedInserts: RecordedInsert[] = [];
      const tx = {
        execute: vi.fn().mockResolvedValue(undefined),
        select: createSelectMock([[], [], [], []]),
        insert: createTransactionInsertMock(
          [
            [
              {
                id: 'user-google-1',
                firebaseUid: 'google-uid-1',
                email: 'gperson@example.com',
                displayName: 'G Person',
                avatarUrl: 'https://google/a.png',
              },
            ],
            [{ id: 'workspace-google-1', name: 'Workspace' }],
            [
              {
                id: 'membership-google-1',
                workspaceId: 'workspace-google-1',
                role: 'admin',
              },
            ],
          ],
          recordedInserts,
        ),
        update: vi.fn(() => ({
          set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
        })),
      };
      db.select = createSelectMock([[], []]);
      db.transaction.mockImplementation(async (callback) => callback(tx));

      await service.provisionSocialSession({
        provider: 'google',
        email: 'gperson@example.com',
        displayName: 'G Person',
        avatarUrl: 'https://google/a.png',
        firebaseUid: 'google-uid-1',
        googleSubject: 'google-subject-1',
      });

      expect(firebase.assertActiveUserByUid).toHaveBeenCalledWith(
        'google-uid-1',
        'gperson@example.com',
        'google-subject-1',
      );
      expect(firebase.createUnclaimedUser).not.toHaveBeenCalled();
      expect(recordedInserts[0]?.table).toBe(usersTable);
      expect(recordedInserts[0]?.values).toMatchObject({
        email: 'gperson@example.com',
        firebaseUid: 'google-uid-1',
        displayName: 'G Person',
        avatarUrl: 'https://google/a.png',
      });
    });

    it('keeps a provider-owned avatar when no picture is supplied', async () => {
      const { recordedUpdates } = setupExistingUserSocialProvision('provider');

      await service.provisionSocialSession({
        provider: 'github',
        userId: 'user-existing-1',
        verifiedEmails: ['known@example.com'],
        name: 'New Name',
      });

      expect(recordedUpdates[0]?.table).toBe(usersTable);
      expect(recordedUpdates[0]?.values).toMatchObject({
        email: 'known@example.com',
        displayName: 'New Name',
        avatarUrl: 'https://old/avatar.png',
        updatedAt: expect.any(Date),
      });
      expect(recordedUpdates[1]?.table).toBe(reservationsTable);
      expect(recordedUpdates[1]?.values).toMatchObject({
        state: 'bound',
        userId: 'user-existing-1',
      });
    });

    it('refreshes a provider-owned avatar from the social picture', async () => {
      const { recordedUpdates } = setupExistingUserSocialProvision('provider');

      await service.provisionSocialSession({
        provider: 'github',
        userId: 'user-existing-1',
        verifiedEmails: ['known@example.com'],
        picture: 'https://new/avatar.png',
      });

      expect(recordedUpdates[0]?.values).toMatchObject({
        displayName: 'Old Name',
        avatarUrl: 'https://new/avatar.png',
      });
    });

    it('preserves a user-owned avatar even when the provider supplies a picture', async () => {
      const { recordedUpdates } = setupExistingUserSocialProvision('user');

      await service.provisionSocialSession({
        provider: 'github',
        userId: 'user-existing-1',
        verifiedEmails: ['known@example.com'],
        name: 'New Name',
        picture: 'https://new/avatar.png',
      });

      expect(recordedUpdates[0]?.values).toMatchObject({
        displayName: 'New Name',
        avatarUrl: 'https://old/avatar.png',
      });
    });
  });

  describe('register', () => {
    it('enqueues the normalized email and answers without credentials', async () => {
      await expect(
        service.register({ email: ' owner@example.com ' }),
      ).resolves.toBeUndefined();

      expect(registrationEmailQueue.enqueue).toHaveBeenCalledWith(
        'owner@example.com',
      );
      expect(db.select).not.toHaveBeenCalled();
      expect(db.transaction).not.toHaveBeenCalled();
      expect(firebase.createEmailPasswordUser).not.toHaveBeenCalled();
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('accepts registered, still-pending, and new addresses identically', async () => {
      for (const email of [
        'new.owner@example.com',
        'admin@example.com',
        'pending.owner@example.com',
      ]) {
        await expect(service.register({ email })).resolves.toBeUndefined();
        expect(registrationEmailQueue.enqueue).toHaveBeenLastCalledWith(email);
      }

      expect(db.select).not.toHaveBeenCalled();
      expect(db.transaction).not.toHaveBeenCalled();
      expect(firebase.createEmailPasswordUser).not.toHaveBeenCalled();
    });

    it('answers enqueue failures with the uniform unavailable error across address states', async () => {
      const failure = new ServiceUnavailableException({
        code: 'registration_service_unavailable',
        error: 'ServiceUnavailable',
        message: 'Registration is temporarily unavailable.',
      });
      registrationEmailQueue.enqueue
        .mockRejectedValueOnce(failure)
        .mockRejectedValueOnce(failure);

      await expect(
        service.register({ email: 'new.owner@example.com' }),
      ).rejects.toBe(failure);
      await expect(
        service.register({ email: 'admin@example.com' }),
      ).rejects.toBe(failure);

      expect(db.transaction).not.toHaveBeenCalled();
      expect(firebase.createEmailPasswordUser).not.toHaveBeenCalled();
    });
  });

  describe('completeRegistration', () => {
    it('claims the token in the provisioning transaction and issues the owner session', async () => {
      const { tx, recordedInserts, recordedUpdates } =
        setupCompleteRegistrationHappyPath();

      const pair = await service.completeRegistration(completeInput);

      expect(firebase.createEmailPasswordUser).toHaveBeenCalledWith({
        displayName: 'Owner Person',
        email: 'owner@example.com',
        password: 'password123',
        uid: 'firebase-register-1',
      });
      expect(db.transaction).toHaveBeenCalledTimes(2);
      // Reservation tx acquires one advisory key, provisioning two; each
      // acquisition is now preceded by its own SET LOCAL lock_timeout bound:
      // (1+1) + (2+2).
      expect(tx.execute).toHaveBeenCalledTimes(6);
      expect(recordedUpdates[0]?.table).toBe(pendingVerificationsTable);
      expect(recordedUpdates[0]?.values).toMatchObject({
        consumedAt: expect.any(Date),
      });
      expect(recordedInserts.map(({ table }) => table)).toEqual([
        expect.anything(),
        usersTable,
        workspaces,
        workspaceSettings,
        workspaceMembers,
      ]);
      expect(recordedInserts[1]?.values).toMatchObject({
        avatarUrl: null,
        displayName: 'Owner Person',
        email: 'owner@example.com',
        firebaseUid: 'firebase-register-1',
      });
      expect(recordedInserts[2]?.values).toMatchObject({
        name: 'Acme Studio',
      });
      expect(recordedInserts[4]?.values).toMatchObject({
        role: 'admin',
        userId: 'user-register-1',
        workspaceId: 'workspace-register-1',
      });
      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-register-1',
          workspaceMemberId: 'membership-register-1',
          workspaceId: 'workspace-register-1',
          familyId: expect.any(String),
          tokenHash: expect.stringMatching(/^[a-f0-9]{64}$/),
          expiresAt: expect.any(Date),
        }),
        tx,
      );
      expect(repo.create).toHaveBeenCalledOnce();
      expect(firebase.deleteUser).not.toHaveBeenCalled();
      expect(pair.refreshToken.length).toBeGreaterThan(20);

      const payload = tokens.verifyAccess(pair.accessToken);
      expect(payload.sub).toBe('user-register-1');
      expect(payload.workspaceId).toBe('workspace-register-1');
      expect(payload.role).toBe('admin');
      expect(payload.firebaseUid).toBe('firebase-register-1');
      expect(payload.email).toBe('owner@example.com');
    });

    it('rejects unknown, expired, consumed, and malformed tokens identically before any account work', async () => {
      db.select = createSelectMock([[], []]);

      await expect(
        service.completeRegistration(completeInput),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.completeRegistration(completeInput),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(db.transaction).not.toHaveBeenCalled();
      expect(firebase.createEmailPasswordUser).not.toHaveBeenCalled();
      expect(firebase.deleteUser).not.toHaveBeenCalled();
    });

    it('answers a failing claimability lookup with the generic 503 before reserving anything', async () => {
      db.select = createSelectMock([
        Promise.reject(new Error('db down')) as unknown as unknown[],
      ]);

      const error = await service
        .completeRegistration(completeInput)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect(
        (error as ServiceUnavailableException).getResponse(),
      ).toMatchObject({
        code: 'registration_service_unavailable',
      });
      expect(db.transaction).not.toHaveBeenCalled();
      expect(firebase.createEmailPasswordUser).not.toHaveBeenCalled();
    });

    it('maps a failing identity reservation database call to the generic 503', async () => {
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      db.transaction = vi.fn(async () => {
        throw new Error('db down mid-reservation');
      });

      const error = await service
        .completeRegistration(completeInput)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect(
        (error as ServiceUnavailableException).getResponse(),
      ).toMatchObject({
        code: 'registration_service_unavailable',
      });
      expect(db.transaction).toHaveBeenCalledOnce();
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('fails a taken identity whose token was consumed by the winning completion with the generic token error', async () => {
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      queueTransactionOutcomes([
        new RegistrationIdentityTakenError(),
        recheckTransaction(consumedRecheckRow()).tx,
      ]);

      const error = await service
        .completeRegistration(completeInput)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'invalid_verification_token',
      });
      expect(db.transaction).toHaveBeenCalledTimes(2);
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('answers a taken identity with email_registered_elsewhere while the token is still claimable', async () => {
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      queueTransactionOutcomes([
        new RegistrationIdentityTakenError(),
        recheckTransaction(claimableRecheckRow()).tx,
      ]);

      const error = await service
        .completeRegistration(completeInput)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'email_registered_elsewhere',
      });
      expect(db.transaction).toHaveBeenCalledTimes(2);
    });

    it('answers the generic token error once a competing reservation resolves and consumes the token', async () => {
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      queueTransactionOutcomes([
        new ServiceUnavailableException({
          code: 'registration_service_unavailable',
          error: 'ServiceUnavailable',
          message: 'identity hold',
        }),
        recheckTransaction(consumedRecheckRow()).tx,
      ]);

      const error = await service
        .completeRegistration(completeInput)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'invalid_verification_token',
      });
      expect(db.transaction).toHaveBeenCalledTimes(2);
    });

    it('blocks the losing claim observation on the verification token row', async () => {
      const recheck = recheckTransaction(claimableRecheckRow(), [
        freshHoldRow(),
      ]);
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      const conflictOwner = service as unknown as {
        registrationConflictRecheckMaxWaitMs: number;
      };
      const previousMaxWait =
        conflictOwner.registrationConflictRecheckMaxWaitMs;
      conflictOwner.registrationConflictRecheckMaxWaitMs = 0;
      try {
        queueTransactionOutcomes([
          new ServiceUnavailableException({
            code: 'registration_service_unavailable',
            error: 'ServiceUnavailable',
            message: 'identity hold',
          }),
          recheck.tx,
        ]);

        await expect(
          service.completeRegistration(completeInput),
        ).rejects.toBeInstanceOf(ServiceUnavailableException);
      } finally {
        conflictOwner.registrationConflictRecheckMaxWaitMs = previousMaxWait;
      }

      expect(db.transaction).toHaveBeenCalledTimes(2);
      expect(recheck.locks).toEqual([['update']]);
      // The observation bounds its blocking read before anything else: the
      // ceiling guards a pathologically stalled winner, not a wait
      // truncation (15s far exceeds the winner's legitimate flight).
      expect(recheck.executed).toHaveLength(1);
      const setLocalSql = pgDialect.sqlToQuery(recheck.executed[0] as SQL);
      expect(setLocalSql.sql).toBe(
        `SET LOCAL lock_timeout = ${REGISTRATION_CONFLICT_OBSERVATION_LOCK_TIMEOUT_MS}`,
      );
      const [tokenRowWhere, holdWhere] = recheck.wheres;
      const tokenRowSql = pgDialect.sqlToQuery(tokenRowWhere as SQL);
      expect(tokenRowSql.sql).toContain('"token_hash" =');
      const holdSql = pgDialect.sqlToQuery(holdWhere as SQL);
      expect(holdSql.params[0]).toBe('owner@example.com');
      expect(holdSql.sql).toContain('"purpose" =');
      expect(holdSql.sql).toContain('"state" =');
      // Stale holds from finished attempts without a live outcome must not
      // keep the loser waiting: only fresh pending reservations do.
      expect(holdSql.sql).toContain('"creation_outcome_pending" =');
      expect(holdSql.sql).toContain('"created_at" >');
      expect(recheck.locks).toHaveLength(1);
    });

    it('executes the SET LOCAL lock_timeout prelude in every observation transaction', async () => {
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      // A reservation-hold failure (the path that observes with the retry
      // loop) plus two observation transactions: each one must bound its own
      // blocking read, not only the first.
      const firstRecheck = recheckTransaction(claimableRecheckRow(), [
        freshHoldRow(),
      ]);
      const secondRecheck = recheckTransaction(consumedRecheckRow());
      queueTransactionOutcomes([
        new ServiceUnavailableException({
          code: 'registration_service_unavailable',
          error: 'ServiceUnavailable',
          message: 'identity hold',
        }),
        firstRecheck.tx,
        secondRecheck.tx,
      ]);
      const conflictOwner = service as unknown as {
        registrationConflictRecheckMaxWaitMs: number;
      };
      const previousMaxWait =
        conflictOwner.registrationConflictRecheckMaxWaitMs;
      conflictOwner.registrationConflictRecheckMaxWaitMs = 5_000;
      const error = await service
        .completeRegistration(completeInput)
        .catch((caught: unknown) => caught);
      conflictOwner.registrationConflictRecheckMaxWaitMs = previousMaxWait;

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'invalid_verification_token',
      });
      // One reservation transaction plus one observation per loop pass.
      expect(db.transaction).toHaveBeenCalledTimes(3);
      for (const { execute } of [firstRecheck, secondRecheck]) {
        expect(execute).toHaveBeenCalledTimes(1);
        const rendered = pgDialect.sqlToQuery(execute.mock.calls[0]![0] as SQL);
        expect(rendered.sql).toBe(
          `SET LOCAL lock_timeout = ${REGISTRATION_CONFLICT_OBSERVATION_LOCK_TIMEOUT_MS}`,
        );
      }
    });

    it('waits out the same-token winner whose claim lands on a later commit and answers the loser with the generic token error', async () => {
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      const conflictOwner = service as unknown as {
        registrationConflictRecheckMaxWaitMs: number;
      };
      const previousMaxWait =
        conflictOwner.registrationConflictRecheckMaxWaitMs;
      conflictOwner.registrationConflictRecheckMaxWaitMs = 5_000;
      try {
        queueTransactionOutcomes([
          new ServiceUnavailableException({
            code: 'registration_service_unavailable',
            error: 'ServiceUnavailable',
            message: 'identity hold',
          }),
          recheckTransaction(claimableRecheckRow(), [freshHoldRow()]).tx,
          recheckTransaction(consumedRecheckRow()).tx,
        ]);

        const error = await service
          .completeRegistration(completeInput)
          .catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toMatchObject({
          code: 'invalid_verification_token',
        });
        expect(db.transaction).toHaveBeenCalledTimes(3);
        expect(repo.create).not.toHaveBeenCalled();
      } finally {
        conflictOwner.registrationConflictRecheckMaxWaitMs = previousMaxWait;
      }
    });

    it('keeps the generic 503 when the conflicting hold outlives the re-check window', async () => {
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      const conflictOwner = service as unknown as {
        registrationConflictRecheckMaxWaitMs: number;
      };
      const previousMaxWait =
        conflictOwner.registrationConflictRecheckMaxWaitMs;
      conflictOwner.registrationConflictRecheckMaxWaitMs = 60;
      try {
        const holdFailure = new ServiceUnavailableException({
          code: 'registration_service_unavailable',
          error: 'ServiceUnavailable',
          message: 'identity hold',
        });
        queueTransactionOutcomes([
          holdFailure,
          recheckTransaction(claimableRecheckRow(), [freshHoldRow()]).tx,
          recheckTransaction(claimableRecheckRow(), [freshHoldRow()]).tx,
          recheckTransaction(claimableRecheckRow(), [freshHoldRow()]).tx,
        ]);

        const error = await service
          .completeRegistration(completeInput)
          .catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(ServiceUnavailableException);
        expect(
          (error as ServiceUnavailableException).getResponse(),
        ).toMatchObject({
          code: 'registration_service_unavailable',
        });
        expect(db.transaction.mock.calls.length).toBeGreaterThanOrEqual(2);
        expect(repo.create).not.toHaveBeenCalled();
      } finally {
        conflictOwner.registrationConflictRecheckMaxWaitMs = previousMaxWait;
      }
    });

    it('keeps email_registered_elsewhere when the taken-identity re-check query fails', async () => {
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      queueTransactionOutcomes([
        new RegistrationIdentityTakenError(),
        new Error('db down during re-check'),
      ]);

      const error = await service
        .completeRegistration(completeInput)
        .catch((caught: unknown) => caught);

      // The re-check cannot observe whether the token was consumed, so the
      // unobservable branch keeps the original failure mapping instead of
      // reporting the loser's race as invalid_verification_token.
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'email_registered_elsewhere',
      });
      expect(db.transaction).toHaveBeenCalledTimes(2);
    });

    it('keeps the generic 503 when the hold re-check query fails', async () => {
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      queueTransactionOutcomes([
        new ServiceUnavailableException({
          code: 'registration_service_unavailable',
          error: 'ServiceUnavailable',
          message: 'identity hold',
        }),
        new Error('db down during re-check'),
      ]);

      const error = await service
        .completeRegistration(completeInput)
        .catch((caught: unknown) => caught);

      // Same unobservable branch through the reservation-hold path: a failed
      // re-check cannot confirm consumption, so the generic 503 stands.
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect(
        (error as ServiceUnavailableException).getResponse(),
      ).toMatchObject({
        code: 'registration_service_unavailable',
      });
      expect(db.transaction).toHaveBeenCalledTimes(2);
    });

    it('answers a just-created duplicate account race with compensation and email_registered_elsewhere', async () => {
      const reservationRow = {
        id: 'reservation-1',
        firebaseUid: 'firebase-register-1',
        normalizedEmail: 'owner@example.com',
        purpose: 'registration',
        state: 'reserved',
      };
      queueTransactions([
        {
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([[], []]),
          insert: createTransactionInsertMock([[reservationRow]]),
          update: vi.fn(),
        },
        {
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([[reservationRow], [seedUserRow]]),
          insert: vi.fn(),
          update: createTransactionUpdateMock(
            [],
            [[{ email: 'owner@example.com' }]],
          ),
        },
        {
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([[reservationRow], []]),
          delete: vi.fn(() => ({
            where: vi.fn().mockResolvedValue(undefined),
          })),
        },
      ]);
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      firebase.createEmailPasswordUser.mockResolvedValueOnce({
        uid: 'firebase-register-1',
        email: 'owner@example.com',
        displayName: 'Owner Person',
      });

      const error = await service
        .completeRegistration(completeInput)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'email_registered_elsewhere',
      });
      expect(firebase.deleteUser).toHaveBeenCalledWith('firebase-register-1');
      expect(repo.create).not.toHaveBeenCalled();
      expect(db.transaction).toHaveBeenCalledTimes(3);
    });

    it('answers a users-table unique violation on the email lookup index with email_registered_elsewhere', async () => {
      const reservationRow = {
        id: 'reservation-1',
        firebaseUid: 'firebase-register-1',
        normalizedEmail: 'owner@example.com',
        purpose: 'registration',
        state: 'reserved',
      };
      queueTransactions([
        {
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([[], []]),
          insert: createTransactionInsertMock([[reservationRow]]),
          update: vi.fn(),
        },
        {
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([[reservationRow], []]),
          insert: createTransactionInsertMock([
            [
              {
                id: 'reservation-1',
                firebaseUid: 'firebase-register-1',
                normalizedEmail: 'owner@example.com',
                state: 'reserved',
              },
            ],
            { code: '23505', constraint: 'users_email_lookup_unique' },
          ]),
          update: createTransactionUpdateMock(
            [],
            [[{ email: 'owner@example.com' }]],
          ),
          delete: vi.fn(),
        },
        {
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([[reservationRow], []]),
          delete: vi.fn(() => ({
            where: vi.fn().mockResolvedValue(undefined),
          })),
        },
      ]);
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      firebase.createEmailPasswordUser.mockResolvedValueOnce({
        uid: 'firebase-register-1',
        email: 'owner@example.com',
        displayName: 'Owner Person',
      });

      const error = await service
        .completeRegistration(completeInput)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'email_registered_elsewhere',
      });
      expect(firebase.deleteUser).toHaveBeenCalledWith('firebase-register-1');
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('answers a firebase email-already-exists failure with email_registered_elsewhere and releases the reservation', async () => {
      const reservationRow = {
        id: 'reservation-1',
        firebaseUid: 'firebase-register-1',
        normalizedEmail: 'owner@example.com',
        purpose: 'registration',
        state: 'reserved',
      };
      queueTransactions([
        {
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([[], []]),
          insert: createTransactionInsertMock([[reservationRow]]),
          update: vi.fn(),
        },
        {
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([[reservationRow], []]),
          insert: vi.fn(),
          update: createTransactionUpdateMock(
            [],
            [[{ email: 'owner@example.com' }]],
          ),
        },
        {
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([]),
          insert: vi.fn(),
          update: vi.fn(),
          delete: vi.fn(() => ({
            where: vi.fn().mockResolvedValue(undefined),
          })),
        },
      ]);
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      firebase.createEmailPasswordUser.mockRejectedValueOnce(
        new FirebaseAdminAuthError('auth/email-already-exists', 'duplicate'),
      );

      const error = await service
        .completeRegistration(completeInput)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'email_registered_elsewhere',
      });
      expect(firebase.createEmailPasswordUser).toHaveBeenCalledOnce();
      expect(firebase.deleteUser).not.toHaveBeenCalled();
      expect(db.transaction).toHaveBeenCalledTimes(3);
    });

    it('maps a firebase weak-password rejection to weak_password and releases the reservation', async () => {
      const reservationRow = {
        id: 'reservation-1',
        firebaseUid: 'firebase-register-1',
        normalizedEmail: 'owner@example.com',
        purpose: 'registration',
        state: 'reserved',
      };
      queueTransactions([
        {
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([[], []]),
          insert: createTransactionInsertMock([[reservationRow]]),
          update: vi.fn(),
        },
        {
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([[reservationRow], []]),
          insert: vi.fn(),
          update: createTransactionUpdateMock(
            [],
            [[{ email: 'owner@example.com' }]],
          ),
        },
        {
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([]),
          insert: vi.fn(),
          update: vi.fn(),
          delete: vi.fn(() => ({
            where: vi.fn().mockResolvedValue(undefined),
          })),
        },
      ]);
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      firebase.createEmailPasswordUser.mockRejectedValueOnce(
        new FirebaseAdminAuthError(
          'auth/password-does-not-meet-requirements',
          'weak password',
        ),
      );

      const error = await service
        .completeRegistration(completeInput)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'weak_password',
      });
      expect(db.transaction).toHaveBeenCalledTimes(3);
    });

    it('retains the reservation after an indeterminate firebase error and answers 503 without a release', async () => {
      const reservationRow = {
        id: 'reservation-1',
        firebaseUid: 'firebase-register-1',
        normalizedEmail: 'owner@example.com',
        purpose: 'registration',
      };
      queueTransactions([
        {
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([[], []]),
          insert: createTransactionInsertMock([
            [{ ...reservationRow, state: 'reserved' }],
          ]),
          update: vi.fn(),
        },
        {
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([
            [{ ...reservationRow, state: 'reserved' }],
            [],
          ]),
          insert: vi.fn(),
          update: createTransactionUpdateMock(
            [],
            [[{ email: 'owner@example.com' }]],
          ),
        },
      ]);
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      firebase.createEmailPasswordUser.mockRejectedValueOnce(
        new FirebaseAdminAuthError('auth/internal-error', 'provider failed'),
      );

      await expect(
        service.completeRegistration(completeInput),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);

      expect(firebase.deleteUser).not.toHaveBeenCalled();
      expect(db.transaction).toHaveBeenCalledTimes(2);
    });

    it('rolls back the claim after a firebase timeout and keeps the token reusable for a retry', async () => {
      const authHook = service as unknown as {
        registrationFirebaseCreationTimeoutMs: number;
      };
      const previousTimeout = authHook.registrationFirebaseCreationTimeoutMs;
      authHook.registrationFirebaseCreationTimeoutMs = 20;
      try {
        const { recordedUpdates } = setupCompleteRegistrationHappyPath();
        firebase.createEmailPasswordUser = vi.fn(
          () => new Promise(() => undefined),
        );

        await expect(
          service.completeRegistration(completeInput),
        ).rejects.toBeInstanceOf(ServiceUnavailableException);

        expect(recordedUpdates[0]?.table).toBe(pendingVerificationsTable);
        expect(db.transaction).toHaveBeenCalledTimes(2);
        expect(repo.create).not.toHaveBeenCalled();

        setupCompleteRegistrationHappyPath();
        const pair = await service.completeRegistration(completeInput);

        expect(pair.refreshToken.length).toBeGreaterThan(20);
        expect(tokens.verifyAccess(pair.accessToken).sub).toBe(
          'user-register-1',
        );
      } finally {
        authHook.registrationFirebaseCreationTimeoutMs = previousTimeout;
      }
    });

    it('returns service unavailable when firebase provisioning fails unexpectedly and releases the reservation', async () => {
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      firebase.createEmailPasswordUser.mockRejectedValueOnce(
        new Error('firebase unavailable'),
      );

      await expect(
        service.completeRegistration(completeInput),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);

      expect(db.transaction).toHaveBeenCalledTimes(3);
      expect(firebase.deleteUser).not.toHaveBeenCalled();
    });

    it('cleans up firebase users after persistence failures', async () => {
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      const tx = {
        execute: vi.fn().mockResolvedValue(undefined),
        select: createSelectMock([
          [],
          [],
          [
            {
              id: 'reservation-1',
              firebaseUid: 'firebase-register-1',
              normalizedEmail: 'owner@example.com',
              purpose: 'registration',
              state: 'reserved',
            },
          ],
          [],
          [
            {
              id: 'reservation-1',
              firebaseUid: 'firebase-register-1',
              normalizedEmail: 'owner@example.com',
              purpose: 'registration',
              state: 'reserved',
            },
          ],
          [],
          [],
        ]),
        insert: createTransactionInsertMock([
          [
            {
              id: 'reservation-1',
              firebaseUid: 'firebase-register-1',
              normalizedEmail: 'owner@example.com',
              state: 'reserved',
            },
          ],
          new Error('db failed'),
        ]),
        update: createTransactionUpdateMock(
          [],
          [[{ email: 'owner@example.com' }]],
        ),
        delete: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      };
      db.transaction.mockImplementation(async (callback) => callback(tx));
      firebase.createEmailPasswordUser.mockResolvedValueOnce({
        uid: 'firebase-register-1',
        email: 'owner@example.com',
        displayName: 'Owner Person',
      });

      await expect(
        service.completeRegistration(completeInput),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(firebase.deleteUser).toHaveBeenCalledWith('firebase-register-1');
    });

    it('treats access-token signing failures as transactional registration failures', async () => {
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      const txSelect = createSelectMock([
        [],
        [],
        [
          {
            id: 'reservation-1',
            firebaseUid: 'firebase-register-1',
            normalizedEmail: 'owner@example.com',
            purpose: 'registration',
            state: 'reserved',
          },
        ],
        [],
        [
          {
            id: 'reservation-1',
            firebaseUid: 'firebase-register-1',
            normalizedEmail: 'owner@example.com',
            purpose: 'registration',
            state: 'reserved',
          },
        ],
        [],
        [],
      ]);
      const txInsert = createTransactionInsertMock([
        [
          {
            id: 'reservation-1',
            firebaseUid: 'firebase-register-1',
            normalizedEmail: 'owner@example.com',
            purpose: 'registration',
            state: 'reserved',
          },
        ],
        [
          {
            id: 'user-register-1',
            firebaseUid: 'firebase-register-1',
            email: 'owner@example.com',
          },
        ],
        [
          {
            id: 'workspace-register-1',
            name: 'Acme Studio',
          },
        ],
        [
          {
            id: 'membership-register-1',
            role: 'admin',
            userId: 'user-register-1',
            workspaceId: 'workspace-register-1',
          },
        ],
      ]);
      const tx = {
        execute: vi.fn().mockResolvedValue(undefined),
        insert: txInsert,
        select: txSelect,
        update: createTransactionUpdateMock(
          [],
          [[{ email: 'owner@example.com' }]],
        ),
        delete: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      };
      let committed = false;
      db.transaction.mockImplementation(async (callback) => {
        const result = await callback(tx);
        committed = true;
        return result;
      });
      firebase.createEmailPasswordUser.mockResolvedValueOnce({
        uid: 'firebase-register-1',
        email: 'owner@example.com',
        displayName: 'Owner Person',
      });
      vi.spyOn(tokens, 'signAccess').mockImplementation(() => {
        throw new Error('signing failed');
      });

      await expect(
        service.completeRegistration(completeInput),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(committed).toBe(true);
      expect(firebase.deleteUser).toHaveBeenCalledWith('firebase-register-1');
    });

    it('returns service unavailable when cleanup after a persistence failure also fails', async () => {
      db.select = createSelectMock([[{ ...basePendingRow }]]);
      const tx = {
        execute: vi.fn().mockResolvedValue(undefined),
        select: createSelectMock([
          [],
          [],
          [
            {
              id: 'reservation-1',
              firebaseUid: 'firebase-register-1',
              normalizedEmail: 'owner@example.com',
              purpose: 'registration',
              state: 'reserved',
            },
          ],
          [],
        ]),
        insert: createTransactionInsertMock([
          [
            {
              id: 'reservation-1',
              firebaseUid: 'firebase-register-1',
              normalizedEmail: 'owner@example.com',
              state: 'reserved',
            },
          ],
          new Error('db failed'),
        ]),
        update: createTransactionUpdateMock(
          [],
          [[{ email: 'owner@example.com' }]],
        ),
      };
      db.transaction.mockImplementation(async (callback) => callback(tx));
      firebase.createEmailPasswordUser.mockResolvedValueOnce({
        uid: 'firebase-register-1',
        email: 'owner@example.com',
        displayName: 'Owner Person',
      });
      firebase.deleteUser.mockRejectedValueOnce(new Error('cleanup failed'));

      await expect(
        service.completeRegistration(completeInput),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });

  describe('getRegistrationVerification', () => {
    it('previews the pending verification without consuming or touching any state', async () => {
      db.select = createSelectMock([
        [{ ...basePendingRow }],
        [{ ...basePendingRow }],
      ]);

      const first =
        await service.getRegistrationVerification('verification-token');
      const second =
        await service.getRegistrationVerification('verification-token');

      expect(first).toEqual({
        email: 'owner@example.com',
        expiresAt: '2026-12-18T00:00:00.000Z',
      });
      expect(second).toEqual(first);
      expect(db.transaction).not.toHaveBeenCalled();
      expect(db.select).toHaveBeenCalledTimes(2);
      expect(firebase.createEmailPasswordUser).not.toHaveBeenCalled();
    });

    it('answers an unknown token with the generic invalid_verification_token failure', async () => {
      db.select = createSelectMock([[], []]);

      await expect(
        service.getRegistrationVerification('verification-token'),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.getRegistrationVerification('other-token'),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(db.transaction).not.toHaveBeenCalled();
    });
  });

  describe('pending registration recovery', () => {
    it('does not recover a pending registration after the locked Firebase recheck fails', async () => {
      const reservation = {
        id: 'reservation-1',
        firebaseUid: 'firebase-register-1',
        normalizedEmail: 'owner@example.com',
        purpose: 'registration',
        state: 'confirmed',
        registrationDisplayName: 'Owner Person',
        registrationWorkspaceName: 'Acme Studio',
        registrationOwnerAcknowledgement: true,
      };
      db.select = createSelectMock([[reservation]]);
      const txInsert = vi.fn();
      db.transaction.mockImplementation(async (callback) =>
        callback({
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([[reservation]]),
          insert: txInsert,
          update: vi.fn(),
        }),
      );
      firebase.assertActiveUserByUid
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('disabled'));

      await expect(
        (
          service as unknown as {
            recoverPendingRegistration(input: {
              uid: string;
              email: string;
            }): Promise<unknown>;
          }
        ).recoverPendingRegistration({
          uid: reservation.firebaseUid,
          email: reservation.normalizedEmail,
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(txInsert).not.toHaveBeenCalled();
      expect(repo.create).not.toHaveBeenCalled();
    });

    it('does not recover a resolved registration', async () => {
      const reservation = {
        id: 'reservation-1',
        firebaseUid: 'firebase-register-1',
        normalizedEmail: 'owner@example.com',
        purpose: 'registration',
        state: 'resolved',
        registrationDisplayName: 'Owner Person',
        registrationWorkspaceName: 'Acme Studio',
        registrationOwnerAcknowledgement: true,
      };
      db.select = createSelectMock([[reservation]]);

      const result = await (
        service as unknown as {
          recoverPendingRegistration(input: {
            uid: string;
            email: string;
          }): Promise<unknown>;
        }
      ).recoverPendingRegistration({
        uid: reservation.firebaseUid,
        email: reservation.normalizedEmail,
      });

      expect(result).toBeNull();
      expect(firebase.assertActiveUserByUid).not.toHaveBeenCalled();
      expect(repo.create).not.toHaveBeenCalled();
    });
  });

  describe('identity reservation coordination', () => {
    function reservations() {
      return (
        service as unknown as {
          reservations: IdentityReservationCoordinator;
        }
      ).reservations;
    }

    it('locks completion transactions with email before uid keys on the caller tx', async () => {
      setupCompleteRegistrationHappyPath();
      const locking = vi.spyOn(reservations(), 'lockIdentityReservationKeys');
      const findByUid = vi.spyOn(reservations(), 'findReservationByUid');

      await service.completeRegistration(completeInput);

      expect(locking.mock.calls.map(([, keys]) => keys)).toEqual([
        ['email:owner@example.com'],
        ['email:owner@example.com', 'uid:firebase-register-1'],
      ]);
      const mainTx = locking.mock.calls[1]![0];
      expect(findByUid).toHaveBeenCalledWith('firebase-register-1', mainTx);
    });

    it('never deletes a Firebase UID that was adopted before guarded compensation', async () => {
      const reservation = {
        id: 'reservation-1',
        firebaseUid: 'firebase-register-1',
        normalizedEmail: 'owner@example.com',
        purpose: 'registration',
        state: 'reserved',
      };
      db.transaction.mockImplementation(async (callback) =>
        callback({
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([[reservation], [seedUserRow]]),
          delete: vi.fn(),
        }),
      );

      const compensated =
        await reservations().compensateKnownRegistrationFailure(
          reservation,
          reservation.firebaseUid,
        );

      expect(compensated).toBe(false);
      expect(firebase.deleteUser).not.toHaveBeenCalled();
    });

    it('never deletes when a guarded registration reservation became bound', async () => {
      const reservation = {
        id: 'reservation-1',
        firebaseUid: 'firebase-register-1',
        normalizedEmail: 'owner@example.com',
        purpose: 'registration',
        state: 'reserved',
      };
      db.transaction.mockImplementation(async (callback) =>
        callback({
          execute: vi.fn().mockResolvedValue(undefined),
          select: createSelectMock([[{ ...reservation, state: 'bound' }]]),
          delete: vi.fn(),
        }),
      );

      const compensated =
        await reservations().compensateKnownRegistrationFailure(
          reservation,
          reservation.firebaseUid,
        );

      expect(compensated).toBe(false);
      expect(firebase.deleteUser).not.toHaveBeenCalled();
    });

    it('locks recovery with email before uid and passes the caller tx through', async () => {
      const reservationRow = {
        id: 'reservation-1',
        firebaseUid: 'firebase-register-1',
        normalizedEmail: 'owner@example.com',
        purpose: 'registration',
        state: 'confirmed',
        registrationDisplayName: 'Owner Person',
        registrationWorkspaceName: 'Acme Studio',
        registrationOwnerAcknowledgement: true,
      };
      db.select = createSelectMock([[reservationRow]]);
      const tx = {
        execute: vi.fn().mockResolvedValue(undefined),
        select: createSelectMock([[reservationRow], []]),
        insert: createTransactionInsertMock([
          [
            {
              id: 'user-recovered-1',
              firebaseUid: 'firebase-register-1',
              email: 'owner@example.com',
            },
          ],
          [{ id: 'workspace-recovered-1', name: 'Acme Studio' }],
          [
            {
              id: 'membership-recovered-1',
              workspaceId: 'workspace-recovered-1',
              role: 'admin',
            },
          ],
        ]),
        update: vi.fn(() => ({
          set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
        })),
      };
      db.transaction.mockImplementation(async (callback) => callback(tx));
      firebase.assertActiveUserByUid.mockResolvedValue(undefined);
      const locking = vi.spyOn(reservations(), 'lockIdentityReservationKeys');
      const findByUid = vi.spyOn(reservations(), 'findReservationByUid');

      await (
        service as unknown as {
          recoverPendingRegistration(input: {
            uid: string;
            email: string;
          }): Promise<unknown>;
        }
      ).recoverPendingRegistration({
        uid: 'firebase-register-1',
        email: 'owner@example.com',
      });

      expect(locking).toHaveBeenCalledTimes(1);
      expect(locking.mock.calls[0]![1]).toEqual([
        'email:owner@example.com',
        'uid:firebase-register-1',
      ]);
      const lockedTx = locking.mock.calls[0]![0];
      expect(findByUid).toHaveBeenNthCalledWith(1, 'firebase-register-1');
      expect(findByUid).toHaveBeenNthCalledWith(
        2,
        'firebase-register-1',
        lockedTx,
      );
      expect(repo.create).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'user-recovered-1' }),
        lockedTx,
      );
    });

    it('provisions social sessions with email before uid keys on the caller tx', async () => {
      const { tx } = setupNewUserSocialProvision();
      const locking = vi.spyOn(reservations(), 'lockIdentityReservationKeys');
      const rejectPending = vi.spyOn(
        reservations(),
        'rejectPendingRegistrationReservation',
      );

      await service.provisionSocialSession({
        provider: 'github',
        email: 'octo@example.com',
        name: 'octocat',
        picture: 'https://avatars/123.png',
      });

      expect(locking.mock.calls.map(([, keys]) => keys)).toEqual([
        ['email:octo@example.com'],
        ['email:octo@example.com', 'uid:uid-social-1'],
      ]);
      expect(rejectPending).toHaveBeenCalledTimes(1);
      expect(rejectPending.mock.calls[0]![0]).toBe(tx);
      expect(locking.mock.calls[1]![0]).toBe(tx);
    });
  });

  describe('refresh', () => {
    it('rotates the refresh token and returns a new pair', async () => {
      firebase.verifyIdToken.mockResolvedValueOnce({
        uid: 'admin-uid',
        email: 'admin@example.com',
      });
      const first = await service.login('test:admin-uid:admin@example.com');
      const firstCreateCall = repo.create.mock.calls[0]![0] as {
        tokenHash: string;
        familyId: string;
      };
      const existingRow = {
        id: 'old-row',
        userId: seedUserRow.id,
        workspaceMemberId: seedMembership.id,
        workspaceId: seedMembership.workspaceId,
        familyId: firstCreateCall.familyId,
        tokenHash: firstCreateCall.tokenHash,
        replacedBy: null,
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
      };
      repo.findByHashIncludingRevoked.mockResolvedValueOnce(existingRow);

      const pair = await service.refresh(first.refreshToken);

      expect(pair.accessToken).toMatch(/^eyJ/);
      expect(pair.refreshToken).not.toBe(first.refreshToken);
      expect(members.requireActiveMembershipById).toHaveBeenCalledWith(
        seedUserRow.id,
        seedMembership.id,
      );
      expect(repo.rotateIfActive).toHaveBeenCalledOnce();
      const rotateCall = repo.rotateIfActive.mock.calls[0] as [
        string,
        Record<string, unknown>,
      ];
      expect(rotateCall[0]).toBe('old-row');
      expect(rotateCall[1].familyId).toBe(existingRow.familyId);
      expect(rotateCall[1].workspaceMemberId).toBe(seedMembership.id);
      expect(rotateCall[1].workspaceId).toBe(seedMembership.workspaceId);

      const payload = tokens.verifyAccess(pair.accessToken);
      expect(payload.sub).toBe(seedUserRow.id);
      expect(payload.firebaseUid).toBe(seedUserRow.firebaseUid);
      expect(payload.workspaceId).toBe(seedMembership.workspaceId);
      expect(payload.role).toBe(seedMembership.role);
    });

    it('reflects current role after role change', async () => {
      firebase.verifyIdToken.mockResolvedValueOnce({
        uid: 'admin-uid',
        email: 'admin@example.com',
      });
      const first = await service.login('test:admin-uid:admin@example.com');
      const firstCreateCall = repo.create.mock.calls[0]![0] as {
        tokenHash: string;
        familyId: string;
      };
      const existingRow = {
        id: 'old-row-role',
        userId: seedUserRow.id,
        workspaceMemberId: seedMembership.id,
        workspaceId: seedMembership.workspaceId,
        familyId: firstCreateCall.familyId,
        tokenHash: firstCreateCall.tokenHash,
        replacedBy: null,
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
      };
      repo.findByHashIncludingRevoked.mockResolvedValueOnce(existingRow);

      members.requireActiveMembershipById.mockResolvedValueOnce({
        ...seedMembership,
        role: 'pm',
      });

      const pair = await service.refresh(first.refreshToken);

      const payload = tokens.verifyAccess(pair.accessToken);
      expect(payload.sub).toBe(seedUserRow.id);
      expect(payload.role).toBe('pm');
    });

    it('rejects refresh when the stored workspace membership no longer exists', async () => {
      repo.findByHashIncludingRevoked.mockResolvedValueOnce({
        id: 'workspace-bound-row',
        userId: seedUserRow.id,
        workspaceMemberId: seedMembership.id,
        workspaceId: seedMembership.workspaceId,
        familyId: 'family-workspace-bound',
        tokenHash: 'abc',
        replacedBy: null,
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
      });
      members.requireActiveMembershipById.mockRejectedValueOnce(
        new UnauthorizedException('Unauthorized'),
      );

      await expect(service.refresh('some-raw-token')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(repo.rotateIfActive).not.toHaveBeenCalled();
    });

    it('rejects a parallel loser that sees a revoked token with an active replacement', async () => {
      const revokedRow = {
        id: 'revoked-row',
        userId: seedUserRow.id,
        workspaceMemberId: seedMembership.id,
        workspaceId: seedMembership.workspaceId,
        familyId: 'family-parallel',
        tokenHash: 'abc',
        replacedBy: 'next-row',
        revokedAt: new Date(Date.now() - 1_000),
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
      };
      repo.findByHashIncludingRevoked.mockResolvedValueOnce(revokedRow);
      repo.findById.mockResolvedValueOnce({
        id: 'next-row',
        userId: seedUserRow.id,
        workspaceMemberId: seedMembership.id,
        workspaceId: seedMembership.workspaceId,
        familyId: 'family-parallel',
        tokenHash: 'next-hash',
        replacedBy: null,
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
      });

      await expect(service.refresh('some-raw-token')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(repo.deleteFamily).not.toHaveBeenCalled();
    });

    it('detects reuse of a revoked token and destroys the family', async () => {
      const revokedRow = {
        id: 'revoked-row',
        userId: seedUserRow.id,
        workspaceMemberId: seedMembership.id,
        workspaceId: seedMembership.workspaceId,
        familyId: 'family-xyz',
        tokenHash: 'abc',
        replacedBy: 'next-row',
        revokedAt: new Date(Date.now() - 1_000),
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
      };
      repo.findByHashIncludingRevoked.mockResolvedValueOnce(revokedRow);
      repo.findById.mockResolvedValueOnce({
        id: 'next-row',
        userId: seedUserRow.id,
        workspaceMemberId: seedMembership.id,
        workspaceId: seedMembership.workspaceId,
        familyId: 'family-xyz',
        tokenHash: 'next-hash',
        replacedBy: 'later-row',
        revokedAt: new Date(Date.now() - 500),
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
      });

      await expect(service.refresh('some-raw-token')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(repo.deleteFamily).toHaveBeenCalledWith('family-xyz');
    });

    it('destroys the family when a revoked token has no replacement row', async () => {
      const revokedRow = {
        id: 'revoked-row-no-replacement',
        userId: seedUserRow.id,
        workspaceMemberId: seedMembership.id,
        workspaceId: seedMembership.workspaceId,
        familyId: 'family-missing-successor',
        tokenHash: 'abc',
        replacedBy: 'missing-row',
        revokedAt: new Date(Date.now() - 1_000),
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
      };
      repo.findByHashIncludingRevoked.mockResolvedValueOnce(revokedRow);
      repo.findById.mockResolvedValueOnce(null);

      await expect(service.refresh('some-raw-token')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(repo.deleteFamily).toHaveBeenCalledWith(
        'family-missing-successor',
      );
    });

    it('rejects unknown refresh tokens with 401', async () => {
      repo.findByHashIncludingRevoked.mockResolvedValueOnce(null);
      await expect(service.refresh('whatever')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(repo.deleteFamily).not.toHaveBeenCalled();
    });

    it('rejects expired refresh tokens', async () => {
      repo.findByHashIncludingRevoked.mockResolvedValueOnce({
        id: 'r',
        userId: seedUserRow.id,
        workspaceMemberId: seedMembership.id,
        workspaceId: seedMembership.workspaceId,
        familyId: 'f',
        tokenHash: 'h',
        replacedBy: null,
        revokedAt: null,
        expiresAt: new Date(Date.now() - 1_000),
        createdAt: new Date(),
      });
      await expect(service.refresh('whatever')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('rejects atomic rotation loss without destroying the family', async () => {
      const existingRow = {
        id: 'old-row',
        userId: seedUserRow.id,
        workspaceMemberId: seedMembership.id,
        workspaceId: seedMembership.workspaceId,
        familyId: 'family-race',
        tokenHash: 'abc',
        replacedBy: null,
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
      };
      repo.findByHashIncludingRevoked.mockResolvedValueOnce(existingRow);
      repo.rotateIfActive.mockResolvedValueOnce(null);

      await expect(service.refresh('some-raw-token')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(repo.deleteFamily).not.toHaveBeenCalled();
    });
  });

  describe('logout', () => {
    it('deletes a matching row owned by the subject', async () => {
      repo.findByHashIncludingRevoked.mockResolvedValueOnce({
        id: 'row-1',
        userId: seedUserRow.id,
        workspaceMemberId: seedMembership.id,
        workspaceId: seedMembership.workspaceId,
        familyId: 'f1',
        tokenHash: 'h',
        replacedBy: null,
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
      });
      await service.logout('raw', seedUserRow.id);
      expect(repo.deleteById).toHaveBeenCalledWith('row-1');
      expect(
        githubAccounts.invalidatePendingAuthorizations,
      ).toHaveBeenCalledWith(seedUserRow.id);
    });

    it('is a no-op when the row does not belong to the subject', async () => {
      repo.findByHashIncludingRevoked.mockResolvedValueOnce({
        id: 'row-1',
        userId: 'someone-else',
        workspaceMemberId: seedMembership.id,
        workspaceId: seedMembership.workspaceId,
        familyId: 'f1',
        tokenHash: 'h',
        replacedBy: null,
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
        createdAt: new Date(),
      });
      await service.logout('raw', seedUserRow.id);
      expect(repo.deleteById).not.toHaveBeenCalled();
      expect(
        githubAccounts.invalidatePendingAuthorizations,
      ).toHaveBeenCalledWith(seedUserRow.id);
    });

    it('is silent when the token is unknown', async () => {
      repo.findByHashIncludingRevoked.mockResolvedValueOnce(null);
      await expect(
        service.logout('raw', seedUserRow.id),
      ).resolves.toBeUndefined();
      expect(repo.deleteById).not.toHaveBeenCalled();
      expect(
        githubAccounts.invalidatePendingAuthorizations,
      ).toHaveBeenCalledWith(seedUserRow.id);
    });
  });

  describe('switchWorkspace', () => {
    it('issues a fresh token pair for another active membership', async () => {
      repo.findByHashIncludingRevoked.mockResolvedValueOnce(
        createActiveRefreshTokenRow({
          id: 'switch-row',
          familyId: 'switch-family',
        }),
      );
      members.resolveActiveMembership.mockResolvedValueOnce({
        ...seedMembership,
        workspaceId: '44444444-4444-4444-4444-444444444444',
        role: 'pm',
      });

      const pair = await service.switchWorkspace(
        {
          sub: seedUserRow.id,
          email: seedUserRow.email,
          firebaseUid: seedUserRow.firebaseUid,
          workspaceId: seedMembership.workspaceId,
          role: seedMembership.role,
        },
        '44444444-4444-4444-4444-444444444444',
        'current-refresh-token',
      );

      expect(repo.rotateIfActive).toHaveBeenCalledWith(
        'switch-row',
        expect.objectContaining({
          familyId: 'switch-family',
          userId: seedUserRow.id,
          workspaceMemberId: seedMembership.id,
          workspaceId: '44444444-4444-4444-4444-444444444444',
        }),
      );
      expect(repo.create).not.toHaveBeenCalled();
      expect(tokens.verifyAccess(pair.accessToken)).toMatchObject({
        sub: seedUserRow.id,
        workspaceId: '44444444-4444-4444-4444-444444444444',
        role: 'pm',
      });
    });

    it('supports idempotent switching to the current workspace', async () => {
      repo.findByHashIncludingRevoked.mockResolvedValueOnce(
        createActiveRefreshTokenRow(),
      );
      const pair = await service.switchWorkspace(
        {
          sub: seedUserRow.id,
          email: seedUserRow.email,
          firebaseUid: seedUserRow.firebaseUid,
          workspaceId: seedMembership.workspaceId,
          role: seedMembership.role,
        },
        seedMembership.workspaceId,
        'current-refresh-token',
      );

      expect(pair.refreshToken.length).toBeGreaterThan(20);
      expect(repo.rotateIfActive).toHaveBeenCalledWith(
        'refresh-row',
        expect.objectContaining({
          workspaceMemberId: seedMembership.id,
          workspaceId: seedMembership.workspaceId,
        }),
      );
      expect(tokens.verifyAccess(pair.accessToken)).toMatchObject({
        workspaceId: seedMembership.workspaceId,
        role: seedMembership.role,
      });
    });

    it('rejects target workspaces without a membership', async () => {
      members.resolveActiveMembership.mockResolvedValueOnce(null);

      await expect(
        service.switchWorkspace(
          {
            sub: seedUserRow.id,
            email: seedUserRow.email,
            firebaseUid: seedUserRow.firebaseUid,
            workspaceId: seedMembership.workspaceId,
            role: seedMembership.role,
          },
          '55555555-5555-5555-5555-555555555555',
          'current-refresh-token',
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects switch requests with a refresh token owned by another user', async () => {
      repo.findByHashIncludingRevoked.mockResolvedValueOnce(
        createActiveRefreshTokenRow({
          userId: '99999999-9999-9999-9999-999999999999',
        }),
      );

      await expect(
        service.switchWorkspace(
          {
            sub: seedUserRow.id,
            email: seedUserRow.email,
            firebaseUid: seedUserRow.firebaseUid,
            workspaceId: seedMembership.workspaceId,
            role: seedMembership.role,
          },
          seedMembership.workspaceId,
          'other-user-refresh-token',
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(repo.rotateIfActive).not.toHaveBeenCalled();
    });

    it('rejects switch requests with a refresh token from another workspace session', async () => {
      repo.findByHashIncludingRevoked.mockResolvedValueOnce(
        createActiveRefreshTokenRow({
          workspaceId: '66666666-6666-6666-6666-666666666666',
        }),
      );

      await expect(
        service.switchWorkspace(
          {
            sub: seedUserRow.id,
            email: seedUserRow.email,
            firebaseUid: seedUserRow.firebaseUid,
            workspaceId: seedMembership.workspaceId,
            role: seedMembership.role,
          },
          seedMembership.workspaceId,
          'other-workspace-session-refresh-token',
        ),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(repo.rotateIfActive).not.toHaveBeenCalled();
    });
  });

  describe('aged unbound registration reservations', () => {
    const agedRow = {
      id: 'reservation-aged',
      normalizedEmail: 'stranded@example.com',
      firebaseUid: 'firebase-aged-1',
      purpose: 'registration',
      state: 'reserved',
      createdAt: new Date(Date.now() - 30 * 3_600_000),
      registrationDisplayName: 'Stranded Owner',
      registrationWorkspaceName: 'Acme',
    };

    it('surfaces aged reservations through a read-only query', async () => {
      db.select = createSelectMock([[agedRow]]);

      const aged = await service.listAgedUnboundRegistrationReservations();

      expect(aged).toEqual([agedRow]);
      expect(db.select).toHaveBeenCalledTimes(1);
      expect(db.transaction).not.toHaveBeenCalled();
    });

    it('warns with a redacted payload per aged reservation without mutating state', async () => {
      db.select = createSelectMock([[agedRow]]);
      const loggerWarn = vi.spyOn(service['logger'], 'warn');

      service.reportAgedUnboundRegistrationReservations(
        await service.listAgedUnboundRegistrationReservations(),
      );

      expect(loggerWarn).toHaveBeenCalledTimes(1);
      const payload = loggerWarn.mock.calls[0]![0] as Record<string, unknown>;
      expect(Object.keys(payload).sort()).toEqual([
        'ageMs',
        'event',
        'firebaseUid',
        'normalizedEmail',
        'reservationId',
      ]);
      expect(payload).toMatchObject({
        event: 'auth.identity.aged_unbound_reservation',
        reservationId: 'reservation-aged',
        normalizedEmail: 'stranded@example.com',
        firebaseUid: 'firebase-aged-1',
        ageMs: expect.any(Number),
      });
      const expectedAgeMs = Date.now() - agedRow.createdAt.getTime();
      expect(payload.ageMs as number).toBeGreaterThanOrEqual(
        expectedAgeMs - 1_000,
      );
      expect(payload.ageMs as number).toBeLessThanOrEqual(
        expectedAgeMs + 5_000,
      );
      expect(db.transaction).not.toHaveBeenCalled();
      loggerWarn.mockRestore();
    });
  });

  describe('operator recovery', () => {
    function reservationsCoordinator() {
      return (
        service as unknown as {
          reservations: IdentityReservationCoordinator;
        }
      ).reservations;
    }

    it('delegates operator resolution to the coordinator with the operator input', async () => {
      const resolve = vi
        .spyOn(
          reservationsCoordinator(),
          'resolveConclusivelyAbandonedRegistration',
        )
        .mockResolvedValue(undefined);
      const input = {
        reservationId: 'reservation-1',
        operatorDecision: 'resolve-abandoned',
        operatorIdentity: 'ops@example.com',
      };

      await service.resolveConclusivelyAbandonedRegistration(input);

      expect(resolve).toHaveBeenCalledWith({
        ...input,
        minAgeMs: expect.any(Number),
      });
    });

    it('still completes automated exact-UID recovery on the original foundation', async () => {
      const reservationRow = {
        id: 'reservation-1',
        firebaseUid: 'firebase-register-1',
        normalizedEmail: 'owner@example.com',
        purpose: 'registration',
        state: 'reserved',
        registrationDisplayName: 'Owner Person',
        registrationWorkspaceName: 'Acme Studio',
        registrationOwnerAcknowledgement: true,
      };
      db.select = createSelectMock([[reservationRow]]);
      const recordedUpdates: RecordedUpdate[] = [];
      const tx = {
        execute: vi.fn().mockResolvedValue(undefined),
        select: createSelectMock([[reservationRow], []]),
        insert: createTransactionInsertMock([
          [
            {
              id: 'user-recovered-1',
              firebaseUid: 'firebase-register-1',
              email: 'owner@example.com',
            },
          ],
          [{ id: 'workspace-recovered-1', name: 'Acme Studio' }],
          [
            {
              id: 'membership-recovered-1',
              workspaceId: 'workspace-recovered-1',
              role: 'admin',
            },
          ],
        ]),
        update: createTransactionUpdateMock(recordedUpdates),
      };
      db.transaction.mockImplementation(async (callback) => callback(tx));
      firebase.assertActiveUserByUid.mockResolvedValue(undefined);

      const pair = (await (
        service as unknown as {
          recoverPendingRegistration(input: {
            uid: string;
            email: string;
          }): Promise<unknown>;
        }
      ).recoverPendingRegistration({
        uid: 'firebase-register-1',
        email: 'owner@example.com',
      })) as { accessToken: string; refreshToken: string };

      expect(pair).toEqual(
        expect.objectContaining({
          accessToken: expect.any(String),
          refreshToken: expect.any(String),
        }),
      );
      expect(
        recordedUpdates.map((u) => (u.values as { state?: string }).state),
      ).toEqual(['confirmed', 'bound']);
      expect(recordedUpdates[1]!.values).toMatchObject({
        state: 'bound',
        userId: 'user-recovered-1',
      });
      expect(firebase.confirmUidAbsent).not.toHaveBeenCalled();
    });
  });
});
