import { defineComponent, ref, type Ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import type {
  ManagementProjectSummaryResponse,
  ProjectListResponse,
  WorkspaceMemberListResponse,
} from '@gitiempo/shared';
import { describe, expect, it, vi } from 'vitest';

import { UNGROUPED_ORGANIZATION_ID } from '@/composables/organizations/useAdminOrganizationsData';

import { useAdminProjectsData } from './useAdminProjectsData';

const ORGANIZATION_ID = '22222222-2222-4222-8222-222222222222';

function createProjects(): ProjectListResponse {
  return [
    {
      accessScope: 'project',
      capabilities: { canManageTasks: true },
      color: null,
      createdAt: '2026-05-01T10:00:00.000Z',
      defaultBillableForTasks: true,
      timeRoundingStepMinutes: null,
      description: null,
      id: 'project-active',
      isActive: true,
      members: [],
      name: 'Project Orion',
      source: 'github',
      referenceProvenance: null,
      trackingMode: 'managed',
      totalSeconds: 532800,
      updatedAt: '2026-05-01T10:00:00.000Z',
      visibility: 'public',
      workspaceId: '44444444-4444-4444-8444-444444444444',
    },
    {
      accessScope: 'project',
      capabilities: { canManageTasks: true },
      color: null,
      createdAt: '2026-05-01T10:00:00.000Z',
      defaultBillableForTasks: true,
      timeRoundingStepMinutes: null,
      description: null,
      id: 'project-inactive',
      isActive: false,
      members: [],
      name: 'Legacy Project',
      source: 'manual',
      referenceProvenance: null,
      trackingMode: 'managed',
      totalSeconds: 14400,
      updatedAt: '2026-05-01T10:00:00.000Z',
      visibility: 'private',
      workspaceId: '44444444-4444-4444-8444-444444444444',
    },
  ];
}

const workspaceProjects = createProjects();
const organizationProjects: ProjectListResponse = [
  {
    ...createProjects()[0]!,
    id: 'project-org-owned',
    name: 'Owned Project',
    totalSeconds: 7200,
  },
];

const workspaceSummary: ManagementProjectSummaryResponse = {
  activeProjects: 2,
  privateProjects: 1,
  publicProjects: 1,
};
const organizationSummary: ManagementProjectSummaryResponse = {
  activeProjects: 1,
  privateProjects: 0,
  publicProjects: 1,
};

const members: WorkspaceMemberListResponse = [
  {
    avatarUrl: null,
    canViewInvoices: false,
    displayName: 'Pat PM',
    email: 'pat@example.com',
    id: '33333333-3333-4333-8333-333333333333',
    joinedAt: '2026-05-01T10:00:00.000Z',
    lastActiveAt: null,
    projectsAssignedCount: 2,
    role: 'pm',
    userId: '11111111-1111-4111-8111-111111111111',
    workspaceId: '44444444-4444-4444-8444-444444444444',
  },
];

function createClientMocks() {
  return {
    getManagementSummary: vi.fn(),
    listMembers: vi.fn(),
    listProjects: vi.fn(),
  };
}

type ClientMocks = ReturnType<typeof createClientMocks>;

function stubSuccessfulDefaults(client: ClientMocks): void {
  client.getManagementSummary.mockResolvedValue(workspaceSummary);
  client.listMembers.mockResolvedValue(members);
  client.listProjects.mockResolvedValue(workspaceProjects);
}

function mountProjectsData(options: {
  accessToken?: Ref<string | null>;
  client?: ClientMocks;
  onError?: (message: string, error: unknown, action: string) => void;
  organizationId?: Ref<string | null>;
} = {}) {
  const client = options.client ?? createClientMocks();
  let data!: ReturnType<typeof useAdminProjectsData>;

  mount(
    defineComponent({
      setup() {
        data = useAdminProjectsData({
          accessToken: options.accessToken ?? ref('access-token'),
          membersClient: { listMembers: client.listMembers },
          onError: options.onError,
          organizationId: options.organizationId,
          projectsClient: {
            getManagementSummary: client.getManagementSummary,
            listProjects: client.listProjects,
          },
        });

        return () => null;
      },
    }),
  );

  return { client, data };
}

function startInitialLoad(
  data: ReturnType<typeof useAdminProjectsData>,
): void {
  void data.loadProjectsData({
    errorAction: 'load-projects',
    setError: true,
    setInitialLoaded: true,
  });
}

const selectedOrganizationParams = (client: ClientMocks) =>
  client.listProjects.mock.calls.map((call) => call[0]?.organizationId);

const selectedSummaryParams = (client: ClientMocks) =>
  client.getManagementSummary.mock.calls.map(
    (call) => call[0]?.organizationId,
  );

describe('useAdminProjectsData', () => {
  it('sends the selection-mapped organizationId param on projects and summary fetches', async () => {
    const client = createClientMocks();
    stubSuccessfulDefaults(client);
    const organizationId = ref<string | null>(null);
    const { data } = mountProjectsData({ client, organizationId });
    startInitialLoad(data);
    await flushPromises();

    expect(selectedOrganizationParams(client)).toEqual([undefined]);
    expect(selectedSummaryParams(client)).toEqual([undefined]);
    expect(client.listMembers).toHaveBeenCalledTimes(1);
  });

  it('maps the current selection into each refetch through the generation guards', async () => {
    const client = createClientMocks();
    stubSuccessfulDefaults(client);
    const organizationId = ref<string | null>(null);
    const { data } = mountProjectsData({ client, organizationId });
    startInitialLoad(data);
    await flushPromises();

    organizationId.value = UNGROUPED_ORGANIZATION_ID;
    await data.refreshProjects();

    organizationId.value = ORGANIZATION_ID;
    await data.refreshProjects();
    await flushPromises();

    expect(selectedOrganizationParams(client)).toEqual([
      undefined,
      'none',
      ORGANIZATION_ID,
    ]);
    expect(selectedSummaryParams(client)).toEqual([
      undefined,
      'none',
      ORGANIZATION_ID,
    ]);
    expect(data.projects.value).toEqual(workspaceProjects);
    expect(data.loading.value).toBe(false);
  });

  it('drops stale selection responses superseded by a later request', async () => {
    const client = createClientMocks();
    let resolveStaleProjects!: (value: ProjectListResponse) => void;
    let resolveStaleSummary!: (
      value: ManagementProjectSummaryResponse,
    ) => void;
    client.listProjects.mockImplementationOnce(
      () =>
        new Promise<ProjectListResponse>((resolve) => {
          resolveStaleProjects = resolve;
        }),
    );
    client.getManagementSummary.mockImplementationOnce(
      () =>
        new Promise<ManagementProjectSummaryResponse>((resolve) => {
          resolveStaleSummary = resolve;
        }),
    );
    client.listMembers.mockResolvedValue(members);
    client.listProjects.mockImplementation(() =>
      Promise.resolve(organizationProjects),
    );
    client.getManagementSummary.mockImplementation(() =>
      Promise.resolve(organizationSummary),
    );

    const organizationId = ref<string | null>(null);
    const { data } = mountProjectsData({ client, organizationId });
    startInitialLoad(data);
    await flushPromises();

    organizationId.value = ORGANIZATION_ID;
    await data.refreshProjects();
    await flushPromises();

    expect(data.projects.value).toEqual(organizationProjects);
    expect(data.summary.value).toEqual(organizationSummary);

    resolveStaleProjects(workspaceProjects);
    resolveStaleSummary(workspaceSummary);
    await flushPromises();

    expect(data.projects.value).toEqual(organizationProjects);
    expect(data.summary.value).toEqual(organizationSummary);
    expect(data.loading.value).toBe(false);
  });

  it('refetches scoped projects and summary after mutations', async () => {
    const client = createClientMocks();
    stubSuccessfulDefaults(client);
    const { data } = mountProjectsData({
      client,
      organizationId: ref(ORGANIZATION_ID),
    });
    startInitialLoad(data);
    await flushPromises();

    client.listProjects.mockClear();
    client.getManagementSummary.mockClear();

    await data.refreshProjects();
    await flushPromises();

    expect(client.listProjects).toHaveBeenCalledTimes(1);
    expect(client.getManagementSummary).toHaveBeenCalledTimes(1);
    expect(client.listProjects).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
    });
    expect(client.getManagementSummary).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
    });
  });

  it('keeps the initial load pending until workspace members respond', async () => {
    const client = createClientMocks();
    let resolveMembers!: (value: WorkspaceMemberListResponse) => void;
    client.listMembers.mockImplementationOnce(
      () =>
        new Promise<WorkspaceMemberListResponse>((resolve) => {
          resolveMembers = resolve;
        }),
    );
    client.listProjects.mockResolvedValue(workspaceProjects);
    client.getManagementSummary.mockResolvedValue(workspaceSummary);

    const { data } = mountProjectsData({ client });
    startInitialLoad(data);
    await flushPromises();

    expect(data.initialLoaded.value).toBe(false);
    expect(data.loading.value).toBe(true);

    resolveMembers(members);
    await flushPromises();

    expect(data.members.value).toEqual(members);
    expect(data.initialLoaded.value).toBe(true);
    expect(data.loading.value).toBe(false);
  });

  it('surfaces workspace-member failures during initial load as a retryable error', async () => {
    const onError = vi.fn();
    const client = createClientMocks();
    client.listMembers.mockRejectedValue(new Error('members failed'));
    client.listProjects.mockResolvedValue(workspaceProjects);
    client.getManagementSummary.mockResolvedValue(workspaceSummary);

    const { data } = mountProjectsData({ client, onError });
    startInitialLoad(data);
    await flushPromises();

    expect(data.loadError.value).toBe('members failed');
    expect(data.initialLoaded.value).toBe(false);
    expect(onError).toHaveBeenCalledWith(
      'members failed',
      expect.any(Error),
      'load-projects',
    );
  });

  it('commits the organization context together with rows and stats', async () => {
    const client = createClientMocks();
    client.listMembers.mockResolvedValue(members);
    client.listProjects.mockImplementation((query?: {
      organizationId?: string;
    }) =>
      Promise.resolve(query?.organizationId ? organizationProjects : workspaceProjects),
    );
    client.getManagementSummary.mockImplementation((query?: {
      organizationId?: string;
    }) =>
      Promise.resolve(
        query?.organizationId ? organizationSummary : workspaceSummary,
      ),
    );

    const organizationId = ref<string | null>(null);
    const { data } = mountProjectsData({ client, organizationId });
    startInitialLoad(data);
    await flushPromises();

    expect(data.dataOrganizationId.value).toBeNull();
    expect(data.projects.value).toEqual(workspaceProjects);

    organizationId.value = ORGANIZATION_ID;
    await data.refreshProjects();
    await flushPromises();

    expect(data.dataOrganizationId.value).toBe(ORGANIZATION_ID);
    expect(data.projects.value).toEqual(organizationProjects);
    expect(data.summary.value).toEqual(organizationSummary);
  });

  it('clears the previous context rows and reports a retryable error when a selection-switch fetch fails', async () => {
    const onError = vi.fn();
    const client = createClientMocks();
    stubSuccessfulDefaults(client);
    const organizationId = ref<string | null>(null);
    const { data } = mountProjectsData({ client, onError, organizationId });
    startInitialLoad(data);
    await flushPromises();

    organizationId.value = ORGANIZATION_ID;
    client.listProjects.mockRejectedValueOnce(new Error('org fetch failed'));
    await data.refreshProjects();
    await flushPromises();

    expect(data.loadError.value).toBe('org fetch failed');
    expect(data.loading.value).toBe(false);
    expect(data.projects.value).toEqual([]);
    expect(data.summary.value).toEqual({
      activeProjects: 0,
      privateProjects: 0,
      publicProjects: 0,
    });
    expect(onError).toHaveBeenCalledWith(
      'org fetch failed',
      expect.any(Error),
      'refresh-projects',
    );
  });

  it('keeps committed rows and reports a retryable error when a same-selection refresh fails', async () => {
    const client = createClientMocks();
    stubSuccessfulDefaults(client);
    const { data } = mountProjectsData({
      client,
      organizationId: ref(ORGANIZATION_ID),
    });
    startInitialLoad(data);
    await flushPromises();
    expect(data.projects.value).toEqual(workspaceProjects);

    client.listProjects.mockRejectedValueOnce(new Error('refresh failed'));
    await data.refreshProjects();
    await flushPromises();

    expect(data.loadError.value).toBe('refresh failed');
    expect(data.projects.value).toEqual(workspaceProjects);
    expect(data.summary.value).toEqual(workspaceSummary);
    expect(data.dataOrganizationId.value).toBe(ORGANIZATION_ID);
  });

  it('clears a previously set load error after a successful refresh', async () => {
    const client = createClientMocks();
    stubSuccessfulDefaults(client);
    const { data } = mountProjectsData({ client });
    startInitialLoad(data);
    await flushPromises();

    client.listProjects.mockRejectedValueOnce(new Error('refresh failed'));
    await data.refreshProjects();
    await flushPromises();
    expect(data.loadError.value).toBe('refresh failed');

    await data.refreshProjects();
    await flushPromises();
    expect(data.loadError.value).toBeNull();
    expect(data.projects.value).toEqual(workspaceProjects);
  });
});
