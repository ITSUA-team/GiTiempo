import type {
  ProjectResponse,
  TaskResponse,
  TimeEntryListResponse,
  TimeEntryResponse,
} from '@gitiempo/shared';
import { QueryObserver, skipToken } from '@tanstack/vue-query';
import { describe, expect, it, vi } from 'vitest';

import {
  loadIdleTimerContexts,
  resolveEligibleLastTrackedContext,
} from './top-bar-timer-last-context';
import { createTestQueryClient } from '@/test/query-client';
import type { TimeEntriesClient } from '@/services/time-entries-client';
import { timeEntriesKeys, timerKeys, userProjectsKeys } from './query-keys';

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
    const scope = { userId: TEST_IDS.user, workspaceId: TEST_IDS.workspace };
    const currentKey = timerKeys.currentRaw(scope);
    const entriesKey = timeEntriesKeys.list(scope, { limit: 1 });
    const projectsKey = userProjectsKeys.visibleProjects(scope);
    const tasksKey = userProjectsKeys.projectTasks(
      scope,
      TEST_IDS.project,
      'project',
    );

    queryClient.setQueryData(currentKey, { timeEntry: null });
    queryClient.setQueryData(entriesKey, createOwnEntriesResponse([]));
    queryClient.setQueryData(projectsKey, []);
    queryClient.setQueryData(tasksKey, []);

    const currentQuery = queryClient
      .getQueryCache()
      .find({ exact: true, queryKey: currentKey })!;
    const entriesQuery = queryClient
      .getQueryCache()
      .find({ exact: true, queryKey: entriesKey })!;
    const projectsQuery = queryClient
      .getQueryCache()
      .find({ exact: true, queryKey: projectsKey })!;
    const tasksQuery = queryClient
      .getQueryCache()
      .find({ exact: true, queryKey: tasksKey })!;
    queryClient.setQueryData(timerKeys.eligibleLastEntryWave(scope), {
      currentRawDataUpdateCount: currentQuery.state.dataUpdateCount,
      queryVersions: {
        [entriesQuery.queryHash]: entriesQuery.state.dataUpdateCount,
        [projectsQuery.queryHash]: projectsQuery.state.dataUpdateCount,
        [tasksQuery.queryHash]: tasksQuery.state.dataUpdateCount,
      },
    });

    queryClient.setQueryData(currentKey, { timeEntry: null });
    queryClient.setQueryData(
      entriesKey,
      createOwnEntriesResponse([createCompletedEntry()]),
    );
    queryClient.setQueryData(projectsKey, [createProject()]);
    queryClient.setQueryData(tasksKey, [createTask()]);

    await expect(
      loadIdleTimerContexts({ client, queryClient, scope }),
    ).resolves.toMatchObject({
      lastTrackedContext: { taskId: TEST_IDS.task },
    });
    expect(client.listOwnEntries).not.toHaveBeenCalled();
    expect(client.listVisibleProjects).not.toHaveBeenCalled();
    expect(client.listProjectTasks).not.toHaveBeenCalled();
  });

  it('does not reuse a wave after another current-timer update', async () => {
    const client = createClientMock({
      entries: [createCompletedEntry()],
      projects: [createProject()],
      tasks: [createTask()],
    });
    const queryClient = createTestQueryClient();
    const scope = { userId: TEST_IDS.user, workspaceId: TEST_IDS.workspace };
    const currentKey = timerKeys.currentRaw(scope);
    const entriesKey = timeEntriesKeys.list(scope, { limit: 1 });
    const projectsKey = userProjectsKeys.visibleProjects(scope);
    const tasksKey = userProjectsKeys.projectTasks(
      scope,
      TEST_IDS.project,
      'project',
    );

    queryClient.setQueryData(currentKey, { timeEntry: null });
    const currentQuery = queryClient.getQueryCache().find({
      exact: true,
      queryKey: currentKey,
    })!;
    queryClient.setQueryData(entriesKey, createOwnEntriesResponse([]));
    queryClient.setQueryData(projectsKey, []);
    queryClient.setQueryData(tasksKey, []);
    const entriesQuery = queryClient.getQueryCache().find({
      exact: true,
      queryKey: entriesKey,
    })!;
    const projectsQuery = queryClient.getQueryCache().find({
      exact: true,
      queryKey: projectsKey,
    })!;
    const tasksQuery = queryClient.getQueryCache().find({
      exact: true,
      queryKey: tasksKey,
    })!;
    queryClient.setQueryData(timerKeys.eligibleLastEntryWave(scope), {
      currentRawDataUpdateCount: currentQuery.state.dataUpdateCount,
      queryVersions: {
        [entriesQuery.queryHash]: entriesQuery.state.dataUpdateCount,
        [projectsQuery.queryHash]: projectsQuery.state.dataUpdateCount,
        [tasksQuery.queryHash]: tasksQuery.state.dataUpdateCount,
      },
    });
    queryClient.setQueryData(currentKey, { timeEntry: null });
    queryClient.setQueryData(entriesKey, createOwnEntriesResponse([createCompletedEntry()]));
    queryClient.setQueryData(projectsKey, [createProject()]);
    queryClient.setQueryData(tasksKey, [createTask({ title: 'Stale cache task' })]);
    queryClient.setQueryData(currentKey, { timeEntry: null });

    const context = await loadIdleTimerContexts({ client, queryClient, scope });

    expect(client.listOwnEntries).toHaveBeenCalledTimes(1);
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    expect(context.lastTrackedContext?.taskTitle).toBe('Improve reports filters');

    // A current visibility read must be visible to consumers even when
    // the saved timer wave has been superseded.
    client.listVisibleProjects.mockResolvedValueOnce([]);
    const afterRevocation = await loadIdleTimerContexts({ client, queryClient, scope });
    expect(afterRevocation.lastTrackedContext).toBeNull();
    expect(queryClient.getQueryData(projectsKey)).toEqual([]);
    expect(queryClient.getQueryData(userProjectsKeys.visibilityHistory(scope)))
      .toMatchObject({ revision: 1, revokedAt: { [TEST_IDS.project]: 1 } });
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    queryClient.clear();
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
