import { flushPromises, mount } from "@vue/test-utils";
import type { BatchProjectTasksResponse, ProjectResponse, TaskResponse, TimeEntryResponse } from "@gitiempo/shared";
import { ApiError, createAuthenticatedApiClient } from "@gitiempo/web-shared/http";
import { focusManager } from "@tanstack/vue-query";
import { computed, defineComponent, h, ref, type Ref } from "vue";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";

import { useProjectsData } from "./useProjectsData";
import { useCreateTaskMutation, useDeleteTaskMutation, useUpdateTaskMutation } from "@/composables/query";
import { readScopedProjectTasks } from "@/lib/project-task-batch";
import { maySuggestHistoricalTask, type TaskLookupAccess } from "@/lib/task-lookup-access";
import { loadIdleTimerContexts } from "@/lib/top-bar-timer-last-context";
import { useTimeEntryTaskOptions } from "@/composables/time-entries/useTimeEntryTaskOptions";
import { userProjectsKeys, type UserServerStateScope } from "@/lib/query-keys";
import { createTimeEntriesClient, type TimeEntriesClient } from "@/services/time-entries-client";
import { batchResultsFromTaskFixtures } from "@/test/project-task-batch-fixtures";
import { createTestQueryClient, createTestQueryPlugin } from "@/test/query-client";

const scope: UserServerStateScope = {
  userId: "user-1",
  workspaceId: "workspace-1",
};

function createProject(accessScope: ProjectResponse["accessScope"]): ProjectResponse {
  return {
    accessScope,
    capabilities: { canManageTasks: accessScope === "project" },
    color: null,
    createdAt: "2026-04-20T12:00:00.000Z",
    defaultBillableForTasks: true,
    description: null,
    id: "project-1",
    isActive: true,
    members: [],
    name: "External project",
    referenceProvenance: "user-supplied",
    timeRoundingStepMinutes: null,
    source: "github",
    trackingMode: "external-reference",
    totalSeconds: 0,
    updatedAt: "2026-04-20T12:00:00.000Z",
    visibility: "private",
    workspaceId: "workspace-1",
  };
}

function createTask(
  title: string,
  accessScope: TaskResponse["accessScope"],
): TaskResponse {
  return {
    accessScope,
    capabilities: { canManageTasks: accessScope === "project" },
    createdAt: "2026-04-20T12:00:00.000Z",
    defaultBillableForTimeEntries: true,
    githubIssue: null,
    id: title,
    isActive: true,
    projectId: "project-1",
    status: "open",
    title,
    updatedAt: "2026-04-20T12:00:00.000Z",
    workspaceId: "workspace-1",
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function group(project: ProjectResponse, tasks: TaskResponse[]): BatchProjectTasksResponse["results"][number] {
  return { projectId: project.id, accessScope: project.accessScope, tasks };
}

function mountProjectsData(input: {
  client: TimeEntriesClient;
  onLoadTasksError?: (message: string) => void;
  queryClient: ReturnType<typeof createTestQueryClient>;
  currentScope?: Ref<UserServerStateScope>;
  withPicker?: boolean;
  withMutations?: boolean;
}) {
  if (!input.client.listProjectTasksBatch) {
    input.client.listProjectTasksBatch = batchResultsFromTaskFixtures(
      input.client.listProjectTasks,
      input.client.listVisibleProjects as Mock<TimeEntriesClient["listVisibleProjects"]>,
      () => input.queryClient.getQueryData(userProjectsKeys.visibleProjects(input.currentScope?.value ?? scope)),
    );
  }
  let data!: ReturnType<typeof useProjectsData>;
  let picker: ReturnType<typeof useTimeEntryTaskOptions> | undefined;
  let mutations: { create: ReturnType<typeof useCreateTaskMutation>; update: ReturnType<typeof useUpdateTaskMutation>; delete: ReturnType<typeof useDeleteTaskMutation> } | undefined;
  const Host = defineComponent({
    setup() {
      data = useProjectsData({
        client: input.client,
        enabled: computed(() => true),
        onLoadProjectsError: () => undefined,
        onLoadTasksError: input.onLoadTasksError ?? (() => undefined),
        scope: computed(() => input.currentScope?.value ?? scope),
      });

      if (input.withMutations) {
        const options = { client: input.client, scope: computed(() => input.currentScope?.value ?? scope) };
        mutations = { create: useCreateTaskMutation(options), update: useUpdateTaskMutation(options), delete: useDeleteTaskMutation(options) };
      }
      if (input.withPicker) {
        picker = useTimeEntryTaskOptions({
          client: input.client,
          getProjectById: (id) => data.visibleProjects.value.find((project) => project.id === id) ?? null,
          scope: computed(() => input.currentScope?.value ?? scope),
        });
      }
      return () =>
        h("div", [
          ...data.visibleProjects.value.map((project) => project.name),
          ...Object.values(data.tasksByProjectId.value)
            .flat()
            .map((task) => task.title),
        ]);
    },
  });
  const wrapper = mount(Host, {
    global: {
      plugins: [createTestQueryPlugin(input.queryClient)],
    },
  });

  return { data, mutations, picker, wrapper };
}

describe("useProjectsData", () => {
  afterEach(() => {
    focusManager.setFocused(undefined);
  });

  it("loads eleven active groups in one batch and never invokes the individual endpoint", async () => {
    const queryClient = createTestQueryClient();
    const projects = Array.from({ length: 11 }, (_, index) => ({
      ...createProject("project"),
      id: `project-${index + 1}`,
      name: `Project ${index + 1}`,
    }));
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>(async (ids) => ({
      results: [...ids].reverse().map((projectId) => ({
        projectId,
        accessScope: "project",
        tasks: projectId === projects[10]!.id ? [] : [
          { ...createTask("Zulu", "project"), projectId },
          { ...createTask("Alpha", "project"), projectId },
        ],
      })),
    }));
    const listProjectTasks = vi.fn<TimeEntriesClient["listProjectTasks"]>();
    const client = {
      listVisibleProjects: vi.fn(async () => [
        ...projects, { ...createProject("project"), id: "inactive", isActive: false },
      ]),
      listProjectTasksBatch,
      listProjectTasks,
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });

    await vi.waitFor(() => {
      for (const project of projects.slice(0, 10)) {
        expect(data.tasksByProjectId.value[project.id]?.map((task) => task.title)).toEqual(["Alpha", "Zulu"]);
      }
      expect(queryClient.getQueryData(userProjectsKeys.projectTasks(scope, projects[10]!.id, "project"))).toEqual([]);
    });
    expect(data.visibleProjects.value.map((project) => project.id)).toEqual(projects.map((project) => project.id));
    expect(listProjectTasksBatch).toHaveBeenCalledExactlyOnceWith(projects.map((project) => project.id), scope.workspaceId);
    expect(listProjectTasks).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it.each([[], [{ ...createProject("project"), isActive: false }]])(
    "does not send a task request when no project is active (%j)",
    async (...projects) => {
      const queryClient = createTestQueryClient();
      const listProjectTasksBatch = vi.fn();
      const client = {
        listVisibleProjects: vi.fn(async () => projects),
        listProjectTasksBatch,
        listProjectTasks: vi.fn(),
      } as unknown as TimeEntriesClient;
      const { data, wrapper } = mountProjectsData({ client, queryClient });
      await vi.waitFor(() => expect(data.hasLoadedContent.value).toBe(true));
      expect(listProjectTasksBatch).not.toHaveBeenCalled();
      expect(client.listProjectTasks).not.toHaveBeenCalled();
      wrapper.unmount();
    },
  );

  const invalidResponseKinds = [
    "missing project",
    "duplicate project",
    "unrequested project",
    "hybrid final group",
    "extra envelope field",
    "extra group field",
    "duplicate task",
    "task ID repeated across groups",
    "inactive task",
    "wrong workspace",
    "wrong project",
    "wrong scope",
  ] as const;

  it.each(invalidResponseKinds)("rejects an invalid batch (%s) before publishing any collection or lookup grant", async (kind) => {
    const queryClient = createTestQueryClient();
    const workspaceId = "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9000";
    const projectA = { ...createProject("project"), id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001", workspaceId };
    const projectB = { ...createProject("project"), id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002", workspaceId };
    const otherId = "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9005";
    const task = {
      ...createTask("Visible task A", "project"),
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9003",
      workspaceId,
      projectId: projectA.id,
    };
    const otherTask = {
      ...task,
      title: "Visible task B",
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9004",
      projectId: projectB.id,
    };
    const firstGroup = { projectId: projectA.id, accessScope: "project", tasks: [task] };
    const secondGroup = { projectId: projectB.id, accessScope: "project", tasks: [otherTask] };
    const malformedBodies: Record<(typeof invalidResponseKinds)[number], unknown> = {
      "missing project": { results: [firstGroup] },
      "duplicate project": { results: [firstGroup, secondGroup, { ...firstGroup, tasks: [] }] },
      "unrequested project": { results: [firstGroup, secondGroup, { projectId: otherId, unavailable: true }] },
      "hybrid final group": { results: [firstGroup, { ...secondGroup, unavailable: true }] },
      "extra envelope field": { results: [firstGroup, secondGroup], extra: true },
      "extra group field": { results: [firstGroup, { ...secondGroup, extra: true }] },
      "duplicate task": { results: [firstGroup, { ...secondGroup, tasks: [otherTask, otherTask] }] },
      "task ID repeated across groups": { results: [firstGroup, { ...secondGroup, tasks: [{ ...otherTask, id: task.id }] }] },
      "inactive task": { results: [firstGroup, { ...secondGroup, tasks: [{ ...otherTask, isActive: false }] }] },
      "wrong workspace": { results: [firstGroup, { ...secondGroup, tasks: [{ ...otherTask, workspaceId: otherId }] }] },
      "wrong project": { results: [firstGroup, { ...secondGroup, tasks: [{ ...otherTask, projectId: projectA.id }] }] },
      "wrong scope": { results: [firstGroup, { ...secondGroup, accessScope: "own-time" }] },
    };
    const fetchFn = vi.fn<typeof fetch>(async (path) => {
      const payload = path === "/projects" ? [projectA, projectB] : malformedBodies[kind];
      return new Response(JSON.stringify(payload), { headers: { "Content-Type": "application/json" } });
    });
    const client = createTimeEntriesClient({
      apiClient: createAuthenticatedApiClient({
        fetchFn,
        getToken: () => "access-token",
        onRefreshFailed: vi.fn(),
        refreshAccessToken: async () => "access-token",
      }),
    });
    const actualScope = ref({ ...scope, workspaceId });
    const collectionKeys = [projectA.id, projectB.id, otherId].flatMap((id) =>
      (["project", "own-time"] as const).map((accessScope) =>
        userProjectsKeys.projectTasks(actualScope.value, id, accessScope),
      ),
    );
    const accessKey = userProjectsKeys.taskLookupAccess(actualScope.value);
    const watched = new Set([...collectionKeys, accessKey].map((key) => JSON.stringify(key)));
    const publication = vi.fn();
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && event.action.type === "success" &&
          watched.has(JSON.stringify(event.query.queryKey))) publication();
    });
    const { data, wrapper } = mountProjectsData({ client, queryClient, currentScope: actualScope });
    try {
      await vi.waitFor(() => expect(data.requestErrorMessage.value).toBeTruthy());
      await flushPromises();
      for (const key of collectionKeys) expect(queryClient.getQueryData(key)).toBeUndefined();
      expect(queryClient.getQueryData(accessKey)).toBeUndefined();
      expect(publication).not.toHaveBeenCalled();
      expect(fetchFn.mock.calls.map(([path]) => path)).toEqual(["/projects", "/tasks/batch-read"]);
    } finally {
      unsubscribe();
      wrapper.unmount();
    }
  });

  it.each([false, true])("retains a current batch for B when A is independently invalidated (old settles first=%s)", async (oldFirst) => {
    const queryClient = createTestQueryClient();
    const projectA = createProject("project");
    const projectB = { ...createProject("project"), id: "project-2", name: "B" };
    let resolveFirst!: (response: BatchProjectTasksResponse) => void;
    let resolveReplacement!: (response: BatchProjectTasksResponse) => void;
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveReplacement = resolve; }));
    const client = {
      listVisibleProjects: vi.fn(async () => [projectA, projectB]),
      listProjectTasksBatch,
      listProjectTasks: vi.fn(),
    } as unknown as TimeEntriesClient;
    const { wrapper } = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(1));
    await queryClient.invalidateQueries({
      queryKey: userProjectsKeys.projectTasks(scope, projectA.id, "project"),
      exact: true,
      refetchType: "none",
    });
    await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(2));
    const oldResult = { results: [
      { projectId: projectA.id, accessScope: "project", tasks: [createTask("Stale task A", "project")] },
      { projectId: projectB.id, accessScope: "project", tasks: [{ ...createTask("Current task B", "project"), projectId: projectB.id }] },
    ] } as BatchProjectTasksResponse;
    if (oldFirst) {
      resolveFirst(oldResult);
      await vi.waitFor(() => expect(wrapper.text()).toContain("Current task B"));
      expect(wrapper.text()).not.toContain("Stale task A");
    }
    resolveReplacement({ results: [{
      projectId: projectA.id,
      accessScope: "project",
      tasks: [createTask("Updated task A", "project")],
    }] });
    await vi.waitFor(() => expect(wrapper.text()).toContain("Updated task A"));
    if (!oldFirst) resolveFirst(oldResult);
    await vi.waitFor(() => expect(wrapper.text()).toContain("Current task B"));
    expect(wrapper.text()).not.toContain("Stale task A");
    expect(wrapper.text()).toContain("Updated task A");
    expect(listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([[projectA.id, projectB.id], [projectA.id]]);
    expect(client.listProjectTasks).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it.each([false, true])("makes Time Entries await current batch even with a fresh prior list (failure=%s)", async (failure) => {
    const queryClient = createTestQueryClient();
    const project = { ...createProject("own-time"), source: "manual" as const };
    const oldTask = createTask("Old selectable task", "own-time");
    const newTask = createTask("Still authorized task", "own-time");
    let settleBatch!: (response: BatchProjectTasksResponse) => void;
    let failBatch!: (error: Error) => void;
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockResolvedValueOnce({
        results: [{ projectId: project.id, accessScope: project.accessScope, tasks: [oldTask, newTask] }],
      })
      .mockImplementationOnce(() => new Promise((resolve, reject) => {
        settleBatch = resolve;
        failBatch = reject;
      }));
    const client = {
      listVisibleProjects: vi.fn(async () => [project]),
      listProjectTasks: vi.fn<TimeEntriesClient["listProjectTasks"]>(),
      listProjectTasksBatch,
    } as unknown as TimeEntriesClient;
    const { wrapper, picker } = mountProjectsData({ client, queryClient, withPicker: true });
    await vi.waitFor(() => expect(wrapper.text()).toContain(oldTask.title));
    const first = await picker!.loadProjectTaskOptions(project.id);
    expect(first.taskOptions.map((option) => option.id)).toContain(oldTask.id);

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(2));
    const completion = vi.fn();
    const result = picker!.loadProjectTaskOptions(project.id);
    const observation = result.then(completion, completion);
    await flushPromises();
    expect(completion).not.toHaveBeenCalled();

    if (failure) {
      failBatch(new Error("Batch unavailable"));
      await expect(result).rejects.toThrow("Batch unavailable");
    } else {
      settleBatch({ results: [{ projectId: project.id, accessScope: project.accessScope, tasks: [newTask] }] });
      await expect(result).resolves.toMatchObject({
        taskOptions: [expect.objectContaining({ id: newTask.id })],
      });
      expect(wrapper.text()).not.toContain(oldTask.title);
    }
    await observation;
    expect(client.listProjectTasks).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it.each([
    { timerStartsLate: false, failure: false },
    { timerStartsLate: true, failure: false },
    { timerStartsLate: false, failure: true },
    { timerStartsLate: true, failure: true },
  ])("shares the cold batch with the idle timer (%j)", async ({ timerStartsLate, failure }) => {
    const queryClient = createTestQueryClient();
    const project = createProject("own-time");
    const task = createTask("Current title", "own-time");
    let settleBatch!: (response: BatchProjectTasksResponse) => void;
    let failBatch!: (error: Error) => void;
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>(() =>
      new Promise((resolve, reject) => { settleBatch = resolve; failBatch = reject; }),
    );
    const listOwnEntries = vi.fn(async () => ({
      items: [{
        project: { id: project.id, name: project.name },
        task: { id: task.id, title: "Previous title" },
        taskId: task.id,
      } as TimeEntryResponse],
      meta: { limit: 1, page: 1, total: 1, totalPages: 1 },
    }));
    const client = {
      listVisibleProjects: vi.fn(async () => [project]),
      listProjectTasks: vi.fn<TimeEntriesClient["listProjectTasks"]>(),
      listProjectTasksBatch,
      listOwnEntries,
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(1));
    const timer = () => loadIdleTimerContexts({ client, queryClient, scope });
    let timerResult = timerStartsLate ? undefined : timer();
    const observe = (promise: ReturnType<typeof timer>) => promise.then(() => undefined, () => undefined);
    let observation = timerResult && observe(timerResult);
    await flushPromises();

    if (failure) {
      failBatch(new Error("Cold batch failed"));
      await vi.waitFor(() => expect(data.requestErrorMessage.value).toBe("Cold batch failed"));
    } else {
      settleBatch({ results: [{ projectId: project.id, accessScope: project.accessScope, tasks: [task] }] });
      await vi.waitFor(() => expect(wrapper.text()).toContain(task.title));
    }
    if (!timerResult) {
      timerResult = timer();
      observation = observe(timerResult);
    }
    if (failure) {
      await expect(timerResult).rejects.toThrow("Cold batch failed");
    } else {
      await expect(timerResult).resolves.toMatchObject({
        lastTrackedContext: { taskId: task.id, taskTitle: task.title, projectId: project.id },
      });
    }
    await observation;
    expect(listProjectTasksBatch).toHaveBeenCalledTimes(1);
    expect(client.listProjectTasks).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it.each([403, 404])("withholds a denied batch without falsely revoking individual lookup grants (HTTP %s)", async (status) => {
    const queryClient = createTestQueryClient();
    const project = createProject("own-time");
    const oldTask = createTask("Previous task", "own-time");
    const nextTask = createTask("Current task", "own-time");
    const available = (task: TaskResponse) => ({
      results: [{ projectId: project.id, tasks: [task], accessScope: project.accessScope }],
    });
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockResolvedValueOnce(available(oldTask))
      .mockRejectedValueOnce(new ApiError("Whole batch denied", { status }))
      .mockResolvedValueOnce(available(nextTask));
    const client = {
      listVisibleProjects: vi.fn(async () => [project]),
      listProjectTasks: vi.fn<TimeEntriesClient["listProjectTasks"]>(),
      listProjectTasksBatch,
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => expect(wrapper.text()).toContain(oldTask.title));
    const accessKey = userProjectsKeys.taskLookupAccess(scope);
    const grants = queryClient.getQueryData<TaskLookupAccess>(accessKey);
    expect(grants).toBeDefined();

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => {
      expect(data.requestErrorMessage.value).toBeTruthy();
      expect(wrapper.text()).not.toContain(oldTask.title);
    });
    const denied = queryClient.getQueryData<TaskLookupAccess>(accessKey);
    expect(denied?.projects).toEqual(grants?.projects);
    expect(denied?.deniedTaskIds).toEqual(grants?.deniedTaskIds);
    expect(denied?.temporarilyUnavailable).toEqual({ [JSON.stringify([project.id, project.accessScope])]: true });
    expect(maySuggestHistoricalTask(denied, project, oldTask.id)).toBe(false);
    expect(listProjectTasksBatch).toHaveBeenCalledTimes(2);
    await data.loadPage();
    await vi.waitFor(() => expect(wrapper.text()).toContain(nextTask.title));
    expect(wrapper.text()).not.toContain(oldTask.title);
    const refreshed = queryClient.getQueryData<TaskLookupAccess>(accessKey);
    expect(refreshed?.temporarilyUnavailable).toBeUndefined();
    expect(maySuggestHistoricalTask(refreshed, project, nextTask.id)).toBe(true);
    expect(maySuggestHistoricalTask(refreshed, project, oldTask.id)).toBe(false);
    expect(listProjectTasksBatch).toHaveBeenCalledTimes(3);
    expect(client.listProjectTasks).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it.each(["narrowed", "removed", "failed"] as const)(
    "bounds correction after an unavailable result (%s)",
    async (outcome) => {
      const queryClient = createTestQueryClient();
      const projectA = createProject("project");
      const projectB = { ...createProject("project"), id: "project-2", name: "B" };
      const narrowedB = { ...projectB, accessScope: "own-time" as const, capabilities: { canManageTasks: false } };
      const taskA = createTask("Unchanged A", "project");
      const narrowedTask = { ...createTask("Authorized B", "own-time"), projectId: projectB.id };
      const listVisibleProjects = vi.fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([projectA, projectB]);
      if (outcome === "failed") listVisibleProjects.mockRejectedValueOnce(new Error("Correction unavailable"));
      else listVisibleProjects.mockResolvedValueOnce(outcome === "removed" ? [projectA] : [projectA, narrowedB]);
      const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
        .mockResolvedValueOnce({ results: [
          { projectId: projectA.id, accessScope: "project", tasks: [taskA] },
          { projectId: projectB.id, unavailable: true },
        ] })
        .mockResolvedValueOnce({ results: [
          { projectId: projectB.id, accessScope: "own-time", tasks: [narrowedTask] },
        ] });
      const client = {
        listVisibleProjects,
        listProjectTasks: vi.fn(),
        listProjectTasksBatch,
      } as unknown as TimeEntriesClient;
      const { data, wrapper } = mountProjectsData({ client, queryClient });
      await vi.waitFor(() => expect(listVisibleProjects).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(wrapper.text()).toContain(taskA.title));
      if (outcome === "narrowed") {
        await vi.waitFor(() => expect(wrapper.text()).toContain(narrowedTask.title));
        expect(listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([[projectA.id, projectB.id], [projectB.id]]);
      } else {
        await flushPromises();
        expect(data.visibleProjects.value.map(({ id }) => id)).toEqual([projectA.id]);
        expect(listProjectTasksBatch).toHaveBeenCalledTimes(1);
      }
      expect(listVisibleProjects).toHaveBeenCalledTimes(2);
      expect(client.listProjectTasks).not.toHaveBeenCalled();
      wrapper.unmount();
    },
  );

  it.each([false, true])("corrects changed and newly visible groups once (persistent disagreement=%s)", async (persistent) => {
    const queryClient = createTestQueryClient();
    const a = createProject("project");
    const b = { ...createProject("project"), id: "project-2", name: "B" };
    const c = { ...createProject("project"), id: "project-3", name: "C" };
    const d = { ...createProject("project"), id: "project-4", name: "D" };
    const narrow = (project: ProjectResponse): ProjectResponse => ({
      ...project, accessScope: "own-time", capabilities: { canManageTasks: false },
    });
    const task = (project: ProjectResponse, title: string) => ({
      ...createTask(title, project.accessScope), projectId: project.id,
    });
    const group = (project: ProjectResponse, title: string) => ({
      projectId: project.id, accessScope: project.accessScope, tasks: [task(project, title)],
    });
    const listVisibleProjects = vi.fn<TimeEntriesClient["listVisibleProjects"]>()
      .mockResolvedValueOnce([a, b, c])
      .mockResolvedValueOnce([narrow(a), narrow(b), c, d]);
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockResolvedValueOnce({ results: [
        group(c, "Unchanged task C"),
        { projectId: b.id, unavailable: true },
        group(a, "Unauthorized former task A"),
      ] })
      .mockResolvedValueOnce({ results: [
        group(d, "New task D"),
        ...(persistent ? [{ projectId: b.id, unavailable: true } as const] : [group(narrow(b), "Authorized task B")]),
        group(narrow(a), "Authorized task A"),
      ] });
    const client = {
      listVisibleProjects,
      listProjectTasksBatch,
      listProjectTasks: vi.fn(),
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => {
      expect(wrapper.text()).toContain("Authorized task A");
      expect(wrapper.text()).toContain("Unchanged task C");
      expect(wrapper.text()).toContain("New task D");
      if (!persistent) expect(wrapper.text()).toContain("Authorized task B");
    });
    await flushPromises();
    expect(wrapper.text()).not.toContain("Unauthorized former task A");
    expect(data.visibleProjects.value.map(({ id }) => id)).toEqual(persistent ? [a.id, c.id, d.id] : [a.id, b.id, c.id, d.id]);
    expect(queryClient.getQueryData(userProjectsKeys.projectTasks(scope, a.id, "project"))).toBeUndefined();
    expect(queryClient.getQueryData(userProjectsKeys.projectTasks(scope, b.id, "project"))).toBeUndefined();
    expect(listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([[a.id, b.id, c.id], [a.id, b.id, d.id]]);
    expect(listVisibleProjects).toHaveBeenCalledTimes(2);
    expect(client.listProjectTasks).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("reuses fresh route data and batches only stale, missing and invalidated groups on return", async () => {
    const queryClient = createTestQueryClient();
    const projects = Array.from({ length: 4 }, (_, index) => ({
      ...createProject("project"), id: `project-${index + 1}`,
    }));
    const [a, b, c, d] = projects;
    const projectTasks = (projectId: string) => [{ ...createTask(`Task ${projectId}`, "project"), projectId }];
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>(async (ids) => ({
      results: ids.map((projectId) => ({ projectId, accessScope: "project", tasks: projectTasks(projectId) })),
    }));
    const client = {
      listVisibleProjects: vi.fn(async () => projects),
      listProjectTasksBatch,
      listProjectTasks: vi.fn(),
    } as unknown as TimeEntriesClient;
    const first = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => expect(first.wrapper.text()).toContain(`Task ${d!.id}`));
    first.wrapper.unmount();

    const fresh = mountProjectsData({ client, queryClient });
    await flushPromises();
    for (const project of projects) expect(fresh.wrapper.text()).toContain(`Task ${project.id}`);
    expect(listProjectTasksBatch).toHaveBeenCalledTimes(1);
    fresh.wrapper.unmount();

    const key = (project: ProjectResponse) => userProjectsKeys.projectTasks(scope, project.id, project.accessScope);
    queryClient.setQueryData(key(b!), projectTasks(b!.id), { updatedAt: Date.now() - 31_000 });
    queryClient.removeQueries({ queryKey: key(c!), exact: true });
    await queryClient.invalidateQueries({ queryKey: key(d!), exact: true, refetchType: "none" });
    const returned = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => {
      expect(listProjectTasksBatch).toHaveBeenCalledTimes(2);
      for (const project of projects) expect(returned.wrapper.text()).toContain(`Task ${project.id}`);
    });
    expect(listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([projects.map(({ id }) => id), [b!.id, c!.id, d!.id]]);
    expect(queryClient.getQueryData(key(a!))).toEqual(projectTasks(a!.id));
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
    expect(client.listProjectTasks).not.toHaveBeenCalled();
    returned.wrapper.unmount();
  });

  it("batches only fresh own-time, stale and newly visible task keys on focus", async () => {
    const queryClient = createTestQueryClient();
    const a = createProject("project");
    const b = { ...createProject("own-time"), id: "project-2" };
    const c = { ...createProject("project"), id: "project-3" };
    const d = { ...createProject("project"), id: "project-4" };
    const projects = [a, b, c, d];
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>(async (ids) => ({
      results: ids.map((projectId) => ({
        projectId,
        accessScope: projects.find((project) => project.id === projectId)!.accessScope,
        tasks: [],
      })),
    }));
    const client = {
      listVisibleProjects: vi.fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([a, b, c])
        .mockResolvedValueOnce(projects),
      listProjectTasksBatch,
      listProjectTasks: vi.fn(),
    } as unknown as TimeEntriesClient;
    const { wrapper } = mountProjectsData({ client, queryClient });
    const key = userProjectsKeys.projectTasks(scope, c.id, c.accessScope);
    await vi.waitFor(() => expect(queryClient.getQueryData(key)).toEqual([]));
    queryClient.setQueryData(key, [], { updatedAt: Date.now() - 31_000 });

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(2));
    expect(listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([[a.id, b.id, c.id], [b.id, c.id, d.id]]);
    expect(client.listProjectTasks).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it.each([false, true])("ignores an old-session batch after relogin with identical scope (failure=%s)", async (failure) => {
    const queryClient = createTestQueryClient();
    const project = createProject("project");
    let resolveOld!: (value: BatchProjectTasksResponse) => void;
    let rejectOld!: (error: Error) => void;
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockImplementationOnce(() => new Promise((resolve, reject) => { resolveOld = resolve; rejectOld = reject; }))
      .mockResolvedValueOnce({
        results: [{ projectId: project.id, accessScope: "project", tasks: [createTask("New session task", "project")] }],
      });
    const client = {
      listVisibleProjects: vi.fn(async () => [project]),
      listProjectTasksBatch,
      listProjectTasks: vi.fn(),
    } as unknown as TimeEntriesClient;
    const first = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(1));
    first.wrapper.unmount();
    queryClient.clear();
    const second = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => expect(second.wrapper.text()).toContain("New session task"));
    if (failure) rejectOld(new Error("Old session failed"));
    else resolveOld({
      results: [{ projectId: project.id, accessScope: "project", tasks: [createTask("Old session task", "project")] }],
    });
    await flushPromises();
    expect(second.wrapper.text()).toContain("New session task");
    expect(second.wrapper.text()).not.toContain("Old session task");
    expect(second.data.requestErrorMessage.value).toBeNull();
    expect(listProjectTasksBatch).toHaveBeenCalledTimes(2);
    second.wrapper.unmount();
  });

  it.each(
    (["edit", "close", "create", "delete"] as const).flatMap((operation) =>
      (["mutation-first", "batch-first", "late-error"] as const).map((order) => ({ operation, order })),
    ),
  )("keeps the canonical task list when a pending batch overlaps successful $operation ($order)", async ({ operation, order }) => {
    const queryClient = createTestQueryClient();
    const projectA = createProject("project");
    const projectB = { ...createProject("project"), id: "project-2", name: "B" };
    const original = createTask("Original task", "project");
    const updated = operation === "close" ? { ...original, status: "closed" as const } : { ...original, title: "Edited task" };
    const created = createTask("Created task", "project");
    const nextTasks = operation === "create" ? [original, created] : operation === "delete" ? [] : [updated];
    const taskB = { ...createTask("Independent task", "project"), projectId: projectB.id };
    let resolveOld!: (response: BatchProjectTasksResponse) => void;
    let rejectOld!: (error: Error) => void;
    let completeMutation!: () => void;
    const responseAB = {
      results: [
        { projectId: projectA.id, accessScope: "project" as const, tasks: [original] },
        { projectId: projectB.id, accessScope: "project" as const, tasks: [taskB] },
      ],
    };
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockResolvedValueOnce(responseAB)
      .mockImplementationOnce(() => new Promise((resolve, reject) => { resolveOld = resolve; rejectOld = reject; }))
      .mockImplementation(async (ids) => ({
        results: ids.map((projectId) => ({
          projectId, accessScope: "project", tasks: projectId === projectA.id ? nextTasks : [taskB],
        })),
      }));
    const pendingMutation = <T,>(result: T) => new Promise<T>((resolve) => {
      completeMutation = () => resolve(result);
    });
    const client = {
      listVisibleProjects: vi.fn(async () => [projectA, projectB]),
      listProjectTasksBatch,
      listProjectTasks: vi.fn(async (id: string) => id === projectA.id ? nextTasks : [taskB]),
      updateTask: vi.fn(() => pendingMutation(updated)),
      createTask: vi.fn(() => pendingMutation(created)),
      deleteTask: vi.fn(() => pendingMutation(undefined)),
    } as unknown as TimeEntriesClient;
    const { data, mutations, wrapper } = mountProjectsData({ client, queryClient, withMutations: true });
    await vi.waitFor(() => expect(wrapper.text()).toContain(original.title));
    const oldRead = data.loadPage();
    await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(2));
    const mutation = operation === "create"
      ? mutations!.create.mutateAsync({ projectId: projectA.id, input: { title: created.title } })
      : operation === "delete"
        ? mutations!.delete.mutateAsync({ projectId: projectA.id, taskId: original.id })
        : mutations!.update.mutateAsync({
          projectId: projectA.id,
          taskId: original.id,
          input: operation === "close" ? { status: "closed" } : { title: updated.title },
        });
    await vi.waitFor(() => expect(completeMutation).toBeTypeOf("function"));
    if (order === "batch-first") {
      resolveOld(responseAB);
      await oldRead;
    }
    completeMutation();
    await mutation;
    if (order === "mutation-first") resolveOld(responseAB);
    if (order === "late-error") rejectOld(new Error("Late batch failure"));
    await oldRead;
    const keyA = userProjectsKeys.projectTasks(scope, projectA.id, projectA.accessScope);
    const keyB = userProjectsKeys.projectTasks(scope, projectB.id, projectB.accessScope);
    await vi.waitFor(() => expect(queryClient.getQueryData(keyA)).toEqual(nextTasks));
    expect(queryClient.getQueryData(keyB)).toEqual([taskB]);
    expect(data.taskLoadErrors.value[projectA.id]).toBeUndefined();
    expect(listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([[projectA.id, projectB.id], [projectA.id, projectB.id], [projectA.id]]);
    expect(client.listProjectTasks).not.toHaveBeenCalled();
    wrapper.unmount();

    const remounted = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => {
      expect(remounted.data.tasksByProjectId.value[projectA.id] ?? []).toEqual(operation === "create" ? [created, original] : nextTasks);
      expect(remounted.data.tasksByProjectId.value[projectB.id]).toEqual([taskB]);
    });
    expect(remounted.data.taskLoadErrors.value[projectA.id]).toBeUndefined();
    expect(listProjectTasksBatch.mock.calls.slice(3).every(([ids]) => !ids.includes(projectA.id))).toBe(true);
    remounted.wrapper.unmount();
  });

  it("preserves an in-use task after a rejected delete overlaps a batch", async () => {
    const queryClient = createTestQueryClient();
    const project = createProject("project");
    const task = createTask("In-use task", "project");
    const response = { results: [{ projectId: project.id, accessScope: project.accessScope, tasks: [task] }] };
    let resolveBatch!: (result: BatchProjectTasksResponse) => void;
    let rejectDelete!: (error: Error) => void;
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockResolvedValueOnce(response)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveBatch = resolve; }));
    const client = {
      listVisibleProjects: vi.fn(async () => [project]),
      listProjectTasksBatch,
      listProjectTasks: vi.fn(),
      deleteTask: vi.fn(() => new Promise<void>((_, reject) => { rejectDelete = reject; })),
    } as unknown as TimeEntriesClient;
    const { data, wrapper, mutations } = mountProjectsData({ client, queryClient, withMutations: true });
    await vi.waitFor(() => expect(wrapper.text()).toContain(task.title));
    const refresh = data.loadPage();
    await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(2));
    const mutation = mutations!.delete.mutateAsync({ projectId: project.id, taskId: task.id });
    const rejection = expect(mutation).rejects.toMatchObject({ status: 409 });
    await vi.waitFor(() => expect(rejectDelete).toBeTypeOf("function"));
    rejectDelete(new ApiError("Task has entries", { status: 409 }));
    await rejection;
    resolveBatch(response);
    await refresh;
    expect(wrapper.text()).toContain(task.title);
    expect(queryClient.getQueryData(userProjectsKeys.projectTasks(scope, project.id, project.accessScope))).toEqual([task]);
    wrapper.unmount();
    const remounted = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => expect(remounted.wrapper.text()).toContain(task.title));
    expect(listProjectTasksBatch).toHaveBeenCalledTimes(2);
    expect(client.listProjectTasks).not.toHaveBeenCalled();
    remounted.wrapper.unmount();
  });

  it.each([false, true])("replaces a pending single-ID batch after warm cache invalidation (old settles first=%s)", async (oldFirst) => {
    const queryClient = createTestQueryClient();
    const project = createProject("project");
    const response = (title: string) => ({
      results: [{ projectId: project.id, accessScope: project.accessScope, tasks: [createTask(title, "project")] }],
    });
    let resolveOld!: (result: BatchProjectTasksResponse) => void;
    let resolveReplacement!: (result: BatchProjectTasksResponse) => void;
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockResolvedValueOnce(response("Warm list"))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveReplacement = resolve; }));
    const client = {
      listVisibleProjects: vi.fn(async () => [project]),
      listProjectTasksBatch,
      listProjectTasks: vi.fn(),
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => expect(wrapper.text()).toContain("Warm list"));
    const refresh = data.loadPage();
    await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(2));
    await queryClient.invalidateQueries({
      queryKey: userProjectsKeys.projectTasks(scope, project.id, project.accessScope),
      exact: true,
      refetchType: "none",
    });
    await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(3));
    if (oldFirst) {
      resolveOld(response("Obsolete list"));
      await flushPromises();
      expect(wrapper.text()).not.toContain("Obsolete list");
    }
    resolveReplacement(response("Replacement list"));
    await vi.waitFor(() => expect(wrapper.text()).toContain("Replacement list"));
    if (!oldFirst) resolveOld(response("Obsolete list"));
    await refresh;
    await flushPromises();
    expect(wrapper.text()).not.toContain("Obsolete list");
    expect(client.listProjectTasks).not.toHaveBeenCalled();
    expect(listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([[project.id], [project.id], [project.id]]);
    wrapper.unmount();
  });

  it("does not credit a same-focus individual read with a mismatched own-time scope", async () => {
    const queryClient = createTestQueryClient();
    const project = createProject("own-time");
    const rawKey = userProjectsKeys.projectTasks(scope, project.id, project.accessScope);
    let resolveDiscovery!: (projects: ProjectResponse[]) => void;
    const previous = createTask("Formerly visible", "own-time");
    const valid = createTask("Currently visible", "own-time");
    const listVisibleProjects = vi.fn<TimeEntriesClient["listVisibleProjects"]>()
      .mockResolvedValueOnce([project])
      .mockImplementationOnce(() => new Promise((resolve) => { resolveDiscovery = resolve; }))
      .mockResolvedValueOnce([project]);
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockResolvedValueOnce({ results: [{ projectId: project.id, accessScope: "own-time", tasks: [previous] }] })
      .mockResolvedValueOnce({ results: [{ projectId: project.id, accessScope: "own-time", tasks: [valid] }] });
    const client = {
      listVisibleProjects,
      listProjectTasksBatch,
      listProjectTasks: vi.fn(async () => [createTask("Unauthorized full task", "project")]),
    } as unknown as TimeEntriesClient;
    const { wrapper } = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => expect(wrapper.text()).toContain(previous.title));
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(listVisibleProjects).toHaveBeenCalledTimes(2));
    const individual = queryClient.fetchQuery({
      queryKey: rawKey,
      queryFn: () => readScopedProjectTasks(() => client.listProjectTasks(project.id), rawKey),
      staleTime: 0,
    });
    await expect(individual).rejects.toMatchObject({ status: 404 });
    expect(queryClient.getQueryData(rawKey)).toBeUndefined();
    resolveDiscovery([project]);
    await vi.waitFor(() => expect(wrapper.text()).toContain(valid.title));
    expect(wrapper.text()).not.toContain("Unauthorized full task");
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    expect(listVisibleProjects).toHaveBeenCalledTimes(3);
    expect(listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([[project.id], [project.id]]);
    wrapper.unmount();
  });

  it("does not render a populated project-wide task cache after access narrows to own-time", async () => {
    const queryClient = createTestQueryClient();
    const client = {
      listProjectTasks: vi
        .fn<TimeEntriesClient["listProjectTasks"]>()
        .mockResolvedValueOnce([createTask("Project-wide task", "project")])
        .mockResolvedValueOnce([createTask("Own-time task", "own-time")]),
      listVisibleProjects: vi
        .fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([createProject("project")]),
    } as unknown as TimeEntriesClient;
    const { wrapper } = mountProjectsData({ client, queryClient });

    await vi.waitFor(() => {
      expect(wrapper.text()).toContain("Project-wide task");
    });

    queryClient.setQueryData(
      userProjectsKeys.visibleProjects(scope),
      [createProject("own-time")],
    );
    await flushPromises();

    await vi.waitFor(() => {
      expect(wrapper.text()).toContain("Own-time task");
    });
    expect(wrapper.text()).not.toContain("Project-wide task");
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it("removes a project after focus refresh without reporting a stale child-query 404", async () => {
    const queryClient = createTestQueryClient();
    const onLoadTasksError = vi.fn();
    let resolveRefreshedProjects!: (projects: ProjectResponse[]) => void;
    const refreshedProjects = new Promise<ProjectResponse[]>((resolve) => {
      resolveRefreshedProjects = resolve;
    });
    const client = {
      listProjectTasks: vi
        .fn<TimeEntriesClient["listProjectTasks"]>()
        .mockResolvedValueOnce([createTask("Own-time task", "own-time")])
        .mockRejectedValueOnce(
          new ApiError("Project not found", { status: 404 }),
        ),
      listVisibleProjects: vi
        .fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([createProject("own-time")])
        .mockImplementationOnce(() => refreshedProjects),
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({
      client,
      onLoadTasksError,
      queryClient,
    });

    await vi.waitFor(() => {
      expect(wrapper.text()).toContain("External project");
      expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    });

    focusManager.setFocused(false);
    focusManager.setFocused(true);

    await vi.waitFor(() => {
      expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
    });
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);

    resolveRefreshedProjects([]);
    await flushPromises();

    expect(data.visibleProjects.value).toEqual([]);
    expect(data.taskLoadErrors.value).toEqual({});
    expect(onLoadTasksError).not.toHaveBeenCalled();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    expect(
      queryClient.getQueryData(
        userProjectsKeys.projectTasks(scope, "project-1", "own-time"),
      ),
    ).toBeUndefined();

    wrapper.unmount();
  });

  it("refreshes own-time tasks after unchanged visibility focus without refetching fresh full-scope tasks", async () => {
    const queryClient = createTestQueryClient();
    const ownTimeProject = createProject("own-time");
    const fullProject = { ...createProject("project"), id: "project-2", name: "Full project" };
    let resolveOwnTimeTasks!: (tasks: TaskResponse[]) => void;
    const listProjectTasks = vi.fn<TimeEntriesClient["listProjectTasks"]>()
      .mockResolvedValueOnce([createTask("Previously authorized task", "own-time")])
      .mockResolvedValueOnce([{ ...createTask("Full-scope task", "project"), projectId: fullProject.id }])
      .mockImplementationOnce(() => new Promise<TaskResponse[]>((resolve) => { resolveOwnTimeTasks = resolve; }));
    const client = {
      listProjectTasks,
      listVisibleProjects: vi
        .fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValue([ownTimeProject, fullProject]),
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });

    await vi.waitFor(() => {
      expect(wrapper.text()).toContain("Previously authorized task");
      expect(wrapper.text()).toContain("Full-scope task");
    });

    focusManager.setFocused(false);
    focusManager.setFocused(true);

    await vi.waitFor(() => {
      expect(listProjectTasks).toHaveBeenCalledTimes(3);
    });
    expect(data.hasLoadedContent.value).toBe(true);
    expect(data.isLoadingTasks.value).toBe(false);
    resolveOwnTimeTasks([]);
    await vi.waitFor(() => expect(wrapper.text()).not.toContain("Previously authorized task"));
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
    expect(listProjectTasks.mock.calls.map(([projectId]) => projectId)).toEqual([ownTimeProject.id, fullProject.id, ownTimeProject.id]);
    expect(wrapper.text()).toContain("Full-scope task");

    wrapper.unmount();
    const remounted = mountProjectsData({ client, queryClient });
    await flushPromises();
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
    expect(listProjectTasks).toHaveBeenCalledTimes(3);
    expect(remounted.wrapper.text()).not.toContain("Previously authorized task");
    remounted.wrapper.unmount();
  });

  it.each(["pending", "settled"] as const)("shares a %s same-wave raw task read with another consumer", async (sharedRead) => {
    const queryClient = createTestQueryClient();
    const project = createProject("own-time");
    const rawKey = userProjectsKeys.projectTasks(scope, project.id, project.accessScope);
    let resolveProjects!: (projects: ProjectResponse[]) => void;
    let resolveTasks!: (tasks: TaskResponse[]) => void;
    const client = {
      listProjectTasks: vi.fn<TimeEntriesClient["listProjectTasks"]>()
        .mockResolvedValueOnce([createTask("Former task", "own-time")])
        .mockImplementationOnce(() => new Promise<TaskResponse[]>((resolve) => { resolveTasks = resolve; })),
      listVisibleProjects: vi.fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([project])
        .mockImplementationOnce(() => new Promise<ProjectResponse[]>((resolve) => { resolveProjects = resolve; })),
    } as unknown as TimeEntriesClient;
    const { wrapper } = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => expect(wrapper.text()).toContain("Former task"));

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(2));
    const taskRead = queryClient.fetchQuery({
      queryKey: rawKey,
      queryFn: () => client.listProjectTasks(project.id),
      staleTime: 0,
    });
    if (sharedRead === "settled") {
      resolveTasks([]);
      await taskRead;
    }
    resolveProjects([project]);
    await flushPromises();
    if (sharedRead === "pending") {
      resolveTasks([]);
      await taskRead;
    }
    await vi.waitFor(() => expect(wrapper.text()).not.toContain("Former task"));
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    expect(client.listProjectTasksBatch).toHaveBeenCalledExactlyOnceWith([project.id], scope.workspaceId);

    wrapper.unmount();
  });

  it("does not use a write to cached own-time tasks as the authoritative focus read", async () => {
    const queryClient = createTestQueryClient();
    const project = createProject("own-time");
    let resolveProjects!: (projects: ProjectResponse[]) => void;
    const client = {
      listProjectTasks: vi.fn<TimeEntriesClient["listProjectTasks"]>()
        .mockResolvedValueOnce([createTask("Former task", "own-time")])
        .mockResolvedValueOnce([]),
      listVisibleProjects: vi.fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([project])
        .mockImplementationOnce(() => new Promise<ProjectResponse[]>((resolve) => { resolveProjects = resolve; })),
    } as unknown as TimeEntriesClient;
    const { wrapper } = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => expect(wrapper.text()).toContain("Former task"));

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(2));
    queryClient.setQueryData(userProjectsKeys.projectTasks(scope, project.id, project.accessScope), [createTask("Cached write", "own-time")]);
    resolveProjects([project]);
    await vi.waitFor(() => {
      expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
      expect(wrapper.text()).not.toContain("Cached write");
    });
    wrapper.unmount();
  });

  it("replaces a task read that was already pending before focus and ignores its late response", async () => {
    const queryClient = createTestQueryClient();
    const project = createProject("own-time");
    let resolveOldTasks!: (tasks: TaskResponse[]) => void;
    const client = {
      listProjectTasks: vi.fn<TimeEntriesClient["listProjectTasks"]>()
        .mockResolvedValueOnce([createTask("Former task", "own-time")])
        .mockImplementationOnce(() => new Promise<TaskResponse[]>((resolve) => { resolveOldTasks = resolve; }))
        .mockResolvedValueOnce([]),
      listVisibleProjects: vi.fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValue([project]),
    } as unknown as TimeEntriesClient;
    const { wrapper } = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => expect(wrapper.text()).toContain("Former task"));

    const oldRead = queryClient.fetchQuery({
      queryKey: userProjectsKeys.projectTasks(scope, project.id, project.accessScope),
      queryFn: () => client.listProjectTasks(project.id),
      staleTime: 0,
    });
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => {
      expect(client.listProjectTasks).toHaveBeenCalledTimes(3);
      expect(wrapper.text()).not.toContain("Former task");
    });

    resolveOldTasks([createTask("Revoked task late response", "own-time")]);
    await oldRead;
    await flushPromises();
    expect(wrapper.text()).not.toContain("Revoked task late response");
    wrapper.unmount();
  });

  it("does not refresh destination tasks when a delayed focus visibility response belongs to a former scope", async () => {
    const queryClient = createTestQueryClient();
    const currentScope = ref(scope);
    const project = createProject("own-time");
    let resolveOldProjects!: (projects: ProjectResponse[]) => void;
    const client = {
      listProjectTasks: vi.fn<TimeEntriesClient["listProjectTasks"]>()
        .mockResolvedValueOnce([createTask("Old workspace task", "own-time")])
        .mockResolvedValueOnce([createTask("New workspace task", "own-time")]),
      listVisibleProjects: vi.fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([project])
        .mockImplementationOnce(() => new Promise<ProjectResponse[]>((resolve) => { resolveOldProjects = resolve; }))
        .mockResolvedValueOnce([project]),
    } as unknown as TimeEntriesClient;
    const { wrapper } = mountProjectsData({ client, queryClient, currentScope });
    await vi.waitFor(() => expect(wrapper.text()).toContain("Old workspace task"));
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(2));
    currentScope.value = { ...scope, workspaceId: "new-workspace" };
    await vi.waitFor(() => expect(wrapper.text()).toContain("New workspace task"));
    resolveOldProjects([project]);
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).not.toContain("Old workspace task");
    expect(wrapper.text()).toContain("New workspace task");
    wrapper.unmount();
  });

  it("allows a destination refresh while a former scope's manual project read is still pending", async () => {
    const queryClient = createTestQueryClient();
    const currentScope = ref(scope);
    const project = createProject("own-time");
    let resolveOldProjects!: (projects: ProjectResponse[]) => void;
    const client = {
      listProjectTasks: vi.fn<TimeEntriesClient["listProjectTasks"]>()
        .mockResolvedValueOnce([createTask("Old workspace task", "own-time")])
        .mockResolvedValueOnce([createTask("New workspace task", "own-time")])
        .mockResolvedValueOnce([]),
      listVisibleProjects: vi.fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([project])
        .mockImplementationOnce(() => new Promise<ProjectResponse[]>((resolve) => { resolveOldProjects = resolve; }))
        .mockResolvedValue([project]),
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient, currentScope });
    await vi.waitFor(() => expect(wrapper.text()).toContain("Old workspace task"));
    const oldRefresh = data.loadPage();
    await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(2));
    currentScope.value = { ...scope, workspaceId: "new-workspace" };
    await vi.waitFor(() => expect(wrapper.text()).toContain("New workspace task"));
    await data.loadPage();
    resolveOldProjects([project]);
    await oldRefresh;
    await flushPromises();
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(4);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(3);
    expect(wrapper.text()).not.toContain("Old workspace task");
    expect(wrapper.text()).not.toContain("New workspace task");
    wrapper.unmount();
  });

  it("shares overlapping manual refreshes instead of restarting project or task reads", async () => {
    const queryClient = createTestQueryClient();
    const client = {
      listProjectTasks: vi
        .fn<TimeEntriesClient["listProjectTasks"]>()
        .mockResolvedValue([createTask("Current task", "own-time")]),
      listVisibleProjects: vi
        .fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValue([createProject("own-time")]),
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });

    await vi.waitFor(() => {
      expect(wrapper.text()).toContain("Current task");
    });

    await Promise.all([data.loadPage(), data.loadPage()]);

    expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it("does not let a pending manual task refresh satisfy a newer focus check", async () => {
    const queryClient = createTestQueryClient();
    const project = createProject("own-time");
    let resolveManualTasks!: (tasks: TaskResponse[]) => void;
    const client = {
      listProjectTasks: vi.fn<TimeEntriesClient["listProjectTasks"]>()
        .mockResolvedValueOnce([createTask("Former task", "own-time")])
        .mockImplementationOnce(() => new Promise<TaskResponse[]>((resolve) => { resolveManualTasks = resolve; }))
        .mockResolvedValueOnce([]),
      listVisibleProjects: vi.fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValue([project]),
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => expect(wrapper.text()).toContain("Former task"));
    const manualRefresh = data.loadPage();
    await vi.waitFor(() => expect(client.listProjectTasks).toHaveBeenCalledTimes(2));
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => {
      expect(client.listProjectTasks).toHaveBeenCalledTimes(3);
      expect(wrapper.text()).not.toContain("Former task");
    });
    resolveManualTasks([createTask("Late manual result", "own-time")]);
    await manualRefresh;
    await flushPromises();
    expect(wrapper.text()).not.toContain("Late manual result");
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(3);
    wrapper.unmount();
  });

  it("waits for replacement visibility when a manual project refresh is superseded by focus", async () => {
    const queryClient = createTestQueryClient();
    const project = createProject("own-time");
    let resolveManualProjects!: (projects: ProjectResponse[]) => void;
    let resolveFocusProjects!: (projects: ProjectResponse[]) => void;
    const client = {
      listProjectTasks: vi.fn<TimeEntriesClient["listProjectTasks"]>()
        .mockResolvedValue([createTask("Former task", "own-time")]),
      listVisibleProjects: vi.fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([project])
        .mockImplementationOnce(() => new Promise<ProjectResponse[]>((resolve) => { resolveManualProjects = resolve; }))
        .mockImplementationOnce(() => new Promise<ProjectResponse[]>((resolve) => { resolveFocusProjects = resolve; })),
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });
    await vi.waitFor(() => expect(wrapper.text()).toContain("Former task"));
    const manualRefresh = data.loadPage();
    await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(2));
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(3));
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    resolveFocusProjects([]);
    await manualRefresh;
    resolveManualProjects([project]);
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).not.toContain("Former task");
    wrapper.unmount();
  });

  it("finishes a manual refresh when removing project A also moves project B to its old index", async () => {
    const queryClient = createTestQueryClient();
    const projectA = createProject("own-time");
    const projectB = { ...createProject("own-time"), id: "project-2", name: "New project" };
    const listProjectTasks = vi.fn<TimeEntriesClient["listProjectTasks"]>().mockResolvedValue([]);
    const client = {
      listProjectTasks,
      listVisibleProjects: vi
        .fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([projectA, projectB])
        .mockResolvedValueOnce([projectB]),
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });

    await vi.waitFor(() => expect(listProjectTasks).toHaveBeenCalledTimes(2));
    await expect(data.loadPage()).resolves.toBeUndefined();

    expect(listProjectTasks).toHaveBeenCalledTimes(3);
    expect(listProjectTasks.mock.calls.map(([projectId]) => projectId)).toEqual([
      projectA.id,
      projectB.id,
      projectB.id,
    ]);
    wrapper.unmount();
  });

  it("does not refetch a replacement task query after project access changes during manual refresh", async () => {
    const queryClient = createTestQueryClient();
    const client = {
      listProjectTasks: vi
        .fn<TimeEntriesClient["listProjectTasks"]>()
        .mockResolvedValueOnce([createTask("Initial task", "project")])
        .mockResolvedValueOnce([createTask("Current task", "own-time")]),
      listVisibleProjects: vi
        .fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([createProject("project")])
        .mockResolvedValueOnce([createProject("own-time")]),
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });

    await vi.waitFor(() => expect(client.listProjectTasks).toHaveBeenCalledTimes(1));
    await expect(data.loadPage()).resolves.toBeUndefined();
    await vi.waitFor(() => expect(client.listProjectTasks).toHaveBeenCalledTimes(2));

    wrapper.unmount();
  });

  it("loads a newly visible project task input once during a manual refresh wave", async () => {
    const queryClient = createTestQueryClient();
    const projectA = createProject("own-time");
    const projectB = { ...createProject("own-time"), id: "project-2", name: "New project" };
    const listProjectTasks = vi.fn(async (projectId: string) => [
      { ...createTask(projectId === "project-1" ? "Task A" : "Task B", "own-time"), projectId },
    ]);
    const client = {
      listProjectTasks,
      listVisibleProjects: vi
        .fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([projectA])
        .mockResolvedValueOnce([projectA, projectB]),
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });

    await vi.waitFor(() => expect(wrapper.text()).toContain("Task A"));
    await data.loadPage();

    expect(listProjectTasks.mock.calls.filter(([id]) => id === "project-2")).toHaveLength(1);
    expect(listProjectTasks.mock.calls.filter(([id]) => id === "project-1")).toHaveLength(2);
    wrapper.unmount();
  });

  it("keeps loaded project content available while a newly visible task collection is pending", async () => {
    const queryClient = createTestQueryClient();
    const projectA = createProject("own-time");
    const projectB = { ...createProject("own-time"), id: "project-2", name: "New project" };
    let resolveProjectBTasks!: (tasks: TaskResponse[]) => void;
    const client = {
      listProjectTasks: vi
        .fn<TimeEntriesClient["listProjectTasks"]>()
        .mockResolvedValueOnce([createTask("Task A", "own-time")])
        .mockImplementationOnce(
          () => new Promise<TaskResponse[]>((resolve) => { resolveProjectBTasks = resolve; }),
        ),
      listVisibleProjects: vi
        .fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValue([projectA]),
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });

    await vi.waitFor(() => expect(wrapper.text()).toContain("Task A"));
    queryClient.setQueryData(userProjectsKeys.visibleProjects(scope), [projectA, projectB]);
    await flushPromises();

    expect(data.hasLoadedContent.value).toBe(true);
    expect(data.isLoadingTasks.value).toBe(false);
    resolveProjectBTasks([]);
    wrapper.unmount();
  });

  it("refreshes an invalidated task collection once after a visibility focus refresh", async () => {
    const queryClient = createTestQueryClient();
    const client = {
      listProjectTasks: vi
        .fn<TimeEntriesClient["listProjectTasks"]>()
        .mockResolvedValue([createTask("Previous task", "own-time")]),
      listVisibleProjects: vi
        .fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValue([createProject("own-time")]),
    } as unknown as TimeEntriesClient;
    const { wrapper } = mountProjectsData({ client, queryClient });

    await vi.waitFor(() => expect(wrapper.text()).toContain("Previous task"));
    await queryClient.invalidateQueries({
      queryKey: userProjectsKeys.projectTasks(scope, "project-1", "own-time"),
      refetchType: "none",
    });
    focusManager.setFocused(false);
    focusManager.setFocused(true);

    await vi.waitFor(() => expect(client.listProjectTasks).toHaveBeenCalledTimes(2));
    wrapper.unmount();
  });

  it("keeps loaded task content when a later visibility refresh fails", async () => {
    const queryClient = createTestQueryClient();
    const client = {
      listProjectTasks: vi
        .fn<TimeEntriesClient["listProjectTasks"]>()
        .mockResolvedValue([createTask("Current task", "own-time")]),
      listVisibleProjects: vi
        .fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([createProject("own-time")])
        .mockRejectedValueOnce(new Error("network down")),
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });

    await vi.waitFor(() => {
      expect(wrapper.text()).toContain("Current task");
    });

    focusManager.setFocused(false);
    focusManager.setFocused(true);

    await vi.waitFor(() => {
      expect(data.requestErrorMessage.value).toBe("network down");
    });
    expect(wrapper.text()).toContain("Current task");
    wrapper.unmount();
  });
  it.each(["success", "failure"] as const)("ignores a pre-focus batch settling before the new visibility read (%s)", async (outcome) => {
    const queryClient = createTestQueryClient();
    const project = { ...createProject("own-time"), source: "manual" as const };
    const former = createTask("Previously confirmed task", "own-time");
    const revoked = createTask("Unconfirmed late task", "own-time");
    const previousBatch = deferred<BatchProjectTasksResponse>();
    const focusDiscovery = deferred<ProjectResponse[]>();
    const replacementBatch = deferred<BatchProjectTasksResponse>();
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockResolvedValueOnce({ results: [group(project, [former])] })
      .mockImplementationOnce(() => previousBatch.promise)
      .mockImplementationOnce(() => replacementBatch.promise);
    const client = {
      listVisibleProjects: vi.fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([project])
        .mockResolvedValueOnce([project])
        .mockImplementationOnce(() => focusDiscovery.promise),
      listProjectTasks: vi.fn(),
      listProjectTasksBatch,
    } as unknown as TimeEntriesClient;
    const { data, picker, wrapper } = mountProjectsData({ client, queryClient, withPicker: true });
    try {
      await vi.waitFor(() => expect(wrapper.text()).toContain(former.title));
      const manual = data.loadPage();
      await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(2));
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(3));
      previousBatch.resolve({ results: [group(project, [revoked])] });
      await flushPromises();
      expect(wrapper.text()).not.toContain(revoked.title);
      const lookup = queryClient.getQueryData<TaskLookupAccess>(userProjectsKeys.taskLookupAccess(scope));
      expect(maySuggestHistoricalTask(lookup, project, revoked.id)).toBe(false);
      if (outcome === "failure") {
        focusDiscovery.reject(new Error("Visibility unavailable"));
        await manual;
        await vi.waitFor(() => expect(data.requestErrorMessage.value).toBe("Visibility unavailable"));
        expect(wrapper.text()).toContain(former.title);
        const result = await picker!.loadProjectTaskOptions(project.id);
        expect(result.taskOptions.map(({ id }) => id)).toEqual([former.id]);
        expect(listProjectTasksBatch).toHaveBeenCalledTimes(2);
      } else {
        focusDiscovery.resolve([project]);
        await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(3));
        replacementBatch.resolve({ results: [group(project, [])] });
        await manual;
        await vi.waitFor(() => expect(wrapper.text()).not.toContain(former.title));
      }
      expect(wrapper.text()).not.toContain(revoked.title);
      expect(client.listProjectTasks).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it("retains a failed replacement before the independent original batch slice settles", async () => {
    const queryClient = createTestQueryClient();
    const a = createProject("project");
    const b = { ...createProject("project"), id: "project-2", name: "Project B" };
    const old = deferred<BatchProjectTasksResponse>();
    const replacement = deferred<BatchProjectTasksResponse>();
    const groupB = group(b, [{ ...createTask("Valid task B", "project"), projectId: b.id }]);
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockImplementationOnce(() => old.promise)
      .mockImplementationOnce(() => replacement.promise)
      .mockRejectedValue(new Error("Unexpected automatic retry"));
    const client = {
      listVisibleProjects: vi.fn(async () => [a, b]),
      listProjectTasks: vi.fn(),
      listProjectTasksBatch,
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });
    try {
      await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(1));
      await queryClient.invalidateQueries({
        queryKey: userProjectsKeys.projectTasks(scope, a.id, "project"),
        exact: true,
        refetchType: "none",
      });
      await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(2));
      replacement.reject(new Error("Replacement unavailable"));
      await vi.waitFor(() => expect(data.taskLoadErrors.value[a.id]).toBe("Replacement unavailable"));
      old.resolve({ results: [group(a, [createTask("Obsolete task A", "project")]), groupB] });
      await vi.waitFor(() => expect(wrapper.text()).toContain("Valid task B"));
      await flushPromises();
      expect(wrapper.text()).not.toContain("Obsolete task A");
      expect(data.taskLoadErrors.value[a.id]).toBe("Replacement unavailable");
      expect(queryClient.getQueryData(userProjectsKeys.projectTasks(scope, a.id, "project"))).toBeUndefined();
      expect(listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([[a.id, b.id], [a.id]]);
      expect(client.listProjectTasks).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it.each(["discovery failed", "persistent mismatch"] as const)("keeps an unavailable project blocked across automatic focus and remount until explicit retry (%s)", async (outcome) => {
    const queryClient = createTestQueryClient();
    const a = createProject("project");
    const b = { ...createProject("own-time"), id: "project-2", name: "Project B", source: "manual" as const };
    const taskA = createTask("Unchanged task A", "project");
    const taskB = { ...createTask("Revoked task B", "own-time"), projectId: b.id };
    const recovered = { ...createTask("Authorized replacement B", "own-time"), projectId: b.id };
    const denied = { projectId: b.id, unavailable: true } as const;
    const listVisibleProjects = vi.fn<TimeEntriesClient["listVisibleProjects"]>()
      .mockResolvedValueOnce([a, b])
      .mockResolvedValueOnce([a, b]);
    if (outcome === "discovery failed") listVisibleProjects.mockRejectedValueOnce(new Error("Correction failed"));
    else listVisibleProjects.mockResolvedValueOnce([a, b]);
    listVisibleProjects.mockResolvedValue([a, b]);

    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockResolvedValueOnce({ results: [group(a, [taskA]), group(b, [taskB])] })
      .mockResolvedValueOnce({ results: [denied] });
    if (outcome === "persistent mismatch") listProjectTasksBatch.mockResolvedValueOnce({ results: [denied] });
    let manualRetry = false;
    listProjectTasksBatch.mockImplementation(async (ids) => ({
      results: ids.map((id) => id === a.id ? group(a, [taskA]) : manualRetry ? group(b, [recovered]) : denied),
    }));
    const client = {
      listVisibleProjects,
      listProjectTasks: vi.fn<TimeEntriesClient["listProjectTasks"]>(),
      listProjectTasksBatch,
      listOwnEntries: vi.fn(async () => ({
        items: [{
          project: { id: b.id, name: b.name },
          task: { id: taskB.id, title: taskB.title },
          taskId: taskB.id,
        } as TimeEntryResponse],
        meta: { limit: 1, page: 1, total: 1, totalPages: 1 },
      })),
    } as unknown as TimeEntriesClient;
    let mounted = mountProjectsData({ client, queryClient, withPicker: true });
    try {
      await vi.waitFor(() => expect(mounted.wrapper.text()).toContain(taskB.title));
      const initial = await mounted.picker!.loadProjectTaskOptions(b.id);
      expect(initial.taskOptions.map(({ id }) => id)).toEqual([taskB.id]);
      await expect(loadIdleTimerContexts({ client, queryClient, scope })).resolves.toMatchObject({
        lastTrackedContext: { taskId: taskB.id, taskTitle: taskB.title, projectId: b.id },
      });
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await vi.waitFor(() => {
        expect(listVisibleProjects).toHaveBeenCalledTimes(3);
        expect(mounted.data.requestErrorMessage.value).toBeTruthy();
        expect(mounted.wrapper.text()).not.toContain(taskB.title);
        expect(mounted.data.visibleProjects.value.map(({ id }) => id)).toEqual([a.id]);
      });
      const before = listProjectTasksBatch.mock.calls.length;
      const assertHidden = async () => {
        expect(mounted.data.visibleProjects.value.map(({ id }) => id)).toEqual([a.id]);
        const shared = queryClient.getQueryData<ProjectResponse[]>(userProjectsKeys.visibleProjects(scope));
        expect(shared?.map(({ id }) => id)).toEqual([a.id]);
        expect(mounted.wrapper.text()).not.toContain(taskB.title);
        expect(mounted.wrapper.text()).toContain(taskA.title);
        const grants = queryClient.getQueryData<TaskLookupAccess>(userProjectsKeys.taskLookupAccess(scope));
        expect(maySuggestHistoricalTask(grants, b, taskB.id)).toBe(false);
        await expect(mounted.picker!.loadProjectTaskOptions(b.id)).rejects.toThrow();
        await expect(loadIdleTimerContexts({ client, queryClient, scope })).resolves.toMatchObject({
          lastTrackedContext: null,
        });
        expect(listProjectTasksBatch).toHaveBeenCalledTimes(before);
        expect(client.listProjectTasks).not.toHaveBeenCalled();
      };
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await vi.waitFor(() => expect(listVisibleProjects).toHaveBeenCalledTimes(4));
      await flushPromises();
      await assertHidden();

      mounted.wrapper.unmount();
      mounted = mountProjectsData({ client, queryClient, withPicker: true });
      await flushPromises();
      await assertHidden();

      manualRetry = true;
      await mounted.data.loadPage();
      await vi.waitFor(() => expect(mounted.wrapper.text()).toContain(recovered.title));
      expect(mounted.wrapper.text()).not.toContain(taskB.title);
      expect((await mounted.picker!.loadProjectTaskOptions(b.id)).taskOptions.map(({ id }) => id)).toEqual([recovered.id]);
      expect(listProjectTasksBatch.mock.calls.slice(before).map(([ids]) => ids)).toEqual([[a.id, b.id]]);
      expect(client.listProjectTasks).not.toHaveBeenCalled();
    } finally {
      mounted.wrapper.unmount();
    }
  });

  it("does not complete either manual refresh waiter using a manual visibility cache patch", async () => {
    const queryClient = createTestQueryClient();
    const a = createProject("project");
    const b = { ...createProject("own-time"), id: "project-2", name: "Project B" };
    const c = { ...createProject("project"), id: "project-3", name: "Project C" };
    const discovery = deferred<ProjectResponse[]>();
    const batch = deferred<BatchProjectTasksResponse>();
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockResolvedValueOnce({ results: [group(a, []), group(b, [])] })
      .mockImplementationOnce(() => batch.promise)
      .mockRejectedValue(new Error("Unexpected extra batch"));
    const client = {
      listVisibleProjects: vi.fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([a, b])
        .mockImplementationOnce(() => discovery.promise),
      listProjectTasks: vi.fn(),
      listProjectTasksBatch,
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });
    try {
      await vi.waitFor(() => expect(data.hasLoadedContent.value).toBe(true));
      const firstDone = vi.fn();
      const secondDone = vi.fn();
      const first = data.loadPage().then(firstDone);
      const second = data.loadPage().then(secondDone);
      await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(2));
      queryClient.setQueryData(userProjectsKeys.visibleProjects(scope), [a, b]);
      await flushPromises();
      expect(listProjectTasksBatch).toHaveBeenCalledTimes(1);
      expect(firstDone).not.toHaveBeenCalled();
      expect(secondDone).not.toHaveBeenCalled();
      discovery.resolve([a, c]);
      await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(2));
      expect(listProjectTasksBatch.mock.calls[1]?.[0]).toEqual([a.id, c.id]);
      expect(firstDone).not.toHaveBeenCalled();
      expect(secondDone).not.toHaveBeenCalled();
      batch.resolve({ results: [group(a, []), group(c, [])] });
      await Promise.all([first, second]);
      expect(firstDone).toHaveBeenCalledTimes(1);
      expect(secondDone).toHaveBeenCalledTimes(1);
      expect(data.visibleProjects.value.map(({ id }) => id)).toEqual([a.id, c.id]);
    } finally {
      wrapper.unmount();
    }
  });

  it("keeps a second corrective denial hidden when it arrives after Projects unmounts", async () => {
    const queryClient = createTestQueryClient();
    const a = createProject("project");
    const b = { ...createProject("own-time"), id: "project-2", name: "Project B" };
    const taskA = createTask("Independent task", "project");
    const taskB = { ...createTask("Former task B", "own-time"), projectId: b.id };
    const restored = { ...createTask("Restored task B", "own-time"), projectId: b.id };
    const denied = { results: [{ projectId: b.id, unavailable: true as const }] };
    const correctiveBatch = deferred<BatchProjectTasksResponse>();
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockResolvedValueOnce({ results: [group(a, [taskA]), group(b, [taskB])] })
      .mockResolvedValueOnce(denied)
      .mockImplementationOnce(() => correctiveBatch.promise)
      .mockResolvedValueOnce({ results: [group(a, [taskA]), group(b, [restored])] });
    const client = {
      listVisibleProjects: vi.fn(async () => [a, b]),
      listProjectTasks: vi.fn(),
      listProjectTasksBatch,
    } as unknown as TimeEntriesClient;
    let mounted: ReturnType<typeof mountProjectsData> | undefined = mountProjectsData({ client, queryClient, withPicker: true });
    const cacheVisibleIds = () => queryClient.getQueryData<ProjectResponse[]>(userProjectsKeys.visibleProjects(scope))?.map(({ id }) => id);
    try {
      await vi.waitFor(() => expect(mounted!.wrapper.text()).toContain(taskB.title));
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(3));
      mounted.wrapper.unmount();
      mounted = undefined;
      correctiveBatch.resolve(denied);
      await vi.waitFor(() => expect(cacheVisibleIds()).toEqual([a.id]));
      expect(maySuggestHistoricalTask(queryClient.getQueryData(userProjectsKeys.taskLookupAccess(scope)), b, taskB.id)).toBe(false);
      mounted = mountProjectsData({ client, queryClient, withPicker: true });
      await vi.waitFor(() => expect(mounted!.wrapper.text()).toContain(taskA.title));
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(4));
      await flushPromises();
      expect(cacheVisibleIds()).toEqual([a.id]);
      expect(mounted.wrapper.text()).not.toContain(taskB.title);
      expect(mounted.data.requestErrorMessage.value).toBeTruthy();
      await expect(mounted.picker!.loadProjectTaskOptions(b.id)).rejects.toThrow();
      expect(listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([[a.id, b.id], [b.id], [b.id]]);
      expect(client.listProjectTasks).not.toHaveBeenCalled();
      await mounted.data.loadPage();
      await vi.waitFor(() => expect(mounted!.wrapper.text()).toContain(restored.title));
      expect(mounted.wrapper.text()).not.toContain(taskB.title);
      expect(listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([[a.id, b.id], [b.id], [b.id], [a.id, b.id]]);
      expect(client.listProjectTasks).not.toHaveBeenCalled();
    } finally {
      mounted?.wrapper.unmount();
    }
  });

  it("hides an unavailable project and begins correction before an independent same-focus read finishes", async () => {
    const queryClient = createTestQueryClient();
    const a = { ...createProject("own-time"), source: "manual" as const };
    const b = { ...createProject("own-time"), id: "project-2", name: "Project B", source: "manual" as const };
    const oldA = createTask("Revoked task A", "own-time");
    const oldB = { ...createTask("Task B", "own-time"), projectId: b.id };
    const readB = deferred<TaskResponse[]>();
    const focusDiscovery = deferred<ProjectResponse[]>();
    const correction = deferred<ProjectResponse[]>();
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockResolvedValueOnce({ results: [group(a, [oldA]), group(b, [oldB])] })
      .mockResolvedValueOnce({ results: [{ projectId: a.id, unavailable: true }] });
    const client = {
      listVisibleProjects: vi.fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([a, b])
        .mockImplementationOnce(() => focusDiscovery.promise)
        .mockImplementationOnce(() => correction.promise),
      listProjectTasks: vi.fn<TimeEntriesClient["listProjectTasks"]>(() => readB.promise),
      listProjectTasksBatch,
    } as unknown as TimeEntriesClient;
    const { data, picker, wrapper } = mountProjectsData({ client, queryClient, withPicker: true });
    try {
      await vi.waitFor(() => expect(wrapper.text()).toContain(oldA.title));
      expect((await picker!.loadProjectTaskOptions(a.id)).taskOptions.map(({ id }) => id)).toEqual([oldA.id]);
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(2));
      const rawKey = userProjectsKeys.projectTasks(scope, b.id, b.accessScope);
      const independent = queryClient.fetchQuery({ queryKey: rawKey, queryFn: () => client.listProjectTasks(b.id), staleTime: 0 });
      const settled = vi.fn();
      const observed = independent.then(settled, settled);
      focusDiscovery.resolve([a, b]);
      await vi.waitFor(() => {
        expect(data.visibleProjects.value.map(({ id }) => id)).toEqual([b.id]);
        expect(client.listVisibleProjects).toHaveBeenCalledTimes(3);
      });
      expect(settled).not.toHaveBeenCalled();
      expect(wrapper.text()).not.toContain(oldA.title);
      expect(wrapper.text()).toContain(oldB.title);
      expect(queryClient.getQueryData<ProjectResponse[]>(userProjectsKeys.visibleProjects(scope))?.map(({ id }) => id)).toEqual([b.id]);
      expect(maySuggestHistoricalTask(queryClient.getQueryData(userProjectsKeys.taskLookupAccess(scope)), a, oldA.id)).toBe(false);
      await expect(picker!.loadProjectTaskOptions(a.id)).rejects.toThrow();
      correction.resolve([b]);
      readB.resolve([oldB]);
      await observed;
      await flushPromises();
      expect(listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([[a.id, b.id], [a.id]]);
      expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    } finally {
      wrapper.unmount();
    }
  });

  it.each(
    (["discovery", "tasks"] as const).flatMap((phase) =>
      (["success", "failure"] as const).map((outcome) => ({ phase, outcome })),
    ),
  )("preserves full manual intent and both waiters when focus supersedes $phase ($outcome)", async ({ phase, outcome }) => {
    const queryClient = createTestQueryClient();
    const a = createProject("project");
    const b = { ...createProject("own-time"), id: "project-2", name: "Project B" };
    const old = deferred<BatchProjectTasksResponse>();
    const oldDiscovery = deferred<ProjectResponse[]>();
    const focusDiscovery = deferred<ProjectResponse[]>();
    const replacement = deferred<BatchProjectTasksResponse>();
    const result = { results: [group(a, []), group(b, [])] };
    const listVisibleProjects = vi.fn<TimeEntriesClient["listVisibleProjects"]>()
      .mockResolvedValueOnce([a, b])
      .mockImplementationOnce(() => phase === "discovery" ? oldDiscovery.promise : Promise.resolve([a, b]))
      .mockImplementationOnce(() => focusDiscovery.promise);
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockResolvedValueOnce(result);
    if (phase === "tasks") listProjectTasksBatch.mockImplementationOnce(() => old.promise);
    listProjectTasksBatch.mockImplementationOnce(() => replacement.promise);
    const client = { listProjectTasksBatch, listVisibleProjects, listProjectTasks: vi.fn() } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });
    try {
      await vi.waitFor(() => expect(data.hasLoadedContent.value).toBe(true));
      const firstDone = vi.fn();
      const secondDone = vi.fn();
      const first = data.loadPage().then(firstDone);
      const second = data.loadPage().then(secondDone);
      await vi.waitFor(() => expect(listVisibleProjects).toHaveBeenCalledTimes(2));
      if (phase === "tasks") await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(2));
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await vi.waitFor(() => expect(listVisibleProjects).toHaveBeenCalledTimes(3));
      if (phase === "discovery") {
        oldDiscovery.resolve([a]);
        await flushPromises();
        expect(listProjectTasksBatch).toHaveBeenCalledTimes(1);
        expect(data.visibleProjects.value.map(({ id }) => id)).toEqual([a.id, b.id]);
        expect(firstDone).not.toHaveBeenCalled();
        expect(secondDone).not.toHaveBeenCalled();
      }
      focusDiscovery.resolve([a, b]);
      await vi.waitFor(() => expect(listProjectTasksBatch).toHaveBeenCalledTimes(phase === "discovery" ? 2 : 3));
      expect(listProjectTasksBatch.mock.calls.at(-1)?.[0]).toEqual([a.id, b.id]);
      expect(firstDone).not.toHaveBeenCalled();
      expect(secondDone).not.toHaveBeenCalled();
      if (outcome === "success") replacement.resolve(result);
      else replacement.reject(new Error("Replacement failed"));
      await Promise.all([first, second]);
      expect(firstDone).toHaveBeenCalledTimes(1);
      expect(secondDone).toHaveBeenCalledTimes(1);
      expect(data.requestErrorMessage.value).toBe(outcome === "failure" ? "Replacement failed" : null);
      old.resolve(result);
      await flushPromises();
      expect(data.requestErrorMessage.value).toBe(outcome === "failure" ? "Replacement failed" : null);
      expect(listProjectTasksBatch).toHaveBeenCalledTimes(phase === "discovery" ? 2 : 3);
      expect(client.listProjectTasks).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it("credits a failed same-focus task read once while batching only a newly visible independent group", async () => {
    const queryClient = createTestQueryClient();
    const a = createProject("project");
    const b = { ...createProject("own-time"), id: "project-2", name: "Project B" };
    const c = { ...createProject("project"), id: "project-3", name: "Project C" };
    const taskA = createTask("Task A", "project");
    const taskB = { ...createTask("Task B", "own-time"), projectId: b.id };
    const taskC = { ...createTask("Task C", "project"), projectId: c.id };
    const discovery = deferred<ProjectResponse[]>();
    const failedRead = deferred<TaskResponse[]>();
    const listProjectTasksBatch = vi.fn<TimeEntriesClient["listProjectTasksBatch"]>()
      .mockResolvedValueOnce({ results: [group(a, [taskA]), group(b, [taskB])] })
      .mockResolvedValueOnce({ results: [group(c, [taskC])] })
      .mockResolvedValueOnce({ results: [group(a, [taskA]), group(b, [taskB]), group(c, [taskC])] });
    const client = {
      listVisibleProjects: vi.fn<TimeEntriesClient["listVisibleProjects"]>()
        .mockResolvedValueOnce([a, b])
        .mockImplementationOnce(() => discovery.promise)
        .mockResolvedValue([a, b, c]),
      listProjectTasks: vi.fn<TimeEntriesClient["listProjectTasks"]>(() => failedRead.promise),
      listProjectTasksBatch,
    } as unknown as TimeEntriesClient;
    const { data, wrapper } = mountProjectsData({ client, queryClient });
    try {
      await vi.waitFor(() => expect(wrapper.text()).toContain(taskB.title));
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(2));
      const rawKey = userProjectsKeys.projectTasks(scope, b.id, b.accessScope);
      const independent = queryClient.fetchQuery({
        queryKey: rawKey,
        queryFn: () => client.listProjectTasks(b.id),
        staleTime: 0,
      });
      const rejected = expect(independent).rejects.toThrow("Same-focus failure");
      failedRead.reject(new Error("Same-focus failure"));
      await rejected;
      discovery.resolve([a, b, c]);
      await vi.waitFor(() => expect(wrapper.text()).toContain(taskC.title));
      expect(wrapper.text()).toContain(taskA.title);
      expect(wrapper.text()).toContain(taskB.title);
      expect(data.taskLoadErrors.value[b.id]).toBe("Same-focus failure");
      expect(listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([[a.id, b.id], [c.id]]);
      expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
      await data.loadPage();
      expect(data.taskLoadErrors.value[b.id]).toBeUndefined();
      expect(data.requestErrorMessage.value).toBeNull();
      expect(listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([[a.id, b.id], [c.id], [a.id, b.id, c.id]]);
      expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    } finally {
      wrapper.unmount();
    }
  });

});
