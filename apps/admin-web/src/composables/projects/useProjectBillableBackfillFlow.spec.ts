import { defineComponent, ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import type {
  ProjectDetailResponse,
  ProjectResponse,
} from '@gitiempo/shared';
import { describe, expect, it, vi } from 'vitest';

import type { AdminProjectsClient } from '@/services/admin-projects-client';

import { useProjectBillableBackfillFlow } from './useProjectBillableBackfillFlow';

type FlowClient = Pick<
  AdminProjectsClient,
  'backfillProjectBillableDefault' | 'getProject'
>;

function createProject(
  overrides: Partial<ProjectResponse> = {},
): ProjectResponse {
  return {
    accessScope: 'project',
    capabilities: { canManageTasks: true },
    color: null,
    createdAt: '2026-05-01T10:00:00.000Z',
    defaultBillableForTasks: true,
    description: null,
    id: '00000000-0000-4000-8000-000000000001',
    isActive: true,
    members: [],
    name: 'Project Orion',
    referenceProvenance: null,
    source: 'manual',
    timeRoundingStepMinutes: null,
    totalSeconds: 0,
    trackingMode: 'managed',
    updatedAt: '2026-05-01T10:00:00.000Z',
    visibility: 'public',
    workspaceId: '44444444-4444-4444-8444-444444444444',
    ...overrides,
  };
}

function createDetailResponse(
  overrides: Partial<ProjectDetailResponse> = {},
): ProjectDetailResponse {
  return {
    ...createProject(),
    providerSummary: {
      externalKey: null,
      externalType: null,
      externalUrl: null,
      source: 'manual',
    },
    trackedSummary: {
      billableSeconds: 0,
      billableShare: null,
      lastActivityAt: null,
      totalSeconds: 0,
    },
    assignedMembersSummary: null,
    hasExistingTasks: true,
    hasExistingTimeEntries: true,
    ...overrides,
  };
}

function createFlowClient({
  detail = vi.fn().mockResolvedValue(createDetailResponse()),
  backfill = vi.fn(),
}: {
  detail?: FlowClient['getProject'];
  backfill?: FlowClient['backfillProjectBillableDefault'];
} = {}): FlowClient {
  return {
    backfillProjectBillableDefault: backfill,
    getProject: detail,
  };
}

interface MountFlowOptions {
  client?: FlowClient;
  getVisit?: () => number;
  withoutRefreshProjects?: boolean;
  refreshProjects?: () => Promise<void>;
}

function mountFlow({
  client,
  getVisit,
  withoutRefreshProjects = false,
  refreshProjects,
}: MountFlowOptions = {}) {
  const onError = vi.fn();
  const onSuccess = vi.fn();
  const refresh = refreshProjects ?? vi.fn().mockResolvedValue(undefined);
  let flow!: ReturnType<typeof useProjectBillableBackfillFlow>;

  mount(
    defineComponent({
      setup() {
        flow = useProjectBillableBackfillFlow({
          ...(getVisit ? { getVisit } : {}),
          client: client ?? createFlowClient(),
          onError,
          onSuccess,
          ...(withoutRefreshProjects ? {} : { refreshProjects: refresh }),
        });

        return () => null;
      },
    }),
  );

  return { flow, onError, onSuccess, refreshProjects: refresh };
}

describe('useProjectBillableBackfillFlow', () => {
  const savedProject = createProject({ defaultBillableForTasks: false });

  it('opens the dialog from the detail response record indicators', async () => {
    const client = createFlowClient();
    const { flow } = mountFlow({ client });

    await flow.openProjectBackfillDialogIfNeeded(savedProject);
    await flushPromises();

    expect(client.getProject).toHaveBeenCalledWith(savedProject.id);
    expect(flow.projectBackfillDialog.value).toEqual({
      hasTasks: true,
      hasTimeEntries: true,
      projectId: savedProject.id,
      projectName: 'Project Orion',
      updateTasks: true,
      updateTimeEntries: true,
    });
  });

  it('stays usable without the optional refreshProjects option', async () => {
    const client = createFlowClient({
      detail: vi.fn().mockResolvedValue(createDetailResponse()),
      backfill: vi
        .fn()
        .mockResolvedValue({ tasksUpdated: 1, timeEntriesUpdated: 1 }),
    });
    const { flow, onSuccess } = mountFlow({
      client,
      withoutRefreshProjects: true,
    });

    await flow.openProjectBackfillDialogIfNeeded(savedProject);
    await flushPromises();
    await flow.handleProjectBackfillSubmitted();
    await flushPromises();

    expect(client.backfillProjectBillableDefault).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith(
      '2 existing records have been updated.',
    );
    expect(flow.projectBackfillDialog.value).toBeNull();
  });

  it('treats omitted detail record indicators as no records', async () => {
    const client = createFlowClient({
      detail: vi.fn().mockResolvedValue(
        createDetailResponse({
          hasExistingTasks: undefined,
          hasExistingTimeEntries: undefined,
        }),
      ),
    });
    const { flow } = mountFlow({ client });

    await flow.openProjectBackfillDialogIfNeeded(savedProject);
    await flushPromises();

    expect(flow.projectBackfillDialog.value).toBeNull();
  });

  it('keeps the dialog closed when the detail response reports no records', async () => {
    const client = createFlowClient({
      detail: vi.fn().mockResolvedValue(
        createDetailResponse({
          hasExistingTasks: false,
          hasExistingTimeEntries: false,
        }),
      ),
    });
    const { flow } = mountFlow({ client });

    await flow.openProjectBackfillDialogIfNeeded(savedProject);
    await flushPromises();

    expect(flow.projectBackfillDialog.value).toBeNull();
  });

  it('drops a stale detail discovery after the page visit changed', async () => {
    const visit = ref(0);
    const client = createFlowClient();
    const { flow, onError } = mountFlow({
      client,
      getVisit: () => visit.value,
    });

    const discovery = flow.openProjectBackfillDialogIfNeeded(savedProject);
    visit.value += 1;
    await discovery;
    await flushPromises();

    expect(flow.projectBackfillDialog.value).toBeNull();
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports a failed record check and keeps the dialog closed', async () => {
    const failure = new Error('Record check failed');
    const client = createFlowClient({
      detail: vi.fn().mockRejectedValue(failure),
    });
    const { flow, onError } = mountFlow({ client });

    await flow.openProjectBackfillDialogIfNeeded(savedProject);
    await flushPromises();

    expect(onError).toHaveBeenCalledWith(
      'Record check failed',
      failure,
      'check-project-backfill',
    );
    expect(flow.projectBackfillDialog.value).toBeNull();
  });

  it('drops a stale record-check failure after the page visit changed', async () => {
    const visit = ref(0);
    const client = createFlowClient({
      detail: vi.fn().mockRejectedValue(new Error('Record check failed')),
    });
    const { flow, onError } = mountFlow({
      client,
      getVisit: () => visit.value,
    });

    const discovery = flow.openProjectBackfillDialogIfNeeded(savedProject);
    visit.value += 1;
    await discovery;
    await flushPromises();

    expect(onError).not.toHaveBeenCalled();
  });

  it('submits the selected backfill targets and reports the returned counts', async () => {
    const client = createFlowClient({
      backfill: vi
        .fn()
        .mockResolvedValue({ tasksUpdated: 1, timeEntriesUpdated: 0 }),
    });
    const { flow, onSuccess, refreshProjects } = mountFlow({ client });

    await flow.openProjectBackfillDialogIfNeeded(savedProject);
    await flushPromises();

    const dialog = flow.projectBackfillDialog.value;
    expect(dialog).toMatchObject({
      hasTasks: true,
      hasTimeEntries: true,
      updateTasks: true,
      updateTimeEntries: true,
    });
    if (!dialog) throw new Error('Backfill dialog should be open');
    dialog.updateTasks = false;

    await flow.handleProjectBackfillSubmitted();

    expect(client.backfillProjectBillableDefault).toHaveBeenCalledWith(
      savedProject.id,
      { updateTasks: false, updateTimeEntries: true },
    );
    expect(onSuccess).toHaveBeenCalledWith(
      '1 existing record has been updated.',
    );
    expect(flow.projectBackfillDialog.value).toBeNull();
    expect(refreshProjects).toHaveBeenCalledTimes(1);
  });

  it('keeps the dialog open for retry after a failed backfill submit', async () => {
    const failure = new Error('Backfill failed');
    const backfill = vi
      .fn()
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce({ tasksUpdated: 2, timeEntriesUpdated: 3 });
    const { flow, onError, onSuccess } = mountFlow({
      client: createFlowClient({ backfill }),
    });

    await flow.openProjectBackfillDialogIfNeeded(savedProject);
    await flushPromises();

    await flow.handleProjectBackfillSubmitted();

    expect(onError).toHaveBeenCalledWith(
      'Backfill failed',
      failure,
      'backfill-project-default',
    );
    expect(onSuccess).not.toHaveBeenCalled();
    expect(flow.projectBackfillDialog.value).not.toBeNull();
    expect(flow.submittingProjectBackfill.value).toBe(false);

    await flow.handleProjectBackfillSubmitted();

    expect(onSuccess).toHaveBeenCalledWith(
      '5 existing records have been updated.',
    );
    expect(flow.projectBackfillDialog.value).toBeNull();
  });

  it('ignores close while submitting and closes when idle', async () => {
    let resolveBackfill!: (result: {
      tasksUpdated: number;
      timeEntriesUpdated: number;
    }) => void;
    const { flow } = mountFlow({
      client: createFlowClient({
        detail: vi.fn().mockResolvedValue(createDetailResponse()),
        backfill: vi.fn().mockReturnValue(
          new Promise((resolve) => {
            resolveBackfill = resolve;
          }),
        ),
      }),
    });

    await flow.openProjectBackfillDialogIfNeeded(savedProject);
    await flushPromises();

    const submission = flow.handleProjectBackfillSubmitted();
    flow.closeProjectBackfillDialog();
    expect(flow.projectBackfillDialog.value).not.toBeNull();

    resolveBackfill({ tasksUpdated: 1, timeEntriesUpdated: 1 });
    await submission;
    expect(flow.projectBackfillDialog.value).toBeNull();

    await flow.openProjectBackfillDialogIfNeeded(savedProject);
    expect(flow.projectBackfillDialog.value).not.toBeNull();
    flow.closeProjectBackfillDialog();
    expect(flow.projectBackfillDialog.value).toBeNull();
  });
});
