import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type {
  ProjectResponse,
  TaskResponse,
  TimeEntryListResponse,
  TimeEntryResponse,
} from '@gitiempo/shared';
import { ApiError } from '@gitiempo/web-shared/http';
import { focusManager } from '@tanstack/vue-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, defineComponent, h, ref, type Ref } from 'vue';

import { useTopBarTimer } from './useTopBarTimer';
import * as timerActionsModule from './useTopBarTimerActions';
import { useVisibleProjectsQuery } from '@/composables/query';
import { useProjectsData } from '@/composables/projects/useProjectsData';
import {
  timeEntriesKeys,
  timerGithubKeys,
  timerKeys,
  userMutationInvalidationKeys,
  userProjectsKeys,
} from '@/lib/query-keys';
import { TOP_BAR_TIMER_NEW_TASK_ID } from '@/lib/top-bar-timer-helpers';
import type { TimeEntriesClient } from '@/services/time-entries-client';
import { batchResultsFromTaskFixtures } from "@/test/project-task-batch-fixtures";
import { useAuthStore } from '@/stores/auth';
import {
  createTestQueryClient,
  createTestQueryPlugin,
} from '@/test/query-client';

const TEST_IDS = {
  hiddenProject: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9102',
  hiddenTask: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9202',
  project: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9101',
  runningEntry: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001',
  task: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9201',
  taskAlt: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9204',
  taskNew: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9203',
  user: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9301',
  workspace: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9401',
  workspaceOther: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9402',
} as const;

const TEST_SCOPE = {
  userId: null,
  workspaceId: null,
};

function createProject(
  id: string,
  name: string,
  isActive = true,
  defaultBillableForTasks = true,
): ProjectResponse {
  return {
    accessScope: 'project',
    capabilities: { canManageTasks: true },
    color: null,
    createdAt: '2026-04-20T12:00:00.000Z',
    defaultBillableForTasks,
    description: null,
    id,
    isActive,
    members: [],
    name,
    source: 'manual',
    referenceProvenance: null,
    timeRoundingStepMinutes: null,
    trackingMode: 'managed',
    totalSeconds: 43200,
    updatedAt: '2026-04-20T12:00:00.000Z',
    visibility: 'public',
    workspaceId: TEST_IDS.workspace,
  };
}

function createTask(
  id: string,
  projectId: string,
  title: string,
  isActive = true,
  status: TaskResponse['status'] = 'open',
  defaultBillableForTimeEntries = true,
): TaskResponse {
  return {
    accessScope: 'project',
    capabilities: { canManageTasks: true },
    createdAt: '2026-04-20T12:00:00.000Z',
    defaultBillableForTimeEntries,
    githubIssue: null,
    id,
    isActive,
    projectId,
    status,
    title,
    updatedAt: '2026-04-20T12:00:00.000Z',
    workspaceId: TEST_IDS.workspace,
  };
}

function createAccessToken(workspaceId: string = TEST_IDS.workspace, role = 'member'): string {
  const payload = globalThis
    .btoa(JSON.stringify({ role, sub: TEST_IDS.user, workspaceId }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');

  return ['header', payload, 'signature'].join('.');
}

function createRunningEntry(
  overrides: Partial<TimeEntryResponse> = {},
): TimeEntryResponse {
  const {
    githubIssue = null,
    project = { id: TEST_IDS.project, name: 'Project Orion' },
    projectId = project.id,
    task = { id: TEST_IDS.task, title: 'Improve reports filters' },
    taskId = task.id,
    workspace: overrideWorkspace,
    workspaceId: overrideWorkspaceId,
    ...entryOverrides
  } = overrides;
  const workspace = overrideWorkspace ?? {
    id: overrideWorkspaceId ?? TEST_IDS.workspace,
    name:
      (overrideWorkspaceId ?? TEST_IDS.workspace) === TEST_IDS.workspaceOther
        ? 'Workspace Alpha'
        : 'Workspace Beta',
  };
  const workspaceId = overrideWorkspaceId ?? workspace.id;

  return {
    createdAt: '2026-04-21T09:00:00.000Z',
    description: null,
    durationSeconds: null,
    endedAt: null,
    id: TEST_IDS.runningEntry,
    isBillable: true,
    project,
    projectId,
    source: 'web',
    startedAt: '2026-04-21T09:00:00.000Z',
    task,
    taskId,
    updatedAt: '2026-04-21T09:00:00.000Z',
    user: {
      avatarUrl: null,
      displayName: 'Alexey Tsukanov',
      email: 'alexey@example.com',
      id: TEST_IDS.user,
    },
    userId: TEST_IDS.user,
    workspace,
    workspaceId,
    githubIssue,
    invoiceId: null,
    ...entryOverrides,
  };
}

function createCompletedEntry(
  overrides: Partial<TimeEntryResponse> = {},
): TimeEntryResponse {
  return createRunningEntry({
    durationSeconds: 3600,
    endedAt: '2026-04-21T10:00:00.000Z',
    source: 'manual',
    updatedAt: '2026-04-21T10:00:00.000Z',
    ...overrides,
  });
}

function createOwnEntriesResponse(
  items: TimeEntryResponse[],
  meta: TimeEntryListResponse['meta'] = {
    limit: 10,
    page: 1,
    total: items.length,
    totalPages: 1,
  },
): TimeEntryListResponse {
  return { items, meta };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });

  return { promise, resolve, reject };
}

function createClientMock(): TimeEntriesClient & {
  backfillTaskBillableDefault: ReturnType<
    typeof vi.fn<TimeEntriesClient['backfillTaskBillableDefault']>
  >;
  createManualEntry: ReturnType<
    typeof vi.fn<TimeEntriesClient['createManualEntry']>
  >;
  createTask: ReturnType<typeof vi.fn<TimeEntriesClient['createTask']>>;
  deleteEntry: ReturnType<typeof vi.fn<TimeEntriesClient['deleteEntry']>>;
  deleteTask: ReturnType<typeof vi.fn<TimeEntriesClient['deleteTask']>>;
  ensureGitHubIssueTask: ReturnType<
    typeof vi.fn<TimeEntriesClient['ensureGitHubIssueTask']>
  >;
  getCurrentTimer: ReturnType<
    typeof vi.fn<TimeEntriesClient['getCurrentTimer']>
  >;
  listProjectGitHubIssues: ReturnType<
    typeof vi.fn<TimeEntriesClient['listProjectGitHubIssues']>
  >;
  listGitHubOwners: ReturnType<
    typeof vi.fn<TimeEntriesClient['listGitHubOwners']>
  >;
  listGitHubProjectIssues: ReturnType<
    typeof vi.fn<TimeEntriesClient['listGitHubProjectIssues']>
  >;
  listGitHubProjects: ReturnType<
    typeof vi.fn<TimeEntriesClient['listGitHubProjects']>
  >;
  listOwnEntries: ReturnType<typeof vi.fn<TimeEntriesClient['listOwnEntries']>>;
  listProjectTimeEntries: ReturnType<
    typeof vi.fn<TimeEntriesClient['listProjectTimeEntries']>
  >;
  listProjectTasks: ReturnType<
    typeof vi.fn<TimeEntriesClient['listProjectTasks']>
  >;
  listVisibleProjects: ReturnType<
    typeof vi.fn<TimeEntriesClient['listVisibleProjects']>
  >;
  startTimer: ReturnType<typeof vi.fn<TimeEntriesClient['startTimer']>>;
  stopTimer: ReturnType<typeof vi.fn<TimeEntriesClient['stopTimer']>>;
  updateEntry: ReturnType<typeof vi.fn<TimeEntriesClient['updateEntry']>>;
  updateTask: ReturnType<typeof vi.fn<TimeEntriesClient['updateTask']>>;
} {
  const client = {
    backfillTaskBillableDefault: vi.fn(async () => ({
      timeEntriesUpdated: 0,
    })),
    createManualEntry: vi.fn(async () => createCompletedEntry()),
    createTask: vi.fn<TimeEntriesClient['createTask']>(async (projectId, input) =>
      createTask(
        TEST_IDS.taskNew,
        projectId,
        input.title,
        true,
        'open',
        input.defaultBillableForTimeEntries ?? true,
      ),
    ),
    deleteEntry: vi.fn(async () => undefined),
    deleteTask: vi.fn(async () => undefined),
    ensureGitHubIssueTask: vi.fn(async () =>
      createTask(TEST_IDS.task, TEST_IDS.project, 'GitHub issue'),
    ),
    getCurrentTimer: vi.fn(async () => ({ timeEntry: null })),
    getTask: vi.fn(),
    listGitHubOwners: vi.fn(async () => ({ items: [] })),
    listGitHubProjectIssues: vi.fn(),
    listGitHubProjects: vi.fn(),
    listProjectGitHubIssues: vi.fn(async () => ({
      items: [],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
    })),
    listOwnEntries: vi.fn(async () => createOwnEntriesResponse([])),
    listProjectTimeEntries: vi.fn(async () => createOwnEntriesResponse([])),
    listProjectTasks: vi.fn<TimeEntriesClient['listProjectTasks']>(async () => []),
    listVisibleProjects: vi.fn<TimeEntriesClient['listVisibleProjects']>(async () => []),
    startTimerFromGitHub: vi.fn(),
    startTimer: vi.fn(async () => createRunningEntry()),
    stopTimer: vi.fn(async () => createCompletedEntry()),
    updateEntry: vi.fn(async () => createRunningEntry()),
    updateTask: vi.fn(async () =>
      createTask(TEST_IDS.task, TEST_IDS.project, 'Updated task'),
    ),
  };
  return {
    ...client,
    listProjectTasksBatch: batchResultsFromTaskFixtures(client.listProjectTasks, client.listVisibleProjects),
  };
}

function createMaterializationFixture(client: ReturnType<typeof createClientMock>) {
  const project = { ...createProject(TEST_IDS.project, 'GitHub project'), source: 'github' as const };
  const existingTask = createTask(TEST_IDS.task, project.id, 'Existing task');
  const materializedTask = {
    ...createTask(TEST_IDS.taskAlt, project.id, 'Newly materialized issue'),
    githubIssue: { githubRepo: 'org/repo', issueNumber: 7 },
  };
  client.listVisibleProjects.mockResolvedValue([project]);
  client.listProjectTasks.mockResolvedValue([existingTask]);
  client.listProjectGitHubIssues.mockResolvedValue({
    items: [{
      id: 'issue-7', nodeId: 'node-7', number: 7, title: materializedTask.title,
      repository: { fullName: 'org/repo', name: 'repo', owner: 'org' },
      state: 'open', updatedAt: '2026-04-21T10:00:00.000Z',
      url: 'https://github.com/org/repo/issues/7',
    }],
    pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
  });
  function materialize() {
    client.listProjectTasks.mockResolvedValue([existingTask, materializedTask]);
    return materializedTask;
  }
  client.ensureGitHubIssueTask.mockImplementation(async () => materialize());
  return { project, existingTask, materializedTask, materialize };
}

function mountTopBarTimer(options?: {
  accessToken?: string;
  client?: ReturnType<typeof createClientMock>;
  toast?: { add: ReturnType<typeof vi.fn> };
  visibleProjectsObserver?: boolean;
  projectsRoute?: Ref<boolean>;
}) {
  const pinia = createPinia();

  setActivePinia(pinia);

  const authStore = useAuthStore();

  authStore.accessToken = options?.accessToken ?? 'access-token';
  const client = options?.client ?? createClientMock();
  const queryClient = createTestQueryClient();
  const toast = options?.toast ?? { add: vi.fn() };
  let topBarTimer!: ReturnType<typeof useTopBarTimer>;
  // eslint-disable-next-line vue/one-component-per-file -- Model the route independently of the persistent timer.
  const ProjectsRoute = defineComponent({
    setup() {
      const data = useProjectsData({
        client,
        enabled: computed(() => true),
        scope: computed(() => TEST_SCOPE),
        onLoadProjectsError: vi.fn(),
        onLoadTasksError: vi.fn(),
      });
      return () => h('div', Object.values(data.tasksByProjectId.value).flat().map((task) => task.title).join(' | '));
    },
  });
  // eslint-disable-next-line vue/one-component-per-file -- The route mounts and unmounts within this test harness.
  const Harness = defineComponent({
    setup() {
      topBarTimer = useTopBarTimer({
        client,
        toast: toast as never,
      });

      if (options?.visibleProjectsObserver) {
        useVisibleProjectsQuery({ client, enabled: true, scope: TEST_SCOPE });
      }
      return () => options?.projectsRoute?.value ? h(ProjectsRoute) : h('div');
    },
  });

  const wrapper = mount(Harness, {
    global: {
      plugins: [pinia, createTestQueryPlugin(queryClient)],
    },
  });

  return { client, queryClient, topBarTimer, toast, wrapper };
}

async function startTimerFromSeededDialog(
  topBarTimer: ReturnType<typeof useTopBarTimer>,
): Promise<void> {
  await topBarTimer.openDialog();
  await flushPromises();
  await topBarTimer.startTimerFromDialog();
}

describe('useTopBarTimer', () => {
  const wrappers: VueWrapper[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-21T10:00:00.000Z'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()?.unmount();
    }

    vi.restoreAllMocks();
    vi.useRealTimers();
    focusManager.setFocused(undefined);
  });

  it('loads the current running timer and exposes popup stop state', async () => {
    const client = createClientMock();

    client.getCurrentTimer.mockResolvedValueOnce({
      timeEntry: createRunningEntry({
        githubIssue: {
          githubRepo: 'octo/repo',
          issueNumber: 184,
        },
      }),
    });

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;
    await flushPromises();

    expect(topBarTimer.primaryActionLabel.value).toBe('Stop');
    expect(topBarTimer.currentTimer.value?.project.name).toBe('Project Orion');
    expect(topBarTimer.currentTimer.value?.task.title).toBe(
      'Improve reports filters',
    );
    expect(topBarTimer.selectedContext.value?.taskId).toBe(TEST_IDS.task);
    expect(topBarTimer.timerGitHubIssue.value).toEqual({
      githubRepo: 'octo/repo',
      issueNumber: 184,
    });
  });

  it('classifies a running timer from another workspace after workspace switching', async () => {
    const client = createClientMock();

    client.getCurrentTimer.mockResolvedValueOnce({
      timeEntry: createRunningEntry({
        workspace: { id: TEST_IDS.workspaceOther, name: 'Workspace Alpha' },
        workspaceId: TEST_IDS.workspaceOther,
      }),
    });

    const mounted = mountTopBarTimer({
      accessToken: createAccessToken(TEST_IDS.workspace),
      client,
    });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;
    await flushPromises();

    expect(topBarTimer.isCrossWorkspaceTimer.value).toBe(true);
    expect(topBarTimer.timerWorkspaceContextLabel.value).toBe(
      'Running in Workspace Alpha',
    );
    expect(topBarTimer.isDialogSecondaryActionDisabled.value).toBe(true);
  });

  it('resolves the last eligible tracked task when idle', async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listOwnEntries.mockResolvedValueOnce(
      createOwnEntriesResponse([createCompletedEntry()]),
    );
    client.listProjectTasks.mockResolvedValueOnce([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
    ]);

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();

    expect(topBarTimer.primaryActionLabel.value).toBe('Start');
    expect(client.listOwnEntries).toHaveBeenCalledTimes(1);
    expect(client.listOwnEntries).toHaveBeenCalledWith({ limit: 1 });
    expect(topBarTimer.selectedContext.value).toEqual({
      githubIssue: null,
      projectId: TEST_IDS.project,
      projectName: 'Project Orion',
      source: 'local',
      taskId: TEST_IDS.task,
      taskTitle: 'Improve reports filters',
    });
    expect(client.listOwnEntries).toHaveBeenCalledWith({ limit: 1 });
  });

  it('clears a stale GitHub last-task context after window refocus removes its final own entry', async () => {
    const client = createClientMock();
    const githubIssue = {
      githubRepo: 'My-test-org-for-clock/external-test-repo',
      issueNumber: 901,
    };

    client.listOwnEntries
      .mockResolvedValueOnce(
        createOwnEntriesResponse([
          createCompletedEntry({ githubIssue }),
        ]),
      )
      .mockResolvedValueOnce(createOwnEntriesResponse([]));
    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'External repository'),
    ]);
    client.listProjectTasks.mockResolvedValue([
      {
        ...createTask(TEST_IDS.task, TEST_IDS.project, 'External issue'),
        githubIssue,
      },
    ]);

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();

    expect(topBarTimer.timerGitHubIssue.value).toEqual(githubIssue);
    expect(topBarTimer.selectedContext.value?.taskId).toBe(TEST_IDS.task);

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await flushPromises();

    expect(client.listOwnEntries).toHaveBeenCalledTimes(2);
    expect(topBarTimer.selectedContext.value).toBeNull();
    expect(topBarTimer.timerGitHubIssue.value).toBeNull();
    expect(topBarTimer.timerTaskLabel.value).toBe(
      'Choose a visible project and task.',
    );
  });

  it('loads GitHub issues for a GitHub project and materializes the selected issue before start', async () => {
    const client = createClientMock();
    const githubProject = {
      ...createProject(TEST_IDS.project, 'My-test-org-for-clock/test-repo'),
      source: 'github' as const,
    };
    const syncedTask = {
      ...createTask(TEST_IDS.task, TEST_IDS.project, 'some test issue'),
      githubIssue: {
        githubRepo: 'My-test-org-for-clock/test-repo',
        issueNumber: 1,
      },
    };
    const materializedTask = {
      ...createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'second test issue'),
      githubIssue: {
        githubRepo: 'My-test-org-for-clock/test-repo',
        issueNumber: 2,
      },
    };

    client.listVisibleProjects.mockResolvedValue([githubProject]);
    client.listProjectTasks.mockResolvedValue([syncedTask]);
    client.listProjectGitHubIssues.mockResolvedValue({
      items: [
        {
          id: 'issue-1',
          nodeId: 'node-1',
          number: 1,
          repository: {
            fullName: 'My-test-org-for-clock/test-repo',
            name: 'test-repo',
            owner: 'My-test-org-for-clock',
          },
          state: 'open',
          title: 'some test issue',
          updatedAt: '2026-04-21T10:00:00.000Z',
          url: 'https://github.com/My-test-org-for-clock/test-repo/issues/1',
        },
        {
          id: 'issue-2',
          nodeId: 'node-2',
          number: 2,
          repository: {
            fullName: 'My-test-org-for-clock/test-repo',
            name: 'test-repo',
            owner: 'My-test-org-for-clock',
          },
          state: 'open',
          title: 'second test issue',
          updatedAt: '2026-04-21T10:01:00.000Z',
          url: 'https://github.com/My-test-org-for-clock/test-repo/issues/2',
        },
      ],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
    });
    client.ensureGitHubIssueTask.mockResolvedValue(materializedTask);
    client.startTimer.mockResolvedValue(
      createRunningEntry({
        githubIssue: materializedTask.githubIssue,
        project: { id: TEST_IDS.project, name: githubProject.name },
        projectId: TEST_IDS.project,
        task: { id: TEST_IDS.taskAlt, title: materializedTask.title },
        taskId: TEST_IDS.taskAlt,
      }),
    );

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;
    await flushPromises();

    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(TEST_IDS.project);
    await flushPromises();

    expect(client.listProjectGitHubIssues).toHaveBeenCalledWith(
      TEST_IDS.project,
      { limit: 30, state: 'open' },
    );
    expect(topBarTimer.taskOptions.value.map((task) => task.title)).toEqual([
      'some test issue',
      'second test issue',
    ]);

    const githubIssueOption = topBarTimer.taskOptions.value.find(
      (task) => task.title === 'second test issue',
    );
    expect(githubIssueOption).toBeDefined();

    topBarTimer.setSelectedTaskId(githubIssueOption!.id);
    await topBarTimer.startTimerFromDialog();
    await flushPromises();

    expect(client.ensureGitHubIssueTask).toHaveBeenCalledWith({
      projectId: TEST_IDS.project,
      issueNumber: 2,
    });
    expect(client.startTimer).toHaveBeenCalledWith({
      taskId: TEST_IDS.taskAlt,
    });
  });

  it.each([
    { outcome: 'failed', active: false },
    { outcome: 'successful', active: false },
    { outcome: 'failed', active: true },
    { outcome: 'successful', active: true },
  ])('reconciles materialized tasks after a $outcome Start, with Projects active: $active', async ({ outcome, active }) => {
    const client = createClientMock();
    const { project, materializedTask, existingTask } = createMaterializationFixture(client);
    const projectsRoute = ref(true);
    const startResult = createRunningEntry({
      project: { id: project.id, name: project.name },
      task: { id: materializedTask.id, title: materializedTask.title },
      githubIssue: materializedTask.githubIssue,
    });
    if (outcome === 'failed') client.startTimer.mockRejectedValueOnce(new ApiError('Start unavailable', { status: 503 }));
    else client.startTimer.mockImplementation(async () => {
      client.getCurrentTimer.mockResolvedValue({ timeEntry: startResult });
      return startResult;
    });
    const mounted = mountTopBarTimer({ client, projectsRoute });
    wrappers.push(mounted.wrapper);
    const { topBarTimer, queryClient, wrapper } = mounted;
    await flushPromises();
    expect(wrapper.text()).toContain(existingTask.title);
    expect(wrapper.text()).not.toContain(materializedTask.title);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);

    projectsRoute.value = active;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    const issue = topBarTimer.taskOptions.value.find((option) => option.title === materializedTask.title)!;
    expect(issue.id).not.toBe(materializedTask.id);
    topBarTimer.setSelectedTaskId(issue.id);
    await topBarTimer.startTimerFromDialog();
    await flushPromises();

    expect(client.ensureGitHubIssueTask).toHaveBeenCalledTimes(1);
    expect(client.startTimer).toHaveBeenCalledExactlyOnceWith({ taskId: materializedTask.id });
    expect(topBarTimer.isDialogOpen.value).toBe(outcome === 'failed');
    const rawKey = userProjectsKeys.projectTasks(TEST_SCOPE, project.id, 'project');
    if (outcome === 'failed') {
      expect(topBarTimer.selectedTaskId.value).toBe(materializedTask.id);
      expect(topBarTimer.timerActionErrorMessage.value).toBe('Start unavailable');
    }
    if (!active) {
      expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
      expect(queryClient.getQueryState(rawKey)?.isInvalidated).toBe(true);
      topBarTimer.closeDialog();
      projectsRoute.value = true;
      await flushPromises();
    }
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain(materializedTask.title);
    expect(queryClient.getQueryData(rawKey)).toEqual([existingTask, materializedTask]);
  });

  it('retries a failed Start with its existing materialized selection without rematerializing', async () => {
    const client = createClientMock();
    const { project, materializedTask } = createMaterializationFixture(client);
    const started = createRunningEntry({
      project: { id: project.id, name: project.name },
      task: { id: materializedTask.id, title: materializedTask.title },
      githubIssue: materializedTask.githubIssue,
    });
    client.startTimer.mockRejectedValueOnce(new ApiError('Start unavailable', { status: 503 }))
      .mockImplementation(async () => {
        client.getCurrentTimer.mockResolvedValue({ timeEntry: started });
        return started;
      });
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    topBarTimer.setSelectedTaskId(topBarTimer.taskOptions.value.find((option) => option.title === materializedTask.title)!.id);
    topBarTimer.setSelectedDescription('Retry draft');
    await topBarTimer.startTimerFromDialog();
    expect(topBarTimer.isDialogOpen.value).toBe(true);
    expect(topBarTimer.selectedTaskId.value).toBe(materializedTask.id);
    expect(topBarTimer.selectedDescription.value).toBe('Retry draft');
    expect(topBarTimer.isConfirmingSelection.value).toBe(false);
    await topBarTimer.startTimerFromDialog();
    expect(client.ensureGitHubIssueTask).toHaveBeenCalledTimes(1);
    expect(client.startTimer).toHaveBeenCalledTimes(2);
    expect(client.startTimer).toHaveBeenLastCalledWith({ taskId: materializedTask.id, description: 'Retry draft' });
    expect(topBarTimer.isTimerRunning.value).toBe(true);
    expect(topBarTimer.isDialogOpen.value).toBe(false);
  });

  it.each([false, true])('does not convert materialization for an original %s running timer into a mutation of a replacement timer', async (wasRunning) => {
    const client = createClientMock();
    const { project, materializedTask, materialize } = createMaterializationFixture(client);
    const initial = wasRunning ? createRunningEntry() : null;
    const replacement = createRunningEntry({
      id: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002',
      description: 'Remote draft',
    });
    client.getCurrentTimer.mockResolvedValue({ timeEntry: initial });
    const resolvingTask = createDeferred<TaskResponse>();
    client.ensureGitHubIssueTask.mockReturnValueOnce(resolvingTask.promise);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { topBarTimer, queryClient, toast } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    topBarTimer.setSelectedTaskId(topBarTimer.taskOptions.value.find((option) => option.title === materializedTask.title)!.id);
    topBarTimer.setSelectedDescription('Original draft');
    const action = wasRunning ? topBarTimer.confirmSelectedTask() : topBarTimer.startTimerFromDialog();
    await flushPromises();
    expect(client.ensureGitHubIssueTask).toHaveBeenCalledTimes(1);
    expect(topBarTimer.isConfirmingSelection.value).toBe(true);
    expect(topBarTimer.isDialogPrimaryActionDisabled.value).toBe(true);

    client.getCurrentTimer.mockResolvedValue({ timeEntry: replacement });
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await flushPromises();
    expect(topBarTimer.currentTimer.value).toEqual(replacement);
    expect(topBarTimer.isDialogPrimaryActionDisabled.value).toBe(true);
    await topBarTimer.handleDialogPrimaryAction();
    await topBarTimer.confirmSelectedTask();
    expect(client.ensureGitHubIssueTask).toHaveBeenCalledTimes(1);
    resolvingTask.resolve(materialize());
    await action;
    await flushPromises();

    expect(client.startTimer).not.toHaveBeenCalled();
    expect(client.updateEntry).not.toHaveBeenCalled();
    expect(client.stopTimer).not.toHaveBeenCalled();
    expect(topBarTimer.currentTimer.value).toEqual(replacement);
    expect(topBarTimer.isDialogOpen.value).toBe(true);
    expect(topBarTimer.isConfirmingSelection.value).toBe(false);
    expect(topBarTimer.selectedTaskId.value).toBe(materializedTask.id);
    expect(topBarTimer.selectedDescription.value).toBe('Original draft');
    expect(queryClient.getQueryState(userProjectsKeys.projectTasks(TEST_SCOPE, project.id, 'project'))?.isInvalidated).toBe(true);
    expect(toast.add).toHaveBeenCalledWith(expect.objectContaining({
      severity: 'info',
      summary: 'Timer status refreshed',
    }));
  });

  it('reconciles a materialized issue even after its dialog closes, replacing an older task read', async () => {
    const client = createClientMock();
    const { project, existingTask, materializedTask, materialize } = createMaterializationFixture(client);
    const resolvingTask = createDeferred<TaskResponse>();
    client.ensureGitHubIssueTask.mockReturnValueOnce(resolvingTask.promise);
    const projectsRoute = ref(true);
    const mounted = mountTopBarTimer({ client, projectsRoute });
    wrappers.push(mounted.wrapper);
    const { topBarTimer, queryClient, wrapper } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    topBarTimer.setSelectedTaskId(topBarTimer.taskOptions.value.find((option) => option.title === materializedTask.title)!.id);
    const action = topBarTimer.startTimerFromDialog();
    await flushPromises();

    const oldTasks = createDeferred<TaskResponse[]>();
    const rawKey = userProjectsKeys.projectTasks(TEST_SCOPE, project.id, 'project');
    client.listProjectTasks.mockReturnValueOnce(oldTasks.promise);
    const obsoleteRead = queryClient.fetchQuery({
      queryKey: rawKey, queryFn: () => client.listProjectTasks(project.id), staleTime: 0,
    }).catch(() => undefined);
    await flushPromises();
    topBarTimer.closeDialog();
    resolvingTask.resolve(materialize());
    await action;
    await flushPromises();
    oldTasks.resolve([existingTask]);
    await obsoleteRead;
    await flushPromises();

    expect(client.startTimer).not.toHaveBeenCalled();
    expect(client.updateEntry).not.toHaveBeenCalled();
    expect(client.stopTimer).not.toHaveBeenCalled();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(3);
    expect(queryClient.getQueryData(rawKey)).toEqual([existingTask, materializedTask]);
    expect(wrapper.text()).toContain(materializedTask.title);
    expect(topBarTimer.isDialogOpen.value).toBe(false);
  });

  it('does not apply a late materialization to a replacement role in the same workspace', async () => {
    const client = createClientMock();
    const { project, materializedTask } = createMaterializationFixture(client);
    const resolvingTask = createDeferred<TaskResponse>();
    client.ensureGitHubIssueTask.mockReturnValueOnce(resolvingTask.promise);
    const mounted = mountTopBarTimer({ client, accessToken: createAccessToken(TEST_IDS.workspace, 'admin') });
    wrappers.push(mounted.wrapper);
    const { topBarTimer, queryClient } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    topBarTimer.setSelectedTaskId(topBarTimer.taskOptions.value.find((option) => option.title === materializedTask.title)!.id);
    const action = topBarTimer.startTimerFromDialog();
    await flushPromises();

    useAuthStore().accessToken = createAccessToken();
    await flushPromises();
    const memberScope = { userId: TEST_IDS.user, workspaceId: TEST_IDS.workspace, role: 'member' };
    const memberRawKey = userProjectsKeys.projectTasks(memberScope, project.id, 'project');
    const memberTask = createTask(TEST_IDS.taskNew, project.id, 'Current member task');
    queryClient.setQueryData(memberRawKey, [memberTask]);
    resolvingTask.resolve(materializedTask);
    await action;
    await flushPromises();

    expect(client.startTimer).not.toHaveBeenCalled();
    expect(client.updateEntry).not.toHaveBeenCalled();
    expect(client.stopTimer).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(memberRawKey)).toEqual([memberTask]);
    expect(queryClient.getQueryState(memberRawKey)?.isInvalidated).toBe(false);
    expect(topBarTimer.taskOptions.value).not.toContainEqual(materializedTask);
  });

  it('serves cached options on reopen and refreshes project source once the cache is invalidated, so newly connected GitHub projects show issues', async () => {
    const client = createClientMock();
    const localTask = createTask(
      TEST_IDS.task,
      TEST_IDS.project,
      'Improve reports filters',
    );
    const manualProject = createProject(
      TEST_IDS.project,
      'My-test-org-for-clock/test-repo',
    );
    const githubProject = {
      ...manualProject,
      source: 'github' as const,
    };

    client.listVisibleProjects
      .mockResolvedValueOnce([manualProject])
      .mockResolvedValueOnce([githubProject]);
    client.listProjectTasks.mockResolvedValue([localTask]);
    client.listProjectGitHubIssues.mockResolvedValue({
      items: [
        {
          id: 'issue-2',
          nodeId: 'node-2',
          number: 2,
          repository: {
            fullName: 'My-test-org-for-clock/test-repo',
            name: 'test-repo',
            owner: 'My-test-org-for-clock',
          },
          state: 'open',
          title: 'second test issue',
          updatedAt: '2026-04-21T10:01:00.000Z',
          url: 'https://github.com/My-test-org-for-clock/test-repo/issues/2',
        },
      ],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
    });

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { queryClient, topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(TEST_IDS.project);
    await flushPromises();

    expect(client.listProjectGitHubIssues).not.toHaveBeenCalled();
    expect(topBarTimer.taskOptions.value.map((task) => task.title)).toEqual([
      'Improve reports filters',
    ]);

    const callsBeforeReopen = client.listVisibleProjects.mock.calls.length;

    topBarTimer.closeDialog();
    await topBarTimer.openDialog();
    await flushPromises();

    expect(client.listVisibleProjects).toHaveBeenCalledTimes(callsBeforeReopen);

    await queryClient.invalidateQueries();
    topBarTimer.closeDialog();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(TEST_IDS.project);
    await flushPromises();

    expect(client.listVisibleProjects.mock.calls.length).toBeGreaterThan(
      callsBeforeReopen,
    );
    expect(client.listProjectGitHubIssues).toHaveBeenCalledWith(
      TEST_IDS.project,
      { limit: 30, state: 'open' },
    );
    expect(topBarTimer.taskOptions.value.map((task) => task.title)).toEqual([
      'Improve reports filters',
      'second test issue',
    ]);
  });

  it('keeps local task options visible and retries GitHub suggestions after a failed GitHub load', async () => {
    const client = createClientMock();
    const githubProject = {
      ...createProject(TEST_IDS.project, 'My-test-org-for-clock/test-repo'),
      source: 'github' as const,
    };
    const localTask = createTask(
      TEST_IDS.task,
      TEST_IDS.project,
      'Improve reports filters',
    );

    client.listVisibleProjects.mockResolvedValue([githubProject]);
    client.listProjectTasks.mockResolvedValue([localTask]);
    client.listProjectGitHubIssues
      .mockRejectedValueOnce(new Error('GitHub is temporarily unavailable'))
      .mockResolvedValueOnce({
        items: [
          {
            id: 'issue-2',
            nodeId: 'node-2',
            number: 2,
            repository: {
              fullName: 'My-test-org-for-clock/test-repo',
              name: 'test-repo',
              owner: 'My-test-org-for-clock',
            },
            state: 'open',
            title: 'second test issue',
            updatedAt: '2026-04-21T10:01:00.000Z',
            url: 'https://github.com/My-test-org-for-clock/test-repo/issues/2',
          },
        ],
        pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
      });

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(TEST_IDS.project);
    await flushPromises();

    expect(topBarTimer.tasksErrorMessage.value).toBe(
      'GitHub is temporarily unavailable',
    );
    expect(topBarTimer.taskOptions.value.map((task) => task.title)).toEqual([
      'Improve reports filters',
    ]);

    topBarTimer.setSelectedProjectId(null);
    await flushPromises();
    topBarTimer.setSelectedProjectId(TEST_IDS.project);
    await flushPromises();

    expect(client.listProjectGitHubIssues).toHaveBeenCalledTimes(2);
    expect(topBarTimer.tasksErrorMessage.value).toBeNull();
    expect(topBarTimer.taskOptions.value.map((task) => task.title)).toEqual([
      'Improve reports filters',
      'second test issue',
    ]);
  });

  it('keeps the dialog open and skips timer start when GitHub issue materialization fails', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };
    const githubProject = {
      ...createProject(TEST_IDS.project, 'My-test-org-for-clock/test-repo'),
      source: 'github' as const,
    };

    client.listVisibleProjects.mockResolvedValue([githubProject]);
    client.listProjectTasks.mockResolvedValue([]);
    client.listProjectGitHubIssues.mockResolvedValue({
      items: [
        {
          id: 'issue-2',
          nodeId: 'node-2',
          number: 2,
          repository: {
            fullName: 'My-test-org-for-clock/test-repo',
            name: 'test-repo',
            owner: 'My-test-org-for-clock',
          },
          state: 'open',
          title: 'second test issue',
          updatedAt: '2026-04-21T10:01:00.000Z',
          url: 'https://github.com/My-test-org-for-clock/test-repo/issues/2',
        },
      ],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
    });
    client.ensureGitHubIssueTask.mockRejectedValueOnce(
      new ApiError('GitHub issue is closed', { status: 422 }),
    );

    const mounted = mountTopBarTimer({ client, toast });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(TEST_IDS.project);
    await flushPromises();

    const githubIssueOption = topBarTimer.taskOptions.value.find(
      (task) => task.title === 'second test issue',
    );
    expect(githubIssueOption).toBeDefined();

    topBarTimer.setSelectedTaskId(githubIssueOption!.id);
    await topBarTimer.startTimerFromDialog();
    await flushPromises();

    expect(client.ensureGitHubIssueTask).toHaveBeenCalledWith({
      projectId: TEST_IDS.project,
      issueNumber: 2,
    });
    expect(client.startTimer).not.toHaveBeenCalled();
    expect(topBarTimer.isDialogOpen.value).toBe(true);
    expect(topBarTimer.selectedTaskId.value).toBe(githubIssueOption!.id);
    expect(topBarTimer.selectionUpdateErrorMessage.value).toBe(
      'GitHub issue is closed',
    );
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'error',
        summary: 'Could not prepare GitHub issue',
      }),
    );
  });

  it('loads GitHub issues when updating a running timer from an existing GitHub task', async () => {
    const client = createClientMock();
    const githubProject = createProject(
      TEST_IDS.project,
      'My-test-org-for-clock/test-repo',
    );
    const syncedTask = {
      ...createTask(TEST_IDS.task, TEST_IDS.project, 'some test issue'),
      githubIssue: {
        githubRepo: 'My-test-org-for-clock/test-repo',
        issueNumber: 1,
      },
    };

    client.getCurrentTimer.mockResolvedValue({
      timeEntry: createRunningEntry({
        githubIssue: syncedTask.githubIssue,
        project: { id: TEST_IDS.project, name: githubProject.name },
        projectId: TEST_IDS.project,
        task: { id: TEST_IDS.task, title: syncedTask.title },
        taskId: TEST_IDS.task,
      }),
    });
    client.listVisibleProjects.mockResolvedValue([githubProject]);
    client.listProjectTasks.mockResolvedValue([syncedTask]);
    client.listProjectGitHubIssues.mockResolvedValue({
      items: [
        {
          id: 'issue-3',
          nodeId: 'node-3',
          number: 3,
          repository: {
            fullName: 'My-test-org-for-clock/test-repo',
            name: 'test-repo',
            owner: 'My-test-org-for-clock',
          },
          state: 'open',
          title: 'other issue',
          updatedAt: '2026-06-25T09:23:27.000Z',
          url: 'https://github.com/My-test-org-for-clock/test-repo/issues/3',
        },
        {
          id: 'issue-2',
          nodeId: 'node-2',
          number: 2,
          repository: {
            fullName: 'My-test-org-for-clock/test-repo',
            name: 'test-repo',
            owner: 'My-test-org-for-clock',
          },
          state: 'open',
          title: 'My first issue',
          updatedAt: '2026-03-16T16:54:23.000Z',
          url: 'https://github.com/My-test-org-for-clock/test-repo/issues/2',
        },
        {
          id: 'issue-1',
          nodeId: 'node-1',
          number: 1,
          repository: {
            fullName: 'My-test-org-for-clock/test-repo',
            name: 'test-repo',
            owner: 'My-test-org-for-clock',
          },
          state: 'open',
          title: 'some test issue',
          updatedAt: '2026-03-16T15:18:30.000Z',
          url: 'https://github.com/My-test-org-for-clock/test-repo/issues/1',
        },
      ],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
    });

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;
    await flushPromises();

    await topBarTimer.openDialog();
    await flushPromises();

    expect(client.listProjectGitHubIssues).toHaveBeenCalledWith(
      TEST_IDS.project,
      { limit: 30, state: 'open' },
    );
    expect(topBarTimer.taskOptions.value.map((task) => task.title)).toEqual([
      'some test issue',
      'other issue',
      'My first issue',
    ]);
  });

  it('loads sibling GitHub issues from the running timer issue when project metadata is stale', async () => {
    const client = createClientMock();
    const githubIssue = {
      githubRepo: 'My-test-org-for-clock/test-repo',
      issueNumber: 1,
    };
    const localTask = createTask(
      TEST_IDS.task,
      TEST_IDS.project,
      'some test issue',
    );
    const project = createProject(
      TEST_IDS.project,
      'My-test-org-for-clock/test-repo',
    );

    client.getCurrentTimer.mockResolvedValue({
      timeEntry: createRunningEntry({
        githubIssue,
        project: { id: TEST_IDS.project, name: project.name },
        projectId: TEST_IDS.project,
        task: { id: TEST_IDS.task, title: localTask.title },
        taskId: TEST_IDS.task,
      }),
    });
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([localTask]);
    client.listProjectGitHubIssues.mockResolvedValue({
      items: [
        {
          id: 'issue-3',
          nodeId: 'node-3',
          number: 3,
          repository: {
            fullName: 'My-test-org-for-clock/test-repo',
            name: 'test-repo',
            owner: 'My-test-org-for-clock',
          },
          state: 'open',
          title: 'other issue',
          updatedAt: '2026-06-25T09:23:27.000Z',
          url: 'https://github.com/My-test-org-for-clock/test-repo/issues/3',
        },
        {
          id: 'issue-2',
          nodeId: 'node-2',
          number: 2,
          repository: {
            fullName: 'My-test-org-for-clock/test-repo',
            name: 'test-repo',
            owner: 'My-test-org-for-clock',
          },
          state: 'open',
          title: 'My first issue',
          updatedAt: '2026-03-16T16:54:23.000Z',
          url: 'https://github.com/My-test-org-for-clock/test-repo/issues/2',
        },
        {
          id: 'issue-1',
          nodeId: 'node-1',
          number: 1,
          repository: {
            fullName: 'My-test-org-for-clock/test-repo',
            name: 'test-repo',
            owner: 'My-test-org-for-clock',
          },
          state: 'open',
          title: 'some test issue',
          updatedAt: '2026-03-16T15:18:30.000Z',
          url: 'https://github.com/My-test-org-for-clock/test-repo/issues/1',
        },
      ],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
    });

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;
    await flushPromises();

    await topBarTimer.openDialog();
    await flushPromises();

    expect(client.listProjectGitHubIssues).toHaveBeenCalledWith(
      TEST_IDS.project,
      { limit: 30, state: 'open' },
    );
    expect(topBarTimer.taskOptions.value.map((task) => task.title)).toEqual([
      'some test issue',
      'other issue',
      'My first issue',
    ]);
  });

  it('defers the selected project task load until project metadata is available', async () => {
    const client = createClientMock();
    const projectsRequest = createDeferred<ProjectResponse[]>();
    const syncedTask = {
      ...createTask(TEST_IDS.task, TEST_IDS.project, 'some test issue'),
      githubIssue: {
        githubRepo: 'My-test-org-for-clock/test-repo',
        issueNumber: 1,
      },
    };
    const githubProject = {
      ...createProject(TEST_IDS.project, 'My-test-org-for-clock/test-repo'),
      source: 'github' as const,
    };

    client.getCurrentTimer.mockResolvedValue({
      timeEntry: createRunningEntry({
        githubIssue: syncedTask.githubIssue,
        project: { id: TEST_IDS.project, name: githubProject.name },
        projectId: TEST_IDS.project,
        task: { id: TEST_IDS.task, title: syncedTask.title },
        taskId: TEST_IDS.task,
      }),
    });
    client.listVisibleProjects.mockReturnValue(projectsRequest.promise);
    client.listProjectTasks.mockResolvedValue([syncedTask]);
    client.listProjectGitHubIssues.mockResolvedValue({
      items: [
        {
          id: 'issue-2',
          nodeId: 'node-2',
          number: 2,
          repository: {
            fullName: 'My-test-org-for-clock/test-repo',
            name: 'test-repo',
            owner: 'My-test-org-for-clock',
          },
          state: 'open',
          title: 'My first issue',
          updatedAt: '2026-03-16T16:54:23.000Z',
          url: 'https://github.com/My-test-org-for-clock/test-repo/issues/2',
        },
      ],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
    });

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;
    await flushPromises();

    const openDialogPromise = topBarTimer.openDialog();
    await flushPromises();

    expect(client.listProjectTasks).not.toHaveBeenCalled();
    expect(client.listProjectGitHubIssues).not.toHaveBeenCalled();

    projectsRequest.resolve([githubProject]);
    await openDialogPromise;
    await flushPromises();

    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    expect(client.listProjectTasks).toHaveBeenCalledWith(TEST_IDS.project);
    expect(client.listProjectGitHubIssues).toHaveBeenCalledTimes(1);
    expect(client.listProjectGitHubIssues).toHaveBeenCalledWith(
      TEST_IDS.project,
      { limit: 30, state: 'open' },
    );
    expect(topBarTimer.taskOptions.value.map((task) => task.title)).toEqual([
      'some test issue',
      'My first issue',
    ]);
  });

  it('keeps no eligible context when the single most recent entry is hidden', async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listOwnEntries.mockResolvedValueOnce(
      createOwnEntriesResponse([
        createCompletedEntry({
          project: { id: TEST_IDS.hiddenProject, name: 'Hidden Project' },
          projectId: TEST_IDS.hiddenProject,
          task: { id: TEST_IDS.hiddenTask, title: 'Hidden Task' },
          taskId: TEST_IDS.hiddenTask,
        }),
      ], {
        limit: 1,
        page: 1,
        total: 4,
        totalPages: 4,
      }),
    );

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();

    expect(topBarTimer.selectedContext.value).toBeNull();
    expect(client.listOwnEntries).toHaveBeenCalledTimes(1);
    expect(client.listOwnEntries).toHaveBeenCalledWith({ limit: 1 });
    expect(client.listProjectTasks).not.toHaveBeenCalled();
  });

  it('ignores closed tasks when resolving the idle timer context', async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listOwnEntries.mockResolvedValueOnce(
      createOwnEntriesResponse([createCompletedEntry()]),
    );
    client.listProjectTasks.mockResolvedValueOnce([
      createTask(
        TEST_IDS.task,
        TEST_IDS.project,
        'Improve reports filters',
        true,
        'closed',
      ),
    ]);

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();

    expect(topBarTimer.selectedContext.value).toBeNull();

    await topBarTimer.startTimerFromDialog();

    expect(client.startTimer).not.toHaveBeenCalled();
  });

  it('loads picker options and confirms a selected task', async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValue([
      createProject('project-1', 'Project Orion', true, false),
    ]);
    client.listProjectTasks.mockResolvedValue([
      createTask('task-1', 'project-1', 'Improve reports filters'),
    ]);

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId('project-1');
    await flushPromises();
    topBarTimer.setSelectedTaskId('task-1');
    await topBarTimer.confirmSelectedTask();

    expect(topBarTimer.isDialogOpen.value).toBe(false);
    expect(topBarTimer.selectedContext.value).toEqual({
      githubIssue: null,
      projectId: 'project-1',
      projectName: 'Project Orion',
      source: 'local',
      taskId: 'task-1',
      taskTitle: 'Improve reports filters',
    });
    expect(topBarTimer.selectedDescription.value).toBe('');
  });

  it('filters closed tasks out of timer picker options', async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValue([
      createProject('project-1', 'Project Orion', true, false),
    ]);
    client.listProjectTasks.mockResolvedValue([
      createTask('task-1', 'project-1', 'Improve reports filters'),
      createTask('task-2', 'project-1', 'Closed release task', true, 'closed'),
    ]);

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId('project-1');
    await flushPromises();

    expect(topBarTimer.taskOptions.value).toEqual([
      expect.objectContaining({ id: 'task-1', status: 'open' }),
    ]);

    topBarTimer.setSelectedTaskId('task-2');

    expect(topBarTimer.selectedTask.value).toBeNull();
    expect(topBarTimer.isDialogPrimaryActionDisabled.value).toBe(true);

    await topBarTimer.confirmSelectedTask();

    expect(topBarTimer.selectedContext.value).toBeNull();
  });

  it('keeps an idle description draft for the next start action', async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValue([
      createProject('project-1', 'Project Orion', true, false),
    ]);
    client.listProjectTasks.mockResolvedValue([
      createTask('task-1', 'project-1', 'Improve reports filters'),
    ]);

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId('project-1');
    await flushPromises();
    topBarTimer.setSelectedTaskId('task-1');
    topBarTimer.setSelectedDescription('Investigate release blocker');
    await topBarTimer.confirmSelectedTask();

    expect(topBarTimer.selectedDescription.value).toBe(
      'Investigate release blocker',
    );
  });

  it('preserves an explicit idle selection when the timer summary refetches', async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValue([
      createProject('project-1', 'Project Orion'),
      createProject('project-2', 'Project Atlas'),
    ]);
    client.listOwnEntries.mockResolvedValue(
      createOwnEntriesResponse([
        createCompletedEntry({
          project: { id: 'project-1', name: 'Project Orion' },
          projectId: 'project-1',
          task: { id: 'task-1', title: 'Improve reports filters' },
          taskId: 'task-1',
        }),
      ]),
    );
    client.listProjectTasks.mockImplementation(async (projectId) => {
      if (projectId === 'project-1') {
        return [createTask('task-1', 'project-1', 'Improve reports filters')];
      }

      return [createTask('task-2', 'project-2', 'Summarize PM scope changes')];
    });

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId('project-2');
    await flushPromises();
    topBarTimer.setSelectedTaskId('task-2');
    topBarTimer.setSelectedDescription('Investigate release blocker');
    await topBarTimer.confirmSelectedTask();
    await topBarTimer.refreshSummary();
    await flushPromises();

    expect(topBarTimer.selectedContext.value).toEqual({
      githubIssue: null,
      projectId: 'project-2',
      projectName: 'Project Atlas',
      source: 'local',
      taskId: 'task-2',
      taskTitle: 'Summarize PM scope changes',
    });
    expect(topBarTimer.selectedDescription.value).toBe(
      'Investigate release blocker',
    );
  });

  it('creates a task from the picker and selects it without redundant toast feedback', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };

    client.listVisibleProjects.mockResolvedValue([
      createProject('project-1', 'Project Orion', true, false),
    ]);
    client.listProjectTasks.mockResolvedValue([
      createTask('task-1', 'project-1', 'Improve reports filters'),
    ]);

    const mounted = mountTopBarTimer({ client, toast });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId('project-1');
    await flushPromises();
    topBarTimer.setCreateTaskTitle('Write release checklist');
    await topBarTimer.createTaskFromDialog();
    await flushPromises();

    expect(client.createTask).toHaveBeenCalledWith('project-1', {
      defaultBillableForTimeEntries: false,
      title: 'Write release checklist',
    });
    expect(topBarTimer.selectedTaskId.value).toBe(TEST_IDS.taskNew);
    expect(topBarTimer.createTaskTitle.value).toBe('');
    expect(topBarTimer.taskOptions.value).toContainEqual(
      expect.objectContaining({
        id: TEST_IDS.taskNew,
        title: 'Write release checklist',
      }),
    );
    expect(toast.add).not.toHaveBeenCalledWith(
      expect.objectContaining({ severity: 'success', summary: 'Task created' }),
    );
  });

  it.each([false, true])('ignores delayed task creation from a previous workspace (returned: %s)', async (returnToOriginal) => {
    const client = createClientMock();
    const oldProject = createProject(TEST_IDS.project, 'Workspace A project');
    const newProject = { ...createProject(TEST_IDS.hiddenProject, 'Workspace B project'), workspaceId: TEST_IDS.workspaceOther };
    const oldTask = createTask(TEST_IDS.task, oldProject.id, 'A task');
    const newTask = { ...createTask(TEST_IDS.hiddenTask, newProject.id, 'B task'), workspaceId: TEST_IDS.workspaceOther };
    const createdTask = createTask(TEST_IDS.taskNew, oldProject.id, 'Created in A');
    const delayedCreation = createDeferred<TaskResponse>();
    client.listVisibleProjects.mockResolvedValue([oldProject]);
    client.listGitHubOwners.mockResolvedValue({ items: [] });
    client.listProjectTasks.mockResolvedValue([oldTask]);
    client.createTask.mockReturnValueOnce(delayedCreation.promise);
    const mounted = mountTopBarTimer({ accessToken: createAccessToken(), client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer, toast } = mounted;
    const authStore = useAuthStore();
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(oldProject.id);
    topBarTimer.setSelectedTaskId(TOP_BAR_TIMER_NEW_TASK_ID);
    topBarTimer.setCreateTaskTitle(createdTask.title);
    await flushPromises();
    const creation = topBarTimer.createTaskFromDialog();
    await flushPromises();
    expect(client.createTask).toHaveBeenCalledTimes(1);
    expect(topBarTimer.isCreatingTask.value).toBe(true);

    authStore.accessToken = createAccessToken(TEST_IDS.workspaceOther);
    queryClient.clear();
    client.listVisibleProjects.mockResolvedValue([newProject]);
    client.listProjectTasks.mockResolvedValue([newTask]);
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(newProject.id);
    await flushPromises();
    topBarTimer.setSelectedTaskId(newTask.id);
    if (returnToOriginal) {
      authStore.accessToken = createAccessToken();
      queryClient.clear();
      client.listVisibleProjects.mockResolvedValue([oldProject]);
      client.listProjectTasks.mockResolvedValue([oldTask]);
      await topBarTimer.openDialog();
      topBarTimer.setSelectedProjectId(oldProject.id);
      await flushPromises();
      topBarTimer.setSelectedTaskId(oldTask.id);
    }
    topBarTimer.setCreateTaskTitle('New draft');
    expect(topBarTimer.isCreatingTask.value).toBe(false);
    await flushPromises();
    delayedCreation.resolve(createdTask);
    await expect(creation).resolves.toBe(false);
    await flushPromises();

    expect(topBarTimer.selectedTaskId.value).toBe(returnToOriginal ? oldTask.id : newTask.id);
    expect(topBarTimer.createTaskTitle.value).toBe('New draft');
    expect(topBarTimer.taskOptions.value).not.toContainEqual(createdTask);
    const otherScope = { userId: TEST_IDS.user, workspaceId: TEST_IDS.workspaceOther, role: 'member' };
    expect(queryClient.getQueryData(timerKeys.projectTaskOptions(otherScope, oldProject.id, null))).toBeUndefined();
    expect(queryClient.getQueryData(timerKeys.projectTaskOptions(otherScope, oldProject.id, 'project'))).toBeUndefined();
    expect(toast.add).not.toHaveBeenCalledWith(expect.objectContaining({ summary: 'Could not create the task' }));
  });

  it('does not replace a newer local task creation or expose a stale rejection', async () => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Project');
    const previous = createDeferred<TaskResponse>();
    const next = createDeferred<TaskResponse>();
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listGitHubOwners.mockResolvedValue({ items: [] });
    client.createTask.mockReturnValueOnce(previous.promise).mockReturnValueOnce(next.promise);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { topBarTimer, toast } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    topBarTimer.setSelectedTaskId(TOP_BAR_TIMER_NEW_TASK_ID);
    topBarTimer.setCreateTaskTitle('First');
    await flushPromises();
    const first = topBarTimer.createTaskFromDialog();
    await flushPromises();
    topBarTimer.closeDialog();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    topBarTimer.setSelectedTaskId(TOP_BAR_TIMER_NEW_TASK_ID);
    topBarTimer.setCreateTaskTitle('Second');
    await flushPromises();
    const second = topBarTimer.createTaskFromDialog();
    await flushPromises();
    previous.reject(new Error('Stale creation'));
    await expect(first).resolves.toBe(false);
    expect(topBarTimer.isCreatingTask.value).toBe(true);
    expect(topBarTimer.createTaskErrorMessage.value).toBeNull();
    expect(topBarTimer.createTaskTitle.value).toBe('Second');
    expect(toast.add).not.toHaveBeenCalledWith(expect.objectContaining({ summary: 'Could not create the task' }));
    const task = createTask(TEST_IDS.taskNew, project.id, 'Second');
    next.resolve(task);
    await expect(second).resolves.toBe(true);
    expect(topBarTimer.selectedTaskId.value).toBe(task.id);
    expect(topBarTimer.isCreatingTask.value).toBe(false);
  });

  it.each([false, true])('blocks task creation without permission, including revoked access (%s)', async (revokePermission) => {
    const client = createClientMock();
    client.listVisibleProjects.mockResolvedValue([{
      ...createProject(TEST_IDS.project, 'Project Orion'),
      capabilities: { canManageTasks: revokePermission },
    }]);
    client.listProjectTasks.mockResolvedValue([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
    ]);
    const mounted = mountTopBarTimer({ client, toast: { add: vi.fn() } });
    wrappers.push(mounted.wrapper);
    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(TEST_IDS.project);
    topBarTimer.setSelectedTaskId(TOP_BAR_TIMER_NEW_TASK_ID);
    topBarTimer.setCreateTaskTitle('Write release checklist');
    await flushPromises();

    if (revokePermission) {
      expect(topBarTimer.isCreateTaskDisabled.value).toBe(false);
      topBarTimer.selectedProject.value!.capabilities.canManageTasks = false;
    }

    expect(topBarTimer.isCreateTaskDisabled.value).toBe(true);
    expect(topBarTimer.isDialogPrimaryActionDisabled.value).toBe(true);
    expect(topBarTimer.isConfirmSelectionDisabled.value).toBe(true);
    await topBarTimer.createTaskFromDialog();
    await topBarTimer.handleDialogPrimaryAction();
    await topBarTimer.confirmSelectedTask();

    expect(client.createTask).not.toHaveBeenCalled();
    expect(client.startTimer).not.toHaveBeenCalled();
    expect(client.updateEntry).not.toHaveBeenCalled();
    expect(topBarTimer.createTaskErrorMessage.value).toBe(
      'You do not have permission to create tasks in this project.',
    );

    topBarTimer.setSelectedTaskId(TEST_IDS.task);
    await topBarTimer.handleDialogPrimaryAction();
    expect(client.startTimer).toHaveBeenCalledWith({ taskId: TEST_IDS.task });
    expect(client.createTask).not.toHaveBeenCalled();
  });

  it('creates an inline New task before starting from the dialog', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };

    client.listVisibleProjects.mockResolvedValue([
      createProject('project-1', 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValue([
      createTask('task-1', 'project-1', 'Improve reports filters'),
    ]);

    const mounted = mountTopBarTimer({ client, toast });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId('project-1');
    topBarTimer.setSelectedTaskId(TOP_BAR_TIMER_NEW_TASK_ID);
    topBarTimer.setCreateTaskTitle('Write release checklist');
    await flushPromises();

    expect(topBarTimer.isDialogPrimaryActionDisabled.value).toBe(false);

    await topBarTimer.handleDialogPrimaryAction();
    await flushPromises();

    expect(client.createTask).toHaveBeenCalledWith('project-1', {
      defaultBillableForTimeEntries: true,
      title: 'Write release checklist',
    });
    expect(client.startTimer).not.toHaveBeenCalled();
    expect(topBarTimer.selectedTaskId.value).toBe(TEST_IDS.taskNew);
    expect(topBarTimer.isDialogOpen.value).toBe(true);
  });

  it('creates an inline New task and updates a running timer task', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };
    const createdTask = createTask(
      TEST_IDS.taskNew,
      TEST_IDS.project,
      'Write release checklist',
    );

    client.getCurrentTimer
      .mockResolvedValueOnce({ timeEntry: createRunningEntry() })
      .mockResolvedValueOnce({ timeEntry: createRunningEntry() })
      .mockResolvedValue({
        timeEntry: createRunningEntry({
          task: { id: createdTask.id, title: createdTask.title },
          taskId: createdTask.id,
        }),
      });
    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValue([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
    ]);
    client.createTask.mockResolvedValueOnce(createdTask);
    client.updateEntry.mockResolvedValueOnce(
      createRunningEntry({
        task: { id: createdTask.id, title: createdTask.title },
        taskId: createdTask.id,
      }),
    );

    const mounted = mountTopBarTimer({ client, toast });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(TEST_IDS.project);
    topBarTimer.setSelectedTaskId(TOP_BAR_TIMER_NEW_TASK_ID);
    topBarTimer.setCreateTaskTitle('Write release checklist');
    await flushPromises();

    expect(topBarTimer.isConfirmSelectionDisabled.value).toBe(false);
    expect(topBarTimer.isDialogSecondaryActionDisabled.value).toBe(false);

    await topBarTimer.confirmSelectedTask();
    await flushPromises();

    expect(client.createTask).toHaveBeenCalledWith(TEST_IDS.project, {
      defaultBillableForTimeEntries: true,
      title: 'Write release checklist',
    });
    expect(client.updateEntry).toHaveBeenCalledWith(TEST_IDS.runningEntry, {
      description: null,
      taskId: TEST_IDS.taskNew,
    });
    expect(topBarTimer.currentTimer.value?.taskId).toBe(TEST_IDS.taskNew);
    expect(topBarTimer.currentTimer.value?.task.title).toBe(
      'Write release checklist',
    );
    expect(topBarTimer.selectedTaskId.value).toBe(TEST_IDS.taskNew);
    expect(topBarTimer.isDialogOpen.value).toBe(false);
    expect(toast.add).not.toHaveBeenCalledWith(
      expect.objectContaining({ severity: 'success', summary: 'Task created' }),
    );
    expect(toast.add).not.toHaveBeenCalledWith(
      expect.objectContaining({ severity: 'success', summary: 'Timer updated' }),
    );
  });

  it('keeps create-task errors scoped to the picker', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };

    client.listVisibleProjects.mockResolvedValue([
      createProject('project-1', 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValue([
      createTask('task-1', 'project-1', 'Improve reports filters'),
    ]);
    client.createTask.mockRejectedValueOnce(new Error('task failed'));

    const mounted = mountTopBarTimer({ client, toast });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId('project-1');
    await flushPromises();
    topBarTimer.setCreateTaskTitle('Write release checklist');
    await topBarTimer.createTaskFromDialog();
    await flushPromises();

    expect(topBarTimer.createTaskErrorMessage.value).toBe('task failed');
    expect(topBarTimer.summaryErrorMessage.value).toBeNull();
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'error',
        summary: 'Could not create the task',
      }),
    );
  });

  it('shows summary load failures through toast feedback and disables the action', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };

    client.getCurrentTimer.mockRejectedValueOnce(new Error('network down'));

    const mounted = mountTopBarTimer({ client, toast });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();

    expect(topBarTimer.summaryErrorMessage.value).toBe('network down');
    expect(topBarTimer.isDialogPrimaryActionDisabled.value).toBe(true);
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: 'Refresh and try again.',
        severity: 'error',
        summary: 'Could not load the timer summary',
      }),
    );
  });

  it('starts the selected task with success toast feedback', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };

    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listOwnEntries.mockResolvedValueOnce(
      createOwnEntriesResponse([createCompletedEntry()]),
    );
    client.listProjectTasks.mockResolvedValue([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
    ]);

    const mounted = mountTopBarTimer({ client, toast });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await startTimerFromSeededDialog(topBarTimer);
    await flushPromises();

    expect(client.startTimer).toHaveBeenCalledWith({ taskId: TEST_IDS.task });
    expect(topBarTimer.primaryActionLabel.value).toBe('Stop');
    expect(toast.add).not.toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'success',
        summary: 'Timer started',
      }),
    );
  });

  it('requests board issues only once a board is chosen, never while listing boards', async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValue([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
    ]);
    client.listGitHubOwners.mockResolvedValue({
      items: [
        {
          login: 'ITSUA-team',
          label: 'ITSUA-team',
          type: 'organization',
          avatarUrl: null,
          url: null,
        },
      ],
    });
    client.listGitHubProjects.mockResolvedValue({
      items: [
        {
          id: 'PVT_board',
          number: 7,
          title: 'GiTimpo',
          owner: 'ITSUA-team',
          state: 'open',
          description: null,
          url: 'https://github.com/orgs/ITSUA-team/projects/7',
          updatedAt: '2026-04-21T10:00:00.000Z',
        },
        {
          id: 'PVT_board_2',
          number: 8,
          title: 'Backlog',
          owner: 'ITSUA-team',
          state: 'open',
          description: null,
          url: 'https://github.com/orgs/ITSUA-team/projects/8',
          updatedAt: '2026-04-21T10:00:00.000Z',
        },
      ],
      pagination: { hasNextPage: false, limit: 50, nextPageToken: null },
    });
    client.listGitHubProjectIssues.mockResolvedValue({
      items: [],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
      skipped: { pullRequests: 0, draftIssues: 0, redacted: 0, unknown: 0 },
    });

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    await flushPromises();

    expect(topBarTimer.githubProjectOptions.value).toHaveLength(2);
    expect(client.listGitHubProjectIssues).not.toHaveBeenCalled();

    topBarTimer.setSelectedGitHubProjectId('PVT_board');
    await flushPromises();

    expect(client.listGitHubProjectIssues).toHaveBeenCalledTimes(1);
    expect(client.listGitHubProjectIssues).toHaveBeenCalledWith('PVT_board', {
      limit: 30,
      state: 'open',
    });
  });

  it.each(['owners', 'boards'] as const)('retries a transient GitHub %s failure on reopening without dropping local choices', async (resource) => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Local project');
    const task = createTask(TEST_IDS.task, project.id, 'Local task');
    const owners = { items: [{ login: 'org', label: 'org', type: 'organization' as const, avatarUrl: null, url: null }] };
    const boards = {
      items: [{
        id: 'PVT_board', number: 7, title: 'Board', owner: 'org', state: 'open' as const,
        description: null, url: 'https://github.com/orgs/org/projects/7', updatedAt: '2026-04-21T10:00:00.000Z',
      }],
      pagination: { hasNextPage: false, limit: 50, nextPageToken: null },
    };
    const failingResource = resource === 'owners' ? client.listGitHubOwners : client.listGitHubProjects;
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([task]);
    client.getCurrentTimer.mockResolvedValue({ timeEntry: createRunningEntry() });
    client.listGitHubOwners.mockResolvedValue(owners);
    client.listGitHubProjects.mockResolvedValue(boards);
    failingResource.mockRejectedValue(new ApiError('GitHub unavailable', { status: 503 }));
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { topBarTimer, queryClient, toast } = mounted;
    const cacheKey = timerGithubKeys.boards(TEST_SCOPE);

    await flushPromises();
    expect(failingResource).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryState(cacheKey)?.status).toBe('error');
    await topBarTimer.openDialog();
    await flushPromises();
    expect(failingResource).toHaveBeenCalledTimes(2);
    expect(topBarTimer.githubProjectsErrorMessage.value).toBe('GitHub unavailable');
    expect(topBarTimer.githubProjectOptions.value).toEqual([]);
    expect(topBarTimer.selectedTask.value).toEqual(task);
    expect(toast.add).not.toHaveBeenCalledWith(expect.objectContaining({ summary: 'Could not load timer task options' }));

    topBarTimer.closeDialog();
    client.listGitHubOwners.mockResolvedValue(owners);
    client.listGitHubProjects.mockResolvedValue(boards);
    await topBarTimer.openDialog();
    expect(failingResource).toHaveBeenCalledTimes(3);
    expect(queryClient.getQueryState(cacheKey)?.status).toBe('success');
    expect(topBarTimer.githubProjectsErrorMessage.value).toBeNull();
    expect(topBarTimer.githubProjectOptions.value.map((option) => option.id)).toEqual(['PVT_board']);
    expect(topBarTimer.selectedTask.value).toEqual(task);
    topBarTimer.closeDialog();
    await topBarTimer.openDialog();
    expect(failingResource).toHaveBeenCalledTimes(3);
  });

  it('retries a transient GitHub board issue failure on reselection and caches recovery', async () => {
    const client = createClientMock();
    client.listGitHubProjectIssues.mockRejectedValueOnce(new ApiError('GitHub unavailable', { status: 503 }));
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { topBarTimer, queryClient, toast } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedGitHubProjectId('PVT_board');
    await flushPromises();
    expect(client.listGitHubProjectIssues).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryState(timerGithubKeys.boardIssues(TEST_SCOPE, 'PVT_board'))?.status).toBe('error');
    expect(topBarTimer.tasksErrorMessage.value).toBe('GitHub unavailable');
    expect(topBarTimer.githubProjectDraftCount.value).toBe(0);
    expect(toast.add).not.toHaveBeenCalledWith(expect.objectContaining({ summary: 'Could not load GitHub project issues' }));

    client.listGitHubProjectIssues.mockResolvedValue({
      items: [{
        projectItemId: 'PVTI_7', isArchived: false,
        issue: {
          id: 'issue-7', nodeId: null, repository: { owner: 'org', name: 'repo', fullName: 'org/repo' },
          number: 7, title: 'Recovered issue', state: 'open', url: 'https://github.com/org/repo/issues/7',
          updatedAt: '2026-04-21T10:00:00.000Z',
        },
      }],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
      skipped: { pullRequests: 0, draftIssues: 2, redacted: 0, unknown: 0 },
    });
    topBarTimer.setSelectedGitHubProjectId(null);
    topBarTimer.setSelectedGitHubProjectId('PVT_board');
    await flushPromises();
    expect(client.listGitHubProjectIssues).toHaveBeenCalledTimes(2);
    expect(topBarTimer.tasksErrorMessage.value).toBeNull();
    expect(topBarTimer.taskOptions.value.map((option) => option.title)).toEqual(['Recovered issue']);
    expect(topBarTimer.githubProjectDraftCount.value).toBe(2);
    topBarTimer.closeDialog();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedGitHubProjectId('PVT_board');
    await flushPromises();
    expect(client.listGitHubProjectIssues).toHaveBeenCalledTimes(2);
    expect(topBarTimer.taskOptions.value.map((option) => option.title)).toEqual(['Recovered issue']);
  });

  it.each([false, true])('ignores superseded project and GitHub board option loads (cancelled: %s)', async (cancelled) => {
    const client = createClientMock();
    const oldProjects = createDeferred<ProjectResponse[]>();
    const nextProjects = createDeferred<ProjectResponse[]>();
    const oldBoards = createDeferred<Awaited<ReturnType<TimeEntriesClient['listGitHubProjects']>>>();
    const nextBoards = createDeferred<Awaited<ReturnType<TimeEntriesClient['listGitHubProjects']>>>();
    const board = {
      id: 'PVT_board', number: 7, title: 'Board A', owner: 'org', state: 'open' as const,
      description: null, url: 'https://github.com/orgs/org/projects/7', updatedAt: '2026-04-21T10:00:00.000Z',
    };
    const pagination = { hasNextPage: false, limit: 50, nextPageToken: null };
    const nextProject = { ...createProject(TEST_IDS.hiddenProject, 'B project'), workspaceId: TEST_IDS.workspaceOther };
    client.listVisibleProjects.mockReturnValueOnce(oldProjects.promise).mockReturnValueOnce(nextProjects.promise);
    client.listGitHubOwners.mockResolvedValue({ items: [{ login: 'org', label: 'org', type: 'organization', avatarUrl: null, url: null }] });
    client.listGitHubProjects.mockReturnValueOnce(oldBoards.promise).mockReturnValueOnce(nextBoards.promise);
    const mounted = mountTopBarTimer({ accessToken: createAccessToken(), client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer, toast } = mounted;
    const authStore = useAuthStore();
    await flushPromises();
    const oldDialog = topBarTimer.openDialog();
    await flushPromises();
    expect(topBarTimer.isLoadingProjects.value).toBe(true);
    expect(topBarTimer.isLoadingGitHubProjects.value).toBe(true);
    authStore.accessToken = createAccessToken(TEST_IDS.workspaceOther);
    const nextDialog = topBarTimer.openDialog();
    await flushPromises();
    const oldScope = { userId: TEST_IDS.user, workspaceId: TEST_IDS.workspace, role: 'member' };
    if (cancelled) {
      await queryClient.cancelQueries({ queryKey: userProjectsKeys.visibleProjects(oldScope) });
      await queryClient.cancelQueries({ queryKey: timerGithubKeys.boards(oldScope) });
    }
    oldProjects.resolve([createProject(TEST_IDS.project, 'A project')]);
    oldBoards.resolve({ items: [board], pagination: { ...pagination, hasNextPage: true, nextPageToken: 'stale-page' } });
    await oldDialog;
    await flushPromises();
    expect(topBarTimer.isLoadingProjects.value).toBe(true);
    expect(topBarTimer.isLoadingGitHubProjects.value).toBe(true);
    expect(topBarTimer.projectOptions.value).toEqual([]);
    expect(topBarTimer.githubProjectOptions.value).toEqual([]);
    expect(topBarTimer.projectsErrorMessage.value).toBeNull();
    expect(topBarTimer.githubProjectsErrorMessage.value).toBeNull();
    expect(toast.add).not.toHaveBeenCalledWith(expect.objectContaining({ summary: 'Could not load timer task options' }));
    nextProjects.resolve([nextProject]);
    nextBoards.resolve({ items: [{ ...board, id: 'PVT_new', title: 'Board B' }], pagination });
    await nextDialog;
    expect(topBarTimer.isLoadingProjects.value).toBe(false);
    expect(topBarTimer.isLoadingGitHubProjects.value).toBe(false);
    expect(topBarTimer.projectOptions.value).toEqual([nextProject]);
    expect(topBarTimer.githubProjectOptions.value.map((option) => option.id)).toEqual(['PVT_new']);
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
    expect(client.listGitHubProjects).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])('does not fetch organization boards from old owners after a scope change (cancelled: %s)', async (cancelled) => {
    const client = createClientMock();
    const previous = createDeferred<Awaited<ReturnType<TimeEntriesClient['listGitHubOwners']>>>();
    client.listGitHubOwners.mockReturnValueOnce(previous.promise).mockResolvedValue({ items: [] });
    const mounted = mountTopBarTimer({ accessToken: createAccessToken(), client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    const oldDialog = topBarTimer.openDialog();
    await flushPromises();
    expect(client.listGitHubOwners).toHaveBeenCalledTimes(1);
    useAuthStore().accessToken = createAccessToken(TEST_IDS.workspaceOther);
    const newDialog = topBarTimer.openDialog();
    if (cancelled) {
      await queryClient.cancelQueries({ queryKey: timerGithubKeys.boards({ userId: TEST_IDS.user, workspaceId: TEST_IDS.workspace, role: 'member' }) });
    }
    previous.resolve({ items: [{ login: 'org-old', label: 'org-old', type: 'organization', avatarUrl: null, url: null }] });
    await Promise.all([oldDialog, newDialog]);
    await flushPromises();
    expect(client.listGitHubOwners).toHaveBeenCalledTimes(2);
    expect(client.listGitHubProjects).not.toHaveBeenCalled();
    expect(topBarTimer.githubProjectAvailability.value).toBe('no-organization');
    expect(topBarTimer.githubProjectsErrorMessage.value).toBeNull();
  });

  it('continues shared board pages if only the dialog is closed and reopened', async () => {
    const client = createClientMock();
    const previous = createDeferred<Awaited<ReturnType<TimeEntriesClient['listGitHubProjects']>>>();
    const board = {
      id: 'PVT_board', number: 7, title: 'Board', owner: 'org', state: 'open' as const,
      description: null, url: 'https://github.com/orgs/org/projects/7', updatedAt: '2026-04-21T10:00:00.000Z',
    };
    client.listGitHubOwners.mockResolvedValue({ items: [{ login: 'org', label: 'org', type: 'organization', avatarUrl: null, url: null }] });
    client.listGitHubProjects.mockReturnValueOnce(previous.promise).mockResolvedValue({
      items: [board], pagination: { hasNextPage: false, limit: 50, nextPageToken: null },
    });
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { topBarTimer } = mounted;
    await flushPromises();
    const oldDialog = topBarTimer.openDialog();
    await flushPromises();
    expect(client.listGitHubProjects).toHaveBeenCalledTimes(1);
    topBarTimer.closeDialog();
    const newDialog = topBarTimer.openDialog();
    previous.resolve({ items: [], pagination: { hasNextPage: true, limit: 50, nextPageToken: 'next' } });
    await Promise.all([oldDialog, newDialog]);
    expect(client.listGitHubOwners).toHaveBeenCalledTimes(1);
    expect(client.listGitHubProjects).toHaveBeenCalledTimes(2);
    expect(client.listGitHubProjects).toHaveBeenLastCalledWith('org', { limit: 50, pageToken: 'next' });
    expect(topBarTimer.githubProjectOptions.value.map((option) => option.id)).toEqual([board.id]);
  });

  it('does not request the next board-issue page from an old workspace', async () => {
    const client = createClientMock();
    const previous = createDeferred<Awaited<ReturnType<TimeEntriesClient['listGitHubProjectIssues']>>>();
    client.listGitHubOwners.mockResolvedValue({ items: [] });
    client.listGitHubProjectIssues.mockReturnValueOnce(previous.promise).mockResolvedValue({
      items: [], pagination: { hasNextPage: false, limit: 30, nextPageToken: null }, skipped: { pullRequests: 0, draftIssues: 0, redacted: 0, unknown: 0 },
    });
    const mounted = mountTopBarTimer({ accessToken: createAccessToken(), client });
    wrappers.push(mounted.wrapper);
    const { topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedGitHubProjectId('PVT_old');
    await flushPromises();
    expect(client.listGitHubProjectIssues).toHaveBeenCalledTimes(1);
    useAuthStore().accessToken = createAccessToken(TEST_IDS.workspaceOther);
    await topBarTimer.openDialog();
    topBarTimer.setSelectedGitHubProjectId('PVT_new');
    await flushPromises();
    previous.resolve({ items: [], pagination: { hasNextPage: true, limit: 30, nextPageToken: 'stale-page' }, skipped: { pullRequests: 0, draftIssues: 7, redacted: 0, unknown: 0 } });
    await flushPromises();
    expect(client.listGitHubProjectIssues).toHaveBeenCalledTimes(2);
    expect(client.listGitHubProjectIssues).toHaveBeenLastCalledWith('PVT_new', { limit: 30, state: 'open' });
    expect(topBarTimer.githubProjectDraftCount.value).toBe(0);
    expect(topBarTimer.tasksErrorMessage.value).toBeNull();
  });

  it('does not request or cache the next repository-issue page from an old workspace', async () => {
    const client = createClientMock();
    const previous = createDeferred<Awaited<ReturnType<TimeEntriesClient['listProjectGitHubIssues']>>>();
    const oldProject = { ...createProject(TEST_IDS.project, 'Old GitHub project'), source: 'github' as const };
    const newProject = { ...createProject(TEST_IDS.hiddenProject, 'New project'), workspaceId: TEST_IDS.workspaceOther };
    client.listGitHubOwners.mockResolvedValue({ items: [] });
    client.listVisibleProjects.mockResolvedValueOnce([oldProject]).mockResolvedValue([newProject]);
    client.listProjectGitHubIssues.mockReturnValueOnce(previous.promise);
    const mounted = mountTopBarTimer({ accessToken: createAccessToken(), client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(oldProject.id);
    await flushPromises();
    expect(client.listProjectGitHubIssues).toHaveBeenCalledTimes(1);
    useAuthStore().accessToken = createAccessToken(TEST_IDS.workspaceOther);
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(newProject.id);
    await flushPromises();
    previous.resolve({ items: [], pagination: { hasNextPage: true, limit: 30, nextPageToken: 'stale-page' } });
    await flushPromises();
    expect(client.listProjectGitHubIssues).toHaveBeenCalledTimes(1);
    const oldScope = { userId: TEST_IDS.user, workspaceId: TEST_IDS.workspace, role: 'member' };
    expect(queryClient.getQueryData(timerGithubKeys.repositoryIssuePage(oldScope, oldProject.id, 'stale-page'))).toBeUndefined();
    expect(queryClient.getQueryData(timerKeys.projectTaskOptions(oldScope, oldProject.id, 'project'))).toBeUndefined();
    expect(topBarTimer.tasksErrorMessage.value).toBeNull();
    expect(topBarTimer.selectedProjectId.value).toBe(newProject.id);
  });

  it('ignores stale GitHub board issue loading after selection changes', async () => {
    const client = createClientMock();
    const previous = createDeferred<Awaited<ReturnType<TimeEntriesClient['listGitHubProjectIssues']>>>();
    const next = createDeferred<Awaited<ReturnType<TimeEntriesClient['listGitHubProjectIssues']>>>();
    client.listGitHubOwners.mockResolvedValue({ items: [] });
    client.listGitHubProjectIssues.mockReturnValueOnce(previous.promise).mockReturnValueOnce(next.promise);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer, toast } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedGitHubProjectId('PVT_old');
    await flushPromises();
    topBarTimer.setSelectedGitHubProjectId('PVT_new');
    await flushPromises();
    await queryClient.cancelQueries({ queryKey: timerGithubKeys.boardIssues(TEST_SCOPE, 'PVT_old') });
    previous.reject(new Error('Old board error'));
    await flushPromises();
    expect(topBarTimer.isLoadingTasks.value).toBe(true);
    expect(topBarTimer.tasksErrorMessage.value).toBeNull();
    expect(toast.add).not.toHaveBeenCalledWith(expect.objectContaining({ summary: 'Could not load GitHub project issues' }));
    next.resolve({ items: [], pagination: { hasNextPage: false, limit: 30, nextPageToken: null }, skipped: { pullRequests: 0, draftIssues: 2, redacted: 0, unknown: 0 } });
    await flushPromises();
    expect(topBarTimer.isLoadingTasks.value).toBe(false);
    expect(topBarTimer.githubProjectDraftCount.value).toBe(2);
  });

  it('keeps the GitHub board cache across a timer start', async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listOwnEntries.mockResolvedValueOnce(
      createOwnEntriesResponse([createCompletedEntry()]),
    );
    client.listProjectTasks.mockResolvedValue([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
    ]);
    client.listGitHubOwners.mockResolvedValue({
      items: [
        {
          login: 'ITSUA-team',
          label: 'ITSUA-team',
          type: 'organization',
          avatarUrl: null,
          url: null,
        },
      ],
    });
    client.listGitHubProjects.mockResolvedValue({
      items: [
        {
          id: 'PVT_board',
          number: 7,
          title: 'GiTimpo',
          owner: 'ITSUA-team',
          state: 'open',
          description: null,
          url: 'https://github.com/orgs/ITSUA-team/projects/7',
          updatedAt: '2026-04-21T10:00:00.000Z',
        },
      ],
      pagination: { hasNextPage: false, limit: 50, nextPageToken: null },
    });
    client.listGitHubProjectIssues.mockResolvedValue({
      items: [],
      pagination: { hasNextPage: false, limit: 50, nextPageToken: null },
      skipped: { pullRequests: 0, draftIssues: 0, redacted: 0, unknown: 0 },
    });

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await startTimerFromSeededDialog(topBarTimer);
    await flushPromises();

    expect(client.startTimer).toHaveBeenCalledWith({ taskId: TEST_IDS.task });

    const ownerCallsBeforeReopen = client.listGitHubOwners.mock.calls.length;
    const boardCallsBeforeReopen = client.listGitHubProjects.mock.calls.length;
    const boardIssueCallsBeforeReopen =
      client.listGitHubProjectIssues.mock.calls.length;

    expect(boardCallsBeforeReopen).toBeGreaterThan(0);

    topBarTimer.closeDialog();
    await topBarTimer.openDialog();
    await flushPromises();

    expect(client.listGitHubOwners).toHaveBeenCalledTimes(ownerCallsBeforeReopen);
    expect(client.listGitHubProjects).toHaveBeenCalledTimes(boardCallsBeforeReopen);
    expect(client.listGitHubProjectIssues).toHaveBeenCalledTimes(
      boardIssueCallsBeforeReopen,
    );
  });

  it('starts the selected task with the current description draft', async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValue([
      createProject('project-1', 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValue([
      createTask('task-1', 'project-1', 'Improve reports filters'),
    ]);
    client.startTimer.mockResolvedValueOnce(
      createRunningEntry({ description: 'Investigate release blocker' }),
    );

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId('project-1');
    await flushPromises();
    topBarTimer.setSelectedTaskId('task-1');
    topBarTimer.setSelectedDescription('Investigate release blocker');
    await topBarTimer.startTimerFromDialog();
    await flushPromises();

    expect(client.startTimer).toHaveBeenCalledWith({
      description: 'Investigate release blocker',
      taskId: 'task-1',
    });
    expect(topBarTimer.selectedDescription.value).toBe(
      'Investigate release blocker',
    );
  });

  it('refreshes cross-workspace timer state after a start conflict and preserves the active draft', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };
    const crossWorkspaceTimer = createRunningEntry({
      workspace: { id: TEST_IDS.workspaceOther, name: 'Workspace Alpha' },
      workspaceId: TEST_IDS.workspaceOther,
    });

    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listOwnEntries.mockResolvedValueOnce(
      createOwnEntriesResponse([createCompletedEntry()]),
    );
    client.listProjectTasks.mockResolvedValue([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
    ]);
    client.startTimer.mockRejectedValueOnce(
      new ApiError('A timer is already running', { status: 409 }),
    );
    client.stopTimer.mockResolvedValueOnce(
      createCompletedEntry({
        workspace: { id: TEST_IDS.workspaceOther, name: 'Workspace Alpha' },
        workspaceId: TEST_IDS.workspaceOther,
      }),
    );
    client.getCurrentTimer
      .mockResolvedValueOnce({ timeEntry: null })
      .mockResolvedValueOnce({
        timeEntry: crossWorkspaceTimer,
      })
      .mockResolvedValueOnce({ timeEntry: null });

    const mounted = mountTopBarTimer({
      accessToken: createAccessToken(TEST_IDS.workspace),
      client,
      toast,
    });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await startTimerFromSeededDialog(topBarTimer);
    await flushPromises();

    expect(topBarTimer.isCrossWorkspaceTimer.value).toBe(true);
    expect(topBarTimer.primaryActionLabel.value).toBe('Stop');
    expect(topBarTimer.timerWorkspaceContextLabel.value).toBe(
      'Running in Workspace Alpha',
    );
    expect(topBarTimer.selectedContext.value?.taskId).toBe(TEST_IDS.task);
    expect(topBarTimer.isDialogSecondaryActionDisabled.value).toBe(true);
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: 'Please try again.',
        severity: 'error',
        summary: 'Could not start the timer',
      }),
    );

    await topBarTimer.stopTimerFromDialog();
    await flushPromises();

    expect(client.stopTimer).toHaveBeenCalledTimes(1);
    expect(topBarTimer.isCrossWorkspaceTimer.value).toBe(false);
    expect(topBarTimer.primaryActionLabel.value).toBe('Start');
    expect(topBarTimer.isDialogOpen.value).toBe(true);
    expect(topBarTimer.selectedContext.value?.taskId).toBe(TEST_IDS.task);
    expect(topBarTimer.isDialogSecondaryActionDisabled.value).toBe(true);
  });

  it('shows closed-task copy when a stale selection cannot start', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };

    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listOwnEntries.mockResolvedValue(
      createOwnEntriesResponse([createCompletedEntry()]),
    );
    client.listProjectTasks.mockResolvedValue([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
    ]);
    client.startTimer.mockRejectedValueOnce(
      new ApiError('Task is closed', { status: 422 }),
    );

    const mounted = mountTopBarTimer({ client, toast });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await startTimerFromSeededDialog(topBarTimer);
    await flushPromises();

    expect(topBarTimer.timerActionErrorMessage.value).toBe('Task is closed');
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: 'Choose an open task to start tracking time.',
        severity: 'error',
        summary: "Couldn't track closed task",
      }),
    );
  });

  it('keeps a saved GitHub-task assignment denial visible without a false running timer', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };
    const savedGitHubTask = {
      ...createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
      githubIssue: {
        githubRepo: 'octo/repo',
        issueNumber: 184,
      },
    };

    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listOwnEntries.mockResolvedValue(
      createOwnEntriesResponse([createCompletedEntry()]),
    );
    client.listProjectTasks.mockResolvedValue([
      savedGitHubTask,
    ]);
    client.startTimer.mockRejectedValueOnce(
      new ApiError(
        'You are not assigned to this project. Contact your workspace administrator or project manager to get access and start tracking time.',
        { code: 'project_assignment_required', status: 403 },
      ),
    );

    const mounted = mountTopBarTimer({ client, toast });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await startTimerFromSeededDialog(topBarTimer);
    await flushPromises();

    expect(topBarTimer.currentTimer.value).toBeNull();
    expect(topBarTimer.timerActionErrorMessage.value).toBe(
      'You are not assigned to this project. Contact your workspace administrator or project manager to get access and start tracking time.',
    );
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        detail:
          'You are not assigned to this project. Contact your workspace administrator or project manager to get access and start tracking time.',
        severity: 'error',
        summary: 'Project assignment required',
      }),
    );
    expect(toast.add).not.toHaveBeenCalledWith(
      expect.objectContaining({ summary: 'Timer started' }),
    );
  });

  it('stops the timer with success toast feedback', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };

    client.getCurrentTimer.mockResolvedValueOnce({
      timeEntry: createRunningEntry(),
    });

    const mounted = mountTopBarTimer({ client, toast });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.stopTimerFromDialog();
    await flushPromises();

    expect(client.stopTimer).toHaveBeenCalledWith({
      expectedTimerId: TEST_IDS.runningEntry,
    });
    expect(topBarTimer.primaryActionLabel.value).toBe('Start');
    expect(toast.add).not.toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'success',
        summary: 'Timer stopped',
      }),
    );
  });

  it('clears the previous running description before the next idle start', async () => {
    const client = createClientMock();

    client.getCurrentTimer.mockResolvedValueOnce({
      timeEntry: createRunningEntry({ description: 'Existing note' }),
    });
    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValue([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
    ]);
    client.stopTimer.mockResolvedValueOnce(
      createCompletedEntry({ description: 'Existing note' }),
    );

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();

    await topBarTimer.stopTimerFromDialog();
    await flushPromises();

    expect(topBarTimer.primaryActionLabel.value).toBe('Start');
    expect(topBarTimer.selectedDescription.value).toBe('');

    await startTimerFromSeededDialog(topBarTimer);
    await flushPromises();

    expect(client.startTimer).toHaveBeenCalledWith({ taskId: TEST_IDS.task });
  });

  it('reconciles cached time-entry lists after successful timer start and stop', async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listOwnEntries.mockResolvedValueOnce(
      createOwnEntriesResponse([createCompletedEntry()]),
    );
    client.listProjectTasks.mockResolvedValue([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
    ]);

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { queryClient, topBarTimer } = mounted;
    const listKey = timeEntriesKeys.list(TEST_SCOPE, { limit: 10, page: 1 });

    queryClient.setQueryData(listKey, createOwnEntriesResponse([]));

    await flushPromises();
    await startTimerFromSeededDialog(topBarTimer);
    await flushPromises();

    expect(
      queryClient.getQueryData<TimeEntryListResponse>(listKey)?.items,
    ).toEqual([
      expect.objectContaining({
        endedAt: null,
        id: TEST_IDS.runningEntry,
      }),
    ]);

    await topBarTimer.stopTimerFromDialog();
    await flushPromises();

    expect(
      queryClient.getQueryData<TimeEntryListResponse>(listKey)?.items,
    ).toEqual([
      expect.objectContaining({
        endedAt: '2026-04-21T10:00:00.000Z',
        id: TEST_IDS.runningEntry,
      }),
    ]);
  });

  it('keeps idle task selection independent from cached time-entry lists', async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listOwnEntries.mockResolvedValueOnce(createOwnEntriesResponse([]));
    client.listProjectTasks.mockResolvedValueOnce([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
    ]);

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { queryClient, topBarTimer } = mounted;
    const listKey = timeEntriesKeys.list(TEST_SCOPE, { limit: 10, page: 1 });

    queryClient.setQueryData(listKey, createOwnEntriesResponse([]));

    await flushPromises();
    await topBarTimer.openDialog();
    await flushPromises();
    topBarTimer.setSelectedProjectId(TEST_IDS.project);
    await flushPromises();
    topBarTimer.setSelectedTaskId(TEST_IDS.task);
    await flushPromises();
    await topBarTimer.confirmSelectedTask();

    expect(topBarTimer.selectedContext.value).toEqual({
      githubIssue: null,
      projectId: TEST_IDS.project,
      projectName: 'Project Orion',
      source: 'local',
      taskId: TEST_IDS.task,
      taskTitle: 'Improve reports filters',
    });
    expect(
      queryClient.getQueryData<TimeEntryListResponse>(listKey)?.items,
    ).toEqual([]);
  });

  it('keeps the running timer rendered when stop fails', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };

    client.getCurrentTimer.mockResolvedValueOnce({
      timeEntry: createRunningEntry(),
    });
    client.stopTimer.mockRejectedValueOnce(new Error('stop failed'));

    const mounted = mountTopBarTimer({ client, toast });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.stopTimerFromDialog();
    await flushPromises();

    expect(topBarTimer.primaryActionLabel.value).toBe('Stop');
    expect(topBarTimer.timerActionErrorMessage.value).toBe('stop failed');
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: 'Please try again.',
        severity: 'error',
        summary: 'Could not stop the timer',
      }),
    );
  });

  it('refreshes quietly and succeeds when the running timer was already stopped', async () => {
    const actionsFactory = vi.spyOn(timerActionsModule, 'useTopBarTimerActions');
    const client = createClientMock();
    const toast = { add: vi.fn() };

    client.getCurrentTimer
      .mockResolvedValueOnce({
        timeEntry: createRunningEntry(),
      })
      .mockResolvedValueOnce({ timeEntry: null });
    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listOwnEntries.mockResolvedValueOnce(
      createOwnEntriesResponse([createCompletedEntry()]),
    );
    client.listProjectTasks.mockResolvedValueOnce([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
    ]);
    client.stopTimer.mockRejectedValueOnce(
      new ApiError('Running timer changed', { status: 409 }),
    );

    const mounted = mountTopBarTimer({ client, toast });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    const actionsResult = actionsFactory.mock.results[0];
    expect(actionsResult?.type).toBe('return');
    const actions = actionsResult!.value as ReturnType<typeof timerActionsModule.useTopBarTimerActions>;
    const handlePrimaryAction = vi.spyOn(actions, 'handlePrimaryAction');

    await flushPromises();
    await topBarTimer.stopTimerFromDialog();
    await flushPromises();

    expect(handlePrimaryAction).toHaveBeenCalledTimes(1);
    await expect(handlePrimaryAction.mock.results[0]!.value).resolves.toBe(true);
    expect(client.getCurrentTimer).toHaveBeenCalledTimes(2);
    expect(topBarTimer.currentTimer.value).toBeNull();
    expect(topBarTimer.primaryActionLabel.value).toBe('Start');
    expect(topBarTimer.selectedContext.value).toEqual({
      githubIssue: null,
      projectId: TEST_IDS.project,
      projectName: 'Project Orion',
      source: 'local',
      taskId: TEST_IDS.task,
      taskTitle: 'Improve reports filters',
    });
    expect(topBarTimer.timerActionErrorMessage.value).toBeNull();
    expect(toast.add).not.toHaveBeenCalledWith(
      expect.objectContaining({
        detail: 'The timer status has been refreshed.',
        severity: 'info',
        summary: 'Timer already stopped',
      }),
    );
  });

  it('keeps the dialog open when a conflicting stop reveals a replacement timer', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };
    const replacementTimer = createRunningEntry({
      id: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9005',
      task: { id: TEST_IDS.taskAlt, title: 'Ship admin polish' },
      taskId: TEST_IDS.taskAlt,
    });

    client.getCurrentTimer
      .mockResolvedValueOnce({ timeEntry: createRunningEntry() })
      .mockResolvedValueOnce({ timeEntry: replacementTimer });
    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValue([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
      createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'Ship admin polish'),
    ]);
    client.stopTimer.mockRejectedValueOnce(
      new ApiError('Running timer changed', { status: 409 }),
    );

    const mounted = mountTopBarTimer({ client, toast });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    await flushPromises();
    await topBarTimer.stopTimerFromDialog();
    await flushPromises();

    expect(topBarTimer.currentTimer.value).toEqual(replacementTimer);
    expect(topBarTimer.primaryActionLabel.value).toBe('Stop');
    expect(topBarTimer.isDialogOpen.value).toBe(true);
    expect(topBarTimer.timerActionErrorMessage.value).toBeNull();
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: 'The running timer changed. Please stop the current timer first.',
        severity: 'info',
        summary: 'Timer status refreshed',
      }),
    );
  });

  it('advances the rendered elapsed timer display while a timer is running', async () => {
    const client = createClientMock();

    client.getCurrentTimer.mockResolvedValueOnce({
      timeEntry: createRunningEntry(),
    });

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();

    expect(topBarTimer.elapsedTimeLabel.value).toBe('01:00:00');

    vi.advanceTimersByTime(2000);
    await flushPromises();

    expect(topBarTimer.elapsedTimeLabel.value).toBe('01:00:02');
  });

  it('preselects the running timer task when the dialog opens', async () => {
    const client = createClientMock();

    client.getCurrentTimer.mockResolvedValueOnce({
      timeEntry: createRunningEntry({
        task: { id: TEST_IDS.taskAlt, title: 'Review PM scope rules' },
        taskId: TEST_IDS.taskAlt,
      }),
    });
    client.listVisibleProjects.mockResolvedValueOnce([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
      createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'Review PM scope rules'),
    ]);

    const { topBarTimer } = mountTopBarTimer({ client });

    await flushPromises();

    topBarTimer.selectedProjectId.value = 'project-stale';
    topBarTimer.selectedTaskId.value = 'task-stale';

    await topBarTimer.openDialog();
    await flushPromises();

    expect(topBarTimer.selectedProjectId.value).toBe(TEST_IDS.project);
    expect(topBarTimer.selectedTaskId.value).toBe(TEST_IDS.taskAlt);
    expect(topBarTimer.selectedDescription.value).toBe('');
    expect(topBarTimer.isDialogSecondaryActionDisabled.value).toBe(true);

    topBarTimer.setSelectedTaskId(TEST_IDS.task);

    expect(topBarTimer.isDialogSecondaryActionDisabled.value).toBe(false);
  });

  it('updates the running timer task from the authoritative response', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };

    client.getCurrentTimer
      .mockResolvedValueOnce({ timeEntry: createRunningEntry() })
      .mockResolvedValue({
        timeEntry: createRunningEntry({
          description: 'Investigate release blocker',
          task: { id: TEST_IDS.taskAlt, title: 'Review PM scope rules' },
          taskId: TEST_IDS.taskAlt,
        }),
      });
    client.listVisibleProjects.mockResolvedValueOnce([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
      createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'Review PM scope rules'),
    ]);
    client.updateEntry.mockResolvedValueOnce(
      createRunningEntry({
        description: 'Investigate release blocker',
        task: { id: TEST_IDS.taskAlt, title: 'Review PM scope rules' },
        taskId: TEST_IDS.taskAlt,
      }),
    );

    const { topBarTimer } = mountTopBarTimer({ client, toast });

    await flushPromises();
    await topBarTimer.openDialog();
    await flushPromises();
    client.getCurrentTimer.mockClear();

    topBarTimer.setSelectedDescription('Investigate release blocker');
    topBarTimer.setSelectedTaskId(TEST_IDS.taskAlt);
    await topBarTimer.confirmSelectedTask();
    await flushPromises();

    expect(client.updateEntry).toHaveBeenCalledWith(TEST_IDS.runningEntry, {
      description: 'Investigate release blocker',
      taskId: TEST_IDS.taskAlt,
    });
    expect(client.updateEntry).toHaveBeenCalledTimes(1);
    expect(client.getCurrentTimer).toHaveBeenCalledTimes(1);
    expect(topBarTimer.currentTimer.value?.taskId).toBe(TEST_IDS.taskAlt);
    expect(topBarTimer.selectedDescription.value).toBe(
      'Investigate release blocker',
    );
    expect(topBarTimer.currentTimer.value?.task.title).toBe(
      'Review PM scope rules',
    );
    expect(topBarTimer.isDialogOpen.value).toBe(false);
    expect(toast.add).not.toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'success',
        summary: 'Timer updated',
      }),
    );
  });

  it('updates a running timer description without changing the task', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };

    const updatedTimer = createRunningEntry({
      description: 'Pair on the billing export',
    });

    client.getCurrentTimer
      .mockResolvedValueOnce({ timeEntry: createRunningEntry() })
      .mockResolvedValue({ timeEntry: updatedTimer });
    client.listVisibleProjects.mockResolvedValueOnce([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
    ]);
    client.updateEntry.mockResolvedValueOnce(updatedTimer);

    const { topBarTimer } = mountTopBarTimer({ client, toast });

    await flushPromises();
    await topBarTimer.openDialog();
    await flushPromises();

    expect(topBarTimer.selectedTaskId.value).toBe(TEST_IDS.task);
    expect(topBarTimer.isDialogSecondaryActionDisabled.value).toBe(true);

    client.getCurrentTimer.mockClear();
    topBarTimer.setSelectedDescription('Pair on the billing export');

    expect(topBarTimer.isDialogSecondaryActionDisabled.value).toBe(false);

    await topBarTimer.confirmSelectedTask();
    await flushPromises();

    expect(client.updateEntry).toHaveBeenCalledWith(TEST_IDS.runningEntry, {
      description: 'Pair on the billing export',
      taskId: TEST_IDS.task,
    });
    expect(client.updateEntry).toHaveBeenCalledTimes(1);
    expect(client.getCurrentTimer).toHaveBeenCalledTimes(1);
    expect(topBarTimer.currentTimer.value?.description).toBe(
      'Pair on the billing export',
    );
    expect(topBarTimer.selectedDescription.value).toBe(
      'Pair on the billing export',
    );
    expect(topBarTimer.isDialogOpen.value).toBe(false);
    expect(toast.add).not.toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'success',
        summary: 'Timer updated',
      }),
    );
  });

  it('clears a running timer description without changing the task', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };

    const updatedTimer = createRunningEntry({ description: null });

    client.getCurrentTimer
      .mockResolvedValueOnce({
        timeEntry: createRunningEntry({ description: 'Existing note' }),
      })
      .mockResolvedValue({ timeEntry: updatedTimer });
    client.listVisibleProjects.mockResolvedValueOnce([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
    ]);
    client.updateEntry.mockResolvedValueOnce(updatedTimer);

    const { topBarTimer } = mountTopBarTimer({ client, toast });

    await flushPromises();
    await topBarTimer.openDialog();
    await flushPromises();

    expect(topBarTimer.selectedDescription.value).toBe('Existing note');
    expect(topBarTimer.isDialogSecondaryActionDisabled.value).toBe(true);

    topBarTimer.setSelectedDescription('   ');

    expect(topBarTimer.isDialogSecondaryActionDisabled.value).toBe(false);

    await topBarTimer.confirmSelectedTask();
    await flushPromises();

    expect(client.updateEntry).toHaveBeenCalledWith(TEST_IDS.runningEntry, {
      description: null,
      taskId: TEST_IDS.task,
    });
    expect(topBarTimer.currentTimer.value?.description).toBeNull();
    expect(topBarTimer.selectedDescription.value).toBe('');
  });

  it('re-disables the change action when the running timer description is reverted', async () => {
    const client = createClientMock();

    client.getCurrentTimer.mockResolvedValueOnce({
      timeEntry: createRunningEntry({ description: 'Existing note' }),
    });
    client.listVisibleProjects.mockResolvedValueOnce([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
    ]);

    const { topBarTimer } = mountTopBarTimer({ client });

    await flushPromises();
    await topBarTimer.openDialog();
    await flushPromises();

    expect(topBarTimer.isDialogSecondaryActionDisabled.value).toBe(true);

    topBarTimer.setSelectedDescription('Different note');

    expect(topBarTimer.isDialogSecondaryActionDisabled.value).toBe(false);

    topBarTimer.setSelectedDescription('Existing note');

    expect(topBarTimer.isDialogSecondaryActionDisabled.value).toBe(true);
    expect(client.updateEntry).not.toHaveBeenCalled();
  });

  it('blocks cross-workspace running timer task changes', async () => {
    const client = createClientMock();

    client.getCurrentTimer.mockResolvedValueOnce({
      timeEntry: createRunningEntry({
        workspace: { id: TEST_IDS.workspaceOther, name: 'Workspace Alpha' },
        workspaceId: TEST_IDS.workspaceOther,
      }),
    });

    const mounted = mountTopBarTimer({
      accessToken: createAccessToken(TEST_IDS.workspace),
      client,
    });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();

    topBarTimer.setSelectedProjectId(TEST_IDS.project);
    topBarTimer.setSelectedTaskId(TEST_IDS.taskAlt);
    topBarTimer.setSelectedDescription('Should not apply');
    await topBarTimer.confirmSelectedTask();
    await flushPromises();

    expect(topBarTimer.isCrossWorkspaceTimer.value).toBe(true);
    expect(topBarTimer.selectedTaskId.value).toBe(TEST_IDS.task);
    expect(topBarTimer.selectedDescription.value).toBe('');
    expect(client.updateEntry).not.toHaveBeenCalled();
  });

  it('clears a running timer description when changing task with whitespace only', async () => {
    const client = createClientMock();
    const changedTimer = createRunningEntry({
      description: null,
      task: { id: TEST_IDS.taskAlt, title: 'Review PM scope rules' },
      taskId: TEST_IDS.taskAlt,
    });

    client.getCurrentTimer
      .mockResolvedValueOnce({
        timeEntry: createRunningEntry({ description: 'Existing note' }),
      })
      .mockResolvedValue({ timeEntry: changedTimer });
    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
      createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'Review PM scope rules'),
    ]);
    client.updateEntry.mockResolvedValueOnce(changedTimer);

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    expect(topBarTimer.selectedDescription.value).toBe('Existing note');
    topBarTimer.setSelectedTaskId(TEST_IDS.taskAlt);
    topBarTimer.setSelectedDescription('   ');
    await topBarTimer.confirmSelectedTask();

    expect(client.updateEntry).toHaveBeenCalledWith(TEST_IDS.runningEntry, {
      description: null,
      taskId: TEST_IDS.taskAlt,
    });
    expect(topBarTimer.currentTimer.value?.description).toBeNull();
    expect(topBarTimer.selectedDescription.value).toBe('');
  });

  it('closes after a successful task correction when the refreshed timer is stopped', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };

    client.getCurrentTimer
      .mockResolvedValueOnce({ timeEntry: createRunningEntry() })
      .mockResolvedValueOnce({ timeEntry: null });
    client.listVisibleProjects.mockResolvedValueOnce([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
      createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'Review PM scope rules'),
    ]);
    client.updateEntry.mockResolvedValueOnce(
      createCompletedEntry({
        task: { id: TEST_IDS.taskAlt, title: 'Review PM scope rules' },
        taskId: TEST_IDS.taskAlt,
      }),
    );

    const { topBarTimer } = mountTopBarTimer({ client, toast });

    await flushPromises();
    await topBarTimer.openDialog();
    await flushPromises();

    topBarTimer.setSelectedTaskId(TEST_IDS.taskAlt);
    const timerReadsBeforeConfirm = client.getCurrentTimer.mock.calls.length;
    await topBarTimer.confirmSelectedTask();
    await flushPromises();

    expect(client.updateEntry).toHaveBeenCalledWith(TEST_IDS.runningEntry, {
      description: null,
      taskId: TEST_IDS.taskAlt,
    });
    expect(client.getCurrentTimer.mock.calls.length).toBeGreaterThan(
      timerReadsBeforeConfirm,
    );
    expect(topBarTimer.currentTimer.value).toBeNull();
    expect(topBarTimer.primaryActionLabel.value).toBe('Start');
    expect(topBarTimer.isDialogOpen.value).toBe(false);
    expect(toast.add).not.toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'success',
        summary: 'Timer updated',
      }),
    );
  });

  it('ignores primary timer actions while a task update is pending', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };
    let resolveUpdate = (
      entry: TimeEntryResponse | PromiseLike<TimeEntryResponse>,
    ) => {
      void entry;
    };

    client.getCurrentTimer
      .mockResolvedValueOnce({ timeEntry: createRunningEntry() })
      .mockResolvedValue({
        timeEntry: createRunningEntry({
          task: { id: TEST_IDS.taskAlt, title: 'Review PM scope rules' },
          taskId: TEST_IDS.taskAlt,
        }),
      });
    client.listVisibleProjects.mockResolvedValueOnce([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
      createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'Review PM scope rules'),
    ]);
    client.updateEntry.mockReturnValueOnce(
      new Promise<TimeEntryResponse>((resolve) => {
        resolveUpdate = resolve;
      }),
    );

    const mounted = mountTopBarTimer({ client, toast });

    wrappers.push(mounted.wrapper);

    const { topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    await flushPromises();

    topBarTimer.setSelectedTaskId(TEST_IDS.taskAlt);
    const confirmPromise = topBarTimer.confirmSelectedTask();

    await flushPromises();

    expect(topBarTimer.isDialogPrimaryActionDisabled.value).toBe(true);

    topBarTimer.closeDialog();
    await topBarTimer.stopTimerFromDialog();
    await flushPromises();

    expect(client.stopTimer).not.toHaveBeenCalled();
    expect(topBarTimer.currentTimer.value?.taskId).toBe(TEST_IDS.task);

    resolveUpdate(
      createRunningEntry({
        task: { id: TEST_IDS.taskAlt, title: 'Review PM scope rules' },
        taskId: TEST_IDS.taskAlt,
      }),
    );
    await confirmPromise;
    await flushPromises();

    expect(topBarTimer.currentTimer.value?.taskId).toBe(TEST_IDS.taskAlt);
    expect(topBarTimer.primaryActionLabel.value).toBe('Stop');
    expect(topBarTimer.currentTimer.value?.task.title).toBe(
      'Review PM scope rules',
    );
  });

  it('keeps the running timer aligned with the refreshed authoritative state', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };

    client.getCurrentTimer
      .mockResolvedValueOnce({ timeEntry: createRunningEntry() })
      .mockResolvedValue({
        timeEntry: createRunningEntry({
          task: { id: TEST_IDS.taskNew, title: 'Prepare quarterly summary' },
          taskId: TEST_IDS.taskNew,
        }),
      });
    client.listVisibleProjects.mockResolvedValueOnce([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
      createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'Review PM scope rules'),
    ]);
    client.updateEntry.mockResolvedValueOnce(
      createRunningEntry({
        task: { id: TEST_IDS.taskAlt, title: 'Review PM scope rules' },
        taskId: TEST_IDS.taskAlt,
      }),
    );

    const { topBarTimer } = mountTopBarTimer({ client, toast });

    await flushPromises();
    await topBarTimer.openDialog();
    await flushPromises();

    topBarTimer.setSelectedTaskId(TEST_IDS.taskAlt);
    await topBarTimer.confirmSelectedTask();
    await flushPromises();

    expect(topBarTimer.currentTimer.value?.taskId).toBe(TEST_IDS.taskNew);
    expect(topBarTimer.currentTimer.value?.task.title).toBe(
      'Prepare quarterly summary',
    );
  });

  it('keeps the dialog unchanged when confirming the current running task', async () => {
    const client = createClientMock();

    client.getCurrentTimer.mockResolvedValueOnce({
      timeEntry: createRunningEntry(),
    });
    client.listVisibleProjects.mockResolvedValueOnce([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
      createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'Review PM scope rules'),
    ]);

    const { topBarTimer } = mountTopBarTimer({ client });

    await flushPromises();
    await topBarTimer.openDialog();
    await flushPromises();

    expect(topBarTimer.selectedTaskId.value).toBe(TEST_IDS.task);
    expect(topBarTimer.isDialogSecondaryActionDisabled.value).toBe(true);

    await topBarTimer.confirmSelectedTask();
    await flushPromises();

    expect(client.updateEntry).not.toHaveBeenCalled();
    expect(topBarTimer.currentTimer.value?.taskId).toBe(TEST_IDS.task);
    expect(topBarTimer.isDialogOpen.value).toBe(true);
  });

  it('keeps the dialog open when updating the running timer task fails', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };

    client.getCurrentTimer.mockResolvedValueOnce({
      timeEntry: createRunningEntry(),
    });
    client.listVisibleProjects.mockResolvedValueOnce([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
      createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'Review PM scope rules'),
    ]);
    client.updateEntry.mockRejectedValueOnce(
      new ApiError('Task is inactive', { status: 422 }),
    );
    client.getCurrentTimer.mockResolvedValueOnce({
      timeEntry: createRunningEntry(),
    });

    const { topBarTimer } = mountTopBarTimer({ client, toast });

    await flushPromises();
    await topBarTimer.openDialog();
    await flushPromises();

    topBarTimer.setSelectedTaskId(TEST_IDS.taskAlt);
    await topBarTimer.confirmSelectedTask();
    await flushPromises();

    expect(client.getCurrentTimer).toHaveBeenCalledTimes(2);
    expect(topBarTimer.isDialogOpen.value).toBe(true);
    expect(topBarTimer.currentTimer.value?.taskId).toBe(TEST_IDS.task);
    expect(topBarTimer.selectionUpdateErrorMessage.value).toBe(
      'Task is inactive',
    );
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'error',
        summary: 'Could not update the timer',
      }),
    );
  });

  it('refreshes authoritative timer state after a stale running timer update failure', async () => {
    const client = createClientMock();
    const toast = { add: vi.fn() };

    client.getCurrentTimer
      .mockResolvedValueOnce({ timeEntry: createRunningEntry() })
      .mockResolvedValueOnce({ timeEntry: createRunningEntry() });
    client.listVisibleProjects.mockResolvedValueOnce([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Improve reports filters'),
      createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'Review PM scope rules'),
    ]);
    client.updateEntry.mockRejectedValueOnce(
      new ApiError('Time entry not found', { status: 404 }),
    );

    const { topBarTimer } = mountTopBarTimer({ client, toast });

    await flushPromises();
    await topBarTimer.openDialog();
    await flushPromises();

    topBarTimer.setSelectedTaskId(TEST_IDS.taskAlt);
    await topBarTimer.confirmSelectedTask();
    await flushPromises();

    expect(client.getCurrentTimer).toHaveBeenCalledTimes(2);
    expect(topBarTimer.isDialogOpen.value).toBe(true);
    expect(topBarTimer.selectionUpdateErrorMessage.value).toBe(
      'Time entry not found',
    );
    expect(topBarTimer.currentTimer.value?.taskId).toBe(TEST_IDS.task);
  });

  it('lists a task created elsewhere the next time the dialog opens', async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listOwnEntries.mockResolvedValue(
      createOwnEntriesResponse([createCompletedEntry()]),
    );
    client.listProjectTasks.mockResolvedValue([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Write release checklist'),
    ]);

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { queryClient, topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    await flushPromises();

    const callsAfterFirstOpen = client.listProjectTasks.mock.calls.length;

    topBarTimer.closeDialog();
    await topBarTimer.openDialog();
    await flushPromises();

    expect(client.listProjectTasks).toHaveBeenCalledTimes(callsAfterFirstOpen);

    client.listProjectTasks.mockResolvedValue([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Write release checklist'),
      createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'Review PM scope rules'),
    ]);

    await Promise.all(
      userMutationInvalidationKeys
        .afterTaskMutation(TEST_SCOPE, TEST_IDS.project)
        .map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );

    topBarTimer.closeDialog();
    await topBarTimer.openDialog();
    await flushPromises();

    expect(client.listProjectTasks.mock.calls.length).toBeGreaterThan(
      callsAfterFirstOpen,
    );
    expect(topBarTimer.taskOptions.value.map((task) => task.title)).toEqual([
      'Write release checklist',
      'Review PM scope rules',
    ]);
  });

  it('drops a task deleted elsewhere the next time the dialog opens', async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listOwnEntries.mockResolvedValue(
      createOwnEntriesResponse([createCompletedEntry()]),
    );
    client.listProjectTasks.mockResolvedValue([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Write release checklist'),
      createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'Review PM scope rules'),
    ]);

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { queryClient, topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    await flushPromises();

    expect(topBarTimer.taskOptions.value.map((task) => task.title)).toEqual([
      'Write release checklist',
      'Review PM scope rules',
    ]);

    client.listProjectTasks.mockResolvedValue([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Write release checklist'),
    ]);

    await Promise.all(
      userMutationInvalidationKeys
        .afterTaskMutation(TEST_SCOPE, TEST_IDS.project)
        .map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );

    topBarTimer.closeDialog();
    await topBarTimer.openDialog();
    await flushPromises();

    expect(topBarTimer.taskOptions.value.map((task) => task.title)).toEqual([
      'Write release checklist',
    ]);
  });

  it('reuses project tasks already cached by the projects page', async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValue([
      createProject(TEST_IDS.project, 'Project Orion'),
    ]);
    client.listOwnEntries.mockResolvedValue(
      createOwnEntriesResponse([createCompletedEntry()]),
    );
    client.listProjectTasks.mockResolvedValue([
      createTask(TEST_IDS.task, TEST_IDS.project, 'Write release checklist'),
    ]);

    const mounted = mountTopBarTimer({ client });

    wrappers.push(mounted.wrapper);

    const { queryClient, topBarTimer } = mounted;

    await flushPromises();

    queryClient.setQueryData(
      userProjectsKeys.projectTasks(TEST_SCOPE, TEST_IDS.project, 'project'),
      [
        createTask(TEST_IDS.task, TEST_IDS.project, 'Write release checklist'),
        createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'Review PM scope rules'),
      ],
    );

    const callsBeforeDialog = client.listProjectTasks.mock.calls.length;

    await topBarTimer.openDialog();
    await flushPromises();

    expect(client.listProjectTasks).toHaveBeenCalledTimes(callsBeforeDialog);
    expect(topBarTimer.taskOptions.value.map((task) => task.title)).toEqual([
      'Write release checklist',
      'Review PM scope rules',
    ]);
  });

  it('reloads task options when project access narrows without a task mutation', async () => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'External project');
    const ownTask = createTask(TEST_IDS.task, TEST_IDS.project, 'My tracked task');
    const peerTask = createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'Peer task');
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([ownTask, peerTask]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(TEST_IDS.project);
    await flushPromises();
    expect(topBarTimer.taskOptions.value).toHaveLength(2);

    const restrictedProject: ProjectResponse = {
      ...project,
      accessScope: 'own-time',
      capabilities: { canManageTasks: false },
      totalSeconds: 0,
    };
    const restrictedTask: TaskResponse = {
      ...ownTask,
      accessScope: 'own-time',
      capabilities: { canManageTasks: false },
    };
    client.listVisibleProjects.mockResolvedValue([restrictedProject]);
    client.listProjectTasks.mockResolvedValue([restrictedTask]);
    queryClient.setQueryData(userProjectsKeys.visibleProjects(TEST_SCOPE), [restrictedProject]);
    topBarTimer.closeDialog();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(TEST_IDS.project);
    await flushPromises();

    expect(topBarTimer.taskOptions.value).toEqual([restrictedTask]);
    expect(topBarTimer.selectedProject.value?.capabilities.canManageTasks).toBe(false);
  });

  it.each([false, true])('reconciles revoked picker projects on running-timer focus (route observer: %s)', async (visibleProjectsObserver) => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Former project');
    const other = createProject(TEST_IDS.hiddenProject, 'Still visible');
    const task = createTask(TEST_IDS.task, project.id, 'Former task');
    client.getCurrentTimer.mockResolvedValue({ timeEntry: createRunningEntry() });
    client.listVisibleProjects.mockResolvedValue([project, other]);
    client.listProjectTasks.mockResolvedValue([task]);
    const mounted = mountTopBarTimer({ client, visibleProjectsObserver });
    wrappers.push(mounted.wrapper);
    const { topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    expect(topBarTimer.selectedTask.value).toEqual(task);

    client.getCurrentTimer.mockClear();
    client.listVisibleProjects.mockClear();
    client.listProjectTasks.mockClear();
    client.listVisibleProjects.mockResolvedValue([other]);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await flushPromises();

    expect(client.getCurrentTimer).toHaveBeenCalledTimes(1);
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
    expect(client.listProjectTasks).not.toHaveBeenCalled();
    expect(topBarTimer.isDialogOpen.value).toBe(true);
    expect(topBarTimer.projectOptions.value).toEqual([other]);
    expect(topBarTimer.selectedProjectId.value).toBeNull();
    expect(topBarTimer.selectedTaskId.value).toBeNull();
    expect(topBarTimer.taskOptions.value).toEqual([]);
    expect(topBarTimer.isDialogPrimaryActionDisabled.value).toBe(false);
    expect(topBarTimer.isDialogSecondaryActionDisabled.value).toBe(true);
    expect(topBarTimer.primaryActionLabel.value).toBe('Stop');

    topBarTimer.closeDialog();
    client.listVisibleProjects.mockClear();
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await flushPromises();
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(visibleProjectsObserver ? 1 : 0);
  });

  it.each([false, true])('replaces a pending picker visibility read on focus and loads the selected tasks (route observer: %s)', async (visibleProjectsObserver) => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Current project');
    const revoked = createProject(TEST_IDS.hiddenProject, 'Revoked project');
    const task = createTask(TEST_IDS.task, project.id, 'Current task');
    const initial = createDeferred<ProjectResponse[]>();
    const replacement = createDeferred<ProjectResponse[]>();
    client.getCurrentTimer.mockResolvedValue({ timeEntry: createRunningEntry() });
    client.listVisibleProjects.mockReturnValueOnce(initial.promise).mockReturnValueOnce(replacement.promise);
    client.listProjectTasks.mockResolvedValue([task]);
    const mounted = mountTopBarTimer({ client, visibleProjectsObserver });
    wrappers.push(mounted.wrapper);
    const { topBarTimer } = mounted;
    await flushPromises();
    const opening = topBarTimer.openDialog();
    await flushPromises();
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
    expect(topBarTimer.isLoadingProjects.value).toBe(true);

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await flushPromises();
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
    expect(topBarTimer.isLoadingProjects.value).toBe(true);
    initial.resolve([project, revoked]);
    await flushPromises();
    expect(topBarTimer.isLoadingProjects.value).toBe(true);
    expect(topBarTimer.projectOptions.value).toEqual([]);
    expect(client.listProjectTasks).not.toHaveBeenCalled();

    replacement.resolve([project]);
    await opening;
    await flushPromises();
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    expect(topBarTimer.isLoadingProjects.value).toBe(false);
    expect(topBarTimer.projectOptions.value).toEqual([project]);
    expect(topBarTimer.selectedProject.value).toEqual(project);
    expect(topBarTimer.selectedTask.value).toEqual(task);
    expect(topBarTimer.taskOptions.value).toEqual([task]);
  });

  it.each([false, true])('clears a revoked or inactive project while the timer picker stays open (inactive: %s)', async (inactive) => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Former project');
    const other = createProject(TEST_IDS.hiddenProject, 'Still visible');
    const task = createTask(TEST_IDS.task, project.id, 'Former task');
    const otherTask = createTask(TEST_IDS.hiddenTask, other.id, 'Other task');
    client.listVisibleProjects.mockResolvedValue([project, other]);
    client.listProjectTasks.mockResolvedValue([task]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    topBarTimer.setSelectedTaskId(task.id);
    topBarTimer.setSelectedDescription('Keep this draft');
    const otherKey = userProjectsKeys.projectTasks(TEST_SCOPE, other.id, 'project');
    queryClient.setQueryData(otherKey, [otherTask]);
    const previousTaskCalls = client.listProjectTasks.mock.calls.length;
    client.listVisibleProjects.mockResolvedValue(inactive ? [{ ...project, isActive: false }, other] : [other]);

    await queryClient.fetchQuery({
      queryKey: userProjectsKeys.visibleProjects(TEST_SCOPE),
      queryFn: () => client.listVisibleProjects(),
      staleTime: 0,
    });
    await flushPromises();

    expect(topBarTimer.isDialogOpen.value).toBe(true);
    expect(topBarTimer.projectOptions.value).toEqual([other]);
    expect(topBarTimer.selectedProjectId.value).toBeNull();
    expect(topBarTimer.selectedTaskId.value).toBeNull();
    expect(topBarTimer.taskOptions.value).toEqual([]);
    expect(topBarTimer.selectedDescription.value).toBe('Keep this draft');
    expect(topBarTimer.isDialogPrimaryActionDisabled.value).toBe(true);
    expect(queryClient.getQueryData(userProjectsKeys.projectTasks(TEST_SCOPE, project.id, 'project'))).toBeUndefined();
    expect(queryClient.getQueryData(timerKeys.projectTaskOptions(TEST_SCOPE, project.id, 'project'))).toBeUndefined();
    expect(queryClient.getQueryData(otherKey)).toEqual([otherTask]);

    // Stale events from an options list cannot restore the removed selection.
    topBarTimer.setSelectedProjectId(project.id);
    topBarTimer.setSelectedTaskId(task.id);
    await topBarTimer.handleDialogPrimaryAction();
    expect(client.startTimer).not.toHaveBeenCalled();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(previousTaskCalls);
  });

  it.each([false, true])('rechecks a narrowed project in the same open picker and suppresses old responses (retain task: %s)', async (retainTask) => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Project Orion');
    const own = createTask(TEST_IDS.task, project.id, 'Own task');
    const peer = createTask(TEST_IDS.taskAlt, project.id, 'Peer task');
    const narrowedProject: ProjectResponse = { ...project, accessScope: 'own-time', capabilities: { canManageTasks: false } };
    const narrowedTask: TaskResponse = { ...own, accessScope: 'own-time', capabilities: { canManageTasks: false } };
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([own, peer]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    topBarTimer.setSelectedTaskId(retainTask ? own.id : peer.id);
    topBarTimer.setSelectedDescription('Keep this draft');

    const oldResponse = createDeferred<TaskResponse[]>();
    const newResponse = createDeferred<TaskResponse[]>();
    const oldKey = userProjectsKeys.projectTasks(TEST_SCOPE, project.id, 'project');
    const newKey = userProjectsKeys.projectTasks(TEST_SCOPE, project.id, 'own-time');
    client.listProjectTasks.mockReturnValueOnce(oldResponse.promise);
    const oldRead = queryClient.fetchQuery({
      queryKey: oldKey,
      queryFn: () => client.listProjectTasks(project.id),
      staleTime: 0,
    }).catch(() => undefined);
    await flushPromises();
    client.listProjectTasks.mockReturnValue(newResponse.promise);
    client.listVisibleProjects.mockResolvedValue([narrowedProject]);

    await queryClient.fetchQuery({
      queryKey: userProjectsKeys.visibleProjects(TEST_SCOPE),
      queryFn: () => client.listVisibleProjects(),
      staleTime: 0,
    });
    await flushPromises();

    expect(topBarTimer.projectOptions.value).toEqual([narrowedProject]);
    expect(topBarTimer.isDialogOpen.value).toBe(true);
    expect(topBarTimer.isLoadingTasks.value).toBe(true);
    expect(topBarTimer.taskOptions.value).toEqual([]);
    expect(topBarTimer.isDialogPrimaryActionDisabled.value).toBe(true);
    expect(topBarTimer.isConfirmSelectionDisabled.value).toBe(true);
    expect(topBarTimer.isCreateTaskDisabled.value).toBe(true);
    expect(topBarTimer.selectedDescription.value).toBe('Keep this draft');
    await topBarTimer.handleDialogPrimaryAction();
    await topBarTimer.confirmSelectedTask();
    expect(client.startTimer).not.toHaveBeenCalled();
    expect(client.createTask).not.toHaveBeenCalled();
    expect(client.updateEntry).not.toHaveBeenCalled();

    const overlappingRead = queryClient.fetchQuery({
      queryKey: newKey,
      queryFn: () => client.listProjectTasks(project.id),
      staleTime: 0,
    });
    newResponse.resolve([narrowedTask]);
    await overlappingRead;
    await flushPromises();
    oldResponse.resolve([own, peer]);
    await oldRead;
    await flushPromises();

    expect(client.listProjectTasks).toHaveBeenCalledTimes(3);
    expect(topBarTimer.taskOptions.value).toEqual([narrowedTask]);
    expect(topBarTimer.selectedTaskId.value).toBe(retainTask ? own.id : null);
    expect(topBarTimer.isLoadingTasks.value).toBe(false);
    expect(topBarTimer.isDialogPrimaryActionDisabled.value).toBe(!retainTask);
    expect(queryClient.getQueryData(oldKey)).toBeUndefined();
    expect(queryClient.getQueryData(timerKeys.projectTaskOptions(TEST_SCOPE, project.id, 'project'))).toBeUndefined();
  });

  it('joins a narrowed task read started by another consumer before the visibility response settles', async () => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Project Orion');
    const task = createTask(TEST_IDS.task, project.id, 'My task');
    const restrictedProject: ProjectResponse = { ...project, accessScope: 'own-time', capabilities: { canManageTasks: false } };
    const restrictedTask: TaskResponse = { ...task, accessScope: 'own-time', capabilities: { canManageTasks: false } };
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([task]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    const pending = createDeferred<TaskResponse[]>();
    client.listProjectTasks.mockReturnValue(pending.promise);
    const externalRead = queryClient.fetchQuery({
      queryKey: userProjectsKeys.projectTasks(TEST_SCOPE, project.id, 'own-time'),
      queryFn: () => client.listProjectTasks(project.id),
      staleTime: 0,
    });
    client.listVisibleProjects.mockResolvedValue([restrictedProject]);
    await queryClient.fetchQuery({
      queryKey: userProjectsKeys.visibleProjects(TEST_SCOPE),
      queryFn: () => client.listVisibleProjects(),
      staleTime: 0,
    });
    await flushPromises();
    expect(topBarTimer.isLoadingTasks.value).toBe(true);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    pending.resolve([restrictedTask]);
    await externalRead;
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    expect(topBarTimer.taskOptions.value).toEqual([restrictedTask]);
  });

  it('shares the focus-triggered narrowed task read with the idle timer reconciliation', async () => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Project Orion');
    const task = createTask(TEST_IDS.task, project.id, 'My task');
    const peer = createTask(TEST_IDS.taskAlt, project.id, 'Peer task');
    const restrictedProject: ProjectResponse = { ...project, accessScope: 'own-time', capabilities: { canManageTasks: false } };
    const restrictedTask: TaskResponse = { ...task, accessScope: 'own-time', capabilities: { canManageTasks: false } };
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listOwnEntries.mockResolvedValue(createOwnEntriesResponse([createCompletedEntry()]));
    client.listProjectTasks.mockResolvedValue([task, peer]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedTaskId(peer.id);
    const before = client.listProjectTasks.mock.calls.length;
    const pending = createDeferred<TaskResponse[]>();
    client.listProjectTasks.mockReturnValue(pending.promise);
    client.listVisibleProjects.mockResolvedValue([restrictedProject]);

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await flushPromises();
    expect(topBarTimer.isLoadingTasks.value).toBe(true);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(before + 1);
    pending.resolve([restrictedTask]);
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(before + 1);
    expect(topBarTimer.taskOptions.value).toEqual([restrictedTask]);
    expect(topBarTimer.selectedTaskId.value).toBeNull();
  });

  it.each([false, true])('reconciles an unchanged own-time project on focus without a second shared task read (last entry: %s)', async (lastEntry) => {
    const client = createClientMock();
    const project: ProjectResponse = { ...createProject(TEST_IDS.project, 'Own-time project'), accessScope: 'own-time', capabilities: { canManageTasks: false } };
    const task: TaskResponse = { ...createTask(TEST_IDS.task, project.id, 'Former own task'), accessScope: 'own-time', capabilities: { canManageTasks: false } };
    const remaining: TaskResponse = { ...createTask(TEST_IDS.taskAlt, project.id, 'Remaining own task'), accessScope: 'own-time', capabilities: { canManageTasks: false } };
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listOwnEntries.mockResolvedValue(lastEntry ? createOwnEntriesResponse([createCompletedEntry()]) : createOwnEntriesResponse([]));
    client.listProjectTasks.mockResolvedValue([task, remaining]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    topBarTimer.setSelectedTaskId(task.id);
    topBarTimer.setSelectedDescription('Draft');
    const previousCalls = client.listProjectTasks.mock.calls.length;
    const pending = createDeferred<TaskResponse[]>();
    client.listProjectTasks.mockReturnValue(pending.promise);
    client.listVisibleProjects.mockResolvedValue([{ ...project }]);

    if (lastEntry) {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    } else {
      await queryClient.fetchQuery({
        queryKey: userProjectsKeys.visibleProjects(TEST_SCOPE),
        queryFn: () => client.listVisibleProjects(),
        staleTime: 0,
      });
    }
    await flushPromises();

    expect(topBarTimer.isLoadingTasks.value).toBe(true);
    expect(topBarTimer.isDialogPrimaryActionDisabled.value).toBe(true);
    expect(topBarTimer.taskOptions.value).toEqual([task, remaining]);
    await topBarTimer.handleDialogPrimaryAction();
    expect(client.startTimer).not.toHaveBeenCalled();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(previousCalls + 1);
    pending.resolve([remaining]);
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(previousCalls + 1);
    expect(topBarTimer.taskOptions.value).toEqual([remaining]);
    expect(topBarTimer.selectedTaskId.value).toBeNull();
    expect(topBarTimer.selectedDescription.value).toBe('Draft');
    expect(topBarTimer.isLoadingTasks.value).toBe(false);
  });

  it('rechecks own-time tasks on a standalone visibility read after a completed running-picker focus', async () => {
    const client = createClientMock();
    const project: ProjectResponse = { ...createProject(TEST_IDS.project, 'Own-time project'), accessScope: 'own-time', capabilities: { canManageTasks: false } };
    const task: TaskResponse = { ...createTask(TEST_IDS.task, project.id, 'Former own task'), accessScope: 'own-time', capabilities: { canManageTasks: false } };
    const remaining: TaskResponse = { ...createTask(TEST_IDS.taskAlt, project.id, 'Remaining own task'), accessScope: 'own-time', capabilities: { canManageTasks: false } };
    client.getCurrentTimer.mockResolvedValue({ timeEntry: createRunningEntry() });
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([task, remaining]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    expect(topBarTimer.selectedTask.value).toEqual(task);
    client.listProjectTasks.mockClear();

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    expect(topBarTimer.selectedTask.value).toEqual(task);

    client.listProjectTasks.mockResolvedValue([remaining]);
    await queryClient.fetchQuery({
      queryKey: userProjectsKeys.visibleProjects(TEST_SCOPE),
      queryFn: () => client.listVisibleProjects(), staleTime: 0,
    });
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    expect(topBarTimer.taskOptions.value).toEqual([remaining]);
    expect(topBarTimer.selectedTaskId.value).toBeNull();
  });

  it.each(['settled-error', 'pre-focus', 'manual-write'] as const)(
    'only reuses a current visibility-wave task read (%s)',
    async (scenario) => {
      const client = createClientMock();
      const project: ProjectResponse = { ...createProject(TEST_IDS.project, 'Own-time project'), accessScope: 'own-time', capabilities: { canManageTasks: false } };
      const task: TaskResponse = { ...createTask(TEST_IDS.task, project.id, 'Former own task'), accessScope: 'own-time', capabilities: { canManageTasks: false } };
      const remaining: TaskResponse = { ...createTask(TEST_IDS.taskAlt, project.id, 'Remaining own task'), accessScope: 'own-time', capabilities: { canManageTasks: false } };
      client.getCurrentTimer.mockResolvedValue({ timeEntry: createRunningEntry() });
      client.listVisibleProjects.mockResolvedValue([project]);
      client.listProjectTasks.mockResolvedValue([task, remaining]);
      const mounted = mountTopBarTimer({ client });
      wrappers.push(mounted.wrapper);
      const { queryClient, topBarTimer } = mounted;
      await flushPromises();
      await topBarTimer.openDialog();
      expect(topBarTimer.selectedTask.value).toEqual(task);
      client.listProjectTasks.mockClear();
      const rawKey = userProjectsKeys.projectTasks(TEST_SCOPE, project.id, 'own-time');
      const visibility = createDeferred<ProjectResponse[]>();
      const oldTaskRead = createDeferred<TaskResponse[]>();
      client.listVisibleProjects.mockReturnValueOnce(visibility.promise);
      let oldRead: Promise<TaskResponse[]> | undefined;
      if (scenario === 'pre-focus') {
        client.listProjectTasks.mockReturnValueOnce(oldTaskRead.promise);
        oldRead = queryClient.fetchQuery({ queryKey: rawKey, queryFn: () => client.listProjectTasks(project.id), staleTime: 0 });
      }

      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await flushPromises();

      if (scenario === 'settled-error') {
        const error = new ApiError('Tasks temporarily unavailable', { status: 503 });
        client.listProjectTasks.mockRejectedValueOnce(error);
        await expect(queryClient.fetchQuery({
          queryKey: rawKey, queryFn: () => client.listProjectTasks(project.id), staleTime: 0,
        })).rejects.toThrow('Tasks temporarily unavailable');
      } else if (scenario === 'pre-focus') {
        oldTaskRead.resolve([task, remaining]);
        await oldRead;
      } else {
        queryClient.setQueryData(rawKey, [task, remaining]);
      }
      client.listProjectTasks.mockResolvedValue([remaining]);
      visibility.resolve([project]);
      await flushPromises();

      expect(topBarTimer.isLoadingTasks.value).toBe(false);
      if (scenario === 'settled-error') {
        expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
        expect(topBarTimer.taskOptions.value).toEqual([task, remaining]);
        expect(topBarTimer.tasksErrorMessage.value).toBe('Tasks temporarily unavailable');
      } else {
        expect(client.listProjectTasks).toHaveBeenCalledTimes(scenario === 'pre-focus' ? 2 : 1);
        expect(topBarTimer.taskOptions.value).toEqual([remaining]);
        expect(topBarTimer.selectedTaskId.value).toBeNull();
      }
    },
  );

  it('updates display-only project metadata without reloading the open picker task list', async () => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Project Orion');
    const task = createTask(TEST_IDS.task, project.id, 'My task');
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([task]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    topBarTimer.setSelectedTaskId(task.id);
    topBarTimer.setSelectedDescription('Draft');

    for (const updated of [{ ...project }, { ...project, name: 'Renamed project', totalSeconds: 5 }]) {
      client.listVisibleProjects.mockResolvedValue([updated]);
      await queryClient.fetchQuery({
        queryKey: userProjectsKeys.visibleProjects(TEST_SCOPE),
        queryFn: () => client.listVisibleProjects(),
        staleTime: 0,
      });
      await flushPromises();
      expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
      expect(topBarTimer.selectedProject.value).toEqual(updated);
      expect(topBarTimer.selectedTaskId.value).toBe(task.id);
      expect(topBarTimer.selectedDescription.value).toBe('Draft');
      expect(topBarTimer.isLoadingTasks.value).toBe(false);
    }
  });

  it('removes an inline creation target after a successful capability-only revocation', async () => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Project Orion');
    const task = createTask(TEST_IDS.task, project.id, 'My task');
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([task]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    topBarTimer.setSelectedTaskId(TOP_BAR_TIMER_NEW_TASK_ID);
    topBarTimer.setCreateTaskTitle('Draft task');
    const restrictedProject = { ...project, capabilities: { canManageTasks: false } };
    const pending = createDeferred<TaskResponse[]>();
    client.listProjectTasks.mockReturnValue(pending.promise);
    client.listVisibleProjects.mockResolvedValue([restrictedProject]);
    await queryClient.fetchQuery({
      queryKey: userProjectsKeys.visibleProjects(TEST_SCOPE),
      queryFn: () => client.listVisibleProjects(),
      staleTime: 0,
    });
    await flushPromises();

    expect(topBarTimer.selectedProject.value).toEqual(restrictedProject);
    expect(topBarTimer.selectedTaskId.value).toBeNull();
    expect(topBarTimer.isCreateTaskDisabled.value).toBe(true);
    expect(topBarTimer.isLoadingTasks.value).toBe(true);
    expect(topBarTimer.createTaskTitle.value).toBe('Draft task');
    await topBarTimer.createTaskFromDialog();
    await topBarTimer.handleDialogPrimaryAction();
    expect(client.createTask).not.toHaveBeenCalled();
    expect(client.startTimer).not.toHaveBeenCalled();
    pending.resolve([{ ...task, capabilities: { canManageTasks: false } }]);
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    expect(topBarTimer.taskOptions.value).toEqual([{ ...task, capabilities: { canManageTasks: false } }]);
  });

  it.each([
    { status: 403, closed: false },
    { status: 404, closed: false },
    { status: 403, closed: true },
    { status: 404, closed: true },
  ])('clears denied timer picker options ($status, closed: $closed), preserving other caches', async ({ status, closed }) => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Project Orion');
    const oldTask = createTask(TEST_IDS.task, project.id, 'Former task');
    const otherProject = createProject(TEST_IDS.hiddenProject, 'Other project');
    const otherTask = createTask(TEST_IDS.hiddenTask, otherProject.id, 'Other task');
    const otherScope = { userId: null, workspaceId: TEST_IDS.workspaceOther };
    client.listVisibleProjects.mockResolvedValue([project, otherProject]);
    client.listOwnEntries.mockResolvedValue(createOwnEntriesResponse([createCompletedEntry()]));
    client.listProjectTasks.mockResolvedValue([oldTask]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    const rawKey = userProjectsKeys.projectTasks(TEST_SCOPE, project.id, 'project');
    const optionsKey = timerKeys.projectTaskOptions(TEST_SCOPE, project.id, 'project');
    const otherOptionsKey = timerKeys.projectTaskOptions(TEST_SCOPE, otherProject.id, 'project');
    const otherScopeKey = timerKeys.projectTaskOptions(otherScope, project.id, 'project');
    const issueKey = timerGithubKeys.repositoryIssuePage(TEST_SCOPE, project.id, null);
    const otherIssueKey = timerGithubKeys.repositoryIssuePage(TEST_SCOPE, otherProject.id, null);
    const cachedOtherOptions = { errorMessage: null, taskOptions: [otherTask] };
    const cachedIssuePage = { items: [], pagination: { hasNextPage: false, limit: 30, nextPageToken: null } };

    await flushPromises();
    await topBarTimer.openDialog();
    expect(topBarTimer.taskOptions.value).toEqual([oldTask]);
    expect(topBarTimer.selectedTask.value).toEqual(oldTask);
    expect(queryClient.getQueryData(optionsKey)).toBeDefined();
    queryClient.setQueryData(otherOptionsKey, cachedOtherOptions);
    queryClient.setQueryData(otherScopeKey, cachedOtherOptions);
    queryClient.setQueryData(issueKey, cachedIssuePage);
    queryClient.setQueryData(otherIssueKey, cachedIssuePage);
    if (closed) topBarTimer.closeDialog();

    client.listProjectTasks.mockRejectedValue(new ApiError('Denied', { status }));
    const callsBeforeFocus = client.listProjectTasks.mock.calls.length;
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(callsBeforeFocus + 1);
    expect(queryClient.getQueryData(rawKey)).toBeUndefined();
    expect(queryClient.getQueryData(optionsKey)).toBeUndefined();
    expect(queryClient.getQueryData(issueKey)).toBeUndefined();
    expect(queryClient.getQueryData(otherOptionsKey)).toEqual(cachedOtherOptions);
    expect(queryClient.getQueryData(otherScopeKey)).toEqual(cachedOtherOptions);
    expect(queryClient.getQueryData(otherIssueKey)).toEqual(cachedIssuePage);
    expect(topBarTimer.taskOptions.value).toEqual([]);
    expect(topBarTimer.selectedTaskId.value).toBeNull();
    expect(topBarTimer.tasksErrorMessage.value).toBe('Denied');
    expect(topBarTimer.isDialogPrimaryActionDisabled.value).toBe(true);

    if (!closed) topBarTimer.closeDialog();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(callsBeforeFocus + 2);
    expect(topBarTimer.taskOptions.value).toEqual([]);
    expect(topBarTimer.tasksErrorMessage.value).toBe('Denied');
  });

  it('does not clear currently authorized task options on denial of an old access-scope read', async () => {
    const client = createClientMock();
    const project: ProjectResponse = { ...createProject(TEST_IDS.project, 'Own-time project'), accessScope: 'own-time', capabilities: { canManageTasks: false } };
    const task: TaskResponse = { ...createTask(TEST_IDS.task, project.id, 'My task'), accessScope: 'own-time', capabilities: { canManageTasks: false } };
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([task]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    topBarTimer.setSelectedTaskId(task.id);
    await expect(queryClient.fetchQuery({
      queryKey: userProjectsKeys.projectTasks(TEST_SCOPE, project.id, 'project'),
      queryFn: async () => { throw new ApiError('Old denial', { status: 403 }); },
    })).rejects.toThrow('Old denial');
    expect(topBarTimer.taskOptions.value).toEqual([task]);
    expect(topBarTimer.selectedTaskId.value).toBe(task.id);
    expect(topBarTimer.tasksErrorMessage.value).toBeNull();
  });

  it('clears locally selectable project/task options on authoritative visible project denial', async () => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Former project');
    const task = createTask(TEST_IDS.task, project.id, 'Former task');
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([task]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    topBarTimer.setSelectedTaskId(task.id);
    await expect(queryClient.fetchQuery({
      queryKey: userProjectsKeys.visibleProjects(TEST_SCOPE), staleTime: 0,
      queryFn: async () => { throw new ApiError('Projects denied', { status: 403 }); },
    })).rejects.toThrow('Projects denied');
    expect(topBarTimer.projectOptions.value).toEqual([]);
    expect(topBarTimer.taskOptions.value).toEqual([]);
    expect(topBarTimer.selectedProjectId.value).toBeNull();
    expect(topBarTimer.selectedTaskId.value).toBeNull();
    expect(topBarTimer.projectsErrorMessage.value).toBe('Projects denied');
  });

  it('does not discard a cached open timer picker after a transient task failure', async () => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Project Orion');
    const task = createTask(TEST_IDS.task, project.id, 'My task');
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listOwnEntries.mockResolvedValue(createOwnEntriesResponse([createCompletedEntry()]));
    client.listProjectTasks.mockResolvedValue([task]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    const optionsKey = timerKeys.projectTaskOptions(TEST_SCOPE, project.id, 'project');

    client.listProjectTasks.mockRejectedValue(new ApiError('Unavailable', { status: 503 }));
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await flushPromises();

    expect(topBarTimer.taskOptions.value).toEqual([task]);
    expect(topBarTimer.selectedTaskId.value).toBe(task.id);
    expect(queryClient.getQueryData(optionsKey)).toEqual({ errorMessage: null, taskOptions: [task] });
  });

  it('ignores a pending GitHub issue append after the local task collection is denied', async () => {
    const client = createClientMock();
    const project = { ...createProject(TEST_IDS.project, 'GitHub project'), source: 'github' as const };
    const task = createTask(TEST_IDS.task, project.id, 'Former task');
    const issues = createDeferred<Awaited<ReturnType<TimeEntriesClient['listProjectGitHubIssues']>>>();
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([task]);
    client.listProjectGitHubIssues.mockReturnValue(issues.promise);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    expect(topBarTimer.isLoadingTasks.value).toBe(true);
    expect(client.listProjectGitHubIssues).toHaveBeenCalledTimes(1);

    const rawKey = userProjectsKeys.projectTasks(TEST_SCOPE, project.id, 'project');
    const optionsKey = timerKeys.projectTaskOptions(TEST_SCOPE, project.id, 'project');
    const issueKey = timerGithubKeys.repositoryIssuePage(TEST_SCOPE, project.id, null);
    await expect(queryClient.fetchQuery({
      queryKey: rawKey,
      queryFn: async () => { throw new ApiError('Denied', { status: 403 }); },
      staleTime: 0,
    })).rejects.toThrow('Denied');
    issues.resolve({
      items: [],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
    });
    await flushPromises();

    expect(topBarTimer.isLoadingTasks.value).toBe(false);
    expect(topBarTimer.taskOptions.value).toEqual([]);
    expect(topBarTimer.tasksErrorMessage.value).toBe('Denied');
    expect(queryClient.getQueryData(optionsKey)).toBeUndefined();
    expect(queryClient.getQueryData(issueKey)).toBeUndefined();
  });

  it('drops an own-time task after its last time entry is removed or moved', async () => {
    const client = createClientMock();
    const project: ProjectResponse = {
      ...createProject(TEST_IDS.project, 'External project'),
      accessScope: 'own-time',
      capabilities: { canManageTasks: false },
      totalSeconds: 0,
    };
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listOwnEntries.mockResolvedValue(createOwnEntriesResponse([createCompletedEntry()]));
    client.listProjectTasks.mockResolvedValue([
      { ...createTask(TEST_IDS.task, TEST_IDS.project, 'My task'), accessScope: 'own-time', capabilities: { canManageTasks: false } },
      { ...createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'Other own task'), accessScope: 'own-time', capabilities: { canManageTasks: false } },
    ]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;

    await flushPromises();
    await topBarTimer.openDialog();
    expect(topBarTimer.taskOptions.value).toHaveLength(2);

    const remainingTask: TaskResponse = {
      ...createTask(TEST_IDS.taskAlt, TEST_IDS.project, 'Other own task'),
      accessScope: 'own-time', capabilities: { canManageTasks: false },
    };
    client.listProjectTasks.mockResolvedValue([remainingTask]);
    await Promise.all(userMutationInvalidationKeys.afterTimeEntryMutation(
      TEST_SCOPE,
      [TEST_IDS.project],
    )
      .map((queryKey) => queryClient.invalidateQueries({ queryKey })));
    topBarTimer.closeDialog();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(TEST_IDS.project);
    await flushPromises();

    expect(topBarTimer.taskOptions.value).toEqual([remainingTask]);
    expect(topBarTimer.isDialogPrimaryActionDisabled.value).toBe(true);
  });

  it('reuses picker options until the original task freshness deadline, then performs one new read', async () => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Manual project');
    const oldTask = createTask(TEST_IDS.task, project.id, 'Former task');
    const remainingTask = createTask(TEST_IDS.taskAlt, project.id, 'Remaining task');
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([oldTask, remainingTask]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { topBarTimer } = mounted;
    await flushPromises();

    async function openProject() {
      await topBarTimer.openDialog();
      topBarTimer.setSelectedProjectId(project.id);
      await flushPromises();
    }
    await openProject();
    expect(topBarTimer.taskOptions.value).toEqual([oldTask, remainingTask]);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);

    topBarTimer.closeDialog();
    await vi.advanceTimersByTimeAsync(29_999);
    await openProject();
    expect(topBarTimer.taskOptions.value).toEqual([oldTask, remainingTask]);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);

    topBarTimer.closeDialog();
    await vi.advanceTimersByTimeAsync(1);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    client.listProjectTasks.mockResolvedValue([remainingTask]);
    await openProject();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    expect(topBarTimer.taskOptions.value).toEqual([remainingTask]);
  });

  it.each([
    { closed: false, removed: true },
    { closed: true, removed: true },
    { closed: false, removed: false },
    { closed: true, removed: false },
  ])('reconciles successful authoritative task changes ($closed closed, $removed omitted)', async ({ closed, removed }) => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Project Orion');
    const oldTask = createTask(TEST_IDS.task, project.id, 'Former task');
    const remainingTask = createTask(TEST_IDS.taskAlt, project.id, 'Remaining task');
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listOwnEntries.mockResolvedValue(createOwnEntriesResponse([createCompletedEntry()]));
    client.listProjectTasks.mockResolvedValue([oldTask, remainingTask]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { topBarTimer, queryClient } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    expect(topBarTimer.taskOptions.value).toEqual([oldTask, remainingTask]);
    expect(topBarTimer.selectedTaskId.value).toBe(oldTask.id);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    if (closed) topBarTimer.closeDialog();

    const optionsKey = timerKeys.projectTaskOptions(TEST_SCOPE, project.id, 'project');
    expect(queryClient.getQueryData(optionsKey)).toBeDefined();
    client.listProjectTasks.mockResolvedValue(
      removed ? [remainingTask] : [{ ...oldTask, status: 'closed' }, remainingTask],
    );
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await flushPromises();

    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    expect(queryClient.getQueryData(optionsKey)).toBeUndefined();
    expect(topBarTimer.selectedContext.value).toBeNull();
    expect(topBarTimer.taskOptions.value).toEqual([remainingTask]);
    expect(topBarTimer.selectedTaskId.value).toBeNull();
    if (!closed) topBarTimer.closeDialog();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    expect(topBarTimer.taskOptions.value).toEqual([remainingTask]);
  });

  it('waits for an authoritative task read already running even with fresh picker options', async () => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Project Orion');
    const oldTask = createTask(TEST_IDS.task, project.id, 'Former task');
    const remainingTask = createTask(TEST_IDS.taskAlt, project.id, 'Remaining task');
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([oldTask]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    topBarTimer.closeDialog();

    const pending = createDeferred<TaskResponse[]>();
    client.listProjectTasks.mockReturnValue(pending.promise);
    const externalRead = queryClient.fetchQuery({
      queryKey: userProjectsKeys.projectTasks(TEST_SCOPE, project.id, 'project'),
      queryFn: () => client.listProjectTasks(project.id),
      staleTime: 0,
    });
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    expect(topBarTimer.isLoadingTasks.value).toBe(true);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    pending.resolve([remainingTask]);
    await externalRead;
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    expect(topBarTimer.taskOptions.value).toEqual([remainingTask]);
    expect(topBarTimer.isLoadingTasks.value).toBe(false);
  });

  it('retries a failed task read instead of returning formerly successful picker data', async () => {
    const client = createClientMock();
    const project = createProject(TEST_IDS.project, 'Project Orion');
    const oldTask = createTask(TEST_IDS.task, project.id, 'Former task');
    const remainingTask = createTask(TEST_IDS.taskAlt, project.id, 'Remaining task');
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([oldTask]);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    const rawKey = userProjectsKeys.projectTasks(TEST_SCOPE, project.id, 'project');
    await expect(queryClient.fetchQuery({
      queryKey: rawKey,
      queryFn: async () => { throw new ApiError('Unavailable', { status: 503 }); },
      staleTime: 0,
    })).rejects.toThrow('Unavailable');
    expect(topBarTimer.taskOptions.value).toEqual([oldTask]);
    client.listProjectTasks.mockResolvedValue([remainingTask]);
    topBarTimer.closeDialog();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    expect(topBarTimer.taskOptions.value).toEqual([remainingTask]);
  });

  it.each([404, 503])('does not repeat a GitHub page GET when refreshed local tasks are structurally unchanged (%s)', async (status) => {
    const client = createClientMock();
    const project = { ...createProject(TEST_IDS.project, 'GitHub project'), source: 'github' as const };
    const task = createTask(TEST_IDS.task, project.id, 'Unchanged task');
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([{ ...task }]);
    client.listProjectGitHubIssues.mockRejectedValue(new ApiError('GitHub error', { status }));
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    const rawKey = userProjectsKeys.projectTasks(TEST_SCOPE, project.id, 'project');
    queryClient.setQueryData(rawKey, [task]);
    vi.setSystemTime(new Date(Date.now() + 30_001));
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    expect(client.listProjectGitHubIssues).toHaveBeenCalledTimes(1);
    expect(topBarTimer.taskOptions.value).toEqual([task]);
    expect(topBarTimer.tasksErrorMessage.value).toBe(status === 404 ? null : 'GitHub error');
  });

  it('rebuilds a delayed GitHub issue append from the newest successful local tasks without extra reads', async () => {
    const client = createClientMock();
    const project = { ...createProject(TEST_IDS.project, 'GitHub project'), source: 'github' as const };
    const formerTask = createTask(TEST_IDS.task, project.id, 'Former task');
    const remainingTask = createTask(TEST_IDS.taskAlt, project.id, 'Remaining task');
    const issues = createDeferred<Awaited<ReturnType<TimeEntriesClient['listProjectGitHubIssues']>>>();
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([formerTask]);
    client.listProjectGitHubIssues.mockReturnValue(issues.promise);
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    expect(client.listProjectGitHubIssues).toHaveBeenCalledTimes(1);
    expect(topBarTimer.isLoadingTasks.value).toBe(true);

    client.listProjectTasks.mockResolvedValue([remainingTask]);
    await queryClient.fetchQuery({
      queryKey: userProjectsKeys.projectTasks(TEST_SCOPE, project.id, 'project'),
      queryFn: () => client.listProjectTasks(project.id),
      staleTime: 0,
    });
    issues.resolve({
      items: [{
        id: 'issue-2', nodeId: 'node-2', number: 2,
        repository: { fullName: 'octo/repo', name: 'repo', owner: 'octo' },
        state: 'open', title: 'Visible issue',
        updatedAt: '2026-04-21T10:00:00.000Z',
        url: 'https://github.com/octo/repo/issues/2',
      }],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
    });
    await flushPromises();
    expect(topBarTimer.taskOptions.value.map((task) => task.title)).toEqual([
      remainingTask.title, 'Visible issue',
    ]);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    expect(client.listProjectGitHubIssues).toHaveBeenCalledTimes(1);
    expect(topBarTimer.isLoadingTasks.value).toBe(false);
    expect(queryClient.getQueryData(timerKeys.projectTaskOptions(TEST_SCOPE, project.id, 'project')))
      .toEqual({ errorMessage: null, taskOptions: topBarTimer.taskOptions.value });
  });

  it('preserves the valid GitHub issue selection while local tasks are reconciled', async () => {
    const client = createClientMock();
    const project = { ...createProject(TEST_IDS.project, 'GitHub project'), source: 'github' as const };
    const formerTask = createTask(TEST_IDS.task, project.id, 'Former task');
    const materializedTask = {
      ...createTask(TEST_IDS.taskAlt, project.id, 'Visible issue'),
      githubIssue: { githubRepo: 'octo/repo', issueNumber: 2 },
    };
    client.listVisibleProjects.mockResolvedValue([project]);
    client.listProjectTasks.mockResolvedValue([formerTask]);
    client.listProjectGitHubIssues.mockResolvedValue({
      items: [{
        id: 'issue-2', nodeId: 'node-2', number: 2,
        repository: { fullName: 'octo/repo', name: 'repo', owner: 'octo' },
        state: 'open', title: materializedTask.title,
        updatedAt: '2026-04-21T10:00:00.000Z',
        url: 'https://github.com/octo/repo/issues/2',
      }],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
    });
    const mounted = mountTopBarTimer({ client });
    wrappers.push(mounted.wrapper);
    const { queryClient, topBarTimer } = mounted;
    await flushPromises();
    await topBarTimer.openDialog();
    topBarTimer.setSelectedProjectId(project.id);
    await flushPromises();
    const issueOption = topBarTimer.taskOptions.value.find((task) => task.title === materializedTask.title)!;
    topBarTimer.setSelectedTaskId(issueOption.id);
    const key = userProjectsKeys.projectTasks(TEST_SCOPE, project.id, 'project');
    client.listProjectTasks.mockResolvedValue([]);
    await queryClient.fetchQuery({ queryKey: key, queryFn: () => client.listProjectTasks(project.id), staleTime: 0 });
    await flushPromises();
    expect(topBarTimer.taskOptions.value).toEqual([issueOption]);
    expect(topBarTimer.selectedTaskId.value).toBe(issueOption.id);

    client.listProjectTasks.mockResolvedValue([materializedTask]);
    await queryClient.fetchQuery({ queryKey: key, queryFn: () => client.listProjectTasks(project.id), staleTime: 0 });
    await flushPromises();
    expect(topBarTimer.taskOptions.value).toEqual([materializedTask]);
    expect(topBarTimer.selectedTaskId.value).toBe(materializedTask.id);
    expect(client.listProjectGitHubIssues).toHaveBeenCalledTimes(1);
  });
});
