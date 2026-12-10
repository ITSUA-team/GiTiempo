import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getTableName } from 'drizzle-orm';
import type { OrganizationsListQuery } from '@gitiempo/shared';
import type { AuthUser } from '../../auth/types/auth-user';
import { invoices } from '../../invoices/schemas/invoices.schema';
import { workspaceGitHubInstallations } from '../../github/schemas/workspace-github-installations.schema';
import { workspaceGitHubOrganizations } from '../../github/schemas/workspace-github-organizations.schema';
import { projectExternalRefs } from '../../projects/schemas/project-external-refs.schema';
import { projects } from '../../projects/schemas/projects.schema';
import { tasks } from '../../tasks/schemas/tasks.schema';
import { timeEntries } from '../../time-entries/schemas/time-entries.schema';
import { workspaceOrganizations } from '../schemas/workspace-organizations.schema';
import { OrganizationsService } from './organizations.service';

const adminUser: AuthUser = {
  sub: 'admin-1',
  email: 'admin@example.com',
  firebaseUid: 'admin-uid',
  workspaceId: 'workspace-1',
  role: 'admin',
};

type AnyChain = Record<string, any>;

const SELECT_CHAIN_METHODS = [
  'from',
  'leftJoin',
  'innerJoin',
  'where',
  'groupBy',
  'having',
  'orderBy',
  'limit',
  'for',
] as const;

type UpdateOutcome = number | { rowCount: number; returningRows: unknown[] };

interface ExecutorPlans {
  select?: Map<unknown, unknown[]>;
  update?: Map<unknown, UpdateOutcome[]>;
  insert?: Map<unknown, unknown[]>;
  delete?: Map<unknown, number[]>;
}

interface ExecutorHarness {
  executor: Record<string, ReturnType<typeof vi.fn>>;
  chains: Map<string, AnyChain[]>;
}

function tableKey(table: unknown): string {
  try {
    return getTableName(table as never);
  } catch {
    return String(table);
  }
}

function chainKey(
  table: unknown,
  kind: 'select' | 'update' | 'insert' | 'delete',
): string {
  return `${tableKey(table)}#${kind}`;
}

function recordChain(
  harness: Map<string, AnyChain[]>,
  table: unknown,
  kind: 'select' | 'update' | 'insert' | 'delete',
  chain: AnyChain,
): void {
  const key = chainKey(table, kind);
  const bucket = harness.get(key) ?? [];
  bucket.push(chain);
  harness.set(key, bucket);
}

function nextQueueValue<T>(queue: Array<T> | undefined, table: unknown): T {
  if (!queue || queue.length === 0) {
    throw new Error(`No plan configured for ${tableKey(table)}`);
  }
  return queue.length === 1 ? queue[0] : (queue.shift() as T);
}

function createExecutor(plans: ExecutorPlans): ExecutorHarness {
  const chains = new Map<string, AnyChain[]>();

  function createSelectChain(): AnyChain {
    const chain: Record<string, unknown> = {};
    let terminal: (() => unknown) | null = null;
    for (const method of SELECT_CHAIN_METHODS) {
      chain[method] = vi.fn().mockImplementation(() => chain);
    }
    chain.from = vi.fn((table: unknown) => {
      const rows = nextQueueValue(plans.select?.get(table), table);
      terminal = () => rows;
      recordChain(chains, table, 'select', chain as AnyChain);
      return chain;
    });
    (chain as AnyChain).then = (
      resolve: (value: unknown) => unknown,
      reject: (error: unknown) => unknown,
    ) =>
      Promise.resolve()
        .then(() => {
          if (!terminal) throw new Error('Select chain awaited before from()');
          return terminal();
        })
        .then(resolve, reject);
    return chain as AnyChain;
  }

  function createInsertChain(table: unknown): AnyChain {
    const chain: Record<string, any> = {};
    for (const method of ['values', 'returning']) {
      chain[method] = vi.fn();
    }
    chain.values.mockImplementation(() => chain);
    const queue = plans.insert?.get(table);
    chain.returning = vi.fn(
      async () =>
        nextQueueValue(
          queue?.map((rows) => ({ rowCount: 0, returningRows: rows })),
          table,
        ).returningRows,
    );
    recordChain(chains, table, 'insert', chain as AnyChain);
    return chain as AnyChain;
  }

  function createMutationChain(table: unknown, updateStyle: boolean): AnyChain {
    const chain: Record<string, any> = {};
    for (const method of ['set', 'from', 'where', 'returning']) {
      chain[method] = vi.fn();
    }
    for (const method of ['set', 'from', 'where']) {
      chain[method].mockImplementation(() => chain);
    }
    const queue = updateStyle
      ? plans.update?.get(table)
      : plans.delete?.get(table);
    (chain as AnyChain).then = (
      resolve: (value: unknown) => unknown,
      reject: (error: unknown) => unknown,
    ) => {
      if (updateStyle) {
        const outcome = nextQueueValue(queue, table);
        const rowCount =
          typeof outcome === 'number' ? outcome : outcome.rowCount;
        return Promise.resolve({ rowCount }).then(resolve, reject);
      }
      return Promise.resolve({
        rowCount: nextQueueValue(queue, table),
      }).then(resolve, reject);
    };
    chain.returning = vi.fn(async () => {
      const outcome = nextQueueValue(queue, table);
      if (typeof outcome === 'number') return [];
      return outcome.returningRows;
    });
    recordChain(
      chains,
      table,
      updateStyle ? 'update' : 'delete',
      chain as AnyChain,
    );
    return chain as AnyChain;
  }

  const executor: Record<string, ReturnType<typeof vi.fn>> = {
    select: vi.fn(() => createSelectChain()),
    update: vi.fn((table: unknown) => createMutationChain(table, true)),
    delete: vi.fn((table: unknown) => createMutationChain(table, false)),
    insert: vi.fn((table: unknown) => createInsertChain(table)),
    execute: vi.fn(async () => undefined),
    transaction: vi.fn(),
  };

  return { executor, chains };
}

function wireTransaction(db: ExecutorHarness, tx: ExecutorHarness): void {
  db.executor.transaction.mockImplementation(
    async (callback: (tx: unknown) => unknown) => callback(tx.executor),
  );
}

function lastChain(
  harness: ExecutorHarness,
  table: unknown,
  kind: 'select' | 'update' | 'insert' | 'delete' = 'select',
): AnyChain {
  const bucket = harness.chains.get(chainKey(table, kind));
  if (!bucket || bucket.length === 0) {
    throw new Error(`No ${kind} chain recorded for ${tableKey(table)}`);
  }
  return bucket[bucket.length - 1]!;
}

function firstChain(
  harness: ExecutorHarness,
  table: unknown,
  kind: 'select' | 'update' | 'insert' | 'delete' = 'select',
): AnyChain {
  const bucket = harness.chains.get(chainKey(table, kind));
  const chain = bucket?.[0];
  if (!chain) {
    throw new Error(`No ${kind} chain recorded for ${tableKey(table)}`);
  }
  return chain;
}

function collectSqlText(node: unknown): string {
  if (typeof node === 'string') return node;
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
  const tableName = getTableName(node as never);
  if (typeof tableName === 'string') {
    return tableName;
  }
  if (typeof (node as { name?: unknown }).name === 'string') {
    return (node as { name: string }).name;
  }
  return '';
}

type AggregateRow = {
  id: string;
  classification: 'allowed' | 'external' | 'manual';
  normalizedLogin: string | null;
  displayNameOverride: string | null;
  avatarUrl: string | null;
  isArchived: boolean;
  createdAt: Date;
  updatedAt: Date;
  projectCount: number;
  activeProjectCount: number;
  activeTaskCount: number;
  runningTimeEntryCount: number;
};

function aggregateRow(overrides: Partial<AggregateRow> = {}): AggregateRow {
  return {
    id: 'org-1',
    classification: 'manual',
    normalizedLogin: null,
    displayNameOverride: 'Gamma Manual',
    avatarUrl: null,
    isArchived: false,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-02T00:00:00.000Z'),
    projectCount: 0,
    activeProjectCount: 0,
    activeTaskCount: 0,
    runningTimeEntryCount: 0,
    ...overrides,
  };
}

function membersStub() {
  return { requireAdmin: vi.fn().mockResolvedValue(undefined) };
}

function githubOrganizationsStub(
  overrides: Partial<{
    validateOrganizationVisible: ReturnType<typeof vi.fn>;
  }> = {},
) {
  return {
    validateOrganizationVisible:
      overrides.validateOrganizationVisible ??
      vi.fn().mockResolvedValue({
        login: 'Acme-Corp',
        avatarUrl: 'https://avatars.githubusercontent.com/u/acme',
      }),
  };
}

function githubInstallationsStub(
  overrides: Partial<{ setup: ReturnType<typeof vi.fn> }> = {},
) {
  return {
    setup:
      overrides.setup ??
      vi.fn().mockResolvedValue({
        state: 'a'.repeat(43),
        installationUrl:
          'https://github.com/apps/controlled-app/installations/new?state=abc',
        expiresAt: '2026-06-02T12:00:00.000Z',
      }),
  };
}

function serviceOf(
  db: unknown,
  members = membersStub(),
  githubOrganizations = githubOrganizationsStub(),
  githubInstallations = githubInstallationsStub(),
) {
  return new OrganizationsService(
    db as never,
    members as never,
    githubOrganizations as never,
    githubInstallations as never,
  );
}

function listQuery(
  overrides: Partial<OrganizationsListQuery>,
): OrganizationsListQuery {
  return { includeArchived: true, ...overrides };
}

function deleteTables(
  executor: Record<string, ReturnType<typeof vi.fn>>,
): unknown[] {
  return executor.delete.mock.calls.map((call) => call[0]);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('OrganizationsService', () => {
  describe('listOrganizations', () => {
    it('maps aggregated rows into summaries with resolved display names', async () => {
      const rows = [
        aggregateRow({
          id: 'org-allowed',
          classification: 'allowed',
          normalizedLogin: 'acme-corp',
          displayNameOverride: null,
          avatarUrl: 'https://avatars.githubusercontent.com/u/acme',
          projectCount: 3,
          activeProjectCount: 2,
          activeTaskCount: 11,
          runningTimeEntryCount: 1,
        }),
        aggregateRow({
          id: 'org-external',
          classification: 'external',
          normalizedLogin: 'beta-labs',
          displayNameOverride: 'Beta Labs',
          projectCount: 1,
        }),
        aggregateRow({
          id: 'org-manual',
          displayNameOverride: 'Gamma Manual',
        }),
      ];
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [rows]]]),
      });
      const service = serviceOf(db.executor);

      const response = await service.listOrganizations(
        adminUser,
        listQuery({}),
      );

      expect(response.data).toHaveLength(3);
      expect(response.data[0]).toMatchObject({
        id: 'org-allowed',
        displayName: 'acme-corp',
        canonicalLogin: 'acme-corp',
        classification: 'allowed',
        isArchived: false,
        projectCount: 3,
        activeProjectCount: 2,
        activeTaskCount: 11,
        runningTimeEntryCount: 1,
        avatarUrl: 'https://avatars.githubusercontent.com/u/acme',
      });
      expect(response.data[1]).toMatchObject({
        displayName: 'Beta Labs',
        canonicalLogin: 'beta-labs',
        classification: 'external',
        avatarUrl: null,
      });
      expect(response.data[2]).toMatchObject({
        displayName: 'Gamma Manual',
        canonicalLogin: null,
        classification: 'manual',
      });
      expect(response.data[0]?.createdAt).toBe('2026-01-01T00:00:00.000Z');
      expect(response.data[0]?.updatedAt).toBe('2026-01-02T00:00:00.000Z');
    });

    it('keeps archived organizations by default', async () => {
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
      });
      const service = serviceOf(db.executor);

      await service.listOrganizations(adminUser, listQuery({}));

      const whereText = collectSqlText(
        lastChain(db, workspaceOrganizations).where.mock.calls[0][0],
      );
      expect(whereText).not.toContain('is_archived');
    });

    it('excludes archived organizations when includeArchived is false', async () => {
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
      });
      const service = serviceOf(db.executor);

      await service.listOrganizations(
        adminUser,
        listQuery({ includeArchived: false }),
      );

      const whereText = collectSqlText(
        lastChain(db, workspaceOrganizations).where.mock.calls[0][0],
      );
      expect(whereText).toContain('is_archived');
      expect(whereText).toContain('false');
    });

    it('filters to archived only when the archived flag is true', async () => {
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
      });
      const service = serviceOf(db.executor);

      await service.listOrganizations(adminUser, listQuery({ archived: true }));

      const whereText = collectSqlText(
        lastChain(db, workspaceOrganizations).where.mock.calls[0][0],
      );
      expect(whereText).toContain('is_archived');
      expect(whereText).toContain('true');
    });

    it('filters by classification', async () => {
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
      });
      const service = serviceOf(db.executor);

      await service.listOrganizations(
        adminUser,
        listQuery({ classification: 'external' }),
      );

      const whereText = collectSqlText(
        lastChain(db, workspaceOrganizations).where.mock.calls[0][0],
      );
      expect(whereText).toContain('classification');
      expect(whereText).toContain('external');
    });

    it('searches partial names across the display name and the canonical login', async () => {
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
      });
      const service = serviceOf(db.executor);

      await service.listOrganizations(adminUser, listQuery({ search: 'acme' }));

      const whereText = collectSqlText(
        lastChain(db, workspaceOrganizations).where.mock.calls[0][0],
      );
      expect(whereText).toContain('ILIKE');
      expect(whereText).toContain('%acme%');
      expect(whereText).toContain('display_name_override');
      expect(whereText).toContain('normalized_login');
    });

    it('escapes LIKE wildcards in the search term', async () => {
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
      });
      const service = serviceOf(db.executor);

      await service.listOrganizations(adminUser, listQuery({ search: '50%' }));

      const whereText = collectSqlText(
        lastChain(db, workspaceOrganizations).where.mock.calls[0][0],
      );
      expect(whereText).toContain('50\\%');
    });

    it('sorts by name ascending by default', async () => {
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
      });
      const service = serviceOf(db.executor);

      await service.listOrganizations(adminUser, listQuery({}));

      const orders = lastChain(
        db,
        workspaceOrganizations,
      ).orderBy.mock.calls[0].map((fragment: unknown) =>
        collectSqlText(fragment),
      );
      expect(orders).toHaveLength(1);
      expect(orders[0]).toContain('lower');
      expect(orders[0]).toContain('asc');
    });

    it('sorts by project count descending with a deterministic name tie-break', async () => {
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
      });
      const service = serviceOf(db.executor);

      await service.listOrganizations(
        adminUser,
        listQuery({ sort: 'projectCount' }),
      );

      const orders = lastChain(
        db,
        workspaceOrganizations,
      ).orderBy.mock.calls[0].map((fragment: unknown) =>
        collectSqlText(fragment),
      );
      expect(orders).toHaveLength(2);
      expect(orders[0]).toContain('count');
      expect(orders[0]).toContain('desc');
      expect(orders[1]).toContain('lower');
      expect(orders[1]).toContain('asc');
    });

    it('sorts by creation date descending with a deterministic name tie-break', async () => {
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
      });
      const service = serviceOf(db.executor);

      await service.listOrganizations(
        adminUser,
        listQuery({ sort: 'createdAt' }),
      );

      const orders = lastChain(
        db,
        workspaceOrganizations,
      ).orderBy.mock.calls[0].map((fragment: unknown) =>
        collectSqlText(fragment),
      );
      expect(orders).toHaveLength(2);
      expect(orders[0]).toContain('created_at');
      expect(orders[0]).toContain('desc');
      expect(orders[1]).toContain('asc');
    });

    it('falls back to the organization id when both override and login are missing', async () => {
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([
          [
            workspaceOrganizations,
            [[aggregateRow({ displayNameOverride: null })]],
          ],
        ]),
      });
      const service = serviceOf(db.executor);

      const response = await service.listOrganizations(
        adminUser,
        listQuery({}),
      );

      expect(response.data[0]?.displayName).toBe('Organization org-1');
    });
  });

  describe('createOrganization', () => {
    it('creates a manual organization without a canonical login', async () => {
      const tx = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
        insert: new Map<unknown, unknown[]>([
          [workspaceOrganizations, [[{ id: 'org-new' }]]],
        ]),
      });
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([
          [workspaceOrganizations, [[aggregateRow({ id: 'org-new' })]]],
        ]),
      });
      wireTransaction(db, tx);
      const service = serviceOf(db.executor);

      const result = await service.createOrganization(adminUser, {
        displayName: '  Gamma Manual  ',
      });

      expect(result).toMatchObject({
        id: 'org-new',
        displayName: 'Gamma Manual',
        canonicalLogin: null,
        classification: 'manual',
        isArchived: false,
        projectCount: 0,
        activeProjectCount: 0,
      });
      const insertChain = lastChain(tx, workspaceOrganizations, 'insert');
      expect(insertChain.values).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: 'workspace-1',
          classification: 'manual',
          normalizedLogin: null,
          displayNameOverride: 'Gamma Manual',
          createdByUserId: 'admin-1',
        }),
      );
      expect(tx.executor.execute).toHaveBeenCalledWith(expect.anything());
    });

    it('rejects duplicate names case-insensitively against logins and display names', async () => {
      const tx = createExecutor({
        select: new Map<unknown, unknown[]>([
          [workspaceOrganizations, [[{ name: 'Acme Corp' }]]],
        ]),
      });
      const db = createExecutor({});
      wireTransaction(db, tx);
      const service = serviceOf(db.executor);

      await expect(
        service.createOrganization(adminUser, { displayName: 'ACME corp' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.executor.insert).not.toHaveBeenCalled();
    });

    it('rejects names that are empty after trimming', async () => {
      const db = createExecutor({});
      wireTransaction(
        db,
        createExecutor({
          insert: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
        }),
      );
      const service = serviceOf(db.executor);

      await expect(
        service.createOrganization(adminUser, { displayName: '   ' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(db.executor.transaction).not.toHaveBeenCalled();
    });
  });

  describe('renameOrganization', () => {
    function renameHarness(updatePlan: UpdateOutcome[], selectPlan: unknown[]) {
      const tx = createExecutor({
        select: new Map<unknown, unknown[]>([
          [workspaceOrganizations, [selectPlan]],
        ]),
        update: new Map<unknown, UpdateOutcome[]>([
          [workspaceOrganizations, updatePlan],
        ]),
      });
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([
          [
            workspaceOrganizations,
            [
              [
                aggregateRow({
                  id: 'org-external',
                  displayNameOverride: 'Beta Renamed',
                }),
              ],
            ],
          ],
        ]),
      });
      wireTransaction(db, tx);
      return { tx, db };
    }

    it('writes only the display name override and keeps the canonical login', async () => {
      const { tx, db } = renameHarness(
        [{ rowCount: 1, returningRows: [{ id: 'org-external' }] }],
        [],
      );
      const service = serviceOf(db.executor);

      const result = await service.renameOrganization(
        adminUser,
        'org-external',
        {
          displayName: 'Beta Renamed',
        },
      );

      expect(result).toMatchObject({
        id: 'org-external',
        displayName: 'Beta Renamed',
      });
      const updateChain = lastChain(tx, workspaceOrganizations, 'update');
      expect(updateChain.set).toHaveBeenCalledWith(
        expect.objectContaining({ displayNameOverride: 'Beta Renamed' }),
      );
      const setValues = updateChain.set.mock.calls[0][0] as Record<
        string,
        unknown
      >;
      expect(Object.keys(setValues).sort()).toEqual([
        'displayNameOverride',
        'updatedAt',
      ]);
    });

    it('rejects a rename colliding with another organization name', async () => {
      const { tx, db } = renameHarness([], [{ name: 'Existing Org' }]);
      const service = serviceOf(db.executor);

      await expect(
        service.renameOrganization(adminUser, 'org-external', {
          displayName: 'existing org',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.executor.update).not.toHaveBeenCalled();
    });

    it('rejects a rename of an unknown organization with 404', async () => {
      const { db } = renameHarness([{ rowCount: 0, returningRows: [] }], []);
      const service = serviceOf(db.executor);

      await expect(
        service.renameOrganization(adminUser, 'missing-org', {
          displayName: 'Whatever',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects an empty renamed display name', async () => {
      const db = createExecutor({});
      const service = serviceOf(db.executor);

      await expect(
        service.renameOrganization(adminUser, 'org-1', { displayName: '  ' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(db.executor.update).not.toHaveBeenCalled();
    });
  });

  describe('archiveOrganization', () => {
    function archiveHarness(options: {
      orgId: string;
      isArchived: boolean;
      projectRows: Array<{ id: string }>;
      projectRowCount?: number;
      taskRowCount?: number;
      entryRowCount?: number;
    }) {
      const tx = createExecutor({
        select: new Map<unknown, unknown[]>([
          [
            workspaceOrganizations,
            [[{ id: options.orgId, isArchived: options.isArchived }]],
          ],
          [projects, [options.projectRows]],
        ]),
        update: new Map<unknown, UpdateOutcome[]>([
          [projects, [options.projectRowCount ?? options.projectRows.length]],
          [tasks, [options.taskRowCount ?? 0]],
          [timeEntries, [options.entryRowCount ?? 0]],
          [workspaceOrganizations, [1]],
        ]),
      });
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([
          [
            workspaceOrganizations,
            [[aggregateRow({ id: options.orgId, isArchived: true })]],
          ],
        ]),
      });
      wireTransaction(db, tx);
      return { tx, db };
    }

    it('cascades the archive across projects, tasks, and running entries', async () => {
      const { tx, db } = archiveHarness({
        orgId: 'org-1',
        isArchived: false,
        projectRows: [{ id: 'p-1' }, { id: 'p-2' }],
        projectRowCount: 2,
        taskRowCount: 7,
        entryRowCount: 1,
      });
      const service = serviceOf(db.executor);

      const result = await service.archiveOrganization(adminUser, 'org-1');

      expect(result).toMatchObject({
        affectedProjects: 2,
        affectedTasks: 7,
        stoppedRunningEntries: 1,
        organization: expect.objectContaining({
          id: 'org-1',
          isArchived: true,
        }),
      });

      const updateTables = tx.executor.update.mock.calls.map((call) => call[0]);
      expect(updateTables).toEqual([
        tasks,
        timeEntries,
        projects,
        workspaceOrganizations,
      ]);
      const projectUpdateChain = lastChain(tx, projects, 'update');
      expect(projectUpdateChain.set).toHaveBeenCalledWith(
        expect.objectContaining({ isActive: false }),
      );
      const taskUpdateChain = lastChain(tx, tasks, 'update');
      expect(taskUpdateChain.set).toHaveBeenCalledWith(
        expect.objectContaining({ isActive: false }),
      );
      const taskWhereText = collectSqlText(
        taskUpdateChain.where.mock.calls[0][0],
      );
      expect(taskWhereText).toContain('project_id');
      // The archive reaches every project of the organization and only
      // active tasks: projects archived earlier also lose their active
      // tasks, and the counter reflects real transitions. No per-project
      // subquery is consulted, so the projects select below is the plain
      // id fetch and never carries an is_active condition.
      expect(taskWhereText).toContain('is_active');
      const projectSelectChains = tx.chains.get(chainKey(projects, 'select'))!;
      expect(projectSelectChains).toHaveLength(1);
      expect(
        collectSqlText(projectSelectChains[0]!.where.mock.calls[0][0]),
      ).not.toContain('is_active');
      const orgUpdateChain = lastChain(tx, workspaceOrganizations, 'update');
      expect(orgUpdateChain.set).toHaveBeenCalledWith(
        expect.objectContaining({ isArchived: true }),
      );
    });

    it('is idempotent for an already archived organization', async () => {
      const { tx, db } = archiveHarness({
        orgId: 'org-1',
        isArchived: true,
        projectRows: [],
      });
      const service = serviceOf(db.executor);

      const result = await service.archiveOrganization(adminUser, 'org-1');

      expect(result).toMatchObject({
        affectedProjects: 0,
        affectedTasks: 0,
        stoppedRunningEntries: 0,
      });
      expect(tx.executor.update).not.toHaveBeenCalled();
    });

    it('archives an organization without projects without touching tasks or entries', async () => {
      const { tx, db } = archiveHarness({
        orgId: 'org-1',
        isArchived: false,
        projectRows: [],
        projectRowCount: 0,
      });
      const service = serviceOf(db.executor);

      const result = await service.archiveOrganization(adminUser, 'org-1');

      expect(result).toMatchObject({
        affectedProjects: 0,
        affectedTasks: 0,
        stoppedRunningEntries: 0,
      });
      const updateTables = tx.executor.update.mock.calls.map((call) => call[0]);
      expect(updateTables).toEqual([projects, workspaceOrganizations]);
    });

    it('rejects archiving an unknown organization with 404', async () => {
      const tx = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
      });
      const db = createExecutor({});
      wireTransaction(db, tx);
      const service = serviceOf(db.executor);

      await expect(
        service.archiveOrganization(adminUser, 'missing-org'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(tx.executor.update).not.toHaveBeenCalled();
    });
  });

  describe('deleteOrganization', () => {
    type DeleteOrgRow = {
      id: string;
      classification: 'allowed' | 'external' | 'manual';
      normalizedLogin: string | null;
      isArchived: boolean;
    };

    function deletionHarness(options: {
      orgRow: DeleteOrgRow;
      projectRows?: Array<{ id: string }>;
      invoicedEntryRow?: unknown;
      invoicedInvoiceRow?: unknown;
    }) {
      const projectRows = options.projectRows ?? [];
      const tx = createExecutor({
        select: new Map<unknown, unknown[]>([
          [workspaceOrganizations, [[options.orgRow]]],
          [projects, [projectRows]],
          [tasks, [[]]],
          [
            timeEntries,
            // First plan feeds the FOR UPDATE lock over the deletion scope,
            // second the invoiced-entry recheck that must run under it.
            [[], options.invoicedEntryRow ? [options.invoicedEntryRow] : []],
          ],
          [
            invoices,
            [options.invoicedInvoiceRow ? [options.invoicedInvoiceRow] : []],
          ],
        ]),
        delete: new Map<unknown, number[]>([
          [timeEntries, [5]],
          [tasks, [3]],
          [projectExternalRefs, [0]],
          [projects, [projectRows.length]],
          [workspaceGitHubInstallations, [1]],
          [workspaceGitHubOrganizations, [1]],
          [workspaceOrganizations, [1]],
        ]),
      });
      const db = createExecutor({});
      wireTransaction(db, tx);
      return { tx, db };
    }

    it('deletes an archived organization with all dependent data', async () => {
      const { tx, db } = deletionHarness({
        orgRow: {
          id: 'org-1',
          classification: 'external',
          normalizedLogin: 'beta-labs',
          isArchived: true,
        },
        projectRows: [{ id: 'p-1' }, { id: 'p-2' }],
      });
      const service = serviceOf(db.executor);

      const result = await service.deleteOrganization(adminUser, 'org-1');

      expect(result).toEqual({
        deletedProjects: 2,
        deletedTasks: 3,
        deletedTimeEntries: 5,
      });
      expect(deleteTables(tx.executor)).toEqual([
        timeEntries,
        tasks,
        projectExternalRefs,
        projects,
        workspaceOrganizations,
      ]);
      const projectSelectWhere = collectSqlText(
        lastChain(tx, projects, 'select').where.mock.calls[0][0],
      );
      expect(projectSelectWhere).toContain('org-1');
      expect(projectSelectWhere).toContain('workspace-1');
      const entryLockChain = firstChain(tx, timeEntries, 'select');
      expect(entryLockChain.for).toHaveBeenCalledWith('update');
      expect(entryLockChain.orderBy).toHaveBeenCalledWith(timeEntries.id);
    });

    it('removes installations and the allow-list policy row for allowed organizations', async () => {
      const { tx, db } = deletionHarness({
        orgRow: {
          id: 'org-1',
          classification: 'allowed',
          // Canonical mixed-case spelling: installations persist the
          // normalized login, so the delete key must not keep the case.
          normalizedLogin: 'Acme-Corp',
          isArchived: true,
        },
      });
      const service = serviceOf(db.executor);

      const result = await service.deleteOrganization(adminUser, 'org-1');

      expect(result).toEqual({
        deletedProjects: 0,
        deletedTasks: 0,
        deletedTimeEntries: 0,
      });
      expect(deleteTables(tx.executor)).toEqual([
        workspaceGitHubInstallations,
        workspaceGitHubOrganizations,
        workspaceOrganizations,
      ]);
      const installationWhereText = collectSqlText(
        lastChain(tx, workspaceGitHubInstallations, 'delete').where.mock
          .calls[0][0],
      );
      expect(installationWhereText).toContain('acme-corp');
      expect(installationWhereText).not.toContain('Acme-Corp');
    });

    it('refuses deletion while the organization is still active', async () => {
      const { tx, db } = deletionHarness({
        orgRow: {
          id: 'org-1',
          classification: 'manual',
          normalizedLogin: null,
          isArchived: false,
        },
      });
      const service = serviceOf(db.executor);

      await expect(
        service.deleteOrganization(adminUser, 'org-1'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.executor.delete).not.toHaveBeenCalled();
    });

    it('refuses deletion when time entries are attached to invoices', async () => {
      const { tx, db } = deletionHarness({
        orgRow: {
          id: 'org-1',
          classification: 'manual',
          normalizedLogin: null,
          isArchived: true,
        },
        projectRows: [{ id: 'p-1' }],
        invoicedEntryRow: { id: 'entry-1' },
      });
      const service = serviceOf(db.executor);

      await expect(
        service.deleteOrganization(adminUser, 'org-1'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.executor.delete).not.toHaveBeenCalled();
    });

    it('refuses deletion when an invoice is linked to one of the projects', async () => {
      const { tx, db } = deletionHarness({
        orgRow: {
          id: 'org-1',
          classification: 'manual',
          normalizedLogin: null,
          isArchived: true,
        },
        projectRows: [{ id: 'p-1' }],
        invoicedInvoiceRow: { id: 'invoice-1' },
      });
      const service = serviceOf(db.executor);

      await expect(
        service.deleteOrganization(adminUser, 'org-1'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.executor.delete).not.toHaveBeenCalled();
    });

    it('rejects deletion of an unknown organization with 404', async () => {
      const tx = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
      });
      const db = createExecutor({});
      wireTransaction(db, tx);
      const service = serviceOf(db.executor);

      await expect(
        service.deleteOrganization(adminUser, 'missing-org'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(tx.executor.delete).not.toHaveBeenCalled();
    });
  });

  describe('convertToAllowed', () => {
    function conversionHarness(options: {
      orgRow: {
        id: string;
        classification: 'allowed' | 'external' | 'manual';
        normalizedLogin: string | null;
        avatarUrl?: string | null;
      };
      lockedRow?: {
        id: string;
        classification: 'allowed' | 'external' | 'manual';
        normalizedLogin: string | null;
        avatarUrl?: string | null;
      };
      policyRow?: { id: string; organizationId: string | null };
      summaryRows?: unknown[];
    }) {
      const summaryRows = options.summaryRows ?? [
        aggregateRow({
          id: 'org-1',
          classification: 'allowed',
          normalizedLogin: 'acme-corp',
          displayNameOverride: null,
        }),
      ];
      const tx = createExecutor({
        select: new Map<unknown, unknown[]>([
          [workspaceOrganizations, [[options.lockedRow ?? options.orgRow]]],
          [
            workspaceGitHubOrganizations,
            [options.policyRow ? [options.policyRow] : []],
          ],
        ]),
        update: new Map<unknown, UpdateOutcome[]>([
          [workspaceOrganizations, [1]],
        ]),
      });
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([
          [workspaceOrganizations, [[options.orgRow], summaryRows]],
        ]),
      });
      wireTransaction(db, tx);
      return { tx, db };
    }

    it('promotes an external organization and returns the installation setup payload', async () => {
      const { tx, db } = conversionHarness({
        orgRow: {
          id: 'org-1',
          classification: 'external',
          normalizedLogin: 'acme-corp',
        },
      });
      const githubOrganizations = githubOrganizationsStub();
      const githubInstallations = githubInstallationsStub();
      const service = serviceOf(
        db.executor,
        undefined,
        githubOrganizations,
        githubInstallations,
      );

      const result = await service.convertToAllowed(adminUser, 'org-1');

      expect(
        githubOrganizations.validateOrganizationVisible,
      ).toHaveBeenCalledWith(adminUser, 'acme-corp');
      expect(result.organization).toMatchObject({
        id: 'org-1',
        classification: 'allowed',
      });
      expect(result.installationSetup).toMatchObject({
        state: 'a'.repeat(43),
        expiresAt: '2026-06-02T12:00:00.000Z',
      });
      expect(githubInstallations.setup).toHaveBeenCalledWith(adminUser, {
        organizationLogin: 'Acme-Corp',
      });

      const policyChain = lastChain(tx, workspaceGitHubOrganizations, 'insert');
      expect(policyChain.values).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: 'workspace-1',
          organizationLogin: 'Acme-Corp',
          normalizedLogin: 'acme-corp',
          organizationId: 'org-1',
          createdByUserId: 'admin-1',
        }),
      );
      const classificationChain = lastChain(
        tx,
        workspaceOrganizations,
        'update',
      );
      expect(classificationChain.set).toHaveBeenCalledWith(
        expect.objectContaining({
          classification: 'allowed',
          avatarUrl: 'https://avatars.githubusercontent.com/u/acme',
        }),
      );
    });

    it('keeps the previously stored avatar when validation returns none', async () => {
      const { tx, db } = conversionHarness({
        orgRow: {
          id: 'org-1',
          classification: 'external',
          normalizedLogin: 'acme-corp',
          avatarUrl: 'https://avatars.githubusercontent.com/u/acme-old',
        },
      });
      const service = serviceOf(
        db.executor,
        undefined,
        githubOrganizationsStub({
          validateOrganizationVisible: vi.fn().mockResolvedValue({
            login: 'Acme-Corp',
            avatarUrl: null,
          }),
        }),
      );

      await service.convertToAllowed(adminUser, 'org-1');

      const updateChain = lastChain(tx, workspaceOrganizations, 'update');
      expect(updateChain.set).toHaveBeenCalledWith(
        expect.objectContaining({
          classification: 'allowed',
          avatarUrl: 'https://avatars.githubusercontent.com/u/acme-old',
        }),
      );
    });

    it('returns the conversion with a null installation setup when setup fails', async () => {
      const { tx, db } = conversionHarness({
        orgRow: {
          id: 'org-1',
          classification: 'external',
          normalizedLogin: 'acme-corp',
        },
      });
      const githubInstallations = githubInstallationsStub({
        setup: vi
          .fn()
          .mockRejectedValue(
            new ServiceUnavailableException('setup is unavailable'),
          ),
      });
      const service = serviceOf(
        db.executor,
        undefined,
        githubOrganizationsStub(),
        githubInstallations,
      );

      const result = await service.convertToAllowed(adminUser, 'org-1');

      expect(result.installationSetup).toBeNull();
      expect(result.organization).toMatchObject({
        id: 'org-1',
        classification: 'allowed',
      });
      expect(tx.executor.update).toHaveBeenCalledWith(workspaceOrganizations);
    });

    it('reuses an existing policy row instead of duplicating it', async () => {
      const { tx, db } = conversionHarness({
        orgRow: {
          id: 'org-1',
          classification: 'external',
          normalizedLogin: 'acme-corp',
        },
        policyRow: { id: 'policy-1', organizationId: 'org-1' },
      });
      const service = serviceOf(db.executor);

      await service.convertToAllowed(adminUser, 'org-1');

      expect(tx.executor.insert).not.toHaveBeenCalled();
      const updateChain = lastChain(tx, workspaceOrganizations, 'update');
      expect(updateChain.set).toHaveBeenCalledWith(
        expect.objectContaining({ classification: 'allowed' }),
      );
    });

    it('returns the current state without duplicating records when already allowed', async () => {
      const { tx, db } = conversionHarness({
        orgRow: {
          id: 'org-1',
          classification: 'allowed',
          normalizedLogin: 'acme-corp',
        },
      });
      const githubOrganizations = githubOrganizationsStub();
      const githubInstallations = githubInstallationsStub();
      const service = serviceOf(
        db.executor,
        undefined,
        githubOrganizations,
        githubInstallations,
      );

      const result = await service.convertToAllowed(adminUser, 'org-1');

      expect(result).toMatchObject({
        organization: { id: 'org-1', classification: 'allowed' },
        installationSetup: null,
      });
      expect(tx.executor.transaction).not.toHaveBeenCalled();
      expect(tx.executor.update).not.toHaveBeenCalled();
      expect(
        githubOrganizations.validateOrganizationVisible,
      ).not.toHaveBeenCalled();
      expect(githubInstallations.setup).not.toHaveBeenCalled();
    });

    it('returns the unconverted state without mutation when a concurrent convert wins the race', async () => {
      const { tx, db } = conversionHarness({
        orgRow: {
          id: 'org-1',
          classification: 'external',
          normalizedLogin: 'acme-corp',
        },
        lockedRow: {
          id: 'org-1',
          classification: 'allowed',
          normalizedLogin: 'acme-corp',
        },
      });
      const githubOrganizations = githubOrganizationsStub();
      const githubInstallations = githubInstallationsStub();
      const service = serviceOf(
        db.executor,
        undefined,
        githubOrganizations,
        githubInstallations,
      );

      const result = await service.convertToAllowed(adminUser, 'org-1');

      expect(result).toMatchObject({
        organization: { id: 'org-1', classification: 'allowed' },
        installationSetup: null,
      });
      expect(db.executor.transaction).toHaveBeenCalled();
      expect(tx.executor.update).not.toHaveBeenCalled();
      expect(tx.executor.insert).not.toHaveBeenCalled();
      expect(githubInstallations.setup).not.toHaveBeenCalled();
    });

    it('rejects promotion of a manual organization with 409', async () => {
      const { tx, db } = conversionHarness({
        orgRow: {
          id: 'org-1',
          classification: 'manual',
          normalizedLogin: null,
        },
      });
      const service = serviceOf(db.executor);

      await expect(
        service.convertToAllowed(adminUser, 'org-1'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.executor.transaction).not.toHaveBeenCalled();
    });

    it('rejects an unknown organization with 404', async () => {
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
      });
      const service = serviceOf(db.executor);

      await expect(
        service.convertToAllowed(adminUser, 'missing-org'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('maps membership validation failure to a 422 and leaves the org external', async () => {
      const { tx, db } = conversionHarness({
        orgRow: {
          id: 'org-1',
          classification: 'external',
          normalizedLogin: 'acme-corp',
        },
      });
      const githubOrganizations = githubOrganizationsStub({
        validateOrganizationVisible: vi.fn().mockRejectedValue(
          new BadRequestException({
            code: 'workspace_github_organization_not_visible',
            error: 'BadRequest',
            message:
              'GitHub organization is not visible to your connected account',
            recovery: { organizationLogin: 'acme-corp' },
          }),
        ),
      });
      const service = serviceOf(db.executor, undefined, githubOrganizations);

      await expect(
        service.convertToAllowed(adminUser, 'org-1'),
      ).rejects.toMatchObject({
        status: 422,
        response: {
          code: 'organization_promotion_membership_denied',
          message:
            'GitHub organization is not visible to your connected account',
        },
      });
      expect(tx.executor.update).not.toHaveBeenCalled();
      expect(tx.executor.insert).not.toHaveBeenCalled();
    });

    it.each([
      [
        'workspace_github_organization_connection_required',
        'organization_promotion_connection_required',
        'Authorize your GitHub account before promoting this organization',
      ],
      [
        'workspace_github_organization_permission_required',
        'organization_promotion_oauth_permission_required',
        'Allow GitHub organization access before promoting this organization',
      ],
      [
        'workspace_github_organization_oauth_access_blocked',
        'organization_promotion_oauth_access_blocked',
        'GitHub organization restricts OAuth access. Request approval from an organization owner.',
      ],
    ])(
      'maps %s to its promotion 422 category and leaves the org external',
      async (
        upstreamCode: string,
        expectedCode: string,
        expectedMessage: string,
      ) => {
        const { tx, db } = conversionHarness({
          orgRow: {
            id: 'org-1',
            classification: 'external',
            normalizedLogin: 'acme-corp',
          },
        });
        const githubOrganizations = githubOrganizationsStub({
          validateOrganizationVisible: vi.fn().mockRejectedValue(
            new BadRequestException({
              code: upstreamCode,
              error: 'BadRequest',
              message: `Upstream failure: ${upstreamCode}`,
            }),
          ),
        });
        const service = serviceOf(db.executor, undefined, githubOrganizations);

        await expect(
          service.convertToAllowed(adminUser, 'org-1'),
        ).rejects.toMatchObject({
          status: 422,
          response: { code: expectedCode, message: expectedMessage },
        });
        expect(tx.executor.update).not.toHaveBeenCalled();
        expect(tx.executor.insert).not.toHaveBeenCalled();
      },
    );

    it('distinguishes transient provider failures from permission issues', async () => {
      const { db } = conversionHarness({
        orgRow: {
          id: 'org-1',
          classification: 'external',
          normalizedLogin: 'acme-corp',
        },
      });
      const service = serviceOf(
        db.executor,
        undefined,
        githubOrganizationsStub({
          validateOrganizationVisible: vi
            .fn()
            .mockRejectedValue(new ServiceUnavailableException('GitHub down')),
        }),
      );

      await expect(
        service.convertToAllowed(adminUser, 'org-1'),
      ).rejects.toMatchObject({
        status: 422,
        response: { code: 'organization_promotion_provider_unavailable' },
      });
    });

    it('requires the admin role before reading or converting', async () => {
      const members = membersStub();
      members.requireAdmin.mockRejectedValue(new Error('admin required'));
      const { db } = conversionHarness({
        orgRow: {
          id: 'org-1',
          classification: 'external',
          normalizedLogin: 'acme-corp',
        },
      });
      const service = serviceOf(db.executor, members);

      await expect(
        service.convertToAllowed(adminUser, 'org-1'),
      ).rejects.toThrow('admin required');
      expect(members.requireAdmin).toHaveBeenCalledWith(
        'admin-1',
        'workspace-1',
      );
    });
  });

  describe('unlinkAllowList', () => {
    function unlinkHarness(options: {
      orgRow: {
        id: string;
        classification: 'allowed' | 'external' | 'manual';
        normalizedLogin: string | null;
      };
      summaryRows?: unknown[];
    }) {
      const tx = createExecutor({
        select: new Map<unknown, unknown[]>([
          [workspaceOrganizations, [[options.orgRow]]],
        ]),
        delete: new Map<unknown, number[]>([
          [workspaceGitHubInstallations, [1]],
          [workspaceGitHubOrganizations, [1]],
        ]),
        update: new Map<unknown, UpdateOutcome[]>([
          [workspaceOrganizations, [1]],
        ]),
      });
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([
          [
            workspaceOrganizations,
            [
              [
                aggregateRow({
                  id: options.orgRow.id,
                  classification: 'external',
                  normalizedLogin: options.orgRow.normalizedLogin,
                  displayNameOverride: 'Acme Corp',
                  projectCount: 2,
                }),
              ],
            ],
          ],
        ]),
      });
      wireTransaction(db, tx);
      return { tx, db };
    }

    it('deletes the policy row and installations and flips classification to external', async () => {
      const { tx, db } = unlinkHarness({
        orgRow: {
          id: 'org-1',
          classification: 'allowed',
          normalizedLogin: 'acme-corp',
        },
      });
      const service = serviceOf(db.executor);

      const result = await service.unlinkAllowList(adminUser, 'org-1');

      expect(result).toMatchObject({
        id: 'org-1',
        classification: 'external',
      });
      expect(tx.executor.delete).toHaveBeenCalledTimes(2);
      expect(deleteTables(tx.executor)).toEqual([
        workspaceGitHubInstallations,
        workspaceGitHubOrganizations,
      ]);
      const updateChain = lastChain(tx, workspaceOrganizations, 'update');
      expect(updateChain.set).toHaveBeenCalledWith(
        expect.objectContaining({ classification: 'external' }),
      );
    });

    it('matches installations of a mixed-case owner by the normalized login', async () => {
      const { tx, db } = unlinkHarness({
        orgRow: {
          id: 'org-1',
          classification: 'allowed',
          normalizedLogin: 'Acme-Corp',
        },
      });
      const service = serviceOf(db.executor);

      await service.unlinkAllowList(adminUser, 'org-1');

      expect(tx.executor.delete).toHaveBeenCalledTimes(2);
      const installationWhereText = collectSqlText(
        lastChain(tx, workspaceGitHubInstallations, 'delete').where.mock
          .calls[0][0],
      );
      expect(installationWhereText).toContain('acme-corp');
      expect(installationWhereText).not.toContain('Acme-Corp');
    });

    it('leaves projects, tasks and time entries untouched', async () => {
      const { tx, db } = unlinkHarness({
        orgRow: {
          id: 'org-1',
          classification: 'allowed',
          normalizedLogin: 'acme-corp',
        },
      });
      const service = serviceOf(db.executor);

      await service.unlinkAllowList(adminUser, 'org-1');

      expect(deleteTables(tx.executor)).not.toContain(projects);
      expect(deleteTables(tx.executor)).not.toContain(tasks);
      expect(deleteTables(tx.executor)).not.toContain(timeEntries);
      expect(deleteTables(tx.executor)).not.toContain(projectExternalRefs);
    });

    it('rejects unlinking an organization that is not allowed with 409', async () => {
      const { tx, db } = unlinkHarness({
        orgRow: {
          id: 'org-1',
          classification: 'external',
          normalizedLogin: 'beta-labs',
        },
      });
      const service = serviceOf(db.executor);

      await expect(
        service.unlinkAllowList(adminUser, 'org-1'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.executor.delete).not.toHaveBeenCalled();
      expect(tx.executor.update).not.toHaveBeenCalled();
    });

    it('rejects an unknown organization with 404', async () => {
      const tx = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
      });
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
      });
      wireTransaction(db, tx);
      const service = serviceOf(db.executor);

      await expect(
        service.unlinkAllowList(adminUser, 'missing-org'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('listOrganizations classification visibility', () => {
    it('keeps non-external organizations in the list regardless of project counts', async () => {
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
      });
      const service = serviceOf(db.executor);

      await service.listOrganizations(adminUser, listQuery({}));

      const havingText = collectSqlText(
        lastChain(db, workspaceOrganizations).having.mock.calls[0][0],
      );
      expect(havingText).toContain('classification <> external or');
    });

    it('requires an external-referenced project before an external organization is listed', async () => {
      const db = createExecutor({
        select: new Map<unknown, unknown[]>([[workspaceOrganizations, [[]]]]),
      });
      const service = serviceOf(db.executor);

      await service.listOrganizations(adminUser, listQuery({}));

      const havingText = collectSqlText(
        lastChain(db, workspaceOrganizations).having.mock.calls[0][0],
      );
      expect(havingText).toContain('filter (where exists');
      expect(havingText).toContain('project_external_refs');
      expect(havingText).toContain('project_id');
      // Managed-only projects alone must not keep an external org listed.
      expect(havingText).not.toContain('count(id) > 0');
    });
  });
});
