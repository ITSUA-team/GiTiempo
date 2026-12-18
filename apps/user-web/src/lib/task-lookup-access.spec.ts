import type { ProjectResponse } from "@gitiempo/shared";
import { ApiError } from "@gitiempo/web-shared/http";
import { describe, expect, it } from "vitest";

import { createTestQueryClient } from "@/test/query-client";
import { userProjectsKeys } from "./query-keys";
import { maySuggestHistoricalTask, type TaskLookupAccess } from "./task-lookup-access";

describe("historical task lookup access", () => {
  it("retains authoritative denial and omission across removal, permits recovery, and scopes the verdict", async () => {
    const client = createTestQueryClient();
    const scope = { userId: "user", workspaceId: "workspace" };
    const other = { ...scope, workspaceId: "other" };
    const project = { id: "project", accessScope: "project" } as ProjectResponse;
    const narrower = { ...project, accessScope: "own-time" } as ProjectResponse;
    const listKey = userProjectsKeys.projectTasks(scope, project.id, project.accessScope);
    const accessKey = userProjectsKeys.taskLookupAccess(scope);
    const allowed = (id: string, p = project, createdAt?: string) =>
      maySuggestHistoricalTask(client.getQueryData<TaskLookupAccess>(accessKey), p, id, createdAt);
    const acceptList = (...ids: string[]) => client.fetchQuery({
      queryKey: listKey,
      queryFn: async () => ids.map((id) => ({ id })),
      staleTime: 0,
    });

    try {
      expect(allowed("task")).toBe(true);
      await acceptList("task");
      expect(allowed("task")).toBe(true);
      expect(allowed("omitted")).toBe(false);
      expect(allowed("new", project, new Date(Date.now() + 1000).toISOString())).toBe(true);
      await expect(client.fetchQuery({
        queryKey: listKey,
        queryFn: () => Promise.reject(new ApiError("Denied", { status: 403 })),
        staleTime: 0,
      })).rejects.toThrow("Denied");
      expect(allowed("task")).toBe(false);
      expect(allowed("task", narrower)).toBe(true);
      expect(client.getQueryData(userProjectsKeys.taskLookupAccess(other))).toBeUndefined();
      client.removeQueries({ queryKey: listKey });
      expect(allowed("task")).toBe(false);
      await expect(client.fetchQuery({
        queryKey: listKey,
        queryFn: () => Promise.reject(new ApiError("Unavailable", { status: 503 })),
        staleTime: 0,
      })).rejects.toThrow("Unavailable");
      expect(allowed("task")).toBe(false);
      await acceptList("task");
      expect(allowed("task")).toBe(true);

      const detailKey = [...userProjectsKeys.all(scope), "task", "task"];
      await expect(client.fetchQuery({
        queryKey: detailKey,
        queryFn: () => Promise.reject(new ApiError("Missing", { status: 404 })),
      })).rejects.toThrow("Missing");
      expect(allowed("task")).toBe(false);
      client.setQueryData(listKey, [{ id: "task" }, { id: "unrelated-updated-task" }]);
      expect(allowed("task")).toBe(false);
      await acceptList("task");
      expect(allowed("task")).toBe(true);
      await acceptList();
      expect(allowed("task", project, new Date(Date.now() + 1000).toISOString())).toBe(false);
      await acceptList("task");
      expect(allowed("task")).toBe(true);

      client.clear();
      expect(client.getQueryData(accessKey)).toBeUndefined();
    } finally {
      client.clear();
    }
  });
});
