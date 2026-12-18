import type {
  ProjectResponse,
  TaskResponse,
  TimeEntryListResponse,
  TimeEntryResponse,
} from '@gitiempo/shared';
import { QueryObserver, skipToken } from '@tanstack/vue-query';
import { ApiError } from '@gitiempo/web-shared/http';
import { describe, expect, it, vi } from 'vitest';

import {
  loadIdleTimerContexts,
  resolveEligibleLastTrackedContext,
} from './top-bar-timer-last-context';
import { createTestQueryClient } from '@/test/query-client';
import { createEligibleLastEntryRefreshWave } from '@/composables/query';
import type { TimeEntriesClient } from '@/services/time-entries-client';
import { timeEntriesKeys, timerKeys, userProjectsKeys, type EligibleLastEntryRefreshWave } from './query-keys';

const TEST_IDS = {
  project: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9101',
  task: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9201',
  user: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9301',
  workspace: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9401',
} as const;

function createProject(
  overrides: Partial<ProjectResponse> = {},
): ProjectResponse {
  return {
    accessScope: 'project',
    capabilities: { canManageTasks: true },
    color: null,
    createdAt: '2026-04-20T12:00:00.000Z',
    defaultBillableForTasks: true,
    description: null,
    id: TEST_IDS.project,
    isActive: true,
    members: [],
    name: 'Project Orion',
    source: 'manual',
    referenceProvenance: null,
    timeRoundingStepMinutes: null,
    trackingMode: 'managed',
    totalSeconds: 43200,
    updatedAt: '2026-04-20T12:00:00.000Z',
    visibility: 'public',
    workspaceId: TEST_IDS.workspace,
    ...overrides,
  };
}

function createTask(overrides: Partial<TaskResponse> = {}): TaskResponse {
  return {
    accessScope: 'project',
    capabilities: { canManageTasks: true },
    createdAt: '2026-04-20T12:00:00.000Z',
    defaultBillableForTimeEntries: true,
    githubIssue: null,
    id: TEST_IDS.task,
    isActive: true,
    projectId: TEST_IDS.project,
    status: 'open',
    title: 'Improve reports filters',
    updatedAt: '2026-04-20T12:00:00.000Z',
    workspaceId: TEST_IDS.workspace,
    ...overrides,
  };
}

function createCompletedEntry(
  overrides: Partial<TimeEntryResponse> = {},
): TimeEntryResponse {
  return {
    createdAt: '2026-04-21T09:00:00.000Z',
    description: null,
    durationSeconds: 3600,
    endedAt: '2026-04-21T10:00:00.000Z',
    githubIssue: null,
    invoiceId: null,
    id: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001',
    isBillable: true,
    project: { id: TEST_IDS.project, name: 'Project Orion' },
    projectId: TEST_IDS.project,
    source: 'manual',
    startedAt: '2026-04-21T09:00:00.000Z',
    task: { id: TEST_IDS.task, title: 'Improve reports filters' },
    taskId: TEST_IDS.task,
    updatedAt: '2026-04-21T10:00:00.000Z',
    user: {
      avatarUrl: null,
      displayName: 'Alexey Tsukanov',
      email: 'alexey@example.com',
      id: TEST_IDS.user,
    },
    userId: TEST_IDS.user,
    workspace: { id: TEST_IDS.workspace, name: 'Workspace Alpha' },
    workspaceId: TEST_IDS.workspace,
    ...overrides,
  };
}

function createOwnEntriesResponse(
  items: TimeEntryResponse[],
): TimeEntryListResponse {
  return {
    items,
    meta: {
      limit: 1,
      page: 1,
      total: items.length,
      totalPages: 1,
    },
  };
}

function createClientMock(overrides?: {
  entries?: TimeEntryResponse[];
  projects?: ProjectResponse[];
  tasks?: TaskResponse[];
}): Pick<
  TimeEntriesClient,
  'listOwnEntries' | 'listProjectTasks' | 'listVisibleProjects'
> & {
  listOwnEntries: ReturnType<typeof vi.fn<TimeEntriesClient['listOwnEntries']>>;
  listProjectTasks: ReturnType<
    typeof vi.fn<TimeEntriesClient['listProjectTasks']>
  >;
  listVisibleProjects: ReturnType<
    typeof vi.fn<TimeEntriesClient['listVisibleProjects']>
  >;
} {
  return {
    listOwnEntries: vi.fn(async () =>
      createOwnEntriesResponse(overrides?.entries ?? []),
    ),
    listProjectTasks: vi.fn(async () => overrides?.tasks ?? []),
    listVisibleProjects: vi.fn(async () => overrides?.projects ?? []),
  };
}

const scope = { userId: TEST_IDS.user, workspaceId: TEST_IDS.workspace };
const currentKey = timerKeys.currentRaw(scope);
const entriesKey = timeEntriesKeys.list(scope, { limit: 1 });
const projectsKey = userProjectsKeys.visibleProjects(scope);
const tasksKey = userProjectsKeys.projectTasks(scope, TEST_IDS.project, 'project');

function beginWave(queryClient: ReturnType<typeof createTestQueryClient>) {
  const observer = new QueryObserver(queryClient, {
    enabled: false,
    queryKey: currentKey,
    queryFn: skipToken,
  });
  const unsubscribe = observer.subscribe(() => undefined);
  const wave = createEligibleLastEntryRefreshWave(
    queryClient,
    scope,
    [timeEntriesKeys.all(scope), userProjectsKeys.all(scope)],
    { captureAllDependencies: true, excludePending: true },
  );
  expect(wave).not.toBeNull();
  queryClient.setQueryData(timerKeys.eligibleLastEntryWave(scope), wave);
  return unsubscribe;
}

function readCurrent(queryClient: ReturnType<typeof createTestQueryClient>) {
  return queryClient.fetchQuery({ queryKey: currentKey, queryFn: async () => ({ timeEntry: null }), staleTime: 0 });
}

describe('resolveEligibleLastTrackedContext', () => {
  it('returns the selected task context for the last visible open task', () => {
    const context = resolveEligibleLastTrackedContext({
      entry: createCompletedEntry(),
      projectTasks: [
        createTask({
          githubIssue: { githubRepo: 'octo/repo', issueNumber: 184 },
        }),
      ],
      visibleProjects: [createProject()],
    });

    expect(context).toEqual({
      githubIssue: { githubRepo: 'octo/repo', issueNumber: 184 },
      projectId: TEST_IDS.project,
      projectName: 'Project Orion',
      source: 'local',
      taskId: TEST_IDS.task,
      taskTitle: 'Improve reports filters',
    });
  });

  it('rejects hidden or inactive projects', () => {
    expect(
      resolveEligibleLastTrackedContext({
        entry: createCompletedEntry(),
        projectTasks: [createTask()],
        visibleProjects: [createProject({ isActive: false })],
      }),
    ).toBeNull();
  });

  it('rejects inactive or closed tasks', () => {
    expect(
      resolveEligibleLastTrackedContext({
        entry: createCompletedEntry(),
        projectTasks: [createTask({ status: 'closed' })],
        visibleProjects: [createProject()],
      }),
    ).toBeNull();
  });
});

describe('loadIdleTimerContexts', () => {
  it('loads only the most recent own entry before resolving context', async () => {
    const client = createClientMock({
      entries: [createCompletedEntry()],
      projects: [createProject()],
      tasks: [createTask()],
    });

    const context = await loadIdleTimerContexts({
      client,
      queryClient: createTestQueryClient(),
      scope: { userId: TEST_IDS.user, workspaceId: TEST_IDS.workspace },
    });

    expect(client.listOwnEntries).toHaveBeenCalledWith({ limit: 1 });
    expect(client.listVisibleProjects).toHaveBeenCalledWith();
    expect(client.listProjectTasks).toHaveBeenCalledWith(TEST_IDS.project);
    expect(context.lastTrackedContext?.taskId).toBe(TEST_IDS.task);
  });

  it('skips project and task loading when no recent entry exists', async () => {
    const client = createClientMock();

    await expect(
      loadIdleTimerContexts({
        client,
        queryClient: createTestQueryClient(),
        scope: { userId: TEST_IDS.user, workspaceId: TEST_IDS.workspace },
      }),
    ).resolves.toEqual({ lastTrackedContext: null, explicitSelectionEligible: null });

    expect(client.listVisibleProjects).not.toHaveBeenCalled();
    expect(client.listProjectTasks).not.toHaveBeenCalled();
  });

  it('supplies a real fetcher when a cache-only observer uses skipToken for the task key', async () => {
    const client = createClientMock({
      entries: [createCompletedEntry()],
      projects: [createProject()],
      tasks: [createTask()],
    });
    const queryClient = createTestQueryClient();
    const scope = { userId: TEST_IDS.user, workspaceId: TEST_IDS.workspace };
    const tasksKey = userProjectsKeys.projectTasks(scope, TEST_IDS.project, 'project');
    queryClient.setQueryData(tasksKey, [createTask({ title: 'Cached task' })]);
    const observer = new QueryObserver(queryClient, { queryKey: tasksKey, queryFn: skipToken });
    const unsubscribe = observer.subscribe(() => undefined);
    try {
      expect(queryClient.getQueryCache().find({ exact: true, queryKey: tasksKey })?.options.queryFn).toBe(skipToken);

      const result = await loadIdleTimerContexts({ client, queryClient, scope });

      expect(result.lastTrackedContext?.taskTitle).toBe('Improve reports filters');
      expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
      queryClient.clear();
    }
  });

  it('reuses resources completed in the post-stop refresh wave', async () => {
    const client = createClientMock({
      entries: [createCompletedEntry()],
      projects: [createProject()],
      tasks: [createTask()],
    });
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(currentKey, { timeEntry: null });
    queryClient.setQueryData(entriesKey, createOwnEntriesResponse([]));
    queryClient.setQueryData(projectsKey, []);
    queryClient.setQueryData(tasksKey, []);
    const unsubscribe = beginWave(queryClient);
    try {
      await Promise.all([
        readCurrent(queryClient),
        queryClient.fetchQuery({ queryKey: entriesKey, queryFn: () => client.listOwnEntries({ limit: 1 }), staleTime: 0 }),
        queryClient.fetchQuery({ queryKey: projectsKey, queryFn: client.listVisibleProjects, staleTime: 0 }),
        queryClient.fetchQuery({ queryKey: tasksKey, queryFn: () => client.listProjectTasks(TEST_IDS.project), staleTime: 0 }),
      ]);

      await expect(
        loadIdleTimerContexts({ client, queryClient, scope }),
      ).resolves.toMatchObject({
        lastTrackedContext: { taskId: TEST_IDS.task },
      });
      expect(client.listOwnEntries).toHaveBeenCalledTimes(1);
      expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
      expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
      queryClient.clear();
    }
  });

  it.each(['manual-write', 'pre-wave-read'] as const)(
    'rejects a %s after focus while the last entry is delayed',
    async (kind) => {
      const queryClient = createTestQueryClient();
      const obsoleteTask = createTask();
      const peer = createTask({ id: 'peer', title: 'Peer task' });
      const client = createClientMock({
        entries: [createCompletedEntry()],
        projects: [createProject()],
        tasks: [createTask({ status: 'closed' }), peer],
      });
      const listTasks = () => client.listProjectTasks(TEST_IDS.project);
      client.listProjectTasks.mockResolvedValueOnce([obsoleteTask, peer]);
      await queryClient.fetchQuery({ queryKey: tasksKey, queryFn: listTasks, staleTime: 0 });

      let oldRead: Promise<TaskResponse[]> | null = null;
      let resolveOldRead!: (tasks: TaskResponse[]) => void;
      if (kind === 'pre-wave-read') {
        client.listProjectTasks.mockImplementationOnce(() => new Promise((resolve) => { resolveOldRead = resolve; }));
        oldRead = queryClient.fetchQuery({ queryKey: tasksKey, queryFn: listTasks, staleTime: 0 });
      }
      const unsubscribe = beginWave(queryClient);
      try {
        await readCurrent(queryClient);
        let resolveEntries!: (response: TimeEntryListResponse) => void;
        client.listOwnEntries.mockImplementationOnce(() => new Promise((resolve) => { resolveEntries = resolve; }));
        const eligibility = loadIdleTimerContexts({ client, queryClient, scope });
        await vi.waitFor(() => expect(client.listOwnEntries).toHaveBeenCalledTimes(1));

        if (oldRead) {
          resolveOldRead([obsoleteTask, peer]);
          await oldRead;
        }
        // The Projects mutation upserts its peer after focus, but has not
        // verified whether the former last-entry task is still eligible.
        queryClient.setQueryData<TaskResponse[]>(tasksKey, [obsoleteTask, { ...peer, title: 'Edited peer' }]);
        resolveEntries(createOwnEntriesResponse([createCompletedEntry()]));

        await expect(eligibility).resolves.toEqual({ lastTrackedContext: null, explicitSelectionEligible: null });
        expect(client.listProjectTasks).toHaveBeenCalledTimes(kind === 'pre-wave-read' ? 3 : 2);
        expect(queryClient.getQueryData<TaskResponse[]>(tasksKey)?.find((task) => task.id === TEST_IDS.task)?.status).toBe('closed');
      } finally {
        unsubscribe();
        queryClient.clear();
      }
    },
  );

  it('rejects a completed pre-wave task GET even without a later manual cache write', async () => {
    const queryClient = createTestQueryClient();
    const client = createClientMock({
      entries: [createCompletedEntry()],
      projects: [createProject()],
      tasks: [createTask({ status: 'closed' })],
    });
    const listTasks = () => client.listProjectTasks(TEST_IDS.project);
    let resolveOldRead!: (tasks: TaskResponse[]) => void;
    queryClient.setQueryData(tasksKey, [createTask()]);
    client.listProjectTasks.mockImplementationOnce(() => new Promise((resolve) => { resolveOldRead = resolve; }));
    const oldRead = queryClient.fetchQuery({ queryKey: tasksKey, queryFn: listTasks, staleTime: 0 });
    const unsubscribe = beginWave(queryClient);
    try {
      await readCurrent(queryClient);
      resolveOldRead([createTask()]);
      await oldRead;
      await expect(loadIdleTimerContexts({ client, queryClient, scope })).resolves.toMatchObject({ lastTrackedContext: null });
      expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
      queryClient.clear();
    }
  });

  it.each([
    { error: new ApiError('Denied', { status: 403 }), denied: true },
    { error: new Error('Temporary server error'), denied: false },
  ])('shares a real same-wave task failure once ($denied)', async ({ error, denied }) => {
    const queryClient = createTestQueryClient();
    const client = createClientMock({ entries: [createCompletedEntry()], projects: [createProject()] });
    queryClient.setQueryData(tasksKey, [createTask()]);
    const unsubscribe = beginWave(queryClient);
    try {
      await readCurrent(queryClient);
      client.listProjectTasks.mockRejectedValueOnce(error);
      await expect(queryClient.fetchQuery({
        queryKey: tasksKey, queryFn: () => client.listProjectTasks(TEST_IDS.project), staleTime: 0,
      })).rejects.toBe(error);
      const result = loadIdleTimerContexts({ client, queryClient, scope });
      if (denied) await expect(result).resolves.toMatchObject({ lastTrackedContext: null });
      else await expect(result).rejects.toBe(error);
      expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
      queryClient.clear();
    }
  });

  it('does not authorize a wave with only a manual current-timer update', async () => {
    const queryClient = createTestQueryClient();
    const client = createClientMock({
      entries: [createCompletedEntry()], projects: [createProject()], tasks: [createTask({ status: 'closed' })],
    });
    queryClient.setQueryData(currentKey, { timeEntry: null });
    const unsubscribe = beginWave(queryClient);
    try {
      client.listProjectTasks.mockResolvedValueOnce([createTask()]);
      await queryClient.fetchQuery({ queryKey: tasksKey, queryFn: () => client.listProjectTasks(TEST_IDS.project), staleTime: 0 });
      queryClient.setQueryData(currentKey, { timeEntry: null });
      await expect(loadIdleTimerContexts({ client, queryClient, scope })).resolves.toMatchObject({ lastTrackedContext: null });
      expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
      queryClient.clear();
    }
  });

  it('rejects an older wave replaced by a new wave at the same current-timer baseline', async () => {
    const queryClient = createTestQueryClient();
    const client = createClientMock({
      entries: [createCompletedEntry()], projects: [createProject()], tasks: [createTask({ status: 'closed' })],
    });
    const waveKey = timerKeys.eligibleLastEntryWave(scope);
    queryClient.setQueryData(currentKey, { timeEntry: null });
    const unsubscribeOld = beginWave(queryClient);
    const firstWave = queryClient.getQueryData<EligibleLastEntryRefreshWave>(waveKey)!;
    let resolveEntries!: (entries: TimeEntryListResponse) => void;
    client.listOwnEntries.mockImplementationOnce(() => new Promise((resolve) => { resolveEntries = resolve; }));
    const olderCheck = loadIdleTimerContexts({ client, queryClient, scope });
    await vi.waitFor(() => expect(client.listOwnEntries).toHaveBeenCalledTimes(1));
    const unsubscribeNew = beginWave(queryClient);
    const secondWave = queryClient.getQueryData<EligibleLastEntryRefreshWave>(waveKey)!;

    try {
      expect(secondWave.currentRawDataUpdateCount).toBe(firstWave.currentRawDataUpdateCount);
      expect(secondWave.authoritativeReadRevision).toBe(firstWave.authoritativeReadRevision);
      expect(secondWave.waveId).not.toBe(firstWave.waveId);
      await readCurrent(queryClient);
      client.listProjectTasks.mockResolvedValueOnce([createTask()]);
      await Promise.all([
        queryClient.fetchQuery({ queryKey: projectsKey, queryFn: client.listVisibleProjects, staleTime: 0 }),
        queryClient.fetchQuery({ queryKey: tasksKey, queryFn: () => client.listProjectTasks(TEST_IDS.project), staleTime: 0 }),
      ]);
      resolveEntries(createOwnEntriesResponse([createCompletedEntry()]));
      await expect(olderCheck).resolves.toMatchObject({ lastTrackedContext: null });
      expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribeOld();
      unsubscribeNew();
      queryClient.clear();
    }
  });

  it('does not reuse a wave after another current-timer update', async () => {
    const client = createClientMock({
      entries: [createCompletedEntry()],
      projects: [createProject()],
      tasks: [createTask()],
    });
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(currentKey, { timeEntry: null });
    queryClient.setQueryData(entriesKey, createOwnEntriesResponse([]));
    queryClient.setQueryData(projectsKey, []);
    queryClient.setQueryData(tasksKey, []);
    const unsubscribe = beginWave(queryClient);
    try {
      await Promise.all([
        readCurrent(queryClient),
        queryClient.fetchQuery({ queryKey: entriesKey, queryFn: () => client.listOwnEntries({ limit: 1 }), staleTime: 0 }),
        queryClient.fetchQuery({ queryKey: projectsKey, queryFn: client.listVisibleProjects, staleTime: 0 }),
        queryClient.fetchQuery({ queryKey: tasksKey, queryFn: () => client.listProjectTasks(TEST_IDS.project), staleTime: 0 }),
      ]);
      await readCurrent(queryClient);

      const context = await loadIdleTimerContexts({ client, queryClient, scope });

      expect(client.listOwnEntries).toHaveBeenCalledTimes(2);
      expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
      expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
      expect(context.lastTrackedContext?.taskTitle).toBe('Improve reports filters');

      client.listVisibleProjects.mockResolvedValueOnce([]);
      const afterRevocation = await loadIdleTimerContexts({ client, queryClient, scope });
      expect(afterRevocation.lastTrackedContext).toBeNull();
      expect(queryClient.getQueryData(projectsKey)).toEqual([]);
      expect(queryClient.getQueryData(userProjectsKeys.visibilityHistory(scope)))
        .toMatchObject({ revision: 1, revokedAt: { [TEST_IDS.project]: 1 } });
      expect(client.listVisibleProjects).toHaveBeenCalledTimes(3);
      expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
      queryClient.clear();
    }
  });

  it('stops before project and task reads when the signal aborts after entries load', async () => {
    const controller = new AbortController();
    const client = createClientMock({
      entries: [createCompletedEntry()],
      projects: [createProject()],
      tasks: [createTask()],
    });
    client.listOwnEntries.mockImplementationOnce(async () => {
      controller.abort();
      return createOwnEntriesResponse([createCompletedEntry()]);
    });

    await expect(
      loadIdleTimerContexts({
        client,
        queryClient: createTestQueryClient(),
        scope: { userId: TEST_IDS.user, workspaceId: TEST_IDS.workspace },
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(client.listVisibleProjects).not.toHaveBeenCalled();
    expect(client.listProjectTasks).not.toHaveBeenCalled();
  });
});
