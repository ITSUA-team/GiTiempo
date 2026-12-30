import { WorkspaceRoles } from '@gitiempo/shared';
import {
  computed,
  effectScope,
  watch,
  type ComputedRef,
  type Ref,
} from 'vue';
import { readAccessTokenServerStateScope } from '@gitiempo/web-shared/query';

import type { AdminServerStateScope } from './query-keys';

export function getAdminServerStateScope(
  accessToken: string | null | undefined,
): AdminServerStateScope {
  const scope = readAccessTokenServerStateScope(accessToken);

  return {
    role: scope.role,
    userId: scope.userId,
    workspaceId: scope.workspaceId,
  };
}

export function isAdminScope(scope: AdminServerStateScope): boolean {
  return Boolean(
    scope.workspaceId && scope.userId && scope.role === WorkspaceRoles.Admin,
  );
}

export interface MutationCurrencyGuard {
  isMutationCurrent: () => boolean;
  isViewCurrent: (visit: number) => boolean;
  stop: () => void;
}

/**
 * A currency guard for one in-flight mutation: admin scope changes make every
 * later result stale, so the watcher fires synchronously the moment the session
 * scope changes and the caller can drop the response.
 */
export function createMutationCurrencyGuard(
  scope:
    | ComputedRef<AdminServerStateScope>
    | Ref<AdminServerStateScope>,
  accessToken:
    | ComputedRef<string | null | undefined>
    | Ref<string | null | undefined>,
  getVisit: () => number,
): MutationCurrencyGuard {
  let eligible = true;
  const mutationScope = effectScope(true);
  mutationScope.run(() => {
    watch(
      [
        () => scope.value.workspaceId,
        () => scope.value.userId,
        () => scope.value.role,
        () => Boolean(accessToken.value),
      ],
      () => {
        eligible = false;
      },
      { flush: 'sync' },
    );
  });
  const isMutationCurrent = () =>
    eligible && Boolean(accessToken.value) && isAdminScope(scope.value);
  const isViewCurrent = (visit: number) =>
    isMutationCurrent() && visit === getVisit();

  return {
    isMutationCurrent,
    isViewCurrent,
    stop: () => mutationScope.stop(),
  };
}

export function useInvoiceServerScope(accessToken: Ref<string | null | undefined>) {
  return computed<AdminServerStateScope>(previous => {
    const next = getAdminServerStateScope(accessToken.value);
    return previous && previous.role === next.role && previous.userId === next.userId && previous.workspaceId === next.workspaceId
      ? previous
      : next;
  });
}
