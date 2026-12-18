import { describe, expect, it, vi } from "vitest";
import { createTestQueryClient } from "@/test/query-client";
import { getScopeKey, userProjectsKeys } from "./query-keys";
import type { ProjectVisibilityHistory } from "./project-visibility-cache";

describe("project visibility history", () => {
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
