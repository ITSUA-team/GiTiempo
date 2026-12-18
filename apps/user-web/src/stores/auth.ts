import { defineStore } from "pinia";
import { computed, ref } from "vue";
import {
  createAuthProfilePresentation,
  createAuthSessionCore,
  createWorkspaceMembershipSession,
} from "@gitiempo/web-shared/auth";

import { queryClient } from "@/query-client";
import { getAuthRuntime } from "@/services/auth-runtime";

function clearAuthenticatedQueryCache(): void {
  queryClient.clear();
}

export const useAuthStore = defineStore("auth", () => {
  let clearWorkspaceMemberships = (): void => undefined;
  let resetWorkspaceContext = (): void => undefined;
  const session = createAuthSessionCore({
    getAuthRuntime,
    onRefreshScopeChanged: () => {
      clearWorkspaceMemberships();
      clearAuthenticatedQueryCache();
    },
    onClearSession: () => {
      resetWorkspaceContext();
      clearAuthenticatedQueryCache();
    },
    onSessionContextChanged: () => {
      clearWorkspaceMemberships();
      clearAuthenticatedQueryCache();
    },
  });
  const workspaceSession = createWorkspaceMembershipSession({
    accessToken: session.baseSession.accessToken,
    assertSessionOwnership: session.assertStoredSessionOwnership,
    getAuthRuntime,
    initialWorkspaceName: "Workspace",
    switchWorkspace: session.baseSession.switchWorkspace,
  });
  clearWorkspaceMemberships = workspaceSession.clearWorkspaceMemberships;
  resetWorkspaceContext = workspaceSession.resetWorkspaceContext;
  const profilePresentation = createAuthProfilePresentation(session.profile, {
    displayNameFallback: "Workspace member",
  });
  const workspaceName = computed(() => workspaceSession.currentWorkspaceName.value);
  const isSigningOut = ref(false);
  let logoutPromise: Promise<void> | null = null;
  function logout(): Promise<void> {
    if (!logoutPromise) {
      isSigningOut.value = true;
      logoutPromise = session.logout().finally(() => {
        isSigningOut.value = false;
        logoutPromise = null;
      });
    }
    return logoutPromise;
  }

  return {
    ...session.baseSession,
    ...profilePresentation,
    establishSessionFromTokenPair: session.establishSessionFromTokenPair,
    hasAlternativeWorkspaces: workspaceSession.hasAlternativeWorkspaces,
    isSigningOut,
    loginWithFirebaseToken: session.loginWithFirebaseToken,
    loadWorkspaceMemberships: workspaceSession.loadWorkspaceMemberships,
    logout,
    setWorkspaceName: workspaceSession.setWorkspaceName,
    switchWorkspace: workspaceSession.switchWorkspace,
    switchingWorkspaceId: workspaceSession.switchingWorkspaceId,
    updateProfile: session.updateProfile,
    workspaceMemberships: workspaceSession.workspaceMemberships,
    workspaceName,
  };
});
