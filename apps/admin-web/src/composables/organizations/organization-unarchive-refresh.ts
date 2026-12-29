import type { QueryClient } from '@tanstack/vue-query';

import { invalidateQueryKeys } from '@/composables/query';
import {
  adminMutationInvalidationKeys,
  adminOrganizationsKeys,
  type AdminServerStateScope,
} from '@/lib/query-keys';

type RestoreListener = (scope: AdminServerStateScope, organizationId: string) => void;

// Local Projects reads live outside the query cache. Keep the signal on the
// QueryClient so a response from a disposed visit reaches a current visit
// without leaking between app instances.
const listeners = new WeakMap<QueryClient, Set<RestoreListener>>();

export function subscribeToOrganizationUnarchive(
  queryClient: QueryClient,
  listener: RestoreListener,
): () => void {
  let subscribers = listeners.get(queryClient);
  if (!subscribers) {
    subscribers = new Set();
    listeners.set(queryClient, subscribers);
  }
  subscribers.add(listener);

  return () => subscribers.delete(listener);
}

export function sameOrganizationScope(
  a: AdminServerStateScope,
  b: AdminServerStateScope,
): boolean {
  return JSON.stringify(adminOrganizationsKeys.all(a)) ===
    JSON.stringify(adminOrganizationsKeys.all(b));
}

export async function cancelAndInvalidateOrganizationUnarchive(
  queryClient: QueryClient,
  scope: AdminServerStateScope,
  organizationId: string,
): Promise<void> {
  const keys = adminMutationInvalidationKeys.afterOrganizationUnarchive(scope);
  const cancellation = Promise.all(
    keys.map((queryKey) => queryClient.cancelQueries({ queryKey })),
  );

  // Supersede local reads immediately; cache refetches must wait for
  // cancellation so even a transport that ignores abort cannot commit late.
  listeners.get(queryClient)?.forEach((listener) => listener(scope, organizationId));
  await cancellation;
  await invalidateQueryKeys(queryClient, keys);
}
