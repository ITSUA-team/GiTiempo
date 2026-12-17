import { defineComponent, ref, shallowRef } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type {
  GitHubOwner,
  WorkspaceGitHubOrganizationRecoveryPayload,
  WorkspaceGitHubOrganizationResponse,
} from '@gitiempo/shared';
import type { AdminSettingsClient } from '@/services/admin-settings-client';
import { createTestQueryPlugin } from '@/test/query-client';
import { useAdminWorkspaceGitHubOrganizations } from './useAdminWorkspaceGitHubOrganizations';

type WorkspaceGitHubOrganizationsClient = Pick<
  AdminSettingsClient,
  | 'addWorkspaceGitHubOrganization'
  | 'listAvailableGitHubOrganizations'
  | 'listWorkspaceGitHubOrganizations'
  | 'removeWorkspaceGitHubOrganization'
>;

const availableOrganization: GitHubOwner = {
  avatarUrl: null,
  label: 'Octo-Org',
  login: 'Octo-Org',
  type: 'organization',
  url: 'https://github.com/Octo-Org',
};

const otherOrganization: GitHubOwner = {
  avatarUrl: null,
  label: 'Other-Org',
  login: 'Other-Org',
  type: 'organization',
  url: 'https://github.com/Other-Org',
};

const addedOrganization: WorkspaceGitHubOrganizationResponse = {
  createdAt: '2026-05-01T10:00:00.000Z',
  createdByUserId: '44444444-4444-4444-8444-444444444444',
  id: '33333333-3333-4333-8333-333333333333',
  organizationLogin: 'Octo-Org',
  workspaceId: '11111111-1111-4111-8111-111111111111',
};

function createClient(
  overrides: Partial<WorkspaceGitHubOrganizationsClient> = {},
): WorkspaceGitHubOrganizationsClient {
  return {
    addWorkspaceGitHubOrganization: vi.fn().mockResolvedValue(addedOrganization),
    listAvailableGitHubOrganizations: vi.fn().mockResolvedValue({
      items: [availableOrganization],
    }),
    listWorkspaceGitHubOrganizations: vi.fn().mockResolvedValue({ items: [] }),
    removeWorkspaceGitHubOrganization: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function createSubject({
  availableOrganizationsEnabled: isAvailableOrganizationsEnabled = true,
  client = createClient(),
  enabled: isEnabled = true,
  refetchGitHubConnectionStatus,
}: {
  availableOrganizationsEnabled?: boolean;
  client?: WorkspaceGitHubOrganizationsClient;
  enabled?: boolean;
  refetchGitHubConnectionStatus?: () => Promise<void>;
} = {}) {
  let result!: ReturnType<typeof useAdminWorkspaceGitHubOrganizations>;
  const availableOrganizationsEnabled = ref(isAvailableOrganizationsEnabled);
  const enabled = ref(isEnabled);
  const scope = shallowRef({
    role: 'admin' as const,
    userId: 'user-1',
    workspaceId: 'workspace-1',
  });

  mount(
    defineComponent({
      setup() {
        result = useAdminWorkspaceGitHubOrganizations({
          availableOrganizationsEnabled,
          client,
          enabled,
          refetchGitHubConnectionStatus,
          scope,
        });

        return () => null;
      },
    }),
    {
      global: {
        plugins: [createTestQueryPlugin()],
      },
    },
  );

  return { availableOrganizationsEnabled, client, enabled, result };
}

describe('useAdminWorkspaceGitHubOrganizations', () => {
  it('adds a selected organization from the loaded selectable list', async () => {
    const { client, result } = createSubject();
    await flushPromises();

    result.selectedOrganization.value = availableOrganization;
    await flushPromises();
    await result.addOrganization();

    expect(client.addWorkspaceGitHubOrganization).toHaveBeenCalledWith({
      organizationLogin: 'Octo-Org',
    });
    expect(result.organizationLoginError.value).toBeNull();
  });

  it('adds a manually typed organization login through backend validation', async () => {
    const { client, result } = createSubject();
    await flushPromises();

    result.selectedOrganization.value = 'Manual-Org';
    await flushPromises();
    await result.addOrganization();

    expect(client.addWorkspaceGitHubOrganization).toHaveBeenCalledWith({
      organizationLogin: 'Manual-Org',
    });
    expect(result.organizationLoginError.value).toBeNull();
  });

  it('does not add a stale selection when setup organizations are gated off', async () => {
    const { client, result } = createSubject({
      availableOrganizationsEnabled: false,
    });
    await flushPromises();

    result.selectedOrganization.value = availableOrganization;
    await flushPromises();
    await result.addOrganization();

    expect(client.listAvailableGitHubOrganizations).not.toHaveBeenCalled();
    expect(client.addWorkspaceGitHubOrganization).not.toHaveBeenCalled();
    expect(result.organizationLoginError.value).toBe(
      'Confirm your GitHub account connection before adding organizations',
    );
  });

  it('adds a typed organization login even when suggestions failed to load', async () => {
    const client = createClient({
      listAvailableGitHubOrganizations: vi
        .fn()
        .mockRejectedValue(new Error('GitHub organizations unavailable')),
    });
    const { result } = createSubject({ client });
    await flushPromises();

    result.selectedOrganization.value = 'Manual-Org';
    await flushPromises();
    await result.addOrganization();

    expect(client.addWorkspaceGitHubOrganization).toHaveBeenCalledWith({
      organizationLogin: 'Manual-Org',
    });
    expect(result.organizationLoginError.value).toBeNull();
  });

  it('refreshes GitHub connection status once after organization discovery fails', async () => {
    const client = createClient({
      listAvailableGitHubOrganizations: vi
        .fn()
        .mockRejectedValue(new Error('GitHub OAuth authorization not found')),
    });
    const refetchGitHubConnectionStatus = vi.fn().mockResolvedValue(undefined);

    createSubject({ client, refetchGitHubConnectionStatus });
    await flushPromises();

    expect(refetchGitHubConnectionStatus).toHaveBeenCalledTimes(1);
  });

  it('submits selected organizations even when current suggestions are incomplete', async () => {
    const client = createClient({
      listAvailableGitHubOrganizations: vi.fn().mockResolvedValue({
        items: [otherOrganization],
      }),
    });
    const { result } = createSubject({ client });
    await flushPromises();

    result.selectedOrganization.value = availableOrganization;
    await flushPromises();
    await result.addOrganization();

    expect(client.addWorkspaceGitHubOrganization).toHaveBeenCalledWith({
      organizationLogin: 'Octo-Org',
    });
    expect(result.organizationLoginError.value).toBeNull();
  });

  it('captures the recovery payload when the backend rejects the add with recovery details', async () => {
    const recoveryPayload: WorkspaceGitHubOrganizationRecoveryPayload = {
      organizationLogin: 'Octo-Org',
      reason: 'workspace_github_organization_connection_required',
      steps: [
        { id: 'authorize', status: 'complete' },
        { id: 'permission', status: 'action_required' },
        { id: 'approve', status: 'blocked' },
        { id: 'retry', status: 'ready' },
      ],
    };
    const rejection = Object.assign(
      new Error('GitHub workspace access check failed'),
      { body: { recovery: recoveryPayload } },
    );
    const client = createClient({
      addWorkspaceGitHubOrganization: vi.fn().mockRejectedValue(rejection),
    });
    const { result } = createSubject({ client });
    await flushPromises();

    result.selectedOrganization.value = availableOrganization;
    await flushPromises();
    await result.addOrganization();

    const checklist = result.recoveryChecklist.value;
    expect(checklist).not.toBeNull();
    expect(checklist?.organizationLogin).toBe('Octo-Org');
    expect(checklist?.steps.map((step) => step.id)).toEqual([
      'authorize',
      'permission',
      'approve',
      'retry',
    ]);
    expect(checklist?.steps[0]?.description).toBe(
      'Your GitHub identity is authorized. Continue with any required organization permission review.',
    );
    expect(checklist?.steps[2]?.description).toBe(
      'Open organization settings and approve or unblock OAuth access before retrying.',
    );
    expect(checklist?.steps[3]?.action).toEqual({
      ariaLabel: 'Retry workspace allow-list check for Octo-Org',
      kind: 'retry',
      label: 'Retry check',
    });
  });

  it('keeps the recovery checklist null when the backend rejects the add without recovery details', async () => {
    const client = createClient({
      addWorkspaceGitHubOrganization: vi
        .fn()
        .mockRejectedValue(
          new Error('GitHub organization access is required'),
        ),
    });
    const { result } = createSubject({ client });
    await flushPromises();

    result.selectedOrganization.value = availableOrganization;
    await flushPromises();
    await result.addOrganization();

    expect(result.recoveryChecklist.value).toBeNull();
    expect(client.addWorkspaceGitHubOrganization).toHaveBeenCalledWith({
      organizationLogin: 'Octo-Org',
    });
  });
});
