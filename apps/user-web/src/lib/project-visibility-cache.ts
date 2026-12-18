import type { ProjectResponse } from "@gitiempo/shared";
import { isApiErrorStatus } from "@gitiempo/web-shared/http";
import type { QueryClient } from "@tanstack/vue-query";
import { getScopeKey, readVisibleProjectsQueryKey, userProjectsKeys } from "./query-keys";

export interface ProjectVisibilityHistory {
  scopeKey: string;
  visibleIds: string[];
  revision: number;
  revokedAt: Record<string, number>;
}

export function trackProjectVisibility(queryClient: QueryClient): void {
  queryClient.setQueryDefaults(
    ["user-web", {}, "project-visibility-history"],
    { gcTime: Infinity },
  );

  // Track the accepted cache result even while Time Entries is unmounted.
  // Project and timer consumers can both refresh this shared collection.
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated") return;
    const { queryKey, state } = event.query;
    const requestScope = readVisibleProjectsQueryKey(queryKey);
    if (!requestScope) return;
    const denied = event.action.type === "error" && isApiErrorStatus(state.error, [403, 404]);
    if (!denied && (event.action.type !== "success" || !Array.isArray(state.data))) return;
    const key = userProjectsKeys.visibilityHistory(requestScope);
    const previous = queryClient.getQueryData<ProjectVisibilityHistory>(key);
    const next = denied ? [] : (state.data as ProjectResponse[]).map((project) => project.id);
    const visible = new Set(next);
    const removed = (previous?.visibleIds ?? []).filter((id) => !visible.has(id));
    const revision = (previous?.revision ?? 0) + (removed.length ? 1 : 0);
    const revokedAt = new Map(Object.entries(previous?.revokedAt ?? {}));

    for (const id of removed) revokedAt.set(id, revision);
    for (const id of visible) revokedAt.delete(id);

    queryClient.setQueryData<ProjectVisibilityHistory>(key, {
      scopeKey: getScopeKey(requestScope),
      visibleIds: next,
      revision,
      revokedAt: Object.fromEntries(revokedAt),
    });
  });
}
