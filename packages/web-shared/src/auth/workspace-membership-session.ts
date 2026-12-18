import type { CurrentUserWorkspaceMembershipResponse } from "@gitiempo/shared";
import { computed, ref, type Ref } from "vue";

import type { AuthRuntime } from "./runtime";
import { SessionContextChangedError } from "./session-context-changed-error";
import type { WorkspaceSwitchSessionResult } from "./session-core";

export type WorkspaceSwitchResult = WorkspaceSwitchSessionResult &
  (
    | {
      membershipsReloaded: true;
      reloadError: null;
    }
    | {
      membershipsReloaded: false;
      reloadError: unknown;
    }
  );

interface CreateWorkspaceMembershipSessionOptions {
  accessToken: Ref<string | null>;
  assertSessionOwnership(): void;
  getAuthRuntime(): Pick<AuthRuntime, "listCurrentUserWorkspaces">;
  initialWorkspaceName: string;
  switchWorkspace: (
    workspaceId: string,
  ) => Promise<WorkspaceSwitchSessionResult>;
}

export function createWorkspaceMembershipSession({
  accessToken,
  assertSessionOwnership,
  getAuthRuntime,
  initialWorkspaceName,
  switchWorkspace: switchWorkspaceSession,
}: CreateWorkspaceMembershipSessionOptions) {
  const currentWorkspaceName = ref(initialWorkspaceName);
  const workspaceMemberships = ref<CurrentUserWorkspaceMembershipResponse[]>([]);
  const switchingWorkspaceId = ref<string | null>(null);
  let membershipContextVersion = 0;
  let switchOperation: symbol | null = null;
  const hasAlternativeWorkspaces = computed(() =>
    workspaceMemberships.value.some((membership) => !membership.isCurrent),
  );

  function clearWorkspaceMemberships(): void {
    membershipContextVersion += 1;
    workspaceMemberships.value = [];
  }

  function resetWorkspaceContext(): void {
    currentWorkspaceName.value = initialWorkspaceName;
    clearWorkspaceMemberships();
    switchOperation = null;
    switchingWorkspaceId.value = null;
  }

  function setWorkspaceName(name: string): void {
    currentWorkspaceName.value = name;
  }

  async function loadWorkspaceMemberships(): Promise<
    CurrentUserWorkspaceMembershipResponse[]
  > {
    const currentAccessToken = accessToken.value;

    if (!currentAccessToken) {
      workspaceMemberships.value = [];
      return [];
    }

    const version = membershipContextVersion;
    function assertMembershipContext(): void {
      if (version !== membershipContextVersion || accessToken.value !== currentAccessToken) {
        throw new SessionContextChangedError();
      }
      assertSessionOwnership();
    }

    assertMembershipContext();
    const response = await getAuthRuntime().listCurrentUserWorkspaces(
      currentAccessToken,
    ).catch((error: unknown) => {
      assertMembershipContext();
      throw error;
    });
    assertMembershipContext();

    workspaceMemberships.value = response.items;
    currentWorkspaceName.value =
      response.items.find((membership) => membership.isCurrent)?.workspaceName ??
      currentWorkspaceName.value;

    return response.items;
  }

  async function switchWorkspace(
    workspaceId: string,
    onProfileReloaded?: () => Promise<void>,
  ): Promise<WorkspaceSwitchResult> {
    if (switchOperation) throw new SessionContextChangedError();
    const operation = Symbol();
    switchOperation = operation;
    const previousVersion = membershipContextVersion;
    switchingWorkspaceId.value = workspaceId;

    try {
      const sessionResult = await switchWorkspaceSession(workspaceId);
      function assertSwitchContext(): void {
        if (switchOperation !== operation || membershipContextVersion !== previousVersion + 1) {
          throw new SessionContextChangedError();
        }
        assertSessionOwnership();
      }
      assertSwitchContext();
      if (sessionResult.profileReloaded && onProfileReloaded) {
        await onProfileReloaded();
        assertSwitchContext();
      }

      try {
        await loadWorkspaceMemberships();
        assertSwitchContext();

        return {
          ...sessionResult,
          membershipsReloaded: true,
          reloadError: null,
        };
      } catch (reloadError) {
        if (reloadError instanceof SessionContextChangedError) throw reloadError;
        assertSwitchContext();
        return {
          ...sessionResult,
          membershipsReloaded: false,
          reloadError,
        };
      }
    } finally {
      if (switchOperation === operation) {
        switchOperation = null;
        switchingWorkspaceId.value = null;
      }
    }
  }

  return {
    clearWorkspaceMemberships,
    currentWorkspaceName,
    hasAlternativeWorkspaces,
    loadWorkspaceMemberships,
    resetWorkspaceContext,
    setWorkspaceName,
    switchWorkspace,
    switchingWorkspaceId,
    workspaceMemberships,
  };
}
