import type { QueryClient } from '@tanstack/vue-query';
import { effectScope, watch } from 'vue';

import { adminMembersKeys, adminProjectsKeys } from '@/lib/query-keys';
import { getAdminServerStateScope } from '@/lib/server-state-scope';
import { useAuthStore } from '@/stores/auth';

export type TrackMemberMutation = () => {
  committed: () => void;
  stop: () => void;
};

export function useMemberMutationCache(
  queryClient: QueryClient,
  getVisit: () => number,
): TrackMemberMutation {
  const auth = useAuthStore();

  return () => {
    const scope = getAdminServerStateScope(auth.accessToken);
    const visit = getVisit();
    let eligible = Boolean(scope.userId && scope.workspaceId && scope.role === 'admin');
    const lifetime = effectScope(true);
    lifetime.run(() => watch(
      [
        () => auth.authenticatedSessionVersion,
        () => getAdminServerStateScope(auth.accessToken).workspaceId,
        () => getAdminServerStateScope(auth.accessToken).userId,
        () => getAdminServerStateScope(auth.accessToken).role,
        () => auth.profile?.role,
        () => auth.profile?.id,
      ],
      () => { eligible = false; },
      { flush: 'sync' },
    ));

    return {
      committed() {
        if (!eligible || getVisit() === visit) return;
        for (const queryKey of [adminMembersKeys.list(scope), adminProjectsKeys.list(scope)]) {
          // A read started before the write must not make the old result fresh again.
          void queryClient.cancelQueries({ queryKey, exact: true });
          void queryClient.invalidateQueries({ queryKey, exact: true });
        }
      },
      stop: () => lifetime.stop(),
    };
  };
}
