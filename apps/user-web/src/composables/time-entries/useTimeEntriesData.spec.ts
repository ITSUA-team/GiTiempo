import { flushPromises, mount } from "@vue/test-utils";
import type {
  ProjectResponse,
  TimeEntryListResponse,
  TimeEntryResponse,
} from "@gitiempo/shared";
import { computed, defineComponent, h, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useProjectsData } from "@/composables/projects/useProjectsData";
import { useTimeEntriesData } from "./useTimeEntriesData";
import { timeEntriesKeys, userProjectsKeys, type UserServerStateScope } from "@/lib/query-keys";
import type { TimeEntriesClient } from "@/services/time-entries-client";
import { createTestQueryClient, createTestQueryPlugin } from "@/test/query-client";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });

  return { promise, resolve };
}

function entries(
  search: string,
  total: number,
  items: TimeEntryResponse[] = [],
): TimeEntryListResponse {
  return {
    items,
    meta: { limit: 20, page: 1, total, totalPages: 1 },
  };
}

function project(id: string): ProjectResponse {
  return { id } as ProjectResponse;
}

function entry(projectId: string): TimeEntryResponse {
  return { id: `entry-${projectId}`, projectId } as TimeEntryResponse;
}

describe("useTimeEntriesData", () => {
  afterEach(() => vi.useRealTimers());

  it("reuses fresh entries, refreshes stale retained entries, and expires inactive entries", async () => {
    vi.useFakeTimers();
    const queryClient = createTestQueryClient();
    const scope = { userId: "user-1", workspaceId: "workspace-1" };
    const client = {
      listOwnEntries: vi.fn(async () => entries("A", 1)),
      listVisibleProjects: vi.fn(async () => []),
    } as unknown as TimeEntriesClient;
    let data!: ReturnType<typeof useTimeEntriesData>;
    // eslint-disable-next-line vue/one-component-per-file
    const Host = defineComponent({
      setup() {
        data = useTimeEntriesData({
          client,
          enabled: computed(() => true),
          entryListQuery: computed(() => ({ limit: 20, page: 1 })),
          scope: computed(() => scope),
        });
        return () => h("div", String(data.totalRecords.value));
      },
    });
    const render = () => mount(Host, { global: { plugins: [createTestQueryPlugin(queryClient)] } });
    let wrapper = render();
    await flushPromises();
    expect(client.listOwnEntries).toHaveBeenCalledTimes(1);
    wrapper.unmount();

    await vi.advanceTimersByTimeAsync(29_000);
    wrapper = render();
    expect(data.hasLoadedEntries.value).toBe(true);
    await flushPromises();
    expect(client.listOwnEntries).toHaveBeenCalledTimes(1);
    // Ordinary remounts reuse successful visibility results, including empty ones.
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
    wrapper.unmount();

    await vi.advanceTimersByTimeAsync(1_001);
    wrapper = render();
    expect(data.hasLoadedEntries.value).toBe(true);
    expect(data.isLoadingEntries.value).toBe(false);
    await flushPromises();
    expect(client.listOwnEntries).toHaveBeenCalledTimes(2);
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
    wrapper.unmount();

    await vi.advanceTimersByTimeAsync(300_001);
    expect(queryClient.getQueriesData({ queryKey: timeEntriesKeys.all(scope) })).toEqual([]);
    wrapper = render();
    expect(data.hasLoadedEntries.value).toBe(false);
    await flushPromises();
    expect(client.listOwnEntries).toHaveBeenCalledTimes(3);
    wrapper.unmount();
    queryClient.clear();
  });

  it("reuses the authorized scope's list on remount after switching workspaces", async () => {
    const queryClient = createTestQueryClient();
    const scopeA = { userId: "user-1", workspaceId: "workspace-a" };
    const scopeB = { userId: "user-1", workspaceId: "workspace-b" };
    const scope = ref<UserServerStateScope>(scopeA);
    const client = {
      listOwnEntries: vi.fn(async () => scope.value.workspaceId === scopeA.workspaceId
        ? entries("", 1, [entry("project-a")])
        : entries("", 2, [entry("project-b")])),
      listVisibleProjects: vi.fn(async () => scope.value.workspaceId === scopeA.workspaceId
        ? [project("project-a")]
        : [project("project-b")]),
    } as unknown as TimeEntriesClient;
    let data!: ReturnType<typeof useTimeEntriesData>;
    // eslint-disable-next-line vue/one-component-per-file
    const Host = defineComponent({
      setup() {
        data = useTimeEntriesData({
          client,
          enabled: computed(() => true),
          entryListQuery: computed(() => ({ limit: 20, page: 1 })),
          scope: computed(() => scope.value),
        });
        return () => h("div", data.entries.value.map((item) => item.id).join(","));
      },
    });
    const render = () => mount(Host, { global: { plugins: [createTestQueryPlugin(queryClient)] } });

    let wrapper = render();
    await flushPromises();
    expect(wrapper.text()).toBe("entry-project-a");
    expect(client.listOwnEntries).toHaveBeenCalledTimes(1);

    scope.value = scopeB;
    expect(data.entries.value).toEqual([]);
    await flushPromises();
    expect(wrapper.text()).toBe("entry-project-b");
    expect(client.listOwnEntries).toHaveBeenCalledTimes(2);

    queryClient.setQueryData(userProjectsKeys.visibleProjects(scopeB), []);
    await flushPromises();
    expect(wrapper.text()).toBe("entry-project-b");
    expect(client.listOwnEntries).toHaveBeenCalledTimes(3);
    wrapper.unmount();

    wrapper = render();
    expect(data.hasLoadedEntries.value).toBe(true);
    expect(wrapper.text()).toBe("entry-project-b");
    await flushPromises();
    expect(client.listOwnEntries).toHaveBeenCalledTimes(3);

    scope.value = scopeA;
    expect(data.entries.value).toEqual([]);
    await flushPromises();
    expect(wrapper.text()).toBe("entry-project-a");
    expect(client.listOwnEntries).toHaveBeenCalledTimes(3);

    scope.value = scopeB;
    await flushPromises();
    expect(wrapper.text()).toBe("entry-project-b");
    expect(client.listOwnEntries).toHaveBeenCalledTimes(3);
    wrapper.unmount();
    queryClient.clear();
  });

  it.each([
    { projectList: [] as ProjectResponse[] },
    { projectList: [{ id: "project-a", isActive: true, accessScope: "project" } as ProjectResponse] },
  ])(
    "shares Projects and Time Entries visibility data on ordinary route return (%j)",
    async ({ projectList }) => {
      vi.useFakeTimers();
      const queryClient = createTestQueryClient();
      const scope = computed<UserServerStateScope>(() => ({
        userId: "user-1",
        workspaceId: "workspace-1",
      }));
      const enabled = computed(() => true);
      const client = {
        listOwnEntries: vi.fn(async () => entries("", 0)),
        listVisibleProjects: vi.fn(async () => projectList),
        listProjectTasks: vi.fn(async () => []),
        listProjectTasksBatch: vi.fn<TimeEntriesClient["listProjectTasksBatch"]>(async (projectIds) => ({
          results: projectIds.map((projectId) => ({ projectId, accessScope: "project", tasks: [] })),
        })),
      } as unknown as TimeEntriesClient;
      const renderProjects = () => mount(
        // eslint-disable-next-line vue/one-component-per-file
        defineComponent({
          setup() {
            useProjectsData({
              client, enabled, scope,
              onLoadProjectsError: vi.fn(),
              onLoadTasksError: vi.fn(),
            });
            return () => h("div");
          },
        }),
        { global: { plugins: [createTestQueryPlugin(queryClient)] } },
      );
      let data!: ReturnType<typeof useTimeEntriesData>;
      const renderEntries = () => mount(
        // eslint-disable-next-line vue/one-component-per-file
        defineComponent({
          setup() {
            data = useTimeEntriesData({
              client, enabled, scope,
              entryListQuery: computed(() => ({ limit: 20, page: 1 })),
            });
            return () => h("div");
          },
        }),
        { global: { plugins: [createTestQueryPlugin(queryClient)] } },
      );

      let wrapper = renderProjects();
      await flushPromises();
      expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
      wrapper.unmount();

      await vi.advanceTimersByTimeAsync(29_999);
      wrapper = renderEntries();
      await flushPromises();
      await expect(data.ensureProjectsLoaded()).resolves.toEqual(projectList);
      expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
      wrapper.unmount();

      wrapper = renderProjects();
      await flushPromises();
      expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
      wrapper.unmount();

      await vi.advanceTimersByTimeAsync(1);
      wrapper = renderEntries();
      await flushPromises();
      expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
      await data.ensureProjectsLoaded(true);
      expect(client.listVisibleProjects).toHaveBeenCalledTimes(3);
      wrapper.unmount();
      queryClient.clear();
    },
  );

  it("keeps the latest A→B→C result and drops pending results from an old scope", async () => {
    const queryClient = createTestQueryClient();
    const filter = ref<string | undefined>("A");
    const scope = ref<UserServerStateScope>({ userId: "user-1", workspaceId: "workspace-1" });
    const reads = new Map<string, ReturnType<typeof deferred<TimeEntryListResponse>>>();
    const client = {
      listOwnEntries: vi.fn((query: { search?: string }) => {
        const key = `${scope.value.workspaceId}:${query.search}`;
        const next = deferred<TimeEntryListResponse>();
        reads.set(key, next);
        return next.promise;
      }),
      listVisibleProjects: vi.fn(async () => []),
    } as unknown as TimeEntriesClient;
    let data!: ReturnType<typeof useTimeEntriesData>;
    // eslint-disable-next-line vue/one-component-per-file
    const Host = defineComponent({
      setup() {
        data = useTimeEntriesData({
          client,
          enabled: computed(() => true),
          entryListQuery: computed(() => ({ limit: 20, page: 1, search: filter.value })),
          scope: computed(() => scope.value),
        });
        return () => h("div", `${data.totalRecords.value}:${data.isShowingPreviousEntries.value}`);
      },
    });
    const wrapper = mount(Host, { global: { plugins: [createTestQueryPlugin(queryClient)] } });

    await vi.waitFor(() => expect(reads.has("workspace-1:A")).toBe(true));
    reads.get("workspace-1:A")?.resolve(entries("A", 1));
    await flushPromises();
    expect(wrapper.text()).toBe("1:false");

    filter.value = "B";
    await nextTick();
    await vi.waitFor(() => expect(reads.has("workspace-1:B")).toBe(true));
    expect(wrapper.text()).toBe("1:true");

    filter.value = "C";
    await nextTick();
    await vi.waitFor(() => expect(reads.has("workspace-1:C")).toBe(true));
    reads.get("workspace-1:C")?.resolve(entries("C", 3));
    await flushPromises();
    expect(wrapper.text()).toBe("3:false");

    reads.get("workspace-1:B")?.resolve(entries("B", 2));
    await flushPromises();
    expect(wrapper.text()).toBe("3:false");

    filter.value = "scope-pending";
    await nextTick();
    await vi.waitFor(() => expect(reads.has("workspace-1:scope-pending")).toBe(true));
    scope.value = { userId: "user-1", workspaceId: "workspace-2" };
    await nextTick();
    await vi.waitFor(() => expect(reads.has("workspace-2:scope-pending")).toBe(true));
    await flushPromises();
    expect(wrapper.text()).toBe("0:false");
    reads.get("workspace-1:scope-pending")?.resolve(entries("scope-pending", 9));
    await flushPromises();
    expect(data.hasLoadedEntries.value).toBe(false);
    reads.get("workspace-2:scope-pending")?.resolve(entries("scope-pending", 4));
    await flushPromises();
    expect(wrapper.text()).toBe("4:false");
    wrapper.unmount();
  });

  it("supersedes delayed entries after an authoritative visibility refresh revokes their project", async () => {
    const queryClient = createTestQueryClient();
    const revokedProjectsRead = deferred<ProjectResponse[]>();
    const entryRead = deferred<TimeEntryListResponse>();
    const currentRead = deferred<TimeEntryListResponse>();
    const client = {
      listOwnEntries: vi.fn()
        .mockReturnValueOnce(entryRead.promise)
        .mockReturnValueOnce(currentRead.promise),
      listVisibleProjects: vi
        .fn()
        .mockResolvedValueOnce([project("project-a")])
        .mockImplementationOnce(() => revokedProjectsRead.promise),
    } as unknown as TimeEntriesClient;
    let data!: ReturnType<typeof useTimeEntriesData>;
    // eslint-disable-next-line vue/one-component-per-file
    const Host = defineComponent({
      setup() {
        data = useTimeEntriesData({
          client,
          enabled: computed(() => true),
          entryListQuery: computed(() => ({ limit: 20, page: 1 })),
          scope: computed(() => ({ userId: "user-1", workspaceId: "workspace-1" })),
        });
        return () => h("div", `${data.entries.value.length}:${data.totalRecords.value}`);
      },
    });
    const render = () => mount(Host, { global: { plugins: [createTestQueryPlugin(queryClient)] } });
    const wrapper = render();

    await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(1));
    await expect(data.ensureProjectsLoaded()).resolves.toEqual([project("project-a")]);

    const visibilityRefresh = data.ensureProjectsLoaded(true);
    await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(2));
    revokedProjectsRead.resolve([]);
    await visibilityRefresh;
    entryRead.resolve(entries("", 1, [entry("project-a")]));
    await flushPromises();

    expect(data.entries.value).toEqual([]);
    expect(data.totalRecords.value).toBe(0);
    expect(wrapper.text()).toBe("0:0");
    expect(client.listOwnEntries).toHaveBeenCalledTimes(2);
    currentRead.resolve(entries("", 1, [entry("project-a")]));
    await flushPromises();
    expect(wrapper.text()).toBe("1:1");
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
    expect(client.listOwnEntries).toHaveBeenCalledTimes(2);
    wrapper.unmount();
    queryClient.clear();
  });

  it("tracks revocation while Time Entries is unmounted and resets visibility history on session clear", async () => {
    const queryClient = createTestQueryClient();
    const scope = { userId: "user-1", workspaceId: "workspace-1" };
    const currentRead = deferred<TimeEntryListResponse>();
    const client = {
      listOwnEntries: vi.fn(async () => entries("", 1, [entry("project-a")])),
      listVisibleProjects: vi.fn(async () => [project("project-a")]),
    } as unknown as TimeEntriesClient;
    let data!: ReturnType<typeof useTimeEntriesData>;
    // eslint-disable-next-line vue/one-component-per-file
    const Host = defineComponent({
      setup() {
        data = useTimeEntriesData({
          client,
          enabled: computed(() => true),
          entryListQuery: computed(() => ({ limit: 20, page: 1 })),
          scope: computed(() => scope),
        });
        return () => h("div", String(data.entries.value.length));
      },
    });
    const render = () => mount(Host, { global: { plugins: [createTestQueryPlugin(queryClient)] } });
    let wrapper = render();
    await flushPromises();
    expect(wrapper.text()).toBe("1");
    wrapper.unmount();

    // Another page or the timer may replace the shared visibility result
    // while no Time Entries observer is mounted.
    await queryClient.fetchQuery({
      queryKey: userProjectsKeys.visibleProjects(scope),
      queryFn: async () => [] as ProjectResponse[],
      staleTime: 0,
    });
    vi.mocked(client.listOwnEntries).mockReturnValueOnce(currentRead.promise);
    wrapper = render();
    await flushPromises();
    expect(wrapper.text()).toBe("0");
    expect(client.listOwnEntries).toHaveBeenCalledTimes(2);
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);

    currentRead.resolve(entries("", 1, [entry("project-a")]));
    await flushPromises();
    expect(wrapper.text()).toBe("1");
    expect(client.listOwnEntries).toHaveBeenCalledTimes(2);
    wrapper.unmount();

    // The authoritative historical row is reusable under the new revision.
    wrapper = render();
    await flushPromises();
    expect(wrapper.text()).toBe("1");
    expect(client.listOwnEntries).toHaveBeenCalledTimes(2);
    wrapper.unmount();

    await queryClient.fetchQuery({
      queryKey: userProjectsKeys.visibleProjects(scope),
      queryFn: async () => [project("project-a")],
      staleTime: 0,
    });
    await queryClient.fetchQuery({
      queryKey: userProjectsKeys.visibleProjects(scope),
      queryFn: async () => [] as ProjectResponse[],
      staleTime: 0,
    });
    queryClient.clear();
    vi.mocked(client.listVisibleProjects).mockResolvedValue([]);
    wrapper = render();
    await flushPromises();
    // An authoritative own-entry response can contain historical projects
    // that were never observed being revoked in this session.
    expect(wrapper.text()).toBe("1");
    wrapper.unmount();
    queryClient.clear();
  });

  it("keeps authorized mixed-page rows and server pagination during visibility reconciliation", async () => {
    const queryClient = createTestQueryClient();
    const scope = { userId: "user-1", workspaceId: "workspace-1" };
    const firstReconciliation = deferred<TimeEntryListResponse>();
    const secondReconciliation = deferred<TimeEntryListResponse>();
    const thirdReconciliation = deferred<TimeEntryListResponse>();
    const original = {
      items: [entry("project-a"), entry("project-b"), entry("project-c")],
      meta: { limit: 3, page: 1, total: 9, totalPages: 3 },
    };
    const client = {
      listOwnEntries: vi.fn()
        .mockResolvedValueOnce(original)
        .mockReturnValueOnce(firstReconciliation.promise)
        .mockReturnValueOnce(secondReconciliation.promise)
        .mockReturnValueOnce(thirdReconciliation.promise),
      listVisibleProjects: vi.fn(async () => [project("project-a"), project("project-b"), project("project-c")]),
    } as unknown as TimeEntriesClient;
    let data!: ReturnType<typeof useTimeEntriesData>;
    const wrapper = mount(
      // eslint-disable-next-line vue/one-component-per-file
      defineComponent({
        setup() {
          data = useTimeEntriesData({
            client,
            enabled: computed(() => true),
            entryListQuery: computed(() => ({ limit: 3, page: 1 })),
            scope: computed(() => scope),
          });
          return () => h("div", String(data.entries.value.length));
        },
      }),
      { global: { plugins: [createTestQueryPlugin(queryClient)] } },
    );
    await flushPromises();
    expect(data.entries.value).toEqual(original.items);

    vi.mocked(client.listVisibleProjects).mockResolvedValueOnce([project("project-b"), project("project-c")]);
    await data.ensureProjectsLoaded(true);
    await flushPromises();
    expect(data.entries.value).toEqual([entry("project-b"), entry("project-c")]);
    expect(data.entriesMeta.value).toEqual(original.meta);
    expect(data.isRefreshingEntries.value).toBe(true);
    expect(data.isShowingPreviousEntries.value).toBe(true);

    // A fresh own-entry API result authorizes personal historical records.
    firstReconciliation.resolve(original);
    await flushPromises();
    expect(data.entries.value).toEqual(original.items);
    expect(data.entriesMeta.value).toEqual(original.meta);
    expect(data.isShowingPreviousEntries.value).toBe(false);

    vi.mocked(client.listVisibleProjects).mockResolvedValueOnce([project("project-c")]);
    await data.ensureProjectsLoaded(true);
    await flushPromises();
    // Project A's history was confirmed at the preceding revision.
    expect(data.entries.value).toEqual([entry("project-a"), entry("project-c")]);
    expect(data.entriesMeta.value).toEqual(original.meta);
    expect(client.listOwnEntries).toHaveBeenCalledTimes(3);

    vi.mocked(client.listVisibleProjects).mockResolvedValueOnce([]);
    await data.ensureProjectsLoaded(true);
    await flushPromises();
    expect(data.entries.value).toEqual([entry("project-a")]);
    expect(data.entriesMeta.value).toEqual(original.meta);
    expect(client.listOwnEntries).toHaveBeenCalledTimes(4);
    secondReconciliation.resolve(original);
    await flushPromises();
    expect(data.entries.value).toEqual([entry("project-a")]);
    thirdReconciliation.resolve(original);
    await flushPromises();
    expect(data.entries.value).toEqual(original.items);
    expect(data.isShowingPreviousEntries.value).toBe(false);
    wrapper.unmount();
    queryClient.clear();
  });
});
