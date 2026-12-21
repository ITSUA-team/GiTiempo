import { flushPromises, mount } from "@vue/test-utils";
import type { ProjectResponse, TaskResponse } from "@gitiempo/shared";
import { ApiError } from "@gitiempo/web-shared/http";
import { focusManager } from "@tanstack/vue-query";
import { computed, defineComponent, h, ref, type Ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useProjectsData } from "./useProjectsData";
import { userProjectsKeys, type UserServerStateScope } from "@/lib/query-keys";
import type { TimeEntriesClient } from "@/services/time-entries-client";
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

function mountProjectsData(input: {
  client: TimeEntriesClient;
  onLoadTasksError?: (message: string) => void;
  queryClient: ReturnType<typeof createTestQueryClient>;
  currentScope?: Ref<UserServerStateScope>;
}) {
  let data!: ReturnType<typeof useProjectsData>;
  const Host = defineComponent({
    setup() {
      data = useProjectsData({
        client: input.client,
        enabled: computed(() => true),
        onLoadProjectsError: () => undefined,
        onLoadTasksError: input.onLoadTasksError ?? (() => undefined),
        scope: computed(() => input.currentScope?.value ?? scope),
      });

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

  return { data, wrapper };
}

describe("useProjectsData", () => {
  afterEach(() => {
    focusManager.setFocused(undefined);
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
    // Match the timer's replacement of a visibility read predating focus.
    const projectsKey = userProjectsKeys.visibleProjects(scope);
    await queryClient.cancelQueries({ queryKey: projectsKey, exact: true });
    const replacement = queryClient.fetchQuery({
      queryKey: projectsKey,
      queryFn: () => client.listVisibleProjects(),
      staleTime: 0,
    });
    await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(3));
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    resolveFocusProjects([]);
    await replacement;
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
        .mockResolvedValue([createTask("Current task", "own-time")]),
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
});
