import { createHash } from 'node:crypto';
import {
  ForbiddenException,
  GoneException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { invites } from '../schemas/invites.schema';
import { workspaceMembers } from '../../members/schemas/workspace-members.schema';
import { InvitesService } from './invites.service';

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
  const dbSelect = selectRows([inviteRow]);
  const db = {
    select: vi.fn().mockReturnValue(dbSelect),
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
    dbSelectWhereArgs: dbSelect.whereArgs,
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
  function makeResendEnv(options?: {
    deliveryError?: boolean;
    inviteOverrides?: Partial<typeof pendingInvite>;
    linkError?: boolean;
    provisioningError?: boolean;
    reuseExistingUser?: boolean;
    updateMatchesZeroRows?: boolean;
  }) {
    const inviteRow = {
      ...pendingInvite,
      ...options?.inviteOverrides,
    };

    const inviteLimit = vi.fn().mockResolvedValue([inviteRow]);
    const inviteWhere = vi.fn().mockReturnValue({ limit: inviteLimit });
    const inviteFrom = vi.fn().mockReturnValue({ where: inviteWhere });
    const inviteSelect = { from: inviteFrom };

    const workspaceLimit = vi
      .fn()
      .mockResolvedValue([{ name: 'Test Workspace' }]);
    const workspaceWhere = vi.fn().mockReturnValue({ limit: workspaceLimit });
    const workspaceFrom = vi.fn().mockReturnValue({ where: workspaceWhere });
    const workspaceSelect = { from: workspaceFrom };

    const updateReturning = vi
      .fn()
      .mockResolvedValue(options?.updateMatchesZeroRows ? [] : [inviteRow]);
    const updateWhere = vi.fn().mockReturnValue({ returning: updateReturning });
    const updateSet = vi.fn().mockReturnValue({ where: updateWhere });

    const db = {
      select: vi
        .fn()
        .mockReturnValueOnce(inviteSelect)
        .mockReturnValueOnce(workspaceSelect),
      transaction: vi.fn(),
      update: vi.fn().mockReturnValue({ set: updateSet }),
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
            email: inviteRow.email,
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
      auth,
      updateReturning,
      updateSet,
      updateWhere,
    };
  }

  // Unlike makeResendEnv, every select is dispatched by its FROM table so two
  // interleaved resend calls each resolve their own invite and workspace rows,
  // and every update writes into one shared digest holder (last writer wins).
  function makeConcurrentResendEnv() {
    const storedDigest = { value: pendingInvite.token };
    const appliedDigests: string[] = [];

    const inviteLimit = vi.fn().mockResolvedValue([{ ...pendingInvite }]);
    const inviteWhere = vi.fn().mockReturnValue({ limit: inviteLimit });

    const workspaceLimit = vi
      .fn()
      .mockResolvedValue([{ name: 'Test Workspace' }]);
    const workspaceWhere = vi.fn().mockReturnValue({ limit: workspaceLimit });

    const updateReturning = vi.fn().mockResolvedValue([{ ...pendingInvite }]);
    const updateWhere = vi.fn().mockReturnValue({ returning: updateReturning });
    const updateSet = vi.fn((values: { token: string }) => {
      storedDigest.value = values.token;
      appliedDigests.push(values.token);
      return { where: updateWhere };
    });

    const db = {
      select: vi.fn().mockImplementation(() => ({
        from: (table: unknown) =>
          table === invites
            ? { where: inviteWhere }
            : { where: workspaceWhere },
      })),
      transaction: vi.fn(),
      update: vi.fn().mockReturnValue({ set: updateSet }),
    };

    const delivery = { deliver: vi.fn().mockResolvedValue(undefined) };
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
      appliedDigests,
    };
  }

  it('delivers a fresh token and swaps the stored digest on success', async () => {
    const { service, delivery, firebase, db, updateSet } = makeResendEnv();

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
    const setValues =
      (updateSet.mock.calls[0]?.[0] as { token: string } | undefined) ?? null;
    if (!setValues) throw new Error('Expected stored digest update');
    expect(setValues.token).toBe(sha256Hex(freshToken));
    expect(setValues.token).not.toBe(pendingInvite.token);
    expect(db.transaction).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      id: 'invite-1',
      status: 'pending',
      email: 'new.user@example.com',
    });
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
    const { service } = makeResendEnv({
      inviteOverrides: { status: 'accepted' },
    });

    await expect(
      service.resendInvite('workspace-1', 'invite-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns gone for expired pending invites', async () => {
    const { service } = makeResendEnv({
      inviteOverrides: { expiresAt: new Date('2020-01-01T00:00:00Z') },
    });

    await expect(
      service.resendInvite('workspace-1', 'invite-1'),
    ).rejects.toBeInstanceOf(GoneException);
  });

  it('keeps the invite pending when resend delivery fails', async () => {
    const { service, firebase, delivery, db } = makeResendEnv({
      deliveryError: true,
    });

    await expect(
      service.resendInvite('workspace-1', 'invite-1'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(firebase.getOrCreateInvitedUserByEmail).toHaveBeenCalledWith(
      'new.user@example.com',
    );
    expect(firebase.generatePasswordSetupLink).toHaveBeenCalledWith(
      'new.user@example.com',
      `http://localhost:5173/invites/accept?token=${deliveredRawToken(delivery)}`,
    );
    expect(deliveredRawToken(delivery)).not.toBe('invite-token');
    expect(delivery.deliver).toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('returns not found when the invite is accepted concurrently so no dead link is masked as success', async () => {
    const { service, delivery, updateReturning } = makeResendEnv({
      updateMatchesZeroRows: true,
    });

    await expect(
      service.resendInvite('workspace-1', 'invite-1'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(delivery.deliver).toHaveBeenCalledTimes(1);
    expect(updateReturning).toHaveBeenCalledTimes(1);
  });

  it('returns not found when the invite is cancelled concurrently so no dead link is masked as success', async () => {
    const { service, delivery, updateReturning } = makeResendEnv({
      updateMatchesZeroRows: true,
    });

    await expect(
      service.resendInvite('workspace-1', 'invite-1'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(delivery.deliver).toHaveBeenCalledTimes(1);
    expect(updateReturning).toHaveBeenCalledTimes(1);
  });

  // Two resends race while the invite stays pending: both deliver distinct
  // raw links, both digest swaps land, and last-writer-wins leaves exactly
  // one resolvable link. The accept/cancel races are covered by the two
  // tests above, where the losing resend instead fails with 404.
  it('keeps both concurrent resends of a pending invite successful so only one delivered link stays valid', async () => {
    const { service, delivery, storedDigest, appliedDigests } =
      makeConcurrentResendEnv();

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

    const deliveredTokens = delivery.deliver.mock.calls.map((call) => {
      const { inviteUrl } = call[0] as { inviteUrl: string };
      const token = new URL(inviteUrl).searchParams.get('token');
      if (!token) throw new Error('Expected raw token in delivered invite URL');
      return token;
    });
    expect(new Set(deliveredTokens).size).toBe(2);
    expect(deliveredTokens).not.toContain('invite-token');

    expect([...appliedDigests].sort()).toEqual(
      deliveredTokens.map(sha256Hex).sort(),
    );
    expect(appliedDigests).not.toContain(pendingInvite.token);
    // Last-writer-wins digest state: exactly one of the delivered links can
    // still resolve, so the two links were never valid simultaneously.
    expect(
      deliveredTokens.filter(
        (token) => sha256Hex(token) === storedDigest.value,
      ),
    ).toHaveLength(1);
  });
});
