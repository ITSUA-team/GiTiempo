import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h, shallowRef } from 'vue';

import { adminMembersKeys, adminSettingsKeys, type AdminServerStateScope } from '@/lib/query-keys';
import { createTestQueryClient, createTestQueryPlugin } from '@/test/query-client';

import { useGitHubConnectionStatusQuery, useWorkspaceMembersQuery } from './index';

const scope: AdminServerStateScope = {
  role: 'admin',
  userId: 'user-1',
  workspaceId: 'workspace-1',
};

describe('admin-web query composables', () => {
  it('inherits default member freshness, preserves explicit overrides and honors retries and invalidation', async () => {
    const queryClient = createTestQueryClient();
    const listMembers = vi.fn().mockResolvedValue([]);
    let query!: ReturnType<typeof useWorkspaceMembersQuery>;
    function mountQuery(staleTime?: number, gcTime?: number) {
      return mount({
        setup() {
          query = useWorkspaceMembersQuery({
            client: { listMembers },
            enabled: true,
            scope,
            ...(staleTime !== undefined ? { staleTime } : {}),
            ...(gcTime !== undefined ? { gcTime } : {}),
          });
          return () => null;
        },
      }, { global: { plugins: [createTestQueryPlugin(queryClient)] } });
    }

    let wrapper = mountQuery();
    await flushPromises();
    expect(listMembers).toHaveBeenCalledTimes(1);
    wrapper.unmount();
    wrapper = mountQuery();
    await flushPromises();
    expect(listMembers).toHaveBeenCalledTimes(1);
    wrapper.unmount();

    wrapper = mountQuery(0, 1_000);
    await flushPromises();
    expect(listMembers).toHaveBeenCalledTimes(2);
    expect(queryClient.getQueryCache().find({ queryKey: adminMembersKeys.list(scope) })?.options.gcTime).toBe(1_000);
    await query.refetch();
    expect(listMembers).toHaveBeenCalledTimes(3);
    await queryClient.invalidateQueries({ queryKey: adminMembersKeys.list(scope) });
    expect(listMembers).toHaveBeenCalledTimes(4);
    wrapper.unmount();
    queryClient.clear();
  });

  it('loads GitHub connection status with the scoped settings key', async () => {
    const client = {
      getGitHubConnectionStatus: vi.fn().mockResolvedValue({
        capabilities: {
          organizationDiscovery: 'ready',
          personalData: 'ready',
        },
        disconnect: 'allowed',
        oauth: {
          missingScopes: [],
          status: 'authorized',
        },
        status: 'connected',
        account: {
          githubUserId: 'github-user-1',
          login: 'octocat',
          avatarUrl: null,
          connectedAt: '2026-06-18T00:00:00.000Z',
          updatedAt: '2026-06-18T00:00:00.000Z',
        },
      }),
    };
    const queryClient = createTestQueryClient();
    const QueryProbe = defineComponent({
      name: 'GitHubConnectionQueryProbe',
      setup() {
        const enabled = shallowRef(true);
        const scopedState = shallowRef(scope);
        const query = useGitHubConnectionStatusQuery({
          client,
          enabled,
          scope: scopedState,
        });

        return () =>
          h(
            'div',
            { 'data-testid': 'github-connection-query-probe' },
            query.data.value?.status ?? 'pending',
          );
      },
    });

    const wrapper = mount(QueryProbe, {
      global: {
        plugins: [createTestQueryPlugin(queryClient)],
      },
    });
    await flushPromises();

    expect(client.getGitHubConnectionStatus).toHaveBeenCalledTimes(1);
    expect(
      queryClient.getQueryData(adminSettingsKeys.githubConnection(scope)),
    ).toEqual({
      capabilities: {
        organizationDiscovery: 'ready',
        personalData: 'ready',
      },
      disconnect: 'allowed',
      oauth: {
        missingScopes: [],
        status: 'authorized',
      },
      status: 'connected',
      account: {
        githubUserId: 'github-user-1',
        login: 'octocat',
        avatarUrl: null,
        connectedAt: '2026-06-18T00:00:00.000Z',
        updatedAt: '2026-06-18T00:00:00.000Z',
      },
    });
    expect(
      wrapper.get('[data-testid="github-connection-query-probe"]').text(),
    ).toBe('connected');
  });
});
