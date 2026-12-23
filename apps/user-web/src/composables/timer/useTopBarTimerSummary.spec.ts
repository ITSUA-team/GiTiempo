import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import type {
  CurrentTimeEntryResponse,
  ProjectResponse,
  TaskResponse,
  TimeEntryListResponse,
  TimeEntryResponse,
} from "@gitiempo/shared";
import { focusManager } from "@tanstack/vue-query";
import { ApiError } from "@gitiempo/web-shared/http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computed, defineComponent, h, nextTick, ref, type Ref } from "vue";

import {
  useCurrentTimerQuery,
  useStartTimerMutation,
  useStopTimerMutation,
} from "@/composables/query";
import { useProjectsData } from "@/composables/projects/useProjectsData";
import { useTopBarTimerSummary } from "@/composables/timer/useTopBarTimerSummary";
import { userProjectsKeys, type UserServerStateScope } from "@/lib/query-keys";
import type { LocalSelectedTaskContext } from "@/lib/top-bar-timer-helpers";
import type { TimeEntriesClient } from "@/services/time-entries-client";
import { batchResultsFromTaskFixtures } from "@/test/project-task-batch-fixtures";
import {
  createTestQueryClient,
  createTestQueryPlugin,
} from "@/test/query-client";

const IDS = {
  entry: "entry-1",
  project: "project-1",
  projectB: "project-2",
  task: "task-1",
  taskB: "task-2",
  user: "user-1",
  workspaceA: "workspace-a",
  workspaceB: "workspace-b",
} as const;

const scopeA = {
  userId: IDS.user,
  workspaceId: IDS.workspaceA,
};

const scopeB = {
  userId: IDS.user,
  workspaceId: IDS.workspaceB,
};

function createDeferred<T>() {
  let resolve!: (value: T) => void;

  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });

  return { promise, resolve };
}

function createProject(overrides: Partial<ProjectResponse> = {}): ProjectResponse {
  return {
    accessScope: "project",
    capabilities: { canManageTasks: true },
    color: null,
    createdAt: "2026-04-21T09:00:00.000Z",
    defaultBillableForTasks: true,
    description: null,
    id: IDS.project,
    isActive: true,
    members: [],
    name: "Project Orion",
    referenceProvenance: null,
    source: "manual",
    timeRoundingStepMinutes: null,
    totalSeconds: 0,
    trackingMode: "managed",
    updatedAt: "2026-04-21T09:00:00.000Z",
    visibility: "public",
    workspaceId: IDS.workspaceA,
    ...overrides,
  };
}

function createTask(overrides: Partial<TaskResponse> = {}): TaskResponse {
  return {
    accessScope: "project",
    capabilities: { canManageTasks: true },
    createdAt: "2026-04-21T09:00:00.000Z",
    defaultBillableForTimeEntries: true,
    githubIssue: null,
    id: IDS.task,
    isActive: true,
    projectId: IDS.project,
    status: "open",
    title: "Improve reports filters",
    updatedAt: "2026-04-21T09:00:00.000Z",
    workspaceId: IDS.workspaceA,
    ...overrides,
  };
}

function createEntry(overrides: Partial<TimeEntryResponse> = {}): TimeEntryResponse {
  return {
    createdAt: "2026-04-21T09:00:00.000Z",
    description: null,
    durationSeconds: null,
    endedAt: null,
    githubIssue: null,
    id: IDS.entry,
    invoiceId: null,
    isBillable: true,
    project: { id: IDS.project, name: "Project Orion" },
    projectId: IDS.project,
    source: "web",
    startedAt: "2026-04-21T09:00:00.000Z",
    task: { id: IDS.task, title: "Improve reports filters" },
    taskId: IDS.task,
    updatedAt: "2026-04-21T09:00:00.000Z",
    user: {
      avatarUrl: null,
      displayName: "Alexey Tsukanov",
      email: "alexey@example.com",
      id: IDS.user,
    },
    userId: IDS.user,
    workspace: { id: IDS.workspaceA, name: "Workspace A" },
    workspaceId: IDS.workspaceA,
    ...overrides,
  };
}

function createOwnEntriesResponse(items: TimeEntryResponse[]): TimeEntryListResponse {
  return {
    items,
    meta: { limit: 1, page: 1, total: items.length, totalPages: 1 },
  };
}

function createLocalSelection(
  overrides: Partial<LocalSelectedTaskContext> = {},
): LocalSelectedTaskContext {
  return {
    githubIssue: null,
    projectId: IDS.project,
    projectName: "Project Orion",
    source: "local",
    taskId: IDS.task,
    taskTitle: "Improve reports filters",
    ...overrides,
  };
}

function createClientMock() {
  const client = {
    getCurrentTimer: vi.fn(async (): Promise<CurrentTimeEntryResponse> => ({
      timeEntry: null,
    })),
    listOwnEntries: vi.fn(async (): Promise<TimeEntryListResponse> =>
      createOwnEntriesResponse([])),
    listProjectTasks: vi.fn(async (_projectId: string): Promise<TaskResponse[]> => []),
    listVisibleProjects: vi.fn(async (): Promise<ProjectResponse[]> => []),
    startTimer: vi.fn(async () => createEntry()),
    stopTimer: vi.fn(async () =>
      createEntry({
        durationSeconds: 3600,
        endedAt: "2026-04-21T10:00:00.000Z",
      })),
  };
  return {
    ...client,
    listProjectTasksBatch: batchResultsFromTaskFixtures(client.listProjectTasks, client.listVisibleProjects),
  };
}

function mountSummary(options?: {
  client?: ReturnType<typeof createClientMock>;
  enabled?: Ref<boolean>;
  scope?: Ref<UserServerStateScope>;
  withActiveConsumers?: boolean;
  withStartMutation?: boolean;
  projectsFirst?: boolean;
}) {
  const client = options?.client ?? createClientMock();
  const enabled = options?.enabled ?? ref(true);
  const scope = options?.scope ?? ref<UserServerStateScope>(scopeA);
  const queryClient = createTestQueryClient();
  let summary!: ReturnType<typeof useTopBarTimerSummary>;
  let projectsData: ReturnType<typeof useProjectsData> | undefined;
  let startTimerMutation: ReturnType<typeof useStartTimerMutation> | undefined;
  let stopTimerMutation: ReturnType<typeof useStopTimerMutation> | undefined;

  const Harness = defineComponent({
    setup() {
      function mountProjects() {
        projectsData = useProjectsData({
          client: client as unknown as TimeEntriesClient,
          enabled: computed(() => enabled.value),
          onLoadProjectsError: () => undefined,
          onLoadTasksError: () => undefined,
          scope: computed(() => scope.value),
        });
      }
      if (options?.withActiveConsumers && options.projectsFirst) mountProjects();

      summary = useTopBarTimerSummary({
        client: client as unknown as TimeEntriesClient,
        enabled: computed(() => enabled.value),
        scope: computed(() => scope.value),
        toast: { add: vi.fn() },
      });

      if (options?.withStartMutation) {
        startTimerMutation = useStartTimerMutation({
          client: { startTimer: client.startTimer },
          scope: computed(() => scope.value),
        });
        stopTimerMutation = useStopTimerMutation({
          client: { stopTimer: client.stopTimer },
          scope: computed(() => scope.value),
        });
      }

      if (options?.withActiveConsumers) {
        useCurrentTimerQuery({
          client,
          enabled: computed(() => enabled.value),
          scope: computed(() => scope.value),
        });
        if (!projectsData) mountProjects();
      }

      return () => h("div");
    },
  });
  const wrapper = mount(Harness, {
    global: { plugins: [createTestQueryPlugin(queryClient)] },
  });

  return {
    client,
    enabled,
    queryClient,
    projectsData,
    scope,
    startTimerMutation: () => startTimerMutation,
    stopTimerMutation: () => stopTimerMutation,
    summary,
    wrapper,
  };
}

describe("useTopBarTimerSummary", () => {
  const wrappers: VueWrapper[] = [];

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()?.unmount();
    }

    vi.restoreAllMocks();
    focusManager.setFocused(undefined);
  });

  it("keeps a successful running revalidation when the earlier idle eligibility read failed", async () => {
    const client = createClientMock();
    const runningEntry = createEntry();

    client.getCurrentTimer
      .mockResolvedValueOnce({ timeEntry: null })
      .mockResolvedValueOnce({ timeEntry: runningEntry });
    client.listOwnEntries.mockRejectedValueOnce(new Error("Eligibility failed"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const mounted = mountSummary({ client });
    wrappers.push(mounted.wrapper);

    await vi.waitFor(() => {
      expect(mounted.summary.summaryErrorMessage.value).toBe("Eligibility failed");
    });

    await mounted.summary.refreshSummary();
    await flushPromises();

    expect(mounted.summary.currentTimer.value).toEqual(runningEntry);
    expect(mounted.summary.selectedContext.value?.taskId).toBe(IDS.task);
    expect(mounted.summary.summaryErrorMessage.value).toBeNull();
  });

  it("restores the running timer after a current-timer error and an identical successful retry", async () => {
    const client = createClientMock();
    const runningEntry = createEntry();

    client.getCurrentTimer
      .mockResolvedValueOnce({ timeEntry: runningEntry })
      .mockRejectedValueOnce(new Error("Current timer failed"))
      .mockResolvedValueOnce({ timeEntry: runningEntry });
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const mounted = mountSummary({ client });
    wrappers.push(mounted.wrapper);

    await vi.waitFor(() => expect(mounted.summary.currentTimer.value).toEqual(runningEntry));
    await mounted.summary.refreshSummary();
    await vi.waitFor(() => {
      expect(mounted.summary.currentTimer.value).toBeNull();
      expect(mounted.summary.summaryErrorMessage.value).toBe("Current timer failed");
    });

    await mounted.summary.refreshSummary();
    await flushPromises();

    expect(mounted.summary.currentTimer.value).toEqual(runningEntry);
    expect(mounted.summary.selectedContext.value?.taskId).toBe(IDS.task);
  });

  it("restores the idle task after an eligibility error and an identical successful retry", async () => {
    const client = createClientMock();
    const completedEntry = createEntry({
      durationSeconds: 3600,
      endedAt: "2026-04-21T10:00:00.000Z",
    });

    client.listOwnEntries
      .mockResolvedValueOnce(createOwnEntriesResponse([completedEntry]))
      .mockRejectedValueOnce(new Error("Eligibility failed"))
      .mockResolvedValueOnce(createOwnEntriesResponse([completedEntry]));
    client.listVisibleProjects.mockResolvedValue([createProject()]);
    client.listProjectTasks.mockResolvedValue([createTask()]);
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const mounted = mountSummary({ client });
    wrappers.push(mounted.wrapper);

    await vi.waitFor(() => {
      expect(mounted.summary.selectedContext.value?.taskId).toBe(IDS.task);
    });

    await mounted.summary.refreshSummary();
    await vi.waitFor(() => {
      expect(mounted.summary.selectedContext.value).toBeNull();
      expect(mounted.summary.summaryErrorMessage.value).toBe("Eligibility failed");
    });

    await mounted.summary.refreshSummary();
    await vi.waitFor(() => {
      expect(mounted.summary.selectedContext.value?.taskId).toBe(IDS.task);
      expect(mounted.summary.summaryErrorMessage.value).toBeNull();
    });
  });

  it("clears old timer context while a disabled session still has a pending timer read", async () => {
    const client = createClientMock();
    const pendingTimer = createDeferred<CurrentTimeEntryResponse>();
    const enabled = ref(true);

    client.getCurrentTimer.mockReturnValueOnce(pendingTimer.promise);
    const mounted = mountSummary({ client, enabled });
    wrappers.push(mounted.wrapper);

    await vi.waitFor(() => expect(client.getCurrentTimer).toHaveBeenCalledTimes(1));
    enabled.value = false;
    await nextTick();

    expect(mounted.summary.currentTimer.value).toBeNull();
    expect(mounted.summary.selectedContext.value).toBeNull();

    pendingTimer.resolve({ timeEntry: createEntry() });
    await flushPromises();

    expect(mounted.summary.currentTimer.value).toBeNull();
    expect(mounted.summary.selectedContext.value).toBeNull();
  });

  it("does not restore an old A timer after an A-to-B-to-A scope change", async () => {
    const client = createClientMock();
    const originalA = createDeferred<CurrentTimeEntryResponse>();
    const scope = ref<UserServerStateScope>(scopeA);

    client.getCurrentTimer
      .mockReturnValueOnce(originalA.promise)
      .mockReturnValueOnce(new Promise<CurrentTimeEntryResponse>(() => undefined));
    const mounted = mountSummary({ client, scope });
    wrappers.push(mounted.wrapper);

    await vi.waitFor(() => expect(client.getCurrentTimer).toHaveBeenCalledTimes(1));
    scope.value = scopeB;
    await vi.waitFor(() => expect(client.getCurrentTimer).toHaveBeenCalledTimes(2));
    await nextTick();
    expect(mounted.summary.currentTimer.value).toBeNull();
    expect(mounted.summary.selectedContext.value).toBeNull();

    scope.value = scopeA;
    await nextTick();
    expect(mounted.summary.currentTimer.value).toBeNull();
    expect(mounted.summary.selectedContext.value).toBeNull();

    originalA.resolve({ timeEntry: createEntry() });
    await flushPromises();

    expect(mounted.summary.currentTimer.value).toBeNull();
    expect(mounted.summary.selectedContext.value).toBeNull();
  });

  it("refetches the canonical current timer when the window regains focus", async () => {
    const client = createClientMock();
    const runningEntry = createEntry();

    client.getCurrentTimer.mockResolvedValue({ timeEntry: runningEntry });
    const mounted = mountSummary({ client });
    wrappers.push(mounted.wrapper);

    await vi.waitFor(() => expect(client.getCurrentTimer).toHaveBeenCalledTimes(1));
    focusManager.setFocused(false);
    focusManager.setFocused(true);

    await vi.waitFor(() => expect(client.getCurrentTimer).toHaveBeenCalledTimes(2));
    expect(mounted.summary.currentTimer.value).toEqual(runningEntry);
  });

  it("keeps a valid manual selection without a last entry and clears it on project access loss", async () => {
    const client = createClientMock();
    const selection = createLocalSelection();
    client.listVisibleProjects.mockResolvedValue([createProject()]);
    client.listProjectTasks.mockResolvedValue([createTask()]);
    const mounted = mountSummary({ client });
    wrappers.push(mounted.wrapper);
    await vi.waitFor(() => expect(mounted.summary.isLoadingSummary.value).toBe(false));
    mounted.summary.setIdleSelection(selection, "Manual draft");

    vi.clearAllMocks();
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => {
      expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
      expect(mounted.summary.isLoadingSummary.value).toBe(false);
    });
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
    expect(mounted.summary.selectedContext.value).toEqual(selection);
    expect(mounted.summary.selectedDescription.value).toBe("Manual draft");

    vi.clearAllMocks();
    client.listVisibleProjects.mockResolvedValue([]);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(mounted.summary.selectedContext.value).toBeNull());
    expect(mounted.summary.selectedDescription.value).toBeNull();
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
    expect(client.listProjectTasks).not.toHaveBeenCalled();
  });

  it.each(["missing", "closed", "inactive"] as const)(
    "revalidates a %s explicit task without duplicating the last-entry project reads",
    async (loss) => {
      const client = createClientMock();
      const lastTask = createTask();
      const manualTask = createTask({ id: IDS.taskB });
      const completedEntry = createEntry({
        durationSeconds: 3600,
        endedAt: "2026-04-21T10:00:00.000Z",
      });
      client.listOwnEntries.mockResolvedValue(createOwnEntriesResponse([completedEntry]));
      client.listVisibleProjects.mockResolvedValue([createProject()]);
      client.listProjectTasks.mockResolvedValue([lastTask, manualTask]);
      const mounted = mountSummary({ client, withActiveConsumers: true });
      wrappers.push(mounted.wrapper);
      await vi.waitFor(() => expect(mounted.summary.selectedContext.value?.taskId).toBe(IDS.task));
      mounted.summary.setIdleSelection(createLocalSelection({ taskId: IDS.taskB }), "Manual draft");
      client.listProjectTasks.mockResolvedValue([
        lastTask,
        ...(loss === "missing" ? [] : [{
          ...manualTask,
          ...(loss === "closed" ? { status: "closed" as const } : { isActive: false }),
        }]),
      ]);
      vi.clearAllMocks();
      focusManager.setFocused(false);
      focusManager.setFocused(true);

      await vi.waitFor(() => expect(mounted.summary.selectedContext.value?.taskId).toBe(IDS.task));
      expect(mounted.summary.selectedDescription.value).toBeNull();
      expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
      expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    },
  );

  it("clears a local selection when its visible project's tasks become forbidden", async () => {
    const client = createClientMock();
    client.listVisibleProjects.mockResolvedValue([createProject()]);
    client.listProjectTasks.mockRejectedValue(new ApiError("Task access revoked", { status: 403 }));
    const mounted = mountSummary({ client });
    wrappers.push(mounted.wrapper);
    await vi.waitFor(() => expect(mounted.summary.isLoadingSummary.value).toBe(false));
    mounted.summary.setIdleSelection(createLocalSelection(), "Manual draft");

    await mounted.summary.refreshSummary();

    expect(mounted.summary.selectedContext.value).toBeNull();
    expect(mounted.summary.selectedDescription.value).toBeNull();
    expect(mounted.summary.summaryErrorMessage.value).toBeNull();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
  });

  it("rejects an unmaterialized project issue on own-time access without checking its synthetic task ID", async () => {
    const client = createClientMock();
    client.listVisibleProjects.mockResolvedValue([createProject()]);
    const mounted = mountSummary({ client });
    wrappers.push(mounted.wrapper);
    await vi.waitFor(() => expect(mounted.summary.isLoadingSummary.value).toBe(false));
    const selection = {
      ...createLocalSelection(),
      githubIssue: { githubRepo: "octo/repo", issueNumber: 123 },
      issueTitle: "Issue title",
      source: "github-issue" as const,
      taskId: "github-issue-draft",
    };
    mounted.summary.setIdleSelection(selection, "Provider draft");
    await mounted.summary.refreshSummary();
    expect(mounted.summary.selectedContext.value).toEqual(selection);
    expect(client.listProjectTasks).not.toHaveBeenCalled();

    client.listVisibleProjects.mockResolvedValue([createProject({ accessScope: "own-time" })]);
    await mounted.summary.refreshSummary();
    expect(mounted.summary.selectedContext.value).toBeNull();
    expect(client.listProjectTasks).not.toHaveBeenCalled();
  });

  it("does not clear a replaced manual selection when an older eligibility check completes", async () => {
    const client = createClientMock();
    const pendingProjects = createDeferred<ProjectResponse[]>();
    client.listVisibleProjects.mockReturnValueOnce(pendingProjects.promise);
    const mounted = mountSummary({ client });
    wrappers.push(mounted.wrapper);
    await vi.waitFor(() => expect(mounted.summary.isLoadingSummary.value).toBe(false));
    mounted.summary.setIdleSelection(createLocalSelection(), "Old draft");
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(1));

    const replacement = createLocalSelection({ projectId: IDS.projectB, taskId: IDS.taskB });
    mounted.summary.setIdleSelection(replacement, "New draft");
    pendingProjects.resolve([]);
    await vi.waitFor(() => expect(mounted.summary.isLoadingSummary.value).toBe(false));
    expect(mounted.summary.selectedContext.value).toEqual(replacement);
    expect(mounted.summary.selectedDescription.value).toBe("New draft");
  });

  it("does not treat an unsynced GitHub board selection as a missing local project", async () => {
    const client = createClientMock();
    const mounted = mountSummary({ client });
    wrappers.push(mounted.wrapper);
    await vi.waitFor(() => expect(mounted.summary.isLoadingSummary.value).toBe(false));
    const selection = {
      githubIssue: { githubRepo: "octo/repo", issueNumber: 123 },
      githubProjectId: "board-1",
      issueTitle: "Issue title",
      projectName: "GitHub board",
      source: "github-project-issue" as const,
      taskId: "github-board-task",
      taskTitle: "Issue title",
    };
    mounted.summary.setIdleSelection(selection, "Provider draft");
    await mounted.summary.refreshSummary();
    expect(mounted.summary.selectedContext.value).toEqual(selection);
    expect(mounted.summary.selectedDescription.value).toBe("Provider draft");
    expect(client.listVisibleProjects).not.toHaveBeenCalled();
    expect(client.listProjectTasks).not.toHaveBeenCalled();
  });

  it.each([true, false])("shares authoritative focus reads for overlapping timer and visibility consumers inside the freshness window (projects first=%s)", async (projectsFirst) => {
    const client = createClientMock();
    const runningEntry = createEntry();
    const completedEntry = createEntry({
      durationSeconds: 3600,
      endedAt: "2026-04-21T10:00:00.000Z",
    });
    const projectA = createProject();
    const projectB = createProject({ id: IDS.projectB, name: "Project Vega" });
    const taskB = createTask({ id: IDS.taskB, projectId: IDS.projectB });
    client.getCurrentTimer.mockResolvedValue({ timeEntry: runningEntry });
    client.listOwnEntries.mockResolvedValue(createOwnEntriesResponse([completedEntry]));
    client.listVisibleProjects.mockResolvedValue([projectA, projectB]);
    client.listProjectTasks.mockImplementation(async (projectId: string) =>
      projectId === IDS.project ? [createTask()] : [taskB],
    );
    const mounted = mountSummary({ client, withActiveConsumers: true, projectsFirst });
    wrappers.push(mounted.wrapper);
    await vi.waitFor(() => {
      expect(mounted.summary.currentTimer.value).toEqual(runningEntry);
      expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    });
    vi.clearAllMocks();

    // Another client stops the timer and loses access to its project.
    client.getCurrentTimer.mockResolvedValue({ timeEntry: null });
    client.listVisibleProjects.mockResolvedValue([projectB]);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => {
      expect(mounted.summary.currentTimer.value).toBeNull();
      expect(mounted.summary.isLoadingSummary.value).toBe(false);
    });
    expect(mounted.summary.selectedContext.value).toBeNull();
    expect(client.getCurrentTimer).toHaveBeenCalledTimes(1);
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
    expect(client.listOwnEntries).toHaveBeenCalledTimes(1);
    expect(client.listProjectTasks).not.toHaveBeenCalled();

    // A second externally started timer is visible without waiting 30s.
    vi.clearAllMocks();
    client.getCurrentTimer.mockResolvedValue({ timeEntry: runningEntry });
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(mounted.summary.currentTimer.value).toEqual(runningEntry));
    expect(client.getCurrentTimer).toHaveBeenCalledTimes(1);
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
    expect(client.listProjectTasks).not.toHaveBeenCalled();
  });

  it.each([403, 404, 503])("discards only task data denied by an authoritative timer read (%i)", async (status) => {
    const client = createClientMock();
    const completedEntry = createEntry({
      durationSeconds: 3600,
      endedAt: "2026-04-21T10:00:00.000Z",
    });
    const projectA = createProject();
    const projectB = createProject({ id: IDS.projectB, name: "Project Vega" });
    const taskA = createTask();
    const taskB = createTask({ id: IDS.taskB, projectId: IDS.projectB });
    client.listOwnEntries.mockResolvedValue(createOwnEntriesResponse([completedEntry]));
    client.listVisibleProjects.mockResolvedValue([projectA, projectB]);
    client.listProjectTasks.mockImplementation(async (projectId) =>
      projectId === IDS.project ? [taskA] : [taskB],
    );
    const mounted = mountSummary({ client, withActiveConsumers: true });
    wrappers.push(mounted.wrapper);
    const projects = mounted.projectsData!;
    const taskKey = userProjectsKeys.projectTasks(scopeA, IDS.project, "project");
    const denial = new ApiError("Task refresh rejected", { status });
    await vi.waitFor(() => {
      expect(mounted.summary.selectedContext.value?.taskId).toBe(IDS.task);
      expect(projects.tasksByProjectId.value[IDS.project]).toEqual([taskA]);
      expect(projects.tasksByProjectId.value[IDS.projectB]).toEqual([taskB]);
    });
    vi.clearAllMocks();

    client.listProjectTasks.mockRejectedValueOnce(denial);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => {
      expect(projects.taskLoadErrors.value[IDS.project]).toBe("Task refresh rejected");
      expect(mounted.summary.selectedContext.value).toBeNull();
      expect(mounted.summary.isLoadingSummary.value).toBe(false);
    });
    expect(projects.tasksByProjectId.value[IDS.project]).toEqual(status === 503 ? [taskA] : undefined);
    expect(mounted.queryClient.getQueryData(taskKey)).toEqual(status === 503 ? [taskA] : undefined);
    expect(mounted.queryClient.getQueryState(taskKey)?.error).toEqual(denial);
    expect(projects.tasksByProjectId.value[IDS.projectB]).toEqual([taskB]);
    expect(client.listProjectTasks).toHaveBeenCalledExactlyOnceWith(IDS.project);
  });

  it.each([true, false])("does not adopt visibility already pending before ordinary focus (projects first=%s)", async (projectsFirst) => {
    const client = createClientMock();
    const runningEntry = createEntry();
    const completedEntry = createEntry({
      durationSeconds: 3600,
      endedAt: "2026-04-21T10:00:00.000Z",
    });
    const projectA = createProject();
    const oldVisibility = createDeferred<ProjectResponse[]>();
    const currentTimer = createDeferred<CurrentTimeEntryResponse>();
    client.getCurrentTimer.mockResolvedValue({ timeEntry: runningEntry });
    client.listOwnEntries.mockResolvedValue(createOwnEntriesResponse([completedEntry]));
    client.listVisibleProjects.mockResolvedValue([projectA]);
    client.listProjectTasks.mockResolvedValue([createTask()]);
    const mounted = mountSummary({ client, withActiveConsumers: true, projectsFirst });
    wrappers.push(mounted.wrapper);
    await vi.waitFor(() => {
      expect(mounted.summary.currentTimer.value).toEqual(runningEntry);
      expect(mounted.projectsData?.tasksByProjectId.value[IDS.project]).toEqual([createTask()]);
    });
    vi.clearAllMocks();

    client.listVisibleProjects
      .mockReturnValueOnce(oldVisibility.promise)
      .mockResolvedValueOnce([]);
    const oldRead = mounted.queryClient.fetchQuery({
      queryKey: userProjectsKeys.visibleProjects(scopeA),
      queryFn: () => client.listVisibleProjects(),
      staleTime: 0,
    });
    await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(1));

    client.getCurrentTimer.mockReturnValueOnce(currentTimer.promise);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => {
      expect(client.getCurrentTimer).toHaveBeenCalledTimes(1);
      expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
      expect(mounted.projectsData?.visibleProjects.value).toEqual([]);
    });
    oldVisibility.resolve([projectA]);
    await oldRead;
    currentTimer.resolve({ timeEntry: null });
    await vi.waitFor(() => {
      expect(mounted.summary.currentTimer.value).toBeNull();
      expect(mounted.summary.isLoadingSummary.value).toBe(false);
      expect(mounted.summary.selectedContext.value).toBeNull();
    });
    expect(mounted.queryClient.getQueryData(userProjectsKeys.visibleProjects(scopeA))).toEqual([]);
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
    expect(client.listOwnEntries).toHaveBeenCalledTimes(1);
    expect(client.listProjectTasks).not.toHaveBeenCalled();
  });

  it.each([true, false])("shares an already failed visibility request during ordinary focus (projects first=%s)", async (projectsFirst) => {
    const client = createClientMock();
    const runningEntry = createEntry();
    const completedEntry = createEntry({
      durationSeconds: 3600,
      endedAt: "2026-04-21T10:00:00.000Z",
    });
    const projectA = createProject();
    const currentTimer = createDeferred<CurrentTimeEntryResponse>();
    client.getCurrentTimer.mockResolvedValue({ timeEntry: runningEntry });
    client.listOwnEntries.mockResolvedValue(createOwnEntriesResponse([completedEntry]));
    client.listVisibleProjects.mockResolvedValue([projectA]);
    client.listProjectTasks.mockResolvedValue([createTask()]);
    const mounted = mountSummary({ client, withActiveConsumers: true, projectsFirst });
    wrappers.push(mounted.wrapper);
    await vi.waitFor(() => {
      expect(mounted.summary.currentTimer.value).toEqual(runningEntry);
      expect(mounted.projectsData?.tasksByProjectId.value[IDS.project]).toEqual([createTask()]);
    });
    vi.clearAllMocks();

    client.listVisibleProjects.mockRejectedValueOnce(new ApiError("Visibility unavailable", { status: 503 }));
    client.getCurrentTimer.mockReturnValueOnce(currentTimer.promise);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => {
      expect(client.getCurrentTimer).toHaveBeenCalledTimes(1);
      expect(mounted.projectsData?.requestErrorMessage.value).toBe("Visibility unavailable");
    });
    currentTimer.resolve({ timeEntry: null });
    await vi.waitFor(() => {
      expect(mounted.summary.summaryErrorMessage.value).toBe("Visibility unavailable");
      expect(mounted.summary.isLoadingSummary.value).toBe(false);
    });
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
    expect(client.listProjectTasks).not.toHaveBeenCalled();
    expect(mounted.projectsData?.tasksByProjectId.value[IDS.project]).toEqual([createTask()]);

    // A later focus is a new authoritative wave and can recover normally.
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    client.getCurrentTimer.mockResolvedValue({ timeEntry: null });
    await vi.waitFor(() => {
      expect(mounted.summary.summaryErrorMessage.value).toBeNull();
      expect(mounted.summary.selectedContext.value?.taskId).toBe(IDS.task);
    });
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
  });

  it("supersedes an in-flight focus snapshot when the server reports a stop conflict", async () => {
    const client = createClientMock();
    const oldTimer = createEntry();
    const newTimer = createEntry({ id: "replacement-timer" });
    const pendingFocus = createDeferred<CurrentTimeEntryResponse>();
    client.getCurrentTimer
      .mockResolvedValueOnce({ timeEntry: oldTimer })
      .mockReturnValueOnce(pendingFocus.promise)
      .mockResolvedValueOnce({ timeEntry: newTimer });
    const mounted = mountSummary({ client });
    wrappers.push(mounted.wrapper);
    await vi.waitFor(() => expect(mounted.summary.currentTimer.value).toEqual(oldTimer));

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(client.getCurrentTimer).toHaveBeenCalledTimes(2));

    await mounted.summary.refreshSummaryAfterConflict(new ApiError("Running timer changed", { status: 409 }));
    expect(client.getCurrentTimer).toHaveBeenCalledTimes(3);
    expect(mounted.summary.currentTimer.value).toEqual(newTimer);

    pendingFocus.resolve({ timeEntry: oldTimer });
    await flushPromises();
    expect(mounted.summary.currentTimer.value).toEqual(newTimer);
  });

  it("does not adopt a visibility read started before a timer conflict", async () => {
    const client = createClientMock();
    const oldTimer = createEntry();
    const completedEntry = createEntry({
      endedAt: "2026-04-21T10:00:00.000Z",
      durationSeconds: 3600,
    });
    const pendingFocus = createDeferred<CurrentTimeEntryResponse>();
    const pendingVisibility = createDeferred<ProjectResponse[]>();
    client.getCurrentTimer
      .mockResolvedValueOnce({ timeEntry: oldTimer })
      .mockReturnValueOnce(pendingFocus.promise)
      .mockResolvedValueOnce({ timeEntry: null });
    client.listVisibleProjects
      .mockResolvedValueOnce([createProject()])
      .mockReturnValueOnce(pendingVisibility.promise)
      .mockResolvedValueOnce([]);
    client.listOwnEntries.mockResolvedValue(createOwnEntriesResponse([completedEntry]));
    client.listProjectTasks.mockResolvedValue([createTask()]);

    const mounted = mountSummary({ client, withActiveConsumers: true });
    wrappers.push(mounted.wrapper);
    await vi.waitFor(() => {
      expect(mounted.summary.currentTimer.value).toEqual(oldTimer);
      expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    });

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => {
      expect(client.getCurrentTimer).toHaveBeenCalledTimes(2);
      expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
    });

    const conflict = mounted.summary.refreshSummaryAfterConflict(
      new ApiError("Running timer changed", { status: 409 }),
    );
    await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(3));
    await conflict;
    expect(mounted.summary.currentTimer.value).toBeNull();
    expect(mounted.summary.selectedContext.value).toBeNull();
    pendingFocus.resolve({ timeEntry: oldTimer });
    pendingVisibility.resolve([createProject()]);
    await flushPromises();
    expect(mounted.summary.selectedContext.value).toBeNull();
    expect(mounted.queryClient.getQueryData(userProjectsKeys.visibleProjects(scopeA))).toEqual([]);
  });

  it("does not restart the cached idle eligibility chain after a running-to-idle refresh", async () => {
    const client = createClientMock();
    const idleEntries = createDeferred<TimeEntryListResponse>();
    const completedEntry = createEntry({
      durationSeconds: 3600,
      endedAt: "2026-04-21T10:00:00.000Z",
    });

    client.getCurrentTimer
      .mockResolvedValueOnce({ timeEntry: null })
      .mockResolvedValueOnce({ timeEntry: createEntry() })
      .mockResolvedValueOnce({ timeEntry: null });
    client.listOwnEntries
      .mockResolvedValueOnce(createOwnEntriesResponse([completedEntry]))
      .mockReturnValueOnce(idleEntries.promise);
    client.listVisibleProjects.mockResolvedValue([createProject()]);
    client.listProjectTasks.mockResolvedValue([createTask()]);

    const mounted = mountSummary({ client });
    wrappers.push(mounted.wrapper);

    await vi.waitFor(() => expect(mounted.summary.selectedContext.value?.taskId).toBe(IDS.task));
    await mounted.summary.refreshSummary();
    await vi.waitFor(() => expect(mounted.summary.currentTimer.value).not.toBeNull());

    const refresh = mounted.summary.refreshSummary();
    await vi.waitFor(() => expect(client.listOwnEntries).toHaveBeenCalledTimes(2));
    idleEntries.resolve(createOwnEntriesResponse([completedEntry]));
    await refresh;
    await flushPromises();

    expect(client.listOwnEntries).toHaveBeenCalledTimes(2);
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
  });

  it("shares active current and project consumers across timer start and stop refreshes", async () => {
    const client = createClientMock();
    const projectA = createProject();
    const projectB = createProject({ id: IDS.projectB, name: "Project Vega" });
    const taskA = createTask();
    const taskB = createTask({
      id: IDS.taskB,
      projectId: IDS.projectB,
      title: "Unrelated task",
    });
    const completedEntry = createEntry({
      durationSeconds: 3600,
      endedAt: "2026-04-21T10:00:00.000Z",
    });
    const recentAfterStop = createDeferred<TimeEntryListResponse>();

    client.getCurrentTimer
      .mockResolvedValueOnce({ timeEntry: null })
      .mockResolvedValueOnce({ timeEntry: createEntry() })
      .mockResolvedValueOnce({ timeEntry: null });
    client.listOwnEntries
      .mockResolvedValueOnce(createOwnEntriesResponse([completedEntry]))
      .mockReturnValueOnce(recentAfterStop.promise);
    client.listVisibleProjects.mockResolvedValue([projectA, projectB]);
    client.listProjectTasks.mockImplementation(async (projectId: string) =>
      projectId === IDS.project ? [taskA] : [taskB],
    );

    const mounted = mountSummary({
      client,
      withActiveConsumers: true,
      withStartMutation: true,
    });
    wrappers.push(mounted.wrapper);

    await vi.waitFor(() => {
      expect(mounted.summary.selectedContext.value?.taskId).toBe(IDS.task);
      expect(client.listProjectTasks.mock.calls.map(([projectId]) => projectId)).toContain(IDS.projectB);
    });
    vi.clearAllMocks();

    const startTimerMutation = mounted.startTimerMutation();
    expect(startTimerMutation).toBeDefined();
    await startTimerMutation!.mutateAsync({ taskId: IDS.task });
    await vi.waitFor(() => expect(client.getCurrentTimer).toHaveBeenCalledTimes(1));

    expect(client.listOwnEntries).not.toHaveBeenCalled();
    expect(mounted.summary.currentTimer.value?.id).toBe(IDS.entry);

    vi.clearAllMocks();
    const stopTimerMutation = mounted.stopTimerMutation();
    expect(stopTimerMutation).toBeDefined();
    const stop = stopTimerMutation!.mutateAsync({ expectedTimerId: IDS.entry });

    await vi.waitFor(() => {
      expect(client.getCurrentTimer).toHaveBeenCalledTimes(1);
      expect(client.listOwnEntries).toHaveBeenCalledTimes(1);
      expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
      expect(client.listProjectTasks).toHaveBeenCalledWith(IDS.project);
    });
    expect(client.listProjectTasks).not.toHaveBeenCalledWith(IDS.projectB);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);

    recentAfterStop.resolve(createOwnEntriesResponse([completedEntry]));
    await stop;
    await flushPromises();

    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    expect(mounted.summary.selectedContext.value?.taskId).toBe(IDS.task);
  });

  it("revalidates visibility after an external stop instead of reusing start-era access cache", async () => {
    const client = createClientMock();
    const runningEntry = createEntry();
    const completedEntry = createEntry({
      durationSeconds: 3600,
      endedAt: "2026-04-21T10:00:00.000Z",
    });

    client.getCurrentTimer
      .mockResolvedValueOnce({ timeEntry: null })
      .mockResolvedValueOnce({ timeEntry: runningEntry })
      .mockResolvedValueOnce({ timeEntry: null });
    client.listOwnEntries
      .mockResolvedValueOnce(createOwnEntriesResponse([]))
      .mockResolvedValueOnce(createOwnEntriesResponse([completedEntry]));
    client.listVisibleProjects
      .mockResolvedValueOnce([createProject()])
      .mockResolvedValueOnce([]);
    client.listProjectTasks
      .mockResolvedValueOnce([createTask()])
      .mockResolvedValueOnce([]);

    const mounted = mountSummary({ client, withStartMutation: true });
    wrappers.push(mounted.wrapper);

    await vi.waitFor(() => expect(client.listOwnEntries).toHaveBeenCalledTimes(1));
    const startTimerMutation = mounted.startTimerMutation();
    expect(startTimerMutation).toBeDefined();
    await startTimerMutation!.mutateAsync({ taskId: IDS.task });
    await vi.waitFor(() => expect(mounted.summary.currentTimer.value).toEqual(runningEntry));

    await mounted.queryClient.fetchQuery({
      queryKey: userProjectsKeys.visibleProjects(scopeA),
      queryFn: () => client.listVisibleProjects(),
    });
    await mounted.queryClient.fetchQuery({
      queryKey: userProjectsKeys.projectTasks(scopeA, IDS.project, "project"),
      queryFn: () => client.listProjectTasks(IDS.project),
    });
    await mounted.summary.refreshSummary();
    await flushPromises();

    expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    expect(mounted.summary.currentTimer.value).toBeNull();
    expect(mounted.summary.selectedContext.value).toBeNull();
  });
});
