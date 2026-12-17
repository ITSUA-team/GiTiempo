import { createTestQueryClient } from '@/test/query-client';
import { invalidateQueryKeys } from '@/composables/query';
import { describe, expect, it } from 'vitest';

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
