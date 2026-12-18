import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@gitiempo/web-shared/http";
import { createTestQueryClient } from "@/test/query-client";
import { getScopeKey, timerGithubKeys, timerKeys, userProjectsKeys } from "./query-keys";
import type { ProjectVisibilityHistory } from "./project-visibility-cache";

describe("project visibility history", () => {
  it.each([403, 404])("clears denied project data and dependent caches on %i without affecting other scopes", async (status) => {
    const client = createTestQueryClient();
    const scope = { userId: "user", workspaceId: "workspace" };
    const other = { ...scope, workspaceId: "other" };
    const visibleKey = userProjectsKeys.visibleProjects(scope);
    const historyKey = userProjectsKeys.visibilityHistory(scope);
    const projects = [{ id: "project", isActive: true }];
    const dependentKeys = (s: typeof scope) => [
      userProjectsKeys.projectTasks(s, "project", "project"),
      userProjectsKeys.projectTasks(s, "project", "own-time"),
      timerKeys.projectTaskOptions(s, "project", "project"),
      timerGithubKeys.repositoryIssuePage(s, "project", null),
    ];
    const fail = (httpStatus: number) => client.fetchQuery({
      queryKey: visibleKey,
      queryFn: async () => { throw new ApiError("Request failed", { status: httpStatus }); },
      staleTime: 0,
    });
    try {
      client.setQueryData(visibleKey, projects);
      client.setQueryData(userProjectsKeys.visibleProjects(other), projects);
      for (const key of [...dependentKeys(scope), ...dependentKeys(other)]) {
        client.setQueryData(key, [{ id: "task" }]);
      }
      await expect(fail(503)).rejects.toThrow("Request failed");
      expect(client.getQueryData(visibleKey)).toEqual(projects);
      expect(client.getQueryData(historyKey)).toMatchObject({ visibleIds: ["project"], revision: 0 });
      for (const key of dependentKeys(scope)) expect(client.getQueryData(key)).toBeDefined();

      await expect(fail(status)).rejects.toThrow("Request failed");
      expect(client.getQueryState(visibleKey)).toMatchObject({
        status: "error", data: undefined, dataUpdatedAt: 0,
      });
      expect(client.getQueryData(historyKey)).toMatchObject({
        visibleIds: [], revision: 1, revokedAt: { project: 1 },
      });
      for (const key of dependentKeys(scope)) expect(client.getQueryState(key)).toBeUndefined();
      expect(client.getQueryData(userProjectsKeys.visibleProjects(other))).toEqual(projects);
      for (const key of dependentKeys(other)) expect(client.getQueryData(key)).toBeDefined();

      await expect(fail(status)).rejects.toThrow("Request failed");
      expect(client.getQueryData(historyKey)).toMatchObject({ revision: 1 });
      await client.fetchQuery({ queryKey: visibleKey, queryFn: async () => projects });
      expect(client.getQueryData(visibleKey)).toEqual(projects);
      expect(client.getQueryData(historyKey)).toMatchObject({
        visibleIds: ["project"], revision: 1, revokedAt: {},
      });
    } finally {
      client.clear();
    }
  });

  it("does not restore a removed task cache when a pending lookup finishes after denial", async () => {
    const client = createTestQueryClient();
    const scope = { userId: "user", workspaceId: "workspace" };
    const visibleKey = userProjectsKeys.visibleProjects(scope);
    const tasksKey = userProjectsKeys.projectTasks(scope, "project", "project");
    let resolveTasks!: (tasks: { id: string }[]) => void;
    try {
      client.setQueryData(visibleKey, [{ id: "project", isActive: true }]);
      const pending = client.fetchQuery({
        queryKey: tasksKey,
        queryFn: () => new Promise<{ id: string }[]>((resolve) => { resolveTasks = resolve; }),
      }).catch(() => undefined);
      await expect(client.fetchQuery({
        queryKey: visibleKey,
        queryFn: async () => { throw new ApiError("Denied", { status: 403 }); },
        staleTime: 0,
      })).rejects.toThrow("Denied");
      resolveTasks([{ id: "formerly-visible" }]);
      await pending;
      expect(client.getQueryState(tasksKey)).toBeUndefined();
    } finally {
      client.clear();
    }
  });

  it("tracks only disappeared projects, retains revocations for the session, and isolates scopes", async () => {
    vi.useFakeTimers();
    const client = createTestQueryClient();
    const scope = { userId: "user", workspaceId: "workspace" };
    const other = { ...scope, userId: "other-user" };
    const visibleKey = userProjectsKeys.visibleProjects(scope);
    const historyKey = userProjectsKeys.visibilityHistory(scope);
    try {
      client.setQueryData(visibleKey, [{ id: "active", isActive: true }, { id: "inactive", isActive: false }]);
      client.setQueryData(visibleKey, [{ id: "inactive", isActive: false }]);
      expect(client.getQueryData<ProjectVisibilityHistory>(historyKey)).toEqual({
        scopeKey: getScopeKey(scope),
        visibleIds: ["inactive"],
        revision: 1,
        revokedAt: { active: 1 },
      });
      client.setQueryData(visibleKey, [{ id: "inactive", isActive: false }]);
      expect(client.getQueryData<ProjectVisibilityHistory>(historyKey)?.revision).toBe(1);
      client.setQueryData(userProjectsKeys.visibleProjects(other), [{ id: "active", isActive: true }]);
      expect(client.getQueryData<ProjectVisibilityHistory>(historyKey)?.revokedAt).toEqual({ active: 1 });

      await vi.advanceTimersByTimeAsync(300_001);
      expect(client.getQueryData(visibleKey)).toBeUndefined();
      expect(client.getQueryData<ProjectVisibilityHistory>(historyKey)?.revokedAt).toEqual({ active: 1 });
      client.clear();
      expect(client.getQueryData(historyKey)).toBeUndefined();
    } finally {
      client.clear();
      vi.useRealTimers();
    }
  });
});
