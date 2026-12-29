import { createTestQueryClient } from '@/test/query-client';
import { invalidateQueryKeys } from '@/composables/query';
import { QueryObserver } from '@tanstack/vue-query';
import { describe, expect, it, vi } from 'vitest';
import { cancelAndInvalidateOrganizationUnarchive } from '@/composables/organizations/organization-unarchive-refresh';

import {
  adminDashboardKeys,
  adminInvoicesKeys,
  adminMutationInvalidationKeys,
  adminOrganizationsKeys,
  adminProjectsKeys,
  adminSettingsKeys,
  normalizeEligibleEntriesQuery,
  normalizeInvoiceListQuery,
  normalizeTimeReportQuery,
  reportsKeys,
  type AdminServerStateScope,
} from './query-keys';

const scope: AdminServerStateScope = {
  role: 'admin',
  userId: 'user-1',
  workspaceId: 'workspace-1',
};

describe('admin-web query keys', () => {
  it('normalizes report data query scope', () => {
    expect(
      normalizeTimeReportQuery({
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-08T00:00:00.000Z',
        groupBy: ['project'],
        limit: 100,
        organizationIds: ['org-1'],
        page: 2,
        projectIds: ['project-1'],
        search: 'reports',
        sortBy: 'lastStartedAt',
        sortOrder: 'desc',
        userId: 'member-1',
      }),
    ).toEqual({
      dateFrom: '2026-05-01T00:00:00.000Z',
      dateTo: '2026-05-08T00:00:00.000Z',
      groupBy: ['project'],
      limit: 100,
      organizationIds: ['org-1'],
      page: 2,
      projectIds: ['project-1'],
      search: 'reports',
      sortBy: 'lastStartedAt',
      sortOrder: 'desc',
      userId: 'member-1',
    });
  });

  it('normalizes report projectIds order-insensitively', () => {
    expect(
      normalizeTimeReportQuery({ projectIds: ['project-b', 'project-a'] }),
    ).toEqual(normalizeTimeReportQuery({ projectIds: ['project-a', 'project-b'] }));
  });

  it('normalizes report organizationIds order-insensitively', () => {
    expect(
      normalizeTimeReportQuery({ organizationIds: ['org-b', 'org-a'] }),
    ).toEqual(normalizeTimeReportQuery({ organizationIds: ['org-a', 'org-b'] }));
  });

  it('normalizes an empty report project selection to null', () => {
    expect(normalizeTimeReportQuery({ projectIds: [] }).projectIds).toBeNull();
  });

  it('normalizes an empty report organization selection to null', () => {
    expect(
      normalizeTimeReportQuery({ organizationIds: [] }).organizationIds,
    ).toBeNull();
  });

  it('includes role/user/workspace scope and report filters in keys', () => {
    expect(reportsKeys.time(scope, { groupBy: ['project'], page: 1 })).toEqual([
      'admin-web',
      { role: 'admin', userId: 'user-1', workspaceId: 'workspace-1' },
      'reports',
      'visibility',
      [],
      [],
      'time',
      {
        dateFrom: null,
        dateTo: null,
        groupBy: ['project'],
        limit: null,
        organizationIds: null,
        page: 1,
        projectIds: null,
        search: null,
        sortBy: null,
        sortOrder: null,
        userId: null,
      },
    ]);
  });

  it('separates retained report rows when the allowed project scope changes', () => {
    const query = { groupBy: ['project'] as 'project'[], page: 1 };

    expect(reportsKeys.time(scope, query, ['project-b', 'project-a'])).not.toEqual(
      reportsKeys.time(scope, query, ['project-a']),
    );
    expect(reportsKeys.time(scope, query, ['project-b', 'project-a'])).toEqual(
      reportsKeys.time(scope, query, ['project-a', 'project-b']),
    );
  });

  it('encodes the organization scope in the visibility key', () => {
    expect(reportsKeys.visibility(scope, ['project-1'], ['org-1'])).toEqual([
      'admin-web',
      { role: 'admin', userId: 'user-1', workspaceId: 'workspace-1' },
      'reports',
      'visibility',
      ['project-1'],
      ['org-1'],
    ]);

    // An organization-only change must still split the retained-row scope, so
    // cached rows from one organization scope never survive into another.
    expect(
      reportsKeys.visibility(scope, ['project-1'], ['org-1']),
    ).not.toEqual(reportsKeys.visibility(scope, ['project-1'], ['org-2']));
    expect(
      reportsKeys.visibility(scope, ['project-1'], ['org-2', 'org-1']),
    ).toEqual(reportsKeys.visibility(scope, ['project-1'], ['org-1', 'org-2']));
  });

  it('passes the organization scope through the time key visibility prefix', () => {
    const query = { groupBy: ['project'] as 'project'[], page: 1 };

    expect(reportsKeys.time(scope, query, ['project-1'], ['org-1'])).toEqual([
      ...reportsKeys.visibility(scope, ['project-1'], ['org-1']),
      'time',
      normalizeTimeReportQuery(query),
    ]);
    expect(
      reportsKeys.time(scope, query, ['project-1'], ['org-1']),
    ).not.toEqual(reportsKeys.time(scope, query, ['project-1'], ['org-2']));
  });

  it('provides dashboard and settings keys', () => {
    expect(
      adminDashboardKeys.overview(scope, {
        dateFrom: '2026-05-04T00:00:00.000Z',
        dateTo: '2026-05-07T12:00:00.000Z',
      }),
    ).toContainEqual({
      dateFrom: '2026-05-04T00:00:00.000Z',
      dateTo: '2026-05-07T12:00:00.000Z',
    });
    expect(adminSettingsKeys.workspaceSettings(scope)).toEqual([
      'admin-web',
      { role: 'admin', userId: 'user-1', workspaceId: 'workspace-1' },
      'settings',
      'workspace-settings',
    ]);
    expect(adminSettingsKeys.githubConnection(scope)).toEqual([
      'admin-web',
      { role: 'admin', userId: 'user-1', workspaceId: 'workspace-1' },
      'settings',
      'github-connection',
    ]);
    expect(adminSettingsKeys.availableGitHubOrganizations(scope)).toEqual([
      'admin-web',
      { role: 'admin', userId: 'user-1', workspaceId: 'workspace-1' },
      'settings',
      'available-github-organizations',
    ]);
  });

  it('provides targeted invalidation keys after mutations', () => {
    expect(adminMutationInvalidationKeys.afterProjectMutation(scope)).toEqual([
      adminProjectsKeys.all(scope),
      adminDashboardKeys.all(scope),
      reportsKeys.all(scope),
    ]);
    expect(adminMutationInvalidationKeys.afterSettingsSave(scope)).toEqual([
      adminSettingsKeys.all(scope),
    ]);
  });

  it('normalizes invoice list and eligible-entries queries', () => {
    expect(
      normalizeInvoiceListQuery({
        dateFrom: '2026-04-01',
        dateTo: '2026-04-30',
        limit: 50,
        page: 2,
        projectId: 'project-1',
        search: 'april',
        status: 'draft',
      }),
    ).toEqual({
      groupId:null,
      dateFrom: '2026-04-01',
      dateTo: '2026-04-30',
      limit: 50,
      page: 2,
      projectId: 'project-1',
      search: 'april',
      status: 'draft',
    });
    expect(
      normalizeEligibleEntriesQuery({
        dateFrom: '2026-04-01',
        dateTo: '2026-04-30',
        projectId: 'project-1',
        roundingStepMinutes: 15,
      }),
    ).toEqual({
      invoiceId:null,
      dateFrom: '2026-04-01',
      dateTo: '2026-04-30',
      projectId: 'project-1',
      roundingStepMinutes: 15,
    });
    expect(normalizeEligibleEntriesQuery()).toEqual({
      invoiceId:null,
      dateFrom: null,
      dateTo: null,
      projectId: null,
      roundingStepMinutes: null,
    });
  });

  it('provides invoice keys with normalized queries and ids', () => {
    const scopedKeys = [
      'admin-web',
      { role: 'admin', userId: 'user-1', workspaceId: 'workspace-1' },
      'invoices',
    ];

    expect(adminInvoicesKeys.all(scope)).toEqual(scopedKeys);
    expect(
      adminInvoicesKeys.list(scope, { page: 2, status: 'sent' }),
    ).toEqual([
      ...scopedKeys,
      'list',
      {
        groupId:null,
        dateFrom: null,
        dateTo: null,
        limit: null,
        page: 2,
        projectId: null,
        search: null,
        status: 'sent',
      },
    ]);
    expect(adminInvoicesKeys.detail(scope, 'invoice-1')).toEqual([
      ...scopedKeys,
      'detail',
      'invoice-1',
    ]);
    expect(adminInvoicesKeys.defaults(scope)).toEqual([
      ...scopedKeys,
      'defaults',
    ]);
    expect(adminInvoicesKeys.stats(scope)).toEqual([
      ...scopedKeys,
      'stats',
    ]);
    expect(
      adminInvoicesKeys.eligibleEntries(scope, {
        dateFrom: '2026-04-01',
        dateTo: '2026-04-30',
        roundingStepMinutes: 5,
      }),
    ).toEqual([
      ...scopedKeys,
      'eligible-entries',
      {
        invoiceId:null,
        dateFrom: '2026-04-01',
        dateTo: '2026-04-30',
        projectId: null,
        roundingStepMinutes: 5,
      },
    ]);
  });

  it('invalidates invoice queries after invoice mutations', () => {
    expect(adminMutationInvalidationKeys.afterInvoiceMutation(scope)).toEqual([
      adminInvoicesKeys.all(scope),
    ]);
  });

  it('provides organization keys scoped by workspace', () => {
    expect(adminOrganizationsKeys.all(scope)).toEqual([
      'admin-web',
      { role: 'admin', userId: 'user-1', workspaceId: 'workspace-1' },
      'organizations',
    ]);
    expect(adminOrganizationsKeys.list(scope)).toEqual([
      ...adminOrganizationsKeys.all(scope),
      'list',
    ]);
  });

  it('invalidates organization and project caches after organization mutations', async () => {
    const client = createTestQueryClient();
    const changed = [
      adminOrganizationsKeys.all(scope),
      adminProjectsKeys.list(scope),
      adminProjectsKeys.summary(scope),
    ];
    const unchanged = [
      adminOrganizationsKeys.all({ ...scope, workspaceId: 'other-workspace' }),
      adminSettingsKeys.workspace(scope),
    ];
    for (const key of [...changed, ...unchanged]) client.setQueryData(key, {});
    await invalidateQueryKeys(
      client,
      adminMutationInvalidationKeys.afterOrganizationMutation(scope),
    );
    for (const key of changed) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    }
    for (const key of unchanged) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    }
  });

  it('cancels then invalidates the four restore prefixes exactly once in the original scope', async () => {
    const client = createTestQueryClient();
    const prefixes = [
      adminOrganizationsKeys.all(scope),
      adminProjectsKeys.all(scope),
      adminDashboardKeys.all(scope),
      reportsKeys.all(scope),
    ];
    const changed = [
      adminOrganizationsKeys.list(scope),
      adminProjectsKeys.list(scope),
      adminProjectsKeys.summary(scope),
      adminDashboardKeys.overview(scope, { dateFrom: '2026-05-01' }),
      adminDashboardKeys.overview(scope, { dateFrom: '2026-05-08' }),
      reportsKeys.visibility(scope, ['project-1'], ['org-1']),
      reportsKeys.time(scope, { groupBy: ['project'], page: 1 }, ['project-1'], ['org-1']),
      reportsKeys.time(scope, { groupBy: ['project'], page: 2 }, ['project-1'], ['org-1']),
    ];
    const otherScopes = [
      { ...scope, workspaceId: 'workspace-2' },
      { ...scope, userId: 'user-2' },
      { ...scope, role: 'pm' },
    ];
    const unchanged = [
      ...otherScopes.flatMap((other) => [
        adminOrganizationsKeys.list(other),
        adminProjectsKeys.list(other),
        adminDashboardKeys.overview(other),
        reportsKeys.time(other),
      ]),
      adminSettingsKeys.workspace(scope),
      adminInvoicesKeys.list(scope),
    ];
    for (const key of [...changed, ...unchanged]) client.setQueryData(key, {});
    const cancel = vi.spyOn(client, 'cancelQueries');
    const invalidate = vi.spyOn(client, 'invalidateQueries');

    expect(adminMutationInvalidationKeys.afterOrganizationUnarchive(scope)).toEqual(prefixes);
    await cancelAndInvalidateOrganizationUnarchive(client, scope, 'org-1');

    expect(cancel.mock.calls.map(([filters]) => filters)).toEqual(prefixes.map((queryKey) => ({ queryKey })));
    expect(invalidate.mock.calls.map(([filters]) => filters)).toEqual(prefixes.map((queryKey) => ({ queryKey })));
    expect(Math.max(...cancel.mock.invocationCallOrder)).toBeLessThan(Math.min(...invalidate.mock.invocationCallOrder));
    for (const key of changed) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    for (const key of unchanged) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    client.clear();
  });

  it('discards late active and inactive report reads even when transports ignore abort', async () => {
    const client = createTestQueryClient();
    const activeKey = reportsKeys.time(scope, { groupBy: ['project'], page: 1 });
    const inactiveKey = reportsKeys.time(scope, { groupBy: ['project'], page: 2 });
    const otherKey = reportsKeys.time({ ...scope, workspaceId: 'workspace-2' });
    let resolveActive!: (value: string) => void;
    let resolveInactive!: (value: string) => void;
    let resolveOther!: (value: string) => void;
    const activeRequest = new Promise<string>((resolve) => { resolveActive = resolve; });
    const inactiveRequest = new Promise<string>((resolve) => { resolveInactive = resolve; });
    const otherRequest = new Promise<string>((resolve) => { resolveOther = resolve; });
    const readActive = vi.fn().mockReturnValueOnce(activeRequest).mockResolvedValue('fresh active');
    client.setQueryData(activeKey, 'cached active');
    client.setQueryData(inactiveKey, 'cached inactive');
    const observer = new QueryObserver(client, { queryKey: activeKey, queryFn: readActive, staleTime: 0 });
    const unsubscribe = observer.subscribe(() => undefined);
    const pendingInactive = client.fetchQuery({ queryKey: inactiveKey, queryFn: () => inactiveRequest, staleTime: 0 }).catch(() => undefined);
    const pendingOther = client.fetchQuery({ queryKey: otherKey, queryFn: () => otherRequest });

    await cancelAndInvalidateOrganizationUnarchive(client, scope, 'org-1');
    await pendingInactive;
    expect(readActive).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(activeKey)).toBe('fresh active');
    expect(client.getQueryState(inactiveKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(otherKey)?.fetchStatus).toBe('fetching');
    await client.fetchQuery({ queryKey: inactiveKey, queryFn: async () => 'fresh inactive' });
    resolveActive('stale active');
    resolveInactive('stale inactive');
    resolveOther('other result');
    await pendingOther;
    await Promise.resolve();
    expect(client.getQueryData(activeKey)).toBe('fresh active');
    expect(client.getQueryData(inactiveKey)).toBe('fresh inactive');
    expect(client.getQueryData(otherKey)).toBe('other result');
    unsubscribe();
    client.clear();
  });
});

it('separates personal invoice group views and create/edit eligibility', () => {
 expect(adminInvoicesKeys.list({}, {groupId:'ungrouped'})).not.toEqual(adminInvoicesKeys.list({}, {}));
 expect(adminInvoicesKeys.eligibleEntries({}, {invoiceId:'invoice-a'})).not.toEqual(adminInvoicesKeys.eligibleEntries({}, {}));
});


it('group moves refresh every list/detail view but preserve business calculation caches and other users', async () => {
  const client = createTestQueryClient();
  const changed = [adminInvoicesKeys.groups(scope), adminInvoicesKeys.list(scope), adminInvoicesKeys.list(scope, {groupId:'ungrouped'}), adminInvoicesKeys.detail(scope, 'invoice')];
  const unchanged = [adminInvoicesKeys.groups({...scope,userId:'another-user'}), adminInvoicesKeys.stats(scope), adminInvoicesKeys.defaults(scope), adminInvoicesKeys.eligibleEntries(scope), adminInvoicesKeys.list({...scope,userId:'another-user'})];
  for (const key of [...changed,...unchanged]) client.setQueryData(key, {});
  await invalidateQueryKeys(client, adminMutationInvalidationKeys.afterInvoiceGroupMutation(scope));
  for (const key of changed) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  for (const key of unchanged) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
});
