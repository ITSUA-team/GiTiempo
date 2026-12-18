import type { CurrentUserWorkspaceMembershipListResponse, UserResponse, WorkspaceRole } from "@gitiempo/shared";
import { readAccessTokenServerStateScope } from "@gitiempo/web-shared/query";
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import {
  createAuthProfilePresentation,
  createAuthSessionCore,
  createWorkspaceMembershipSession,
  SessionContextChangedError,
} from "@gitiempo/web-shared/auth";
import { isApiErrorStatus } from "@gitiempo/web-shared/http";

import { queryClient } from "@/query-client";
import { getAuthRuntime } from "@/services/auth-runtime";

const AUTHORIZATION_FRESHNESS_MS = 60_000;

function sameTokenScope(previousToken: string, nextToken: string): boolean {
  if (previousToken === nextToken) return true;
  const previous = readAccessTokenServerStateScope(previousToken);
  const next = readAccessTokenServerStateScope(nextToken);
  return !!previous.userId && !!previous.workspaceId && !!previous.role &&
    previous.userId === next.userId &&
    previous.workspaceId === next.workspaceId &&
    previous.role === next.role;
}

function sameMembershipAccess(
  previous: CurrentUserWorkspaceMembershipListResponse["items"],
  next: CurrentUserWorkspaceMembershipListResponse["items"],
): boolean {
  if (previous.length !== next.length) return false;
  const byWorkspace = new Map(previous.map((item) => [item.workspaceId, item]));
  return next.every((item) => {
    const prior = byWorkspace.get(item.workspaceId);
    return prior?.role === item.role && prior.isCurrent === item.isCurrent;
  });
}

function currentMembershipForProfile(
  profile: UserResponse,
  memberships: CurrentUserWorkspaceMembershipListResponse["items"],
) {
  const current = memberships.filter((membership) => membership.isCurrent);
  return current.length === 1 && current[0]?.role === profile.role ? current[0] : undefined;
}

export const useAuthStore = defineStore("auth", () => {
  let clearWorkspaceMemberships = (): void => undefined;
  let resetWorkspaceContext = (): void => undefined;
  // These versions track independent lifetimes: pending authorization, detached
  // mutations tied to a session, and protected route content, respectively.
  const authorizationContextVersion = ref(0);
  const authenticatedSessionVersion = ref(0);
  const authenticatedDataVersion = ref(0);
  function clearAuthenticatedQueryCache(): void {
    queryClient.clear();
    authenticatedDataVersion.value += 1;
  }
  let lastAuthorizationCheck: { token: string; completedAt: number } | null = null;
  let bootstrapAuthorizationToken: string | null = null;
  let focusCheck: { token: string; renewing: boolean; promise: Promise<boolean> } | null = null;
  // Membership work can become obsolete without replacing the focus or session.
  let membershipReadVersion = 0;
  let membershipRead: {
    token: string;
    promise: Promise<CurrentUserWorkspaceMembershipListResponse>;
  } | null = null;

  function resetAuthorizationCheck(): void {
    // Workspace switch and terminal renewal guards rely on one increment per
    // context transition; a cache-only clear must not advance this generation.
    authorizationContextVersion.value += 1;
    lastAuthorizationCheck = null;
    bootstrapAuthorizationToken = null;
    focusCheck = null;
    membershipReadVersion += 1;
    membershipRead = null;
  }
  let roleRenewal: symbol | null = null;
  const session = createAuthSessionCore({
    getAuthRuntime,
    onRefreshScopeChanged: () => queryClient.clear(),
    onLoginStarted: () => {
      roleRenewal = null;
      resetAuthorizationCheck();
    },
    onClearSession: () => {
      roleRenewal = null;
      authenticatedSessionVersion.value += 1;
      resetAuthorizationCheck();
      resetWorkspaceContext();
      clearAuthenticatedQueryCache();
    },
    onSessionContextChanged: () => {
      roleRenewal = null;
      authenticatedSessionVersion.value += 1;
      resetAuthorizationCheck();
      clearWorkspaceMemberships();
      clearAuthenticatedQueryCache();
    },
  });
  const workspaceSession = createWorkspaceMembershipSession({
    accessToken: session.baseSession.accessToken,
    assertSessionOwnership: session.assertStoredSessionOwnership,
    getAuthRuntime: () => ({ listCurrentUserWorkspaces: readMemberships }),
    initialWorkspaceName: "Workspace Admin",
    switchWorkspace: session.baseSession.switchWorkspace,
  });
  clearWorkspaceMemberships = workspaceSession.clearWorkspaceMemberships;
  resetWorkspaceContext = workspaceSession.resetWorkspaceContext;
  const profilePresentation = createAuthProfilePresentation(session.profile, {
    displayNameFallback: "Admin User",
  });
  const workspaceName = computed(() => workspaceSession.currentWorkspaceName.value);
  const hasTokenRoleMismatch = computed(() => {
    const profile = session.profile.value;
    const scope = readAccessTokenServerStateScope(session.accessToken.value);
    return !!profile && scope.userId === profile.id && !!scope.role && scope.role !== profile.role;
  });

  function readMemberships(token: string): Promise<CurrentUserWorkspaceMembershipListResponse> {
    if (membershipRead?.token === token) return membershipRead.promise;
    const version = membershipReadVersion;
    const promise = getAuthRuntime().listCurrentUserWorkspaces(token).then((response) => {
      if (
        version !== membershipReadVersion ||
        session.accessToken.value !== token
      ) {
        throw new SessionContextChangedError();
      }
      return response;
    }).finally(() => {
      if (membershipRead?.promise === promise) membershipRead = null;
    });
    membershipRead = { token, promise };
    return promise;
  }

  async function loadWorkspaceMemberships() {
    // A token rotation caused by a focus check or own-role renewal already owns
    // the membership read. The shell must not load it again.
    if (roleRenewal) return workspaceSession.workspaceMemberships.value;
    if (focusCheck && (focusCheck.token === session.accessToken.value || focusCheck.renewing)) {
      await focusCheck.promise;
      return workspaceSession.workspaceMemberships.value;
    }
    const token = session.accessToken.value;
    if (!token) {
      clearWorkspaceMemberships();
      return [];
    }
    if (bootstrapAuthorizationToken === token && lastAuthorizationCheck?.token === token &&
      session.profile.value && currentMembershipForProfile(session.profile.value, workspaceSession.workspaceMemberships.value) &&
      Date.now() - lastAuthorizationCheck.completedAt < AUTHORIZATION_FRESHNESS_MS) {
      session.assertStoredSessionOwnership();
      bootstrapAuthorizationToken = null;
      return workspaceSession.workspaceMemberships.value;
    }
    if (hasTokenRoleMismatch.value) {
      await refreshAuthorizationContext();
      return workspaceSession.workspaceMemberships.value;
    }
    const version = membershipReadVersion;
    let result: { response: CurrentUserWorkspaceMembershipListResponse } | { error: unknown };
    try {
      result = { response: await readMemberships(token) };
    } catch (error) {
      result = { error };
    }
    if (version !== membershipReadVersion || token !== session.accessToken.value) {
      throw new SessionContextChangedError();
    }
    if (session.storedSessionChanged()) {
      session.invalidateLocalSession();
      throw new SessionContextChangedError(true);
    }
    // Focus may have joined the pending shell read. It owns both outcomes,
    // including an expired-token retry or error feedback.
    if (focusCheck?.token === token) {
      await focusCheck.promise;
      return workspaceSession.workspaceMemberships.value;
    }
    if ("error" in result) throw result.error;
    const { response } = result;
    const previousMemberships = workspaceSession.workspaceMemberships.value;
    if (previousMemberships.length && !sameMembershipAccess(previousMemberships, response.items)) {
      lastAuthorizationCheck = null;
      const profile = session.profile.value;
      const membership = profile && currentMembershipForProfile(profile, response.items);
      const scope = readAccessTokenServerStateScope(token);
      if (!profile || !membership ||
        (scope.userId && scope.userId !== profile.id) ||
        (scope.workspaceId && scope.workspaceId !== membership.workspaceId) ||
        (scope.role && scope.role !== profile.role)) {
        clearUnsafeAuthorizationContext();
        throw new Error("Incomplete or inconsistent authorization context");
      }
      clearAuthenticatedQueryCache();
    }
    setMembershipContext(response.items);
    return response.items;
  }

  async function switchWorkspace(workspaceId: string, onProfileReloaded?: () => Promise<void>) {
    if (workspaceSession.switchingWorkspaceId.value || session.isSubmitting.value) {
      throw new SessionContextChangedError();
    }
    roleRenewal = null;
    resetAuthorizationCheck();
    const version = authorizationContextVersion.value;
    function assertSwitchContext(): void {
      // The session core advances the context once when it accepts the switch.
      if (authorizationContextVersion.value !== version + 1) {
        throw new SessionContextChangedError();
      }
      session.assertStoredSessionOwnership();
    }
    const result = await workspaceSession.switchWorkspace(workspaceId, onProfileReloaded && (async () => {
      assertSwitchContext();
      const profile = session.profile.value;
      const scope = readAccessTokenServerStateScope(session.accessToken.value);
      if (profile &&
        (!scope.userId || scope.userId === profile.id) &&
        (!scope.role || scope.role === profile.role) &&
        (!scope.workspaceId || scope.workspaceId === workspaceId)) {
        await onProfileReloaded();
      }
      assertSwitchContext();
    }));
    assertSwitchContext();
    const token = session.accessToken.value;
    if (result.profileReloaded && result.membershipsReloaded && token) {
      const profile = session.profile.value;
      const membership = profile && currentMembershipForProfile(profile, workspaceSession.workspaceMemberships.value);
      const scope = readAccessTokenServerStateScope(token);
      if (!profile || !membership || membership.workspaceId !== workspaceId ||
        (scope.userId && scope.userId !== profile.id) ||
        (scope.workspaceId && scope.workspaceId !== membership.workspaceId) ||
        (scope.role && scope.role !== profile.role)) {
        const error = new Error("Inconsistent workspace authorization context");
        clearUnsafeAuthorizationContext();
        return { ...result, profileReloaded: false as const, profileReloadError: error };
      }
      lastAuthorizationCheck = { token, completedAt: Date.now() };
    }
    return result;
  }

  async function loadAuthorizationContext(accessToken: string) {
    return Promise.all([
      getAuthRuntime().getCurrentUser(accessToken),
      readMemberships(accessToken),
    ]);
  }

  function setAuthorizationContext(
    [profile, membershipsResponse]: Awaited<ReturnType<typeof loadAuthorizationContext>>,
  ): void {
    session.baseSession.profile.value = profile;
    setMembershipContext(membershipsResponse.items);
  }

  function setMembershipContext(items: CurrentUserWorkspaceMembershipListResponse["items"]): void {
    workspaceSession.workspaceMemberships.value = items;
    const currentMembership = items.find(
      (membership) => membership.isCurrent,
    );
    if (currentMembership) {
      workspaceSession.setWorkspaceName(currentMembership.workspaceName);
    }
  }

  function clearUnsafeAuthorizationContext(): void {
    lastAuthorizationCheck = null;
    membershipReadVersion += 1;
    membershipRead = null;
    session.profile.value = null;
    clearWorkspaceMemberships();
    clearAuthenticatedQueryCache();
  }

  async function reconcileOwnRoleChange(
    expected: { userId: string; workspaceId: string },
    expectedRole: WorkspaceRole,
    fromFocus = false,
  ): Promise<"admin" | "restricted" | "unavailable" | "superseded"> {
    if (session.isSubmitting.value) return "superseded";
    const scope = readAccessTokenServerStateScope(session.accessToken.value);
    if (
      scope.userId !== expected.userId ||
      scope.workspaceId !== expected.workspaceId
    ) {
      return "superseded";
    }

    const renewal = Symbol();
    roleRenewal = renewal;
    if (fromFocus) {
      // This renewal belongs to the current focus: discard stale membership
      // work without detaching the enclosing authorization operation.
      lastAuthorizationCheck = null;
      membershipReadVersion += 1;
      membershipRead = null;
    } else {
      resetAuthorizationCheck();
    }
    session.profile.value = null;
    clearWorkspaceMemberships();
    clearAuthenticatedQueryCache();

    const renewalVersion = authorizationContextVersion.value;
    try {
      // A rotation already in flight when the mutation committed can still carry the old role.
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (session.storedSessionChanged()) throw new SessionContextChangedError();
        const token = await session.refreshAccessToken();
        if (roleRenewal !== renewal) return "superseded";
        const renewed = readAccessTokenServerStateScope(token);
        if (renewed.userId !== expected.userId || renewed.workspaceId !== expected.workspaceId) {
          throw new SessionContextChangedError();
        }

        const context = await loadAuthorizationContext(token);
        if (roleRenewal !== renewal) return "superseded";
        if (session.storedSessionChanged()) throw new SessionContextChangedError();
        if (session.accessToken.value !== token) continue;
        const [profile, memberships] = context;
        const currentMemberships = memberships.items.filter((item) => item.isCurrent);
        const membership = currentMemberships[0];
        if (profile.id !== expected.userId || currentMemberships.length !== 1 ||
          membership?.workspaceId !== expected.workspaceId) {
          break;
        }

        if (
          profile.role === renewed.role &&
          membership.role === renewed.role &&
          renewed.role === expectedRole
        ) {
          setAuthorizationContext(context);
          lastAuthorizationCheck = { token, completedAt: Date.now() };
          return profile.role === "admin" ? "admin" : "restricted";
        }
      }
      session.clearSession();
      return "unavailable";
    } catch (error) {
      if (roleRenewal !== renewal) {
        // A single invalidating transition during this renewal is terminal;
        // additional transitions mean another session has superseded it.
        const invalidatedDuringRenewal =
          error instanceof SessionContextChangedError &&
          error.localSessionInvalidated &&
          renewalVersion + 1 === authorizationContextVersion.value;
        return session.accessToken.value ||
          (fromFocus && error instanceof SessionContextChangedError && !invalidatedDuringRenewal)
          ? "superseded" : "unavailable";
      }
      if (error instanceof SessionContextChangedError || session.storedSessionChanged()) {
        session.invalidateLocalSession();
      } else {
        session.clearSession();
      }
      return "unavailable";
    } finally {
      if (roleRenewal === renewal) roleRenewal = null;
    }
  }

  function refreshAuthorizationContext(): Promise<boolean> {
    const token = session.accessToken.value;
    if (focusCheck && (focusCheck.token === token || focusCheck.renewing)) return focusCheck.promise;
    if (roleRenewal || workspaceSession.switchingWorkspaceId.value || session.isSubmitting.value || !token) {
      return Promise.resolve(false);
    }

    if (session.storedSessionChanged()) {
      session.invalidateLocalSession();
      return Promise.resolve(true);
    }

    const lastCheck = lastAuthorizationCheck;
    if (
      lastCheck &&
      sameTokenScope(lastCheck.token, token) &&
      !hasTokenRoleMismatch.value &&
      session.profile.value &&
      currentMembershipForProfile(session.profile.value, workspaceSession.workspaceMemberships.value) &&
      Date.now() - lastCheck.completedAt < AUTHORIZATION_FRESHNESS_MS
    ) {
      return Promise.resolve(false);
    }

    const version = authorizationContextVersion.value;
    const isBootstrapCheck = session.isBootstrapping.value;
    const operation = { token, renewing: false, promise: Promise.resolve(false) };
    // The operation is registered before any retry can rotate the token.
    focusCheck = operation;
    operation.promise = runAuthorizationCheck(operation, version).then((changed) => {
      if (isBootstrapCheck && focusCheck === operation && lastAuthorizationCheck &&
        lastAuthorizationCheck.token === session.accessToken.value) {
        bootstrapAuthorizationToken = lastAuthorizationCheck.token;
      }
      return changed;
    }).finally(() => {
      if (focusCheck === operation) focusCheck = null;
    });
    session.supersedeBootstrapProfileWith(operation.promise);
    return operation.promise;
  }

  async function runAuthorizationCheck(
    operation: NonNullable<typeof focusCheck>,
    version: number,
  ): Promise<boolean> {
    const previousProfile = session.profile.value;
    const previousMemberships = workspaceSession.workspaceMemberships.value;

    function isCurrent(): boolean {
      return focusCheck === operation &&
        version === authorizationContextVersion.value &&
        session.accessToken.value === operation.token;
    }

    try {
      let context: Awaited<ReturnType<typeof loadAuthorizationContext>>;

      try {
        context = await loadAuthorizationContext(operation.token);
      } catch (error) {
        if (!isApiErrorStatus(error, [401])) throw error;
        if (!isCurrent()) return false;
        if (session.storedSessionChanged()) {
          session.invalidateLocalSession();
          return true;
        }

        operation.renewing = true;
        const renewedToken = await session.refreshAccessToken();
        operation.renewing = false;
        if (focusCheck !== operation || version !== authorizationContextVersion.value) return false;
        operation.token = renewedToken;
        if (!isCurrent()) return false;

        context = await loadAuthorizationContext(operation.token);
      }

      if (!isCurrent()) return false;
      if (session.storedSessionChanged()) {
        session.invalidateLocalSession();
        return true;
      }

      const [profile, membershipsResponse] = context;
      const tokenScope = readAccessTokenServerStateScope(operation.token);
      const currentMembership = currentMembershipForProfile(profile, membershipsResponse.items);
      if (!currentMembership) throw new Error("Incomplete or inconsistent authorization context");
      if ((tokenScope.userId && tokenScope.userId !== profile.id) ||
        (tokenScope.workspaceId && tokenScope.workspaceId !== currentMembership.workspaceId)) {
        session.invalidateLocalSession();
        return true;
      }
      if (tokenScope.userId && tokenScope.workspaceId && tokenScope.role && tokenScope.role !== profile.role) {
        operation.renewing = true;
        const outcome = await reconcileOwnRoleChange(
          { userId: tokenScope.userId, workspaceId: tokenScope.workspaceId }, profile.role, true,
        );
        operation.renewing = false;
        if (outcome === "superseded") return false;
        if (outcome === "unavailable") return !session.accessToken.value;
        if (session.accessToken.value && focusCheck === operation) operation.token = session.accessToken.value;
        return focusCheck === operation && version === authorizationContextVersion.value;
      }
      const authorizationChanged =
        previousProfile?.id !== profile.id ||
        previousProfile?.role !== profile.role ||
        previousProfile?.canViewInvoices !== profile.canViewInvoices ||
        // The initial empty list is not an established membership context.
        (previousMemberships.length > 0 && !sameMembershipAccess(previousMemberships, membershipsResponse.items));

      if (authorizationChanged) clearAuthenticatedQueryCache();
      setAuthorizationContext(context);
      lastAuthorizationCheck = { token: operation.token, completedAt: Date.now() };
      return authorizationChanged;
    } catch (error) {
      if (!isCurrent()) {
        // Session core clears the current session on a rejected credential
        // renewal. A superseded renewal instead reports a context change.
        return operation.renewing && !session.accessToken.value &&
          version + 1 === authorizationContextVersion.value &&
          (!(error instanceof SessionContextChangedError) || error.localSessionInvalidated);
      }
      if (session.storedSessionChanged()) {
        session.invalidateLocalSession();
        return true;
      }
      if (isApiErrorStatus(error, [401])) {
        // The only remaining 401 is from the retry with the renewed token.
        session.clearSession();
        return true;
      }
      clearUnsafeAuthorizationContext();
      return true;
    }
  }

  return {
    ...session.baseSession,
    ...profilePresentation,
    authorizationContextVersion,
    authenticatedSessionVersion,
    authenticatedDataVersion,
    hasTokenRoleMismatch,
    hasAlternativeWorkspaces: workspaceSession.hasAlternativeWorkspaces,
    loadWorkspaceMemberships,
    reconcileOwnRoleChange,
    refreshAuthorizationContext,
    setWorkspaceName: workspaceSession.setWorkspaceName,
    switchWorkspace,
    switchingWorkspaceId: workspaceSession.switchingWorkspaceId,
    workspaceMemberships: workspaceSession.workspaceMemberships,
    workspaceName,
  };
});
