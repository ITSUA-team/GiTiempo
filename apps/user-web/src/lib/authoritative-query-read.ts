import type { Query, QueryClient } from "@tanstack/vue-query";

import type { EligibleLastEntryRefreshWave } from "./query-keys";

interface AuthoritativeRead {
  type: "success" | "error";
  revision: number;
  version: number;
  promise: Promise<unknown> | undefined;
}

interface ReadHistory {
  revision: number;
  reads: WeakMap<Query, AuthoritativeRead>;
}

const histories = new WeakMap<QueryClient, ReadHistory>();
let nextWaveId = 0;

function getHistory(queryClient: QueryClient): ReadHistory {
  const existing = histories.get(queryClient);
  if (existing) return existing;

  const history: ReadHistory = { revision: 0, reads: new WeakMap() };
  histories.set(queryClient, history);
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated") return;
    const { action, query } = event;

    if (action.type === "error" || (action.type === "success" && !action.manual)) {
      const promise = query.promise ? new WeakRef(query.promise) : undefined;
      history.reads.set(query, {
        type: action.type,
        revision: ++history.revision,
        version: action.type === "success" ? query.state.dataUpdateCount : query.state.errorUpdateCount,
        // Keep the fetch identity without retaining a second copy of its raw response.
        get promise() { return promise?.deref(); },
      });
    } else if (action.type === "fetch" || action.type === "invalidate" ||
      (action.type === "success" && action.manual)) {
      history.reads.delete(query);
    }
  });
  return history;
}

export function captureAuthoritativeReadRevision(queryClient: QueryClient): number {
  return getHistory(queryClient).revision;
}

export function trackAuthoritativeReads(queryClient: QueryClient): void {
  getHistory(queryClient);
}

export function captureAuthoritativeReadWave(queryClient: QueryClient) {
  return {
    authoritativeReadRevision: captureAuthoritativeReadRevision(queryClient),
    waveId: ++nextWaveId,
  };
}

export function getAuthoritativeRead(queryClient: QueryClient, query: Query): AuthoritativeRead | null {
  const result = getHistory(queryClient).reads.get(query);
  if (!result || query.state.fetchStatus !== "idle") return null;
  if (result.type === "success") {
    return query.state.status === "success" && !query.state.isInvalidated &&
      query.state.data !== undefined && result.version === query.state.dataUpdateCount
      ? result : null;
  }
  return query.state.status === "error" && result.version === query.state.errorUpdateCount
    ? result : null;
}

export function getAuthoritativeWaveRead(
  queryClient: QueryClient,
  query: Query,
  wave: EligibleLastEntryRefreshWave,
): AuthoritativeRead["type"] | null {
  const result = getAuthoritativeRead(queryClient, query);
  if (!result || result.revision <= wave.authoritativeReadRevision) return null;
  if (!wave.capturesAllDependencies && !(query.queryHash in wave.queryVersions)) return null;

  // The settled query no longer exposes its in-flight promise. Keep the
  // accepted read's identity so a pre-wave fetch cannot satisfy the check.
  const preexisting = wave.preexistingFetches?.[query.queryHash];
  return preexisting && result.promise === preexisting ? null : result.type;
}
