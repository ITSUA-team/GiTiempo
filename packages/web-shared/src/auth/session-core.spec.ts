import type { TokenPairResponse, UserResponse } from "@gitiempo/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearRefreshToken,
  getRefreshToken,
  setRefreshToken,
} from "../session-storage";
import { createAuthSessionCore } from "./session-core";
import { SessionContextChangedError } from "./session-context-changed-error";
import type { AuthRuntime } from "./runtime";

function createRuntimeMock(overrides?: Partial<AuthRuntime>): AuthRuntime {
  const currentUser: UserResponse = {
    avatarUrl: null,
    canViewInvoices: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    displayName: "Alexey Tsukanov",
    email: "alexey@example.com",
    id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
    role: "member",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  return {
    getCurrentUser: async () => currentUser,
    listCurrentUserWorkspaces: async () => ({
      items: [
        {
          workspaceId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001",
          workspaceName: "GiTiempo Studio",
          role: "member",
          isCurrent: true,
        },
      ],
    }),
    loginWithFirebaseToken: async () => ({
      accessToken: "access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "refresh-token-next",
    }),
    exchangeGithubSession: async () => ({
      accessToken: "access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "refresh-token-next",
    }),
    logoutSession: async () => undefined,
    requestRegistrationEmail: async () => undefined,
    getRegistrationVerification: async () => ({
      email: "owner@example.com",
      expiresAt: "2026-12-18T00:00:00.000Z",
    }),
    completeRegistration: async () => ({
      accessToken: "registered-access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "registered-refresh-token",
    }),
    refreshSession: async () => ({
      accessToken: "restored-access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "restored-refresh-token",
    }),
    switchWorkspace: async () => ({
      accessToken: "switched-access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "switched-refresh-token",
    }),
    signInWithEmailPassword: async () => "firebase-email-token",
    signInWithGoogle: async () => "firebase-google-token",
    signOutIdentityProvider: async () => undefined,
    requestPasswordReset: async () => undefined,
    verifyPasswordResetCode: async () => "alexey@example.com",
    confirmPasswordReset: async () => undefined,
    updateCurrentUser: async (_accessToken, input) => ({
      ...currentUser,
      ...input,
      updatedAt: "2026-01-02T00:00:00.000Z",
    }),
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

const oldPair: TokenPairResponse = {
  accessToken: "old-access",
  refreshToken: "old-refresh",
  accessTokenExpiresIn: 900,
};
const newPair: TokenPairResponse = {
  accessToken: "new-access",
  refreshToken: "new-refresh",
  accessTokenExpiresIn: 900,
};

describe("createAuthSessionCore", () => {
  beforeEach(() => {
    clearRefreshToken();
  });

  it.each(["replaced", "removed"] as const)(
    "does not rotate a %s credential from another tab during an ordinary API refresh",
    async (transition) => {
      const runtime = createRuntimeMock();
      const refreshSession = vi.fn(runtime.refreshSession);
      const onClearSession = vi.fn();
      const session = createAuthSessionCore({
        getAuthRuntime: () => ({ ...runtime, refreshSession }),
        onClearSession,
      });
      await session.establishSessionFromTokenPair(oldPair);
      if (transition === "replaced") setRefreshToken(newPair.refreshToken);
      else clearRefreshToken();

      await expect(session.baseSession.refreshAccessToken()).rejects.toBeInstanceOf(SessionContextChangedError);
      expect(getRefreshToken()).toBe(transition === "replaced" ? newPair.refreshToken : null);
      expect(session.accessToken.value).toBeNull();
      expect(session.profile.value).toBeNull();
      expect(onClearSession).toHaveBeenCalledOnce();
      await expect(session.baseSession.refreshAccessToken()).rejects.toBeInstanceOf(SessionContextChangedError);
      expect(refreshSession).not.toHaveBeenCalled();
    },
  );

  it.each(["logout", "login"] as const)(
    "rejects an old refresh after %s without replacing the current session",
    async (transition) => {
      const pending = deferred<TokenPairResponse>();
      const runtime = createRuntimeMock({ refreshSession: () => pending.promise });
      const session = createAuthSessionCore({ getAuthRuntime: () => runtime });
      await session.establishSessionFromTokenPair(oldPair);
      const refresh = session.refreshAccessToken();
      const rejected = expect(refresh).rejects.toBeInstanceOf(SessionContextChangedError);
      if (transition === "logout") await session.logout();
      if (transition === "login") await session.establishSessionFromTokenPair(newPair);
      const expectedAccess = session.accessToken.value;
      const expectedRefresh = getRefreshToken();
      const expectedProfile = session.profile.value;
      pending.resolve({ ...oldPair, accessToken: "late-access", refreshToken: "late-refresh" });
      await rejected;
      expect(session.accessToken.value).toBe(expectedAccess);
      expect(getRefreshToken()).toBe(expectedRefresh);
      expect(session.profile.value).toBe(expectedProfile);
      if (transition === "logout") expect(session.isAuthenticated.value).toBe(false);
    },
  );

  it.each([
    ["bootstrap", "success", "replaced"],
    ["bootstrap", "failure", "replaced"],
    ["bootstrap", "success", "removed"],
    ["bootstrap", "failure", "removed"],
    ["rotation", "success", "replaced"],
    ["rotation", "failure", "replaced"],
    ["rotation", "success", "removed"],
    ["rotation", "failure", "removed"],
  ] as const)(
    "rejects a %s %s when another tab has %s its credential",
    async (phase, outcome, transition) => {
      const pending = deferred<TokenPairResponse>();
      const runtime = createRuntimeMock({ refreshSession: vi.fn(() => pending.promise) });
      const onClearSession = vi.fn();
      const session = createAuthSessionCore({ getAuthRuntime: () => runtime, onClearSession });
      if (phase === "bootstrap") setRefreshToken(oldPair.refreshToken);
      else await session.establishSessionFromTokenPair(oldPair);

      const operation = phase === "bootstrap" ? session.bootstrapSession() : session.refreshAccessToken();
      const completed = phase === "bootstrap"
        ? operation
        : expect(operation).rejects.toMatchObject({ localSessionInvalidated: true });

      const replacement = transition === "replaced" ? newPair.refreshToken : null;
      if (replacement) setRefreshToken(replacement);
      else clearRefreshToken();
      if (outcome === "success") pending.resolve({ ...oldPair, refreshToken: "late-refresh" });
      else pending.reject(new Error("old credential rejected"));
      await completed;

      expect(getRefreshToken()).toBe(replacement);
      expect(session.accessToken.value).toBeNull();
      expect(session.profile.value).toBeNull();
      expect(session.bootstrapComplete.value).toBe(true);
      expect(onClearSession).toHaveBeenCalledOnce();
      await expect(session.refreshAccessToken()).rejects.toBeInstanceOf(SessionContextChangedError);
      expect(runtime.refreshSession).toHaveBeenCalledExactlyOnceWith(oldPair.refreshToken);
    },
  );

  it.each(["success", "failure"] as const)(
    "discards a bootstrap profile %s after another tab replaces the rotated credential",
    async (outcome) => {
      const pending = deferred<UserResponse>();
      const runtime = createRuntimeMock();
      const currentUser = await runtime.getCurrentUser("fixture");
      runtime.getCurrentUser = vi.fn(() => pending.promise);
      setRefreshToken(oldPair.refreshToken);
      const session = createAuthSessionCore({ getAuthRuntime: () => runtime });
      const bootstrap = session.bootstrapSession();
      await vi.waitFor(() => expect(runtime.getCurrentUser).toHaveBeenCalledOnce());
      setRefreshToken(newPair.refreshToken);
      if (outcome === "success") pending.resolve(currentUser);
      else pending.reject(new Error("old profile unavailable"));
      await bootstrap;
      expect(getRefreshToken()).toBe(newPair.refreshToken);
      expect(session.isAuthenticated.value).toBe(false);
      expect(session.profile.value).toBeNull();
      expect(session.bootstrapComplete.value).toBe(true);
    },
  );

  it.each(["success", "failure"] as const)(
    "preserves another tab's credential during a workspace switch ending in %s",
    async (outcome) => {
      const pending = deferred<TokenPairResponse>();
      const runtime = createRuntimeMock({ switchWorkspace: vi.fn(() => pending.promise) });
      const session = createAuthSessionCore({ getAuthRuntime: () => runtime });
      await session.establishSessionFromTokenPair(oldPair);
      const rejected = expect(session.switchWorkspace("other-workspace"))
        .rejects.toMatchObject({ localSessionInvalidated: true });
      setRefreshToken(newPair.refreshToken);
      if (outcome === "success") pending.resolve(oldPair);
      else pending.reject(new Error("old workspace switch rejected"));
      await rejected;
      expect(runtime.switchWorkspace).toHaveBeenCalledExactlyOnceWith(
        oldPair.accessToken, oldPair.refreshToken, "other-workspace",
      );
      expect(getRefreshToken()).toBe(newPair.refreshToken);
      expect(session.isAuthenticated.value).toBe(false);
      expect(session.profile.value).toBeNull();
    },
  );

  it("uses the new credential for a workspace switch queued behind a focus renewal", async () => {
    const pendingRefresh = deferred<TokenPairResponse>();
    const pendingSwitch = deferred<TokenPairResponse>();
    const switchedPair = { ...newPair, accessToken: "switched-access", refreshToken: "switched-refresh" };
    const runtime = createRuntimeMock({
      refreshSession: vi.fn(() => pendingRefresh.promise),
      switchWorkspace: vi.fn(() => pendingSwitch.promise),
    });
    const session = createAuthSessionCore({ getAuthRuntime: () => runtime });
    await session.establishSessionFromTokenPair(oldPair);
    const refresh = session.refreshAccessToken();
    const switching = session.switchWorkspace("other-workspace");
    expect(runtime.switchWorkspace).not.toHaveBeenCalled();
    await expect(session.refreshAccessToken()).rejects.toBeInstanceOf(SessionContextChangedError);
    pendingRefresh.resolve(newPair);
    await expect(refresh).resolves.toBe(newPair.accessToken);
    await vi.waitFor(() => expect(runtime.switchWorkspace).toHaveBeenCalledExactlyOnceWith(
      newPair.accessToken, newPair.refreshToken, "other-workspace",
    ));
    pendingSwitch.resolve(switchedPair);
    await expect(switching).resolves.toMatchObject({ profileReloaded: true });
    expect(getRefreshToken()).toBe(switchedPair.refreshToken);
    expect(session.accessToken.value).toBe(switchedPair.accessToken);
    expect(runtime.refreshSession).toHaveBeenCalledExactlyOnceWith(oldPair.refreshToken);
  });

  it.each(["success", "failure"] as const)(
    "blocks concurrent API renewal during a workspace switch ending in %s, then releases the guard",
    async (outcome) => {
      const pending = deferred<TokenPairResponse>();
      const rotated = { ...newPair, accessToken: "rotated-access", refreshToken: "rotated-refresh" };
      const runtime = createRuntimeMock({
        switchWorkspace: vi.fn(() => pending.promise),
        refreshSession: vi.fn(async () => rotated),
      });
      const session = createAuthSessionCore({ getAuthRuntime: () => runtime });
      await session.establishSessionFromTokenPair(oldPair);
      const switching = session.switchWorkspace("other-workspace");
      const switchResult = outcome === "success"
        ? expect(switching).resolves.toMatchObject({ profileReloaded: true })
        : expect(switching).rejects.toThrow("switch failed");
      await expect(session.refreshAccessToken()).rejects.toBeInstanceOf(SessionContextChangedError);
      expect(runtime.refreshSession).not.toHaveBeenCalled();
      if (outcome === "success") pending.resolve(newPair);
      else pending.reject(new Error("switch failed"));
      await switchResult;
      const expected = outcome === "success" ? newPair : oldPair;
      expect(getRefreshToken()).toBe(expected.refreshToken);
      expect(session.accessToken.value).toBe(expected.accessToken);
      expect(session.profile.value).not.toBeNull();
      await expect(session.refreshAccessToken()).resolves.toBe(rotated.accessToken);
      expect(runtime.refreshSession).toHaveBeenCalledExactlyOnceWith(expected.refreshToken);
    },
  );

  it("does not send a queued workspace switch when the original refresh fails", async () => {
    const pending = deferred<TokenPairResponse>();
    const runtime = createRuntimeMock({
      refreshSession: vi.fn(() => pending.promise),
      switchWorkspace: vi.fn(),
    });
    const session = createAuthSessionCore({ getAuthRuntime: () => runtime });
    await session.establishSessionFromTokenPair(oldPair);
    const refresh = expect(session.refreshAccessToken()).rejects.toThrow("refresh rejected");
    const switching = expect(session.switchWorkspace("other-workspace")).rejects.toThrow("refresh rejected");
    pending.reject(new Error("refresh rejected"));
    await Promise.all([refresh, switching]);
    expect(runtime.switchWorkspace).not.toHaveBeenCalled();
    expect(session.isAuthenticated.value).toBe(false);
    expect(getRefreshToken()).toBeNull();
  });

  it("keeps destination profile loading isolated from background renewal and a replacement login", async () => {
    const pendingProfile = deferred<UserResponse>();
    const runtime = createRuntimeMock({ refreshSession: vi.fn(), switchWorkspace: vi.fn(async () => newPair) });
    const oldProfile = await runtime.getCurrentUser(oldPair.accessToken);
    const newerProfile = { ...oldProfile, displayName: "New session" };
    runtime.getCurrentUser = vi.fn()
      .mockResolvedValueOnce(oldProfile)
      .mockReturnValueOnce(pendingProfile.promise)
      .mockResolvedValueOnce(newerProfile);
    const session = createAuthSessionCore({ getAuthRuntime: () => runtime });
    await session.establishSessionFromTokenPair(oldPair);
    const switching = expect(session.switchWorkspace("other-workspace")).rejects.toBeInstanceOf(SessionContextChangedError);
    await vi.waitFor(() => expect(runtime.getCurrentUser).toHaveBeenCalledTimes(2));
    expect(getRefreshToken()).toBe(newPair.refreshToken);
    await expect(session.refreshAccessToken()).rejects.toBeInstanceOf(SessionContextChangedError);
    expect(runtime.refreshSession).not.toHaveBeenCalled();
    const replacement = { ...newPair, accessToken: "replacement-access", refreshToken: "replacement-refresh" };
    await session.establishSessionFromTokenPair(replacement);
    pendingProfile.resolve(oldProfile);
    await switching;
    expect(getRefreshToken()).toBe(replacement.refreshToken);
    expect(session.accessToken.value).toBe(replacement.accessToken);
    expect(session.profile.value).toEqual(newerProfile);
  });

  it.each(["login", "other tab"] as const)(
    "rejects a queued workspace switch after replacement by %s",
    async (replacement) => {
      const pending = deferred<TokenPairResponse>();
      const runtime = createRuntimeMock({
        refreshSession: vi.fn(() => pending.promise),
        switchWorkspace: vi.fn(),
      });
      const session = createAuthSessionCore({ getAuthRuntime: () => runtime });
      await session.establishSessionFromTokenPair(oldPair);
      const refresh = expect(session.refreshAccessToken()).rejects.toBeInstanceOf(SessionContextChangedError);
      const switching = expect(session.switchWorkspace("other-workspace")).rejects.toBeInstanceOf(SessionContextChangedError);
      if (replacement === "login") await session.establishSessionFromTokenPair(newPair);
      else setRefreshToken(newPair.refreshToken);
      pending.resolve({ ...oldPair, refreshToken: "late-refresh" });
      await Promise.all([refresh, switching]);
      expect(runtime.switchWorkspace).not.toHaveBeenCalled();
      expect(getRefreshToken()).toBe(newPair.refreshToken);
      expect(session.accessToken.value).toBe(replacement === "login" ? newPair.accessToken : null);
    },
  );

  it.each(["logout", "login"] as const)(
    "does not clear the current session when an old refresh fails after %s",
    async (transition) => {
      const pending = deferred<TokenPairResponse>();
      const session = createAuthSessionCore({
        getAuthRuntime: () => createRuntimeMock({ refreshSession: () => pending.promise }),
      });
      await session.establishSessionFromTokenPair(oldPair);
      const rejected = expect(session.refreshAccessToken()).rejects.toBeInstanceOf(SessionContextChangedError);
      if (transition === "logout") await session.logout();
      if (transition === "login") await session.establishSessionFromTokenPair(newPair);
      const expectedAccess = session.accessToken.value;
      const expectedRefresh = getRefreshToken();
      const expectedProfile = session.profile.value;
      pending.reject(new Error("old refresh revoked"));
      await rejected;
      expect(session.accessToken.value).toBe(expectedAccess);
      expect(getRefreshToken()).toBe(expectedRefresh);
      expect(session.profile.value).toBe(expectedProfile);
    },
  );

  it.each(["success", "failure"] as const)(
    "preserves a new login when the previous bootstrap completes with %s",
    async (outcome) => {
      setRefreshToken(oldPair.refreshToken);
      const pending = deferred<TokenPairResponse>();
      const session = createAuthSessionCore({
        getAuthRuntime: () => createRuntimeMock({ refreshSession: () => pending.promise }),
      });
      const bootstrap = session.bootstrapSession();
      await session.establishSessionFromTokenPair(newPair);
      if (outcome === "success") pending.resolve(oldPair);
      else pending.reject(new Error("old bootstrap revoked"));
      await bootstrap;
      expect(session.accessToken.value).toBe(newPair.accessToken);
      expect(getRefreshToken()).toBe(newPair.refreshToken);
      expect(session.profile.value?.email).toBe("alexey@example.com");
    },
  );

  it("clears locally before waiting for the logout endpoint", async () => {
    const pendingLogout = deferred<void>();
    const pendingRefresh = deferred<TokenPairResponse>();
    const session = createAuthSessionCore({ getAuthRuntime: () => createRuntimeMock({
      logoutSession: () => pendingLogout.promise,
      refreshSession: () => pendingRefresh.promise,
    }) });
    await session.establishSessionFromTokenPair(oldPair);
    const rejected = expect(session.refreshAccessToken()).rejects.toBeInstanceOf(SessionContextChangedError);
    const logout = session.logout();
    expect(session.accessToken.value).toBeNull();
    pendingRefresh.resolve(oldPair);
    await rejected;
    expect(getRefreshToken()).toBeNull();
    pendingLogout.resolve();
    await logout;
  });

  it("does not sign out a new identity when an earlier logout finishes", async () => {
    const pendingLogout = deferred<void>();
    const signOutIdentityProvider = vi.fn(async () => undefined);
    const session = createAuthSessionCore({ getAuthRuntime: () => createRuntimeMock({
      logoutSession: () => pendingLogout.promise,
      signOutIdentityProvider,
    }) });
    await session.establishSessionFromTokenPair(oldPair);
    const logout = session.logout();
    await session.loginWithFirebaseToken("new-firebase-login");
    pendingLogout.resolve();
    await logout;
    expect(signOutIdentityProvider).not.toHaveBeenCalled();
    expect(session.accessToken.value).toBe("access-token");
    expect(getRefreshToken()).toBe("refresh-token-next");
  });

  it.each(["replaced", "removed", "previously invalidated"] as const)(
    "leaves another tab's %s credential alone when signing out local state",
    async (change) => {
      const logoutSession = vi.fn(async () => undefined);
      const signOutIdentityProvider = vi.fn(async () => undefined);
      const session = createAuthSessionCore({ getAuthRuntime: () => createRuntimeMock({
        logoutSession, signOutIdentityProvider,
      }) });
      await session.establishSessionFromTokenPair(oldPair);
      if (change === "removed") clearRefreshToken();
      else setRefreshToken(newPair.refreshToken);
      if (change === "previously invalidated") session.invalidateLocalSession();

      await session.logout();
      expect(session.accessToken.value).toBeNull();
      expect(session.profile.value).toBeNull();
      expect(getRefreshToken()).toBe(change === "removed" ? null : newPair.refreshToken);
      expect(logoutSession).not.toHaveBeenCalled();
      expect(signOutIdentityProvider).not.toHaveBeenCalled();
    },
  );

  it("does not sign out the provider if another tab signs in during an API logout", async () => {
    const pending = deferred<void>();
    const logoutSession = vi.fn(() => pending.promise);
    const signOutIdentityProvider = vi.fn(async () => undefined);
    const session = createAuthSessionCore({ getAuthRuntime: () => createRuntimeMock({
      logoutSession, signOutIdentityProvider,
    }) });
    await session.establishSessionFromTokenPair(oldPair);
    const logout = session.logout();
    expect(logoutSession).toHaveBeenCalledExactlyOnceWith(oldPair.accessToken, oldPair.refreshToken);
    expect(getRefreshToken()).toBeNull();
    setRefreshToken(newPair.refreshToken);
    pending.resolve();
    await logout;
    expect(signOutIdentityProvider).not.toHaveBeenCalled();
    expect(getRefreshToken()).toBe(newPair.refreshToken);
    await session.logout();
    expect(logoutSession).toHaveBeenCalledTimes(1);
    expect(signOutIdentityProvider).not.toHaveBeenCalled();
    expect(getRefreshToken()).toBe(newPair.refreshToken);
  });

  it.each([
    ["logout", "success"],
    ["logout", "failure"],
    ["login", "success"],
    ["login", "failure"],
    ["workspace", "success"],
    ["workspace", "failure"],
    ["another tab", "success"],
    ["another tab", "failure"],
    ["removed", "success"],
    ["removed", "failure"],
  ] as const)(
    "discards a late profile update ending in %s / %s",
    async (transition, outcome) => {
      const pending = deferred<UserResponse>();
      const runtime = createRuntimeMock({ updateCurrentUser: vi.fn(() => pending.promise) });
      const oldProfile = await runtime.getCurrentUser(oldPair.accessToken);
      const currentProfile = { ...oldProfile, displayName: "Current context" };
      runtime.getCurrentUser = vi.fn().mockResolvedValueOnce(oldProfile).mockResolvedValue(currentProfile);
      const session = createAuthSessionCore({ getAuthRuntime: () => runtime });
      await session.establishSessionFromTokenPair(oldPair);
      const update = expect(session.updateProfile({ displayName: "Late mutation" }))
        .rejects.toBeInstanceOf(SessionContextChangedError);
      if (transition === "logout") await session.logout();
      if (transition === "login") await session.establishSessionFromTokenPair(newPair);
      if (transition === "workspace") await session.switchWorkspace("other-workspace");
      if (transition === "another tab") setRefreshToken(newPair.refreshToken);
      if (transition === "removed") clearRefreshToken();
      const currentToken = getRefreshToken();
      if (outcome === "success") pending.resolve({ ...oldProfile, displayName: "Late mutation" });
      else pending.reject(new Error("old mutation failed"));
      await update;
      expect(getRefreshToken()).toBe(currentToken);
      expect(session.profile.value).toEqual(
        transition === "login" || transition === "workspace" ? currentProfile : null,
      );
      expect(runtime.updateCurrentUser).toHaveBeenCalledExactlyOnceWith(
        oldPair.accessToken, { displayName: "Late mutation" },
      );
    },
  );

  it.each(["same scope", "changed role"] as const)(
    "handles a profile update after normal token rotation with %s",
    async (transition) => {
      const pending = deferred<UserResponse>();
      function token(role: "member" | "admin", nonce: number) {
        return `header.${btoa(JSON.stringify({ sub: "user-1", workspaceId: "workspace-1", role, nonce }))}.signature`;
      }
      const initial = { ...oldPair, accessToken: token("member", 1) };
      const rotated = { ...newPair, accessToken: token(transition === "changed role" ? "admin" : "member", 2) };
      const runtime = createRuntimeMock({ updateCurrentUser: () => pending.promise, refreshSession: async () => rotated });
      const currentUser = await runtime.getCurrentUser(initial.accessToken);
      const session = createAuthSessionCore({ getAuthRuntime: () => runtime });
      await session.establishSessionFromTokenPair(initial);
      const updated = { ...currentUser, displayName: "Updated" };
      const update = session.updateProfile({ displayName: updated.displayName });
      const completed = transition === "changed role"
        ? expect(update).rejects.toBeInstanceOf(SessionContextChangedError)
        : expect(update).resolves.toEqual(updated);
      await session.refreshAccessToken();
      pending.resolve(updated);
      await completed;
      expect(session.profile.value).toEqual(transition === "changed role" ? currentUser : updated);
      expect(getRefreshToken()).toBe(rotated.refreshToken);
    },
  );

  it("does not restore an old profile after a new login", async () => {
    const pendingProfile = deferred<UserResponse>();
    const runtime = createRuntimeMock();
    const currentUser = await runtime.getCurrentUser("fixture");
    runtime.getCurrentUser = vi.fn()
      .mockReturnValueOnce(pendingProfile.promise)
      .mockResolvedValue({ ...currentUser, id: "new-user", email: "new@example.com" });
    const session = createAuthSessionCore({ getAuthRuntime: () => runtime });
    const rejected = expect(session.establishSessionFromTokenPair(oldPair)).rejects.toBeInstanceOf(SessionContextChangedError);
    await session.establishSessionFromTokenPair(newPair);
    pendingProfile.resolve(currentUser);
    await rejected;
    expect(session.profile.value?.email).toBe("new@example.com");
    expect(session.accessToken.value).toBe(newPair.accessToken);
  });

  it("restores and rotates a persisted refresh token", async () => {
    setRefreshToken("persisted-refresh-token");
    const runtime = createRuntimeMock();
    const session = createAuthSessionCore({ getAuthRuntime: () => runtime });

    await session.bootstrapSession();

    expect(session.isAuthenticated.value).toBe(true);
    expect(session.accessToken.value).toBe("restored-access-token");
    expect(getRefreshToken()).toBe("restored-refresh-token");
    expect(session.profile.value?.email).toBe("alexey@example.com");
  });

  it("clears stale state on login failure", async () => {
    setRefreshToken("stale-refresh-token");
    const runtime = createRuntimeMock({
      loginWithFirebaseToken: async () => {
        throw new Error("login exchange failed");
      },
    });
    const session = createAuthSessionCore({ getAuthRuntime: () => runtime });

    session.accessToken.value = "stale-access-token";
    session.profile.value = {
      avatarUrl: null,
      canViewInvoices: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Stale User",
      email: "stale@example.com",
      id: "stale-user-id",
      role: "member",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    await expect(
      session.loginWithEmailPassword("alex@example.com", "password123"),
    ).rejects.toThrow("login exchange failed");

    expect(session.isAuthenticated.value).toBe(false);
    expect(session.accessToken.value).toBeNull();
    expect(session.profile.value).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(session.bootstrapComplete.value).toBe(true);
    expect(session.isSubmitting.value).toBe(false);
  });

  it.each([
    ["GitHub", "success"],
    ["GitHub", "failure"],
    ["Firebase", "success"],
    ["Firebase", "failure"],
    ["email", "success"],
    ["email", "failure"],
    ["Google", "success"],
    ["Google", "failure"],
  ] as const)(
    "rejects a late %s exchange %s without replacing a login from another tab",
    async (provider, outcome) => {
      const exchangeStarted = deferred<void>();
      const pending = deferred<TokenPairResponse>();
      const exchange = vi.fn(() => {
        exchangeStarted.resolve();
        return pending.promise;
      });
      const onClearSession = vi.fn();
      const onSessionContextChanged = vi.fn();
      const session = createAuthSessionCore({
        getAuthRuntime: () => createRuntimeMock({
          loginWithFirebaseToken: exchange,
          exchangeGithubSession: exchange,
        }),
        onClearSession,
        onSessionContextChanged,
      });
      const login = provider === "GitHub" ? session.loginWithGithubSession("handoff")
        : provider === "Firebase" ? session.loginWithFirebaseToken("firebase")
          : provider === "email" ? session.loginWithEmailPassword("alex@example.com", "password")
            : session.loginWithGoogle();
      const rejected = expect(login).rejects.toMatchObject({ localSessionInvalidated: true });
      await exchangeStarted.promise;
      expect(session.isSubmitting.value).toBe(true);

      // Another session core models another same-origin tab opening its own session.
      const otherTab = createAuthSessionCore({ getAuthRuntime: () => createRuntimeMock() });
      await otherTab.establishSessionFromTokenPair(newPair);
      if (outcome === "success") pending.resolve(oldPair);
      else pending.reject(new Error("late exchange failed"));

      await rejected;
      expect(otherTab.accessToken.value).toBe(newPair.accessToken);
      expect(getRefreshToken()).toBe(newPair.refreshToken);
      expect(session.accessToken.value).toBeNull();
      expect(session.profile.value).toBeNull();
      expect(session.bootstrapComplete.value).toBe(true);
      expect(session.isSubmitting.value).toBe(false);
      expect(onClearSession).toHaveBeenCalledOnce();
      expect(onSessionContextChanged).not.toHaveBeenCalled();

      // Another refresh by the stale tab must not consume the replacement.
      await expect(session.refreshAccessToken()).rejects.toBeInstanceOf(SessionContextChangedError);
      expect(getRefreshToken()).toBe(newPair.refreshToken);
    },
  );

  it.each([
    ["email", "success"],
    ["email", "failure"],
    ["Google", "success"],
    ["Google", "failure"],
  ] as const)(
    "does not start a %s API exchange after provider %s for an obsolete login",
    async (provider, outcome) => {
      const pending = deferred<string>();
      const loginWithFirebaseToken = vi.fn(async () => newPair);
      const runtime = createRuntimeMock({
        signInWithEmailPassword: () => pending.promise,
        signInWithGoogle: () => pending.promise,
        loginWithFirebaseToken,
      });
      const session = createAuthSessionCore({ getAuthRuntime: () => runtime });
      await session.establishSessionFromTokenPair(oldPair);
      const login = provider === "email"
        ? session.loginWithEmailPassword("alex@example.com", "password")
        : session.loginWithGoogle();
      const rejected = expect(login).rejects.toMatchObject({ localSessionInvalidated: true });

      setRefreshToken(newPair.refreshToken);
      if (outcome === "success") pending.resolve("late-firebase-token");
      else pending.reject(new Error("late provider failed"));
      await rejected;

      expect(loginWithFirebaseToken).not.toHaveBeenCalled();
      expect(session.accessToken.value).toBeNull();
      expect(session.profile.value).toBeNull();
      expect(getRefreshToken()).toBe(newPair.refreshToken);
      expect(session.isSubmitting.value).toBe(false);
    },
  );

  it.each(["success", "failure"] as const)(
    "rejects a late login %s when another tab removes its previous credential",
    async (outcome) => {
      const pending = deferred<TokenPairResponse>();
      const session = createAuthSessionCore({ getAuthRuntime: () => createRuntimeMock({
        exchangeGithubSession: () => pending.promise,
      }) });
      await session.establishSessionFromTokenPair(oldPair);
      const rejected = expect(session.loginWithGithubSession("handoff"))
        .rejects.toMatchObject({ localSessionInvalidated: true });
      clearRefreshToken();
      if (outcome === "success") pending.resolve(newPair);
      else pending.reject(new Error("old login failed"));
      await rejected;
      expect(getRefreshToken()).toBeNull();
      expect(session.accessToken.value).toBeNull();
      expect(session.profile.value).toBeNull();
    },
  );

  it.each(["stale", "invalidated"] as const)(
    "does not clear a known replacement credential when the %s tab fails to log in",
    async (previousSession) => {
      const runtime = createRuntimeMock({
        exchangeGithubSession: async () => { throw new Error("exchange failed"); },
      });
      const session = createAuthSessionCore({ getAuthRuntime: () => runtime });
      await session.establishSessionFromTokenPair(oldPair);
      setRefreshToken(newPair.refreshToken);
      if (previousSession === "invalidated") session.invalidateLocalSession();
      await expect(session.loginWithGithubSession("handoff")).rejects.toThrow("exchange failed");
      expect(getRefreshToken()).toBe(newPair.refreshToken);
      expect(session.accessToken.value).toBeNull();
      expect(session.profile.value).toBeNull();
      expect(session.bootstrapComplete.value).toBe(true);

      // An intentional new attempt can replace the credential it started with.
      await session.loginWithFirebaseToken("user-intentional-retry");
      expect(session.isAuthenticated.value).toBe(true);
      expect(getRefreshToken()).toBe("refresh-token-next");
    },
  );

  it.each(["success", "failure"] as const)(
    "keeps the latest submitting state when an earlier same-tab exchange completes with %s",
    async (outcome) => {
      const oldExchange = deferred<TokenPairResponse>();
      const newExchange = deferred<TokenPairResponse>();
      const exchange = vi.fn().mockReturnValueOnce(oldExchange.promise).mockReturnValueOnce(newExchange.promise);
      const session = createAuthSessionCore({ getAuthRuntime: () => createRuntimeMock({
        exchangeGithubSession: exchange,
      }) });
      const oldLogin = session.loginWithGithubSession("old-handoff");
      const rejected = expect(oldLogin).rejects.toBeInstanceOf(SessionContextChangedError);
      const newLogin = session.loginWithGithubSession("new-handoff");
      if (outcome === "success") oldExchange.resolve(oldPair);
      else oldExchange.reject(new Error("old exchange failed"));
      await rejected;
      expect(session.isSubmitting.value).toBe(true);
      expect(session.accessToken.value).toBeNull();
      expect(getRefreshToken()).toBeNull();
      newExchange.resolve(newPair);
      await newLogin;
      expect(session.isSubmitting.value).toBe(false);
      expect(session.accessToken.value).toBe(newPair.accessToken);
      expect(getRefreshToken()).toBe(newPair.refreshToken);
    },
  );

  it.each(["success", "failure"] as const)(
    "does not complete a pending login after local logout (%s)",
    async (outcome) => {
      const pending = deferred<TokenPairResponse>();
      const session = createAuthSessionCore({ getAuthRuntime: () => createRuntimeMock({
        exchangeGithubSession: () => pending.promise,
      }) });
      await session.establishSessionFromTokenPair(oldPair);
      const rejected = expect(session.loginWithGithubSession("handoff"))
        .rejects.toBeInstanceOf(SessionContextChangedError);
      await session.logout();
      expect(session.isSubmitting.value).toBe(false);
      if (outcome === "success") pending.resolve(newPair);
      else pending.reject(new Error("late login failed"));
      await rejected;
      expect(session.accessToken.value).toBeNull();
      expect(getRefreshToken()).toBeNull();
    },
  );

  it("does not refresh or clear another tab's credential during a pending guest login", async () => {
    const pending = deferred<TokenPairResponse>();
    const refreshSession = vi.fn(async () => oldPair);
    const signOutIdentityProvider = vi.fn(async () => undefined);
    const logoutSession = vi.fn(async () => undefined);
    const session = createAuthSessionCore({ getAuthRuntime: () => createRuntimeMock({
      exchangeGithubSession: () => pending.promise,
      refreshSession,
      signOutIdentityProvider,
      logoutSession,
    }) });
    const rejected = expect(session.loginWithGithubSession("handoff"))
      .rejects.toBeInstanceOf(SessionContextChangedError);
    expect(session.bootstrapComplete.value).toBe(false);
    setRefreshToken(newPair.refreshToken);
    await expect(session.refreshAccessToken()).rejects.toBeInstanceOf(SessionContextChangedError);
    await session.logout();
    pending.resolve(oldPair);
    await rejected;

    expect(refreshSession).not.toHaveBeenCalled();
    expect(logoutSession).not.toHaveBeenCalled();
    expect(signOutIdentityProvider).not.toHaveBeenCalled();
    expect(getRefreshToken()).toBe(newPair.refreshToken);
    expect(session.isSubmitting.value).toBe(false);
    expect(session.accessToken.value).toBeNull();
  });

  it.each(["success", "failure"] as const)(
    "allows an owned refresh rotation during a login exchange that finishes with %s",
    async (outcome) => {
      const pending = deferred<TokenPairResponse>();
      const session = createAuthSessionCore({ getAuthRuntime: () => createRuntimeMock({
        exchangeGithubSession: () => pending.promise,
        refreshSession: async () => newPair,
      }) });
      await session.establishSessionFromTokenPair(oldPair);
      const login = session.loginWithGithubSession("handoff");
      const completed = outcome === "success" ? login : expect(login).rejects.toThrow("exchange failed");
      await session.refreshAccessToken();
      expect(getRefreshToken()).toBe(newPair.refreshToken);
      if (outcome === "success") pending.resolve(oldPair);
      else pending.reject(new Error("exchange failed"));
      await completed;
      expect(session.accessToken.value).toBe(outcome === "success" ? oldPair.accessToken : null);
      expect(getRefreshToken()).toBe(outcome === "success" ? oldPair.refreshToken : null);
      expect(session.isSubmitting.value).toBe(false);
    },
  );

  it.each(["success", "failure"] as const)(
    "supersedes a rejected refresh during a login exchange that finishes with %s",
    async (outcome) => {
      const pending = deferred<TokenPairResponse>();
      const refresh = deferred<TokenPairResponse>();
      const session = createAuthSessionCore({ getAuthRuntime: () => createRuntimeMock({
        exchangeGithubSession: () => pending.promise,
        refreshSession: () => refresh.promise,
      }) });
      await session.establishSessionFromTokenPair(oldPair);
      const login = session.loginWithGithubSession("handoff");
      const completed = outcome === "success" ? login : expect(login).rejects.toThrow("exchange failed");
      const rejected = expect(session.refreshAccessToken()).rejects.toBeInstanceOf(SessionContextChangedError);
      refresh.reject(new Error("old refresh rejected"));
      await rejected;
      expect(session.isSubmitting.value).toBe(true);
      expect(session.accessToken.value).toBe(oldPair.accessToken);
      expect(getRefreshToken()).toBe(oldPair.refreshToken);
      if (outcome === "success") pending.resolve(newPair);
      else pending.reject(new Error("exchange failed"));
      await completed;
      expect(session.accessToken.value).toBe(outcome === "success" ? newPair.accessToken : null);
      expect(getRefreshToken()).toBe(outcome === "success" ? newPair.refreshToken : null);
      expect(session.isSubmitting.value).toBe(false);
    },
  );

  it.each(["success", "failure"] as const)(
    "rejects login when a different tab replaces the credential during its profile read (%s)",
    async (outcome) => {
      const pendingProfile = deferred<UserResponse>();
      const started = deferred<void>();
      const mock = createRuntimeMock();
      const currentUser = await mock.getCurrentUser("fixture");
      const session = createAuthSessionCore({ getAuthRuntime: () => createRuntimeMock({
        exchangeGithubSession: async () => oldPair,
        getCurrentUser: () => {
          started.resolve();
          return pendingProfile.promise;
        },
      }) });
      const rejected = expect(session.loginWithGithubSession("handoff"))
        .rejects.toMatchObject({ localSessionInvalidated: true });
      await started.promise;
      expect(session.isSubmitting.value).toBe(true);
      expect(getRefreshToken()).toBe(oldPair.refreshToken);
      setRefreshToken(newPair.refreshToken);
      if (outcome === "success") pendingProfile.resolve(currentUser);
      else pendingProfile.reject(new Error("late profile failed"));
      await rejected;
      expect(getRefreshToken()).toBe(newPair.refreshToken);
      expect(session.profile.value).toBeNull();
      expect(session.accessToken.value).toBeNull();
      expect(session.isSubmitting.value).toBe(false);
    },
  );

  it("exchanges a GitHub handoff code into an app session", async () => {
    const runtime = createRuntimeMock();
    const session = createAuthSessionCore({ getAuthRuntime: () => runtime });

    await session.loginWithGithubSession("handoff-code");

    expect(session.isAuthenticated.value).toBe(true);
    expect(session.profile.value?.email).toBe("alexey@example.com");
    expect(session.isSubmitting.value).toBe(false);
  });

  it("forwards password recovery calls to the auth runtime", async () => {
    const requestPasswordReset = vi.fn(async () => undefined);
    const verifyPasswordResetCode = vi.fn(async () => "alexey@example.com");
    const confirmPasswordReset = vi.fn(async () => undefined);
    const runtime = createRuntimeMock({
      requestPasswordReset,
      verifyPasswordResetCode,
      confirmPasswordReset,
    });
    const session = createAuthSessionCore({ getAuthRuntime: () => runtime });

    const verifiedEmail = await session.verifyPasswordResetCode("valid-code");
    await session.confirmPasswordReset("valid-code", "new-password");
    await session.requestPasswordReset("alexey@example.com");

    expect(verifiedEmail).toBe("alexey@example.com");
    expect(verifyPasswordResetCode).toHaveBeenCalledWith("valid-code");
    expect(confirmPasswordReset).toHaveBeenCalledWith(
      "valid-code",
      "new-password",
    );
    expect(requestPasswordReset).toHaveBeenCalledWith("alexey@example.com");
  });

  it("propagates password recovery failures without touching the session", async () => {
    const pendingRequest = deferred<void>();
    const runtime = createRuntimeMock({
      requestPasswordReset: () => pendingRequest.promise,
      verifyPasswordResetCode: async () => {
        throw new Error("verify failed");
      },
      confirmPasswordReset: async () => {
        throw new Error("confirm failed");
      },
    });
    const session = createAuthSessionCore({ getAuthRuntime: () => runtime });

    const request = session.requestPasswordReset("alexey@example.com");
    // Recovery calls bypass runSubmittingLogin, so the flag must stay down
    // even while the request is still pending.
    expect(session.isSubmitting.value).toBe(false);

    pendingRequest.reject(new Error("send failed"));
    await expect(request).rejects.toThrow("send failed");
    await expect(session.verifyPasswordResetCode("valid-code")).rejects.toThrow(
      "verify failed",
    );
    await expect(
      session.confirmPasswordReset("valid-code", "new-password"),
    ).rejects.toThrow("confirm failed");
    expect(session.isAuthenticated.value).toBe(false);
    expect(session.isSubmitting.value).toBe(false);
  });

  it("boots a provisioned admin session from a Google token exchange", async () => {
    const provisionedAdmin = {
      avatarUrl: null,
      canViewInvoices: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Workspace Admin",
      email: "admin@example.com",
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
      role: "admin" as const,
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const runtime = createRuntimeMock({
      getCurrentUser: async () => provisionedAdmin,
      loginWithFirebaseToken: async () => ({
        accessToken: "provisioned-google-access-token",
        accessTokenExpiresIn: 900,
        refreshToken: "provisioned-google-refresh-token",
      }),
    });
    const session = createAuthSessionCore({ getAuthRuntime: () => runtime });

    await session.loginWithGoogle();

    expect(session.isAuthenticated.value).toBe(true);
    expect(session.profile.value).toEqual(provisionedAdmin);
    expect(getRefreshToken()).toBe("provisioned-google-refresh-token");
  });

  it("forwards a Google provider ID token only from the Google sign-in result", async () => {
    const loginWithFirebaseToken = vi.fn(async () => newPair);
    const runtime = createRuntimeMock({
      loginWithFirebaseToken,
      signInWithGoogle: async () => ({
        firebaseIdToken: "firebase-google-token",
        googleIdToken: "google-provider-id-token",
      }),
    });
    const session = createAuthSessionCore({ getAuthRuntime: () => runtime });

    await session.loginWithGoogle();

    expect(loginWithFirebaseToken).toHaveBeenCalledWith(
      "firebase-google-token",
      "google-provider-id-token",
    );
  });

  it.each([
    ["Google", (session: ReturnType<typeof createAuthSessionCore>) => session.loginWithGoogle()],
    ["GitHub", (session: ReturnType<typeof createAuthSessionCore>) => session.loginWithGithubSession("handoff-code")],
  ])("clears guest state when the %s exchange fails", async (_provider, login) => {
    setRefreshToken("stale-refresh-token");
    const session = createAuthSessionCore({
      getAuthRuntime: () =>
        createRuntimeMock({
          loginWithFirebaseToken: async () => {
            throw new Error("exchange failed");
          },
          exchangeGithubSession: async () => {
            throw new Error("exchange failed");
          },
        }),
    });
    session.accessToken.value = "stale-access-token";

    await expect(login(session)).rejects.toThrow("exchange failed");

    expect(session.accessToken.value).toBeNull();
    expect(session.profile.value).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(session.bootstrapComplete.value).toBe(true);
  });

  it("runs session-context cleanup when a new app session starts", async () => {
    let cleanupCalls = 0;
    const runtime = createRuntimeMock();
    const session = createAuthSessionCore({
      getAuthRuntime: () => runtime,
      onSessionContextChanged: () => {
        cleanupCalls += 1;
      },
    });

    await session.loginWithEmailPassword("alex@example.com", "password123");

    expect(cleanupCalls).toBe(1);
    expect(session.accessToken.value).toBe("access-token");
  });

  it("establishes a session directly from an approved token pair", async () => {
    let cleanupCalls = 0;
    const runtime = createRuntimeMock();
    const session = createAuthSessionCore({
      getAuthRuntime: () => runtime,
      onSessionContextChanged: () => {
        cleanupCalls += 1;
      },
    });

    await session.establishSessionFromTokenPair({
      accessToken: "registered-access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "registered-refresh-token",
    });

    expect(cleanupCalls).toBe(1);
    expect(session.isAuthenticated.value).toBe(true);
    expect(session.accessToken.value).toBe("registered-access-token");
    expect(getRefreshToken()).toBe("registered-refresh-token");
    expect(session.profile.value?.email).toBe("alexey@example.com");
    expect(session.bootstrapComplete.value).toBe(true);
    expect(session.isSubmitting.value).toBe(false);
  });

  it("clears API and identity sessions on logout", async () => {
    let logoutCalls = 0;
    let identitySignOutCalls = 0;
    let clearCalls = 0;
    setRefreshToken("persisted-refresh-token");
    const runtime = createRuntimeMock({
      logoutSession: async () => {
        logoutCalls += 1;
      },
      signOutIdentityProvider: async () => {
        identitySignOutCalls += 1;
      },
    });
    const session = createAuthSessionCore({
      getAuthRuntime: () => runtime,
      onClearSession: () => {
        clearCalls += 1;
      },
    });

    session.accessToken.value = "current-access-token";

    await session.logout();

    expect(logoutCalls).toBe(1);
    expect(identitySignOutCalls).toBe(1);
    expect(clearCalls).toBe(1);
    expect(session.isAuthenticated.value).toBe(false);
    expect(session.profile.value).toBeNull();
    expect(getRefreshToken()).toBeNull();
  });

  it("refreshes access tokens with single-flight rotation", async () => {
    setRefreshToken("persisted-refresh-token");
    let resolveRefresh!: (_value: {
      accessToken: string;
      accessTokenExpiresIn: number;
      refreshToken: string;
    }) => void;
    const refreshSession = vi.fn(
      () =>
        new Promise<{
          accessToken: string;
          accessTokenExpiresIn: number;
          refreshToken: string;
        }>((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    const session = createAuthSessionCore({
      getAuthRuntime: () => createRuntimeMock({ refreshSession }),
    });
    const first = session.refreshAccessToken();
    const second = session.refreshAccessToken();

    resolveRefresh({
      accessToken: "next-access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "next-refresh-token",
    });

    await expect(Promise.all([first, second])).resolves.toEqual([
      "next-access-token",
      "next-access-token",
    ]);
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(session.accessToken.value).toBe("next-access-token");
    expect(getRefreshToken()).toBe("next-refresh-token");
  });

  it("clears the local session when access-token refresh fails", async () => {
    setRefreshToken("persisted-refresh-token");
    const session = createAuthSessionCore({
      getAuthRuntime: () =>
        createRuntimeMock({
          refreshSession: async () => {
            throw new Error("refresh failed");
          },
        }),
    });

    session.accessToken.value = "stale-access-token";

    await expect(session.refreshAccessToken()).rejects.toThrow("refresh failed");
    expect(session.accessToken.value).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(session.bootstrapComplete.value).toBe(true);
  });

  it("replaces the token pair after a successful workspace switch", async () => {
    setRefreshToken("persisted-refresh-token");
    const switchWorkspace = vi.fn(async () => ({
      accessToken: "switched-access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "switched-refresh-token",
    }));
    const session = createAuthSessionCore({
      getAuthRuntime: () => createRuntimeMock({ switchWorkspace }),
    });

    session.accessToken.value = "current-access-token";

    await expect(
      session.switchWorkspace("018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002"),
    ).resolves.toEqual({
      profileReloaded: true,
      profileReloadError: null,
    });

    expect(switchWorkspace).toHaveBeenCalledWith(
      "current-access-token",
      "persisted-refresh-token",
      "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002",
    );
    expect(session.accessToken.value).toBe("switched-access-token");
    expect(getRefreshToken()).toBe("switched-refresh-token");
    expect(session.profile.value?.email).toBe("alexey@example.com");
  });

  it("keeps the switched session and clears stale profile when profile reload fails", async () => {
    setRefreshToken("persisted-refresh-token");
    const session = createAuthSessionCore({
      getAuthRuntime: () =>
        createRuntimeMock({
          getCurrentUser: async () => {
            throw new Error("profile reload failed");
          },
        }),
    });

    session.accessToken.value = "current-access-token";
    session.profile.value = {
      avatarUrl: null,
      canViewInvoices: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Current User",
      email: "current@example.com",
      id: "current-user-id",
      role: "member",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    await expect(
      session.switchWorkspace("018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002"),
    ).resolves.toMatchObject({
      profileReloaded: false,
    });

    expect(session.accessToken.value).toBe("switched-access-token");
    expect(getRefreshToken()).toBe("switched-refresh-token");
    expect(session.profile.value).toBeNull();
    expect(session.bootstrapComplete.value).toBe(true);
  });

  it("preserves the current session when workspace switching fails", async () => {
    setRefreshToken("persisted-refresh-token");
    const session = createAuthSessionCore({
      getAuthRuntime: () =>
        createRuntimeMock({
          switchWorkspace: async () => {
            throw new Error("switch failed");
          },
        }),
    });

    session.accessToken.value = "current-access-token";
    session.profile.value = {
      avatarUrl: null,
      canViewInvoices: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Current User",
      email: "current@example.com",
      id: "current-user-id",
      role: "member",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    await expect(
      session.switchWorkspace("018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002"),
    ).rejects.toThrow("switch failed");

    expect(session.accessToken.value).toBe("current-access-token");
    expect(getRefreshToken()).toBe("persisted-refresh-token");
    expect(session.profile.value?.email).toBe("current@example.com");
  });
});
