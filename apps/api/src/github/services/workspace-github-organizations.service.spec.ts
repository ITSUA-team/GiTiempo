import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../../auth/types/auth-user';
import { projectExternalRefs } from '../../projects/schemas/project-external-refs.schema';
import { taskExternalRefs } from '../../tasks/schemas/task-external-refs.schema';
import { workspaceOrganizations } from '../../organizations/schemas/workspace-organizations.schema';
import { workspaceGitHubOrganizations } from '../schemas/workspace-github-organizations.schema';
import { workspaceGitHubInstallations } from '../schemas/workspace-github-installations.schema';
import { WorkspaceGitHubOrganizationsService } from './workspace-github-organizations.service';

const user: AuthUser = {
  sub: 'user-1',
  email: 'user@example.com',
  firebaseUid: 'firebase-1',
  workspaceId: 'workspace-1',
  role: 'admin',
};

const storedRow = {
  id: 'row-1',
  workspaceId: 'workspace-1',
  organizationLogin: 'Octo-Org',
  normalizedLogin: 'octo-org',
  createdByUserId: 'user-1',
  createdAt: new Date('2026-06-18T00:00:00Z'),
  updatedAt: new Date('2026-06-18T00:00:00Z'),
};

function createSelectLimit(rows: unknown[]) {
  const limit = vi.fn().mockResolvedValue(rows);
  const where = vi.fn().mockReturnValue({ limit });
  const from = vi.fn().mockReturnValue({ where });
  return { from, where, limit };
}

function createSelectOrderBy(rows: unknown[]) {
  const orderBy = vi.fn().mockResolvedValue(rows);
  const where = vi.fn().mockReturnValue({ orderBy });
  const from = vi.fn().mockReturnValue({ where });
  return { from, where, orderBy };
}

function createSelectForUpdate(nextRows: () => unknown[]) {
  const limit = vi.fn().mockImplementation(() => Promise.resolve(nextRows()));
  const lockFor = vi.fn().mockReturnValue({ limit });
  const where = vi.fn().mockReturnValue({ for: lockFor });
  const from = vi.fn().mockReturnValue({ where });
  return { from, where, for: lockFor, limit };
}

function collectSqlText(node: unknown): string {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) {
    return node.map((chunk) => collectSqlText(chunk)).join('');
  }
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
    return candidates.value.map((chunk) => collectSqlText(chunk)).join('');
  }
  if (typeof (node as { name?: unknown }).name === 'string') {
    return (node as { name: string }).name;
  }
  return '';
}

const createdOrganizationRow = {
  id: 'entity-1',
  workspaceId: 'workspace-1',
  classification: 'allowed',
  normalizedLogin: 'Octo-Org',
};

function createAddDb({
  existingRows = [],
  existingRowsByCall,
  organizationRows = [] as unknown[],
  organizationRowsByCall,
  createdOrganizationRows = [createdOrganizationRow],
  projectRows = [],
  taskRows = [],
  insertedRows = [storedRow],
  insertError,
}: {
  existingRows?: unknown[];
  existingRowsByCall?: unknown[][];
  organizationRows?: unknown[];
  organizationRowsByCall?: unknown[][];
  createdOrganizationRows?: unknown[];
  projectRows?: unknown[];
  taskRows?: unknown[];
  insertedRows?: unknown[];
  insertError?: unknown;
}) {
  let workspaceOrganizationSelectCount = 0;
  let entitySelectCount = 0;
  const entityNextRows = () =>
    organizationRowsByCall?.[entitySelectCount++] ?? organizationRows;
  const insertReturning = insertError
    ? vi.fn().mockRejectedValue(insertError)
    : vi.fn().mockResolvedValue(insertedRows);
  const insertValues = vi.fn().mockReturnValue({ returning: insertReturning });
  const insertManyValues = vi.fn().mockResolvedValue(undefined);
  const updateWhere = vi.fn().mockResolvedValue(undefined);
  const updateSet = vi.fn().mockReturnValue({ where: updateWhere });
  const updateProjectRefWhere = vi.fn().mockResolvedValue(undefined);
  const updateProjectRefSet = vi.fn().mockReturnValue({
    where: updateProjectRefWhere,
  });
  const insertOrgReturning = vi.fn().mockResolvedValue(createdOrganizationRows);
  const insertOrgValues = vi.fn().mockReturnValue({
    onConflictDoNothing: vi.fn().mockReturnValue({
      returning: insertOrgReturning,
    }),
  });
  const updateOrgWhere = vi.fn().mockResolvedValue(undefined);
  const updateOrgSet = vi.fn().mockReturnValue({ where: updateOrgWhere });
  const select = vi.fn().mockImplementation(() => ({
    from: vi.fn((table) => {
      if (table === workspaceGitHubOrganizations) {
        return {
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockImplementation(() => {
              const rows =
                existingRowsByCall?.[workspaceOrganizationSelectCount] ??
                existingRows;
              workspaceOrganizationSelectCount += 1;
              return Promise.resolve(rows);
            }),
          }),
        };
      }
      if (table === workspaceOrganizations) {
        return createSelectForUpdate(entityNextRows);
      }
      if (table === projectExternalRefs) {
        return {
          where: vi.fn().mockResolvedValue(projectRows),
        };
      }
      if (table === taskExternalRefs) {
        return {
          where: vi.fn().mockResolvedValue(taskRows),
        };
      }
      throw new Error('Unexpected select table');
    }),
  }));
  const tx = {
    select,
    insert: vi.fn((table) => {
      if (table === workspaceGitHubOrganizations) {
        return { values: insertValues };
      }
      if (table === workspaceOrganizations) {
        return { values: insertOrgValues };
      }
      if (table === projectExternalRefs || table === taskExternalRefs) {
        return { values: insertManyValues };
      }
      throw new Error('Unexpected insert table');
    }),
    update: vi.fn((table) => {
      if (table === workspaceOrganizations) {
        return { set: updateOrgSet };
      }
      if (table === projectExternalRefs) {
        return { set: updateProjectRefSet };
      }
      if (table === taskExternalRefs) {
        return { set: updateSet };
      }
      throw new Error('Unexpected update table');
    }),
  };

  return {
    db: {
      ...tx,
      transaction: vi.fn((callback) => callback(tx)),
    },
    insertValues,
    insertManyValues,
    insertOrgValues,
    updateSet,
    updateProjectRefSet,
    updateOrgSet,
  };
}

describe('WorkspaceGitHubOrganizationsService', () => {
  it('lists workspace organization policy rows', async () => {
    const select = createSelectOrderBy([storedRow]);
    const db = {
      select: vi.fn().mockReturnValue({ from: select.from }),
    };
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      { status: vi.fn(), getValidAccessToken: vi.fn() } as never,
      { listOwners: vi.fn() } as never,
    );

    await expect(service.list('workspace-1')).resolves.toEqual({
      items: [
        {
          id: 'row-1',
          workspaceId: 'workspace-1',
          organizationLogin: 'Octo-Org',
          createdByUserId: 'user-1',
          createdAt: '2026-06-18T00:00:00.000Z',
        },
      ],
    });
  });

  it('adds an allowed organization after validating GitHub visibility', async () => {
    const { db, insertValues, insertManyValues, insertOrgValues } = createAddDb(
      {},
    );
    const connections = {
      status: vi.fn().mockResolvedValue({
        status: 'connected',
        account: {
          githubUserId: '123',
          login: 'octocat',
          avatarUrl: null,
          connectedAt: '2026-06-18T00:00:00.000Z',
          updatedAt: '2026-06-18T00:00:00.000Z',
        },
      }),
      getValidAccessToken: vi.fn().mockResolvedValue('ghu_token'),
    };
    const apiClient = {
      listOwners: vi.fn().mockResolvedValue({
        items: [
          {
            login: 'Octo-Org',
            label: 'Octo-Org',
            type: 'organization',
            avatarUrl: 'https://avatars.githubusercontent.com/orgs/octo-org',
            url: 'https://github.com/Octo-Org',
          },
        ],
      }),
      listActiveOrganizationMemberships: vi.fn(),
      getAuthenticatedUserOrganizationMembership: vi.fn(),
    };
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      connections as never,
      apiClient as never,
    );

    const result = await service.add(user, {
      organizationLogin: ' octo-org ',
    });

    expect(connections.getValidAccessToken).toHaveBeenCalledWith(
      'user-1',
      'read:org',
    );
    expect(apiClient.listOwners).toHaveBeenCalledWith(
      'ghu_token',
      { login: 'octocat', avatarUrl: null },
      'organization',
    );
    expect(apiClient.listActiveOrganizationMemberships).not.toHaveBeenCalled();
    expect(
      apiClient.getAuthenticatedUserOrganizationMembership,
    ).not.toHaveBeenCalled();
    expect(insertOrgValues).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'workspace-1',
        classification: 'allowed',
        normalizedLogin: 'Octo-Org',
        avatarUrl: 'https://avatars.githubusercontent.com/orgs/octo-org',
      }),
    );
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'workspace-1',
        organizationLogin: 'Octo-Org',
        normalizedLogin: 'octo-org',
        organizationId: 'entity-1',
        createdByUserId: 'user-1',
      }),
    );
    expect(insertManyValues).not.toHaveBeenCalled();
    expect(result.organizationLogin).toBe('Octo-Org');
  });

  it('flips an existing external entity to allowed and links the policy row to it', async () => {
    const { db, insertValues, insertOrgValues, updateOrgSet } = createAddDb({
      organizationRows: [{ id: 'entity-existing', classification: 'external' }],
      createdOrganizationRows: [],
    });
    const connections = {
      status: vi.fn().mockResolvedValue({
        status: 'connected',
        account: {
          githubUserId: '123',
          login: 'octocat',
          avatarUrl: null,
        },
      }),
      getValidAccessToken: vi.fn().mockResolvedValue('ghu_token'),
    };
    const apiClient = {
      listOwners: vi.fn().mockResolvedValue({
        items: [
          {
            login: 'Octo-Org',
            label: 'Octo-Org',
            type: 'organization',
            avatarUrl: 'https://avatars.githubusercontent.com/orgs/octo-org',
            url: 'https://github.com/Octo-Org',
          },
        ],
      }),
    };
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      connections as never,
      apiClient as never,
    );

    const result = await service.add(user, { organizationLogin: 'octo-org' });

    expect(result.organizationLogin).toBe('Octo-Org');
    // The matched entity is reused, not created, and no policy row exists
    // without the entity link.
    expect(insertOrgValues).not.toHaveBeenCalled();
    expect(updateOrgSet).toHaveBeenCalledWith({
      classification: 'allowed',
      updatedAt: expect.any(Date),
      avatarUrl: 'https://avatars.githubusercontent.com/orgs/octo-org',
    });
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'entity-existing',
        organizationLogin: 'Octo-Org',
      }),
    );
  });

  it('keeps an already allowed entity untouched while linking the policy row', async () => {
    const { db, insertValues, updateOrgSet } = createAddDb({
      organizationRows: [
        {
          id: 'entity-allowed',
          classification: 'allowed',
          avatarUrl: 'https://avatars.githubusercontent.com/orgs/octo-org',
        },
      ],
      createdOrganizationRows: [],
    });
    const connections = {
      status: vi.fn().mockResolvedValue({
        status: 'connected',
        account: { githubUserId: '123', login: 'octocat', avatarUrl: null },
      }),
      getValidAccessToken: vi.fn().mockResolvedValue('ghu_token'),
    };
    const apiClient = {
      listOwners: vi.fn().mockResolvedValue({
        items: [
          {
            login: 'Octo-Org',
            label: 'Octo-Org',
            type: 'organization',
            avatarUrl: 'https://avatars.githubusercontent.com/orgs/octo-org',
            url: 'https://github.com/Octo-Org',
          },
        ],
      }),
    };
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      connections as never,
      apiClient as never,
    );

    await service.add(user, { organizationLogin: 'octo-org' });

    expect(updateOrgSet).not.toHaveBeenCalled();
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'entity-allowed' }),
    );
  });

  it('backfills the missing avatar of an already allowed entity without flipping it', async () => {
    const { db, updateOrgSet } = createAddDb({
      organizationRows: [
        {
          id: 'entity-allowed',
          classification: 'allowed',
          avatarUrl: null,
        },
      ],
      createdOrganizationRows: [],
    });
    const connections = {
      status: vi.fn().mockResolvedValue({
        status: 'connected',
        account: { githubUserId: '123', login: 'octocat', avatarUrl: null },
      }),
      getValidAccessToken: vi.fn().mockResolvedValue('ghu_token'),
    };
    const apiClient = {
      listOwners: vi.fn().mockResolvedValue({
        items: [
          {
            login: 'Octo-Org',
            label: 'Octo-Org',
            type: 'organization',
            avatarUrl: 'https://avatars.githubusercontent.com/orgs/octo-org',
            url: 'https://github.com/Octo-Org',
          },
        ],
      }),
    };
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      connections as never,
      apiClient as never,
    );

    await service.add(user, { organizationLogin: 'octo-org' });

    expect(updateOrgSet).toHaveBeenCalledWith({
      avatarUrl: 'https://avatars.githubusercontent.com/orgs/octo-org',
    });
  });

  it('adds an organization found through exact active membership when owner listing omits it', async () => {
    const { db, insertValues, insertOrgValues } = createAddDb({
      insertedRows: [
        {
          ...storedRow,
          organizationLogin: 'My-test-org-for-clock',
          normalizedLogin: 'my-test-org-for-clock',
        },
      ],
    });
    const connections = {
      status: vi.fn().mockResolvedValue({
        status: 'connected',
        account: {
          githubUserId: '123',
          login: 'octocat',
          avatarUrl: null,
          connectedAt: '2026-06-18T00:00:00.000Z',
          updatedAt: '2026-06-18T00:00:00.000Z',
        },
      }),
      getValidAccessToken: vi.fn().mockResolvedValue('ghu_token'),
    };
    const apiClient = {
      listOwners: vi.fn().mockResolvedValue({ items: [] }),
      getAuthenticatedUserOrganizationMembership: vi.fn().mockResolvedValue({
        login: 'My-test-org-for-clock',
        avatarUrl:
          'https://avatars.githubusercontent.com/orgs/my-test-org-for-clock',
        url: 'https://github.com/My-test-org-for-clock',
        state: 'active',
      }),
      listActiveOrganizationMemberships: vi.fn(),
    };
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      connections as never,
      apiClient as never,
    );

    const result = await service.add(user, {
      organizationLogin: 'my-test-org-for-clock',
    });

    expect(
      apiClient.getAuthenticatedUserOrganizationMembership,
    ).toHaveBeenCalledWith('ghu_token', 'my-test-org-for-clock');
    expect(apiClient.listActiveOrganizationMemberships).not.toHaveBeenCalled();
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationLogin: 'My-test-org-for-clock',
        normalizedLogin: 'my-test-org-for-clock',
      }),
    );
    expect(insertOrgValues).toHaveBeenCalledWith(
      expect.objectContaining({
        classification: 'allowed',
        avatarUrl:
          'https://avatars.githubusercontent.com/orgs/my-test-org-for-clock',
      }),
    );
    expect(result.organizationLogin).toBe('My-test-org-for-clock');
  });

  it('adds an organization found through listed active memberships when exact lookup misses', async () => {
    const { db, insertValues, insertOrgValues } = createAddDb({
      insertedRows: [
        {
          ...storedRow,
          organizationLogin: 'My-test-org-for-clock',
          normalizedLogin: 'my-test-org-for-clock',
        },
      ],
    });
    const connections = {
      status: vi.fn().mockResolvedValue({
        status: 'connected',
        account: {
          githubUserId: '123',
          login: 'octocat',
          avatarUrl: null,
          connectedAt: '2026-06-18T00:00:00.000Z',
          updatedAt: '2026-06-18T00:00:00.000Z',
        },
      }),
      getValidAccessToken: vi.fn().mockResolvedValue('ghu_token'),
    };
    const apiClient = {
      listOwners: vi.fn().mockResolvedValue({ items: [] }),
      getAuthenticatedUserOrganizationMembership: vi
        .fn()
        .mockResolvedValue(null),
      listActiveOrganizationMemberships: vi.fn().mockResolvedValue({
        items: [
          {
            login: 'My-test-org-for-clock',
            label: 'My-test-org-for-clock',
            type: 'organization',
            avatarUrl:
              'https://avatars.githubusercontent.com/orgs/my-test-org-for-clock',
            url: 'https://github.com/My-test-org-for-clock',
          },
        ],
      }),
    };
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      connections as never,
      apiClient as never,
    );

    const result = await service.add(user, {
      organizationLogin: 'my-test-org-for-clock',
    });

    expect(apiClient.listActiveOrganizationMemberships).toHaveBeenCalledWith(
      'ghu_token',
    );
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationLogin: 'My-test-org-for-clock',
        normalizedLogin: 'my-test-org-for-clock',
      }),
    );
    expect(insertOrgValues).toHaveBeenCalledWith(
      expect.objectContaining({
        classification: 'allowed',
        avatarUrl:
          'https://avatars.githubusercontent.com/orgs/my-test-org-for-clock',
      }),
    );
    expect(result.organizationLogin).toBe('My-test-org-for-clock');
  });

  it('returns the existing row for duplicate casing without inserting again', async () => {
    const { db } = createAddDb({ existingRows: [storedRow] });
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      { status: vi.fn(), getValidAccessToken: vi.fn() } as never,
      { listOwners: vi.fn() } as never,
    );

    const result = await service.add(user, {
      organizationLogin: 'octo-org',
    });

    expect(db.insert).not.toHaveBeenCalled();
    expect(result.id).toBe('row-1');
  });

  it('returns the existing row when a concurrent duplicate insert wins the race', async () => {
    const { db, insertValues } = createAddDb({
      existingRowsByCall: [[], [storedRow]],
      insertError: {
        code: '23505',
        constraint:
          'workspace_github_organizations_workspace_id_normalized_login_unique',
      },
    });
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      {
        status: vi.fn().mockResolvedValue({
          status: 'connected',
          account: {
            githubUserId: '123',
            login: 'octocat',
            avatarUrl: null,
            connectedAt: '2026-06-18T00:00:00.000Z',
            updatedAt: '2026-06-18T00:00:00.000Z',
          },
        }),
        getValidAccessToken: vi.fn().mockResolvedValue('ghu_token'),
      } as never,
      {
        listOwners: vi.fn().mockResolvedValue({
          items: [
            {
              login: 'Octo-Org',
              label: 'Octo-Org',
              type: 'organization',
              avatarUrl: null,
              url: 'https://github.com/Octo-Org',
            },
          ],
        }),
      } as never,
    );

    const result = await service.add(user, {
      organizationLogin: 'octo-org',
    });

    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ normalizedLogin: 'octo-org' }),
    );
    expect(result.id).toBe('row-1');
  });

  it('rejects add attempts when the admin is not connected to GitHub', async () => {
    const { db } = createAddDb({});
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      {
        status: vi.fn().mockResolvedValue({
          status: 'disconnected',
          account: null,
        }),
        getValidAccessToken: vi.fn(),
      } as never,
      { listOwners: vi.fn() } as never,
    );

    await expect(
      service.add(user, { organizationLogin: 'octo-org' }),
    ).rejects.toMatchObject({
      message: 'Connect GitHub before adding an allowed organization',
      response: expect.objectContaining({
        code: 'workspace_github_organization_connection_required',
        recovery: {
          organizationLogin: 'octo-org',
          reason: 'workspace_github_organization_connection_required',
          steps: [
            { id: 'authorize', status: 'disconnected' },
            { id: 'permission', status: 'blocked' },
            { id: 'approve', status: 'unknown' },
            { id: 'retry', status: 'blocked' },
          ],
        },
      }),
    });
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('rejects add attempts when the organization is not visible to the connected admin', async () => {
    const { db } = createAddDb({});
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      {
        status: vi.fn().mockResolvedValue({
          status: 'connected',
          account: {
            githubUserId: '123',
            login: 'octocat',
            avatarUrl: null,
            connectedAt: '2026-06-18T00:00:00.000Z',
            updatedAt: '2026-06-18T00:00:00.000Z',
          },
        }),
        getValidAccessToken: vi.fn().mockResolvedValue('ghu_token'),
      } as never,
      {
        listOwners: vi.fn().mockResolvedValue({ items: [] }),
        getAuthenticatedUserOrganizationMembership: vi
          .fn()
          .mockResolvedValue(null),
        listActiveOrganizationMemberships: vi
          .fn()
          .mockResolvedValue({ items: [] }),
      } as never,
    );

    await expect(
      service.add(user, { organizationLogin: 'octo-org' }),
    ).rejects.toMatchObject({
      message: 'GitHub organization is not visible to your connected account',
      response: expect.objectContaining({
        code: 'workspace_github_organization_not_visible',
        recovery: {
          organizationLogin: 'octo-org',
          reason: 'workspace_github_organization_not_visible',
          steps: [
            { id: 'authorize', status: 'complete' },
            { id: 'permission', status: 'complete' },
            { id: 'approve', status: 'action_required' },
            { id: 'retry', status: 'blocked' },
          ],
        },
      }),
    });
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('maps blocked GitHub App membership validation to a stable recovery code', async () => {
    const { db } = createAddDb({});
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      {
        status: vi.fn().mockResolvedValue({
          status: 'connected',
          account: {
            githubUserId: '123',
            login: 'octocat',
            avatarUrl: null,
            connectedAt: '2026-06-18T00:00:00.000Z',
            updatedAt: '2026-06-18T00:00:00.000Z',
          },
        }),
        getValidAccessToken: vi.fn().mockResolvedValue('ghu_token'),
      } as never,
      {
        listOwners: vi.fn().mockResolvedValue({ items: [] }),
        getAuthenticatedUserOrganizationMembership: vi.fn().mockRejectedValue(
          new BadRequestException({
            code: 'github_app_access_blocked',
            error: 'BadRequest',
            message:
              'GitHub organization restricts OAuth access. Request approval from an organization owner.',
          }),
        ),
        listActiveOrganizationMemberships: vi.fn(),
      } as never,
    );

    await expect(
      service.add(user, { organizationLogin: 'octo-org' }),
    ).rejects.toMatchObject({
      message:
        'GitHub organization restricts OAuth access. Request approval from an organization owner.',
      response: expect.objectContaining({
        code: 'workspace_github_organization_oauth_access_blocked',
        recovery: {
          organizationLogin: 'octo-org',
          reason: 'workspace_github_organization_oauth_access_blocked',
          steps: [
            { id: 'authorize', status: 'complete' },
            { id: 'permission', status: 'complete' },
            { id: 'approve', status: 'action_required' },
            { id: 'retry', status: 'blocked' },
          ],
        },
      }),
    });
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('maps retryable GitHub provider failures to a stable recovery code', async () => {
    const { db } = createAddDb({});
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      {
        status: vi.fn().mockResolvedValue({
          status: 'connected',
          account: {
            githubUserId: '123',
            login: 'octocat',
            avatarUrl: null,
            connectedAt: '2026-06-18T00:00:00.000Z',
            updatedAt: '2026-06-18T00:00:00.000Z',
          },
        }),
        getValidAccessToken: vi.fn().mockResolvedValue('ghu_token'),
      } as never,
      {
        listOwners: vi
          .fn()
          .mockRejectedValue(
            new ServiceUnavailableException('GitHub API request failed'),
          ),
      } as never,
    );

    await expect(
      service.add(user, { organizationLogin: 'octo-org' }),
    ).rejects.toMatchObject({
      message:
        'GitHub organization validation is temporarily unavailable. Try again.',
      response: expect.objectContaining({
        code: 'workspace_github_organization_provider_retryable',
        recovery: {
          organizationLogin: 'octo-org',
          reason: 'workspace_github_organization_provider_retryable',
          steps: [
            { id: 'authorize', status: 'complete' },
            { id: 'permission', status: 'complete' },
            { id: 'approve', status: 'unknown' },
            { id: 'retry', status: 'ready' },
          ],
        },
      }),
    });
  });

  it('maps unclassified provider bad requests to the generic retryable recovery payload', async () => {
    const { db } = createAddDb({});
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      {
        status: vi.fn().mockResolvedValue({
          status: 'connected',
          account: {
            githubUserId: '123',
            login: 'octocat',
            avatarUrl: null,
            connectedAt: '2026-06-18T00:00:00.000Z',
            updatedAt: '2026-06-18T00:00:00.000Z',
          },
        }),
        getValidAccessToken: vi.fn().mockResolvedValue('ghu_token'),
      } as never,
      {
        listOwners: vi.fn().mockRejectedValue(
          new BadRequestException({
            code: 'github_unknown_bad_request',
            error: 'BadRequest',
            message: 'Raw provider detail that should stay server-side',
          }),
        ),
      } as never,
    );

    await expect(
      service.add(user, { organizationLogin: 'octo-org' }),
    ).rejects.toMatchObject({
      message:
        'GitHub organization validation is temporarily unavailable. Try again.',
      response: expect.objectContaining({
        code: 'workspace_github_organization_provider_retryable',
        recovery: {
          organizationLogin: 'octo-org',
          reason: 'workspace_github_organization_provider_retryable',
          steps: [
            { id: 'authorize', status: 'complete' },
            { id: 'permission', status: 'complete' },
            { id: 'approve', status: 'unknown' },
            { id: 'retry', status: 'ready' },
          ],
        },
      }),
    });
  });

  it('locks the linked entity, deletes policy rows by entity link, and demotes it to external on remove', async () => {
    const policyDeleteWhere = vi.fn().mockResolvedValue(undefined);
    const installDeleteWhere = vi.fn().mockResolvedValue(undefined);
    const updateWhere = vi.fn().mockResolvedValue(undefined);
    const updateSet = vi.fn().mockReturnValue({ where: updateWhere });
    const entityLock = createSelectForUpdate(() => [{ id: 'entity-1' }]);
    let policySelectCount = 0;
    const tx = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn((table) => {
          if (table === workspaceGitHubOrganizations) {
            return {
              where:
                policySelectCount++ === 0
                  ? vi.fn().mockReturnValue({
                      limit: vi.fn().mockResolvedValue([
                        {
                          id: 'row-1',
                          normalizedLogin: 'Octo-Org',
                          entityOrganizationId: 'entity-1',
                        },
                      ]),
                    })
                  : vi
                      .fn()
                      .mockResolvedValue([{ normalizedLogin: 'octo-org' }]),
            };
          }
          if (table === workspaceOrganizations) {
            return entityLock;
          }
          throw new Error('Unexpected select table');
        }),
      })),
      delete: vi.fn().mockImplementation((table: unknown) => ({
        where:
          table === workspaceGitHubInstallations
            ? installDeleteWhere
            : policyDeleteWhere,
      })),
      update: vi.fn().mockReturnValue({ set: updateSet }),
    };
    const db = {
      ...tx,
      transaction: vi.fn((callback: (tx: unknown) => unknown) => callback(tx)),
    };
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      { status: vi.fn(), getValidAccessToken: vi.fn() } as never,
      { listOwners: vi.fn() } as never,
    );

    await expect(
      service.remove('workspace-1', 'row-1'),
    ).resolves.toBeUndefined();

    expect(entityLock.for).toHaveBeenCalledWith('update');
    expect(db.delete).toHaveBeenCalledTimes(2);
    expect(db.delete.mock.calls.map((call) => call[0])).toEqual([
      workspaceGitHubOrganizations,
      workspaceGitHubInstallations,
    ]);
    expect(policyDeleteWhere).toHaveBeenCalledTimes(1);
    const policyWhereText = collectSqlText(policyDeleteWhere.mock.calls[0][0]);
    expect(policyWhereText).toContain('workspace_id = workspace-1');
    expect(policyWhereText).toContain('organization_id = entity-1');
    expect(policyWhereText).not.toContain('row-1');
    expect(installDeleteWhere).toHaveBeenCalledTimes(1);
    expect(collectSqlText(installDeleteWhere.mock.calls[0][0])).toContain(
      'octo-org',
    );

    expect(tx.update).toHaveBeenCalledWith(workspaceOrganizations);
    expect(updateSet).toHaveBeenCalledWith({
      classification: 'external',
      updatedAt: expect.any(Date),
    });
    expect(updateWhere).toHaveBeenCalledTimes(1);
    expect(collectSqlText(updateWhere.mock.calls[0][0])).toContain(
      'id = entity-1',
    );
  });

  it('deletes only the unlinked policy row by id when no entity is linked', async () => {
    const policyDeleteWhere = vi.fn().mockResolvedValue(undefined);
    const installDeleteWhere = vi.fn().mockResolvedValue(undefined);
    let policySelectCount = 0;
    const tx = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn((table) => {
          if (table === workspaceGitHubOrganizations) {
            return {
              where:
                policySelectCount++ === 0
                  ? vi.fn().mockReturnValue({
                      limit: vi.fn().mockResolvedValue([
                        {
                          id: 'row-1',
                          normalizedLogin: 'Octo-Org',
                          organizationId: null,
                        },
                      ]),
                    })
                  : vi
                      .fn()
                      .mockResolvedValue([{ normalizedLogin: 'octo-org' }]),
            };
          }
          throw new Error('Unexpected select table');
        }),
      })),
      delete: vi.fn().mockImplementation((table: unknown) => ({
        where:
          table === workspaceGitHubInstallations
            ? installDeleteWhere
            : policyDeleteWhere,
      })),
      update: vi.fn(),
    };
    const db = {
      ...tx,
      transaction: vi.fn((callback: (tx: unknown) => unknown) => callback(tx)),
    };
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      { status: vi.fn(), getValidAccessToken: vi.fn() } as never,
      { listOwners: vi.fn() } as never,
    );

    await expect(
      service.remove('workspace-1', 'row-1'),
    ).resolves.toBeUndefined();

    expect(db.delete).toHaveBeenCalledTimes(2);
    expect(db.delete.mock.calls.map((call) => call[0])).toEqual([
      workspaceGitHubOrganizations,
      workspaceGitHubInstallations,
    ]);
    const policyWhereText = collectSqlText(policyDeleteWhere.mock.calls[0][0]);
    expect(policyWhereText).toContain('workspace_id = workspace-1');
    expect(policyWhereText).toContain('id = row-1');
    expect(policyWhereText).not.toContain('organization_id');
    const installWhereText = collectSqlText(
      installDeleteWhere.mock.calls[0][0],
    );
    expect(installWhereText).toContain('workspace_id = workspace-1');
    expect(installWhereText).toContain('normalized_organization_login');
    // The policy row can hold mixed-case pre-normalization logins; the
    // installations delete matches on the always-normalized form.
    expect(installWhereText).toContain('octo-org');
    expect(tx.update).not.toHaveBeenCalled();
  });

  it('removes the installation association alongside the entity-linked policy rows on remove', async () => {
    const policyDeleteWhere = vi.fn().mockResolvedValue(undefined);
    const installDeleteWhere = vi.fn().mockResolvedValue(undefined);
    const entityLock = createSelectForUpdate(() => [{ id: 'entity-1' }]);
    let policySelectCount = 0;
    const tx = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn((table) => {
          if (table === workspaceGitHubOrganizations) {
            return {
              where:
                policySelectCount++ === 0
                  ? vi.fn().mockReturnValue({
                      limit: vi.fn().mockResolvedValue([
                        {
                          id: 'row-1',
                          normalizedLogin: 'Octo-Org',
                          entityOrganizationId: 'entity-1',
                        },
                      ]),
                    })
                  : vi
                      .fn()
                      .mockResolvedValue([{ normalizedLogin: 'octo-org' }]),
            };
          }
          if (table === workspaceOrganizations) {
            return entityLock;
          }
          throw new Error('Unexpected select table');
        }),
      })),
      delete: vi.fn().mockImplementation((table: unknown) => ({
        where:
          table === workspaceGitHubInstallations
            ? installDeleteWhere
            : policyDeleteWhere,
      })),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue(undefined),
        }),
      }),
    };
    const db = {
      ...tx,
      transaction: vi.fn((callback: (tx: unknown) => unknown) => callback(tx)),
    };
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      { status: vi.fn(), getValidAccessToken: vi.fn() } as never,
      { listOwners: vi.fn() } as never,
    );

    await service.remove('workspace-1', 'row-1');

    expect(entityLock.for).toHaveBeenCalledWith('update');
    expect(db.delete.mock.calls.map((call) => call[0])).toEqual([
      workspaceGitHubOrganizations,
      workspaceGitHubInstallations,
    ]);
    const installWhereText = collectSqlText(
      installDeleteWhere.mock.calls[0][0],
    );
    expect(installWhereText).toContain('workspace_id = workspace-1');
    expect(installWhereText).toContain('normalized_organization_login');
    expect(installWhereText).toContain('octo-org');
  });

  it('removes nothing when the policy row is missing', async () => {
    const tx = {
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn((table) => {
          if (table === workspaceGitHubOrganizations) {
            return {
              where: vi.fn().mockReturnValue({
                limit: vi.fn().mockResolvedValue([]),
              }),
            };
          }
          throw new Error('Unexpected select table');
        }),
      })),
      delete: vi.fn(),
      update: vi.fn(),
    };
    const db = {
      ...tx,
      transaction: vi.fn((callback: (tx: unknown) => unknown) => callback(tx)),
    };
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      { status: vi.fn(), getValidAccessToken: vi.fn() } as never,
      { listOwners: vi.fn() } as never,
    );

    await expect(
      service.remove('workspace-1', 'missing-row'),
    ).resolves.toBeUndefined();
    expect(tx.delete).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
  });

  it('treats organization allow-list matching as case-insensitive', async () => {
    const allowedLookup = createSelectLimit([storedRow]);
    const disallowedLookup = createSelectLimit([]);
    const serviceWithAllowedRow = new WorkspaceGitHubOrganizationsService(
      {
        select: vi.fn().mockReturnValue({ from: allowedLookup.from }),
      } as never,
      { status: vi.fn(), getValidAccessToken: vi.fn() } as never,
      { listOwners: vi.fn() } as never,
    );
    const serviceWithMissingRow = new WorkspaceGitHubOrganizationsService(
      {
        select: vi.fn().mockReturnValue({ from: disallowedLookup.from }),
      } as never,
      { status: vi.fn(), getValidAccessToken: vi.fn() } as never,
      { listOwners: vi.fn() } as never,
    );

    await expect(
      serviceWithAllowedRow.assertOrganizationAllowed(
        'workspace-1',
        'octo-org',
      ),
    ).resolves.toBeUndefined();
    await expect(
      serviceWithMissingRow.assertOrganizationAllowed(
        'workspace-1',
        'other-org',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('backfills canonical GitHub refs for existing workspace records when an organization is allowed', async () => {
    const { db, insertManyValues, updateSet, updateProjectRefSet } =
      createAddDb({
        projectRows: [
          {
            id: 'project-ref-1',
            workspaceId: 'workspace-1',
            projectId: 'project-1',
            provider: 'github',
            externalType: 'repository',
            externalId: null,
            externalKey: 'octo-org/repo-one',
            externalUrl: 'https://github.com/octo-org/repo-one',
            metadata: { githubRepo: 'octo-org/repo-one' },
            syncedAt: new Date('2026-06-18T00:00:00Z'),
            createdAt: new Date('2026-06-18T00:00:00Z'),
            updatedAt: new Date('2026-06-18T00:00:00Z'),
          },
          {
            id: 'project-ref-2',
            workspaceId: 'workspace-1',
            projectId: 'project-2',
            provider: 'github',
            externalType: 'repository',
            externalId: null,
            externalKey: 'Octo-Org/repo-two',
            externalUrl: 'https://github.com/Octo-Org/repo-two',
            metadata: { githubRepo: 'Octo-Org/repo-two' },
            syncedAt: new Date('2026-06-18T00:00:00Z'),
            createdAt: new Date('2026-06-18T00:00:00Z'),
            updatedAt: new Date('2026-06-18T00:00:00Z'),
          },
        ],
        taskRows: [
          {
            id: 'task-ref-1',
            workspaceId: 'workspace-1',
            projectId: 'project-1',
            taskId: 'task-1',
            provider: 'github',
            externalType: 'issue',
            externalId: null,
            externalKey: 'octo-org/repo-one#123',
            externalUrl: 'https://github.com/octo-org/repo-one/issues/123',
            metadata: { githubRepo: 'octo-org/repo-one', issueNumber: 123 },
            syncedAt: new Date('2026-06-18T00:00:00Z'),
            createdAt: new Date('2026-06-18T00:00:00Z'),
            updatedAt: new Date('2026-06-18T00:00:00Z'),
          },
        ],
      });
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      {
        status: vi.fn().mockResolvedValue({
          status: 'connected',
          account: {
            githubUserId: '123',
            login: 'octocat',
            avatarUrl: null,
            connectedAt: '2026-06-18T00:00:00.000Z',
            updatedAt: '2026-06-18T00:00:00.000Z',
          },
        }),
        getValidAccessToken: vi.fn().mockResolvedValue('ghu_token'),
      } as never,
      {
        listOwners: vi.fn().mockResolvedValue({
          items: [
            {
              login: 'Octo-Org',
              label: 'Octo-Org',
              type: 'organization',
              avatarUrl: null,
              url: 'https://github.com/Octo-Org',
            },
          ],
        }),
        listActiveOrganizationMemberships: vi.fn(),
        getAuthenticatedUserOrganizationMembership: vi.fn(),
      } as never,
    );

    await service.add(user, { organizationLogin: 'octo-org' });

    // Canonical aliases cannot be inserted next to the original casing —
    // lower(external_key) is unique — so refs are rewritten in place.
    expect(insertManyValues).not.toHaveBeenCalled();
    expect(updateProjectRefSet).toHaveBeenCalledTimes(1);
    expect(updateProjectRefSet).toHaveBeenCalledWith(
      expect.objectContaining({
        externalKey: 'Octo-Org/repo-one',
        externalUrl: 'https://github.com/Octo-Org/repo-one',
        metadata: expect.objectContaining({
          githubRepo: 'Octo-Org/repo-one',
        }),
      }),
    );
    expect(updateSet).toHaveBeenCalledTimes(1);
    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        externalKey: 'Octo-Org/repo-one#123',
        externalUrl: 'https://github.com/Octo-Org/repo-one/issues/123',
        metadata: expect.objectContaining({
          githubRepo: 'Octo-Org/repo-one',
          issueNumber: 123,
        }),
      }),
    );
  });

  it('rejects allow-list add when normalized repository mappings already point to different local projects', async () => {
    const { db } = createAddDb({
      projectRows: [
        {
          id: 'project-ref-1',
          workspaceId: 'workspace-1',
          projectId: 'project-1',
          provider: 'github',
          externalType: 'repository',
          externalId: null,
          externalKey: 'octo-org/repo-one',
          externalUrl: 'https://github.com/octo-org/repo-one',
          metadata: { githubRepo: 'octo-org/repo-one' },
          syncedAt: new Date('2026-06-18T00:00:00Z'),
          createdAt: new Date('2026-06-18T00:00:00Z'),
          updatedAt: new Date('2026-06-18T00:00:00Z'),
        },
        {
          id: 'project-ref-2',
          workspaceId: 'workspace-1',
          projectId: 'project-2',
          provider: 'github',
          externalType: 'repository',
          externalId: null,
          externalKey: 'Octo-Org/repo-one',
          externalUrl: 'https://github.com/Octo-Org/repo-one',
          metadata: { githubRepo: 'Octo-Org/repo-one' },
          syncedAt: new Date('2026-06-18T00:00:00Z'),
          createdAt: new Date('2026-06-18T00:00:00Z'),
          updatedAt: new Date('2026-06-18T00:00:00Z'),
        },
      ],
    });
    const service = new WorkspaceGitHubOrganizationsService(
      db as never,
      {
        status: vi.fn().mockResolvedValue({
          status: 'connected',
          account: {
            githubUserId: '123',
            login: 'octocat',
            avatarUrl: null,
            connectedAt: '2026-06-18T00:00:00.000Z',
            updatedAt: '2026-06-18T00:00:00.000Z',
          },
        }),
        getValidAccessToken: vi.fn().mockResolvedValue('ghu_token'),
      } as never,
      {
        listOwners: vi.fn().mockResolvedValue({
          items: [
            {
              login: 'Octo-Org',
              label: 'Octo-Org',
              type: 'organization',
              avatarUrl: null,
              url: 'https://github.com/Octo-Org',
            },
          ],
        }),
        listActiveOrganizationMemberships: vi.fn(),
        getAuthenticatedUserOrganizationMembership: vi.fn(),
      } as never,
    );

    await expect(
      service.add(user, { organizationLogin: 'octo-org' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('OAuth membership validation', () => {
  it('rejects missing OAuth scope before any manual-input provider lookup or policy write', async () => {
    const db = createAddDb({});
    const accounts = {
      status: vi.fn().mockResolvedValue({
        status: 'connected',
        account: { login: 'octo', avatarUrl: null },
      }),
      getValidAccessToken: vi
        .fn()
        .mockRejectedValue(
          new BadRequestException({ code: 'github_oauth_permission_required' }),
        ),
    };
    const api = {
      listOwners: vi.fn(),
      getAuthenticatedUserOrganizationMembership: vi.fn(),
    };
    const service = new WorkspaceGitHubOrganizationsService(
      db.db as never,
      accounts as never,
      api as never,
    );
    await expect(
      service.add(user, { organizationLogin: 'manual-org' }),
    ).rejects.toMatchObject({
      response: { code: 'workspace_github_organization_permission_required' },
    });
    expect(api.listOwners).not.toHaveBeenCalled();
    expect(
      api.getAuthenticatedUserOrganizationMembership,
    ).not.toHaveBeenCalled();
    expect(db.db.transaction).not.toHaveBeenCalled();
  });
});
