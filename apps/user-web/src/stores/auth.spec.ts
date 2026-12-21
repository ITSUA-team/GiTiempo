import { beforeEach, describe, expect, it, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { watch } from "vue";
import type {
  CurrentUserWorkspaceMembershipListResponse,
  UserResponse,
} from "@gitiempo/shared";

import {
  clearRefreshToken,
  getRefreshToken,
  setRefreshToken,
} from "@gitiempo/web-shared/session-storage";
import {
  resetAuthRuntimeForTesting,
  setAuthRuntimeForTesting,
  type AuthRuntime,
} from "@/services/auth-runtime";
import { queryClient } from "@/query-client";
import { getUserServerStateScope } from "@/lib/server-state-scope";
import { userProjectsKeys } from "@/lib/query-keys";
import { useAuthStore } from "@/stores/auth";

const authenticatedQueryCacheProbeKey = ["auth-cache-probe"];

function seedAuthenticatedQueryCache(): void {
  queryClient.setQueryData(authenticatedQueryCacheProbeKey, "stale-data");
}

function expectAuthenticatedQueryCacheCleared(): void {
  expect(
    queryClient.getQueryData(authenticatedQueryCacheProbeKey),
  ).toBeUndefined();
}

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
  const workspaceMemberships: CurrentUserWorkspaceMembershipListResponse = {
    items: [
      {
        isCurrent: true,
        role: "member",
        workspaceId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001",
        workspaceName: "Workspace Alpha",
      },
    ],
  };

  return {
    getCurrentUser: async () => currentUser,
    listCurrentUserWorkspaces: async () => workspaceMemberships,
    loginWithFirebaseToken: async () => ({
      accessToken: "access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "refresh-token-next",
    }),
    logoutSession: async () => undefined,
    requestRegistrationEmail: async () => undefined,
    getRegistrationVerification: async () => ({
      email: "owner@example.com",
      expiresAt: "2026-01-02T00:00:00.000Z",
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
    exchangeGithubSession: async () => ({ accessToken: "github-access-token", accessTokenExpiresIn: 900, refreshToken: "github-refresh-token" }),
    signOutIdentityProvider: async () => undefined,
    requestPasswordReset: async () => undefined,
    verifyPasswordResetCode: async () => "user@example.com",
    confirmPasswordReset: async () => undefined,
    updateCurrentUser: async (_accessToken, input) => ({
      ...currentUser,
      ...input,
      updatedAt: "2026-01-02T00:00:00.000Z",
    }),
    ...overrides,
  };
}

describe("useAuthStore", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    clearRefreshToken();
    queryClient.clear();
    resetAuthRuntimeForTesting();
  });

  it("exposes guest auth labels from the app wrapper", () => {
    const authStore = useAuthStore();

    expect(authStore.displayName).toBe("Workspace member");
    expect(authStore.userInitials).toBe("WM");
    expect(authStore.workspaceName).toBe("Workspace");
  });

  it("restores a session from refresh token during bootstrap", async () => {
    setRefreshToken("persisted-refresh-token");
    setAuthRuntimeForTesting(createRuntimeMock());

    const authStore = useAuthStore();

    await authStore.bootstrapSession();

    expect(authStore.isAuthenticated).toBe(true);
    expect(authStore.accessToken).toBe("restored-access-token");
    expect(getRefreshToken()).toBe("restored-refresh-token");
    expect(authStore.bootstrapComplete).toBe(true);
    expect(authStore.displayName).toBe("Alexey Tsukanov");
  });

  it("stays in guest state when bootstrap starts without a persisted refresh token", async () => {
    let refreshCalls = 0;
    setAuthRuntimeForTesting(
      createRuntimeMock({
        refreshSession: async () => {
          refreshCalls += 1;
          throw new Error("refresh should not run without a token");
        },
      }),
    );

    const authStore = useAuthStore();
    seedAuthenticatedQueryCache();

    await authStore.bootstrapSession();

    expect(refreshCalls).toBe(0);
    expect(authStore.isAuthenticated).toBe(false);
    expect(authStore.profile).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(authStore.bootstrapComplete).toBe(true);
    expectAuthenticatedQueryCacheCleared();
  });

  it("clears invalid refresh token during bootstrap fallback", async () => {
    setRefreshToken("persisted-refresh-token");
    setAuthRuntimeForTesting(
      createRuntimeMock({
        refreshSession: async () => {
          throw new Error("invalid refresh token");
        },
      }),
    );

    const authStore = useAuthStore();
    seedAuthenticatedQueryCache();

    await authStore.bootstrapSession();

    expect(authStore.isAuthenticated).toBe(false);
    expect(authStore.accessToken).toBeNull();
    expect(authStore.profile).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(authStore.bootstrapComplete).toBe(true);
    expectAuthenticatedQueryCacheCleared();
  });

  it("clears authenticated query cache when access-token refresh fails", async () => {
    setRefreshToken("persisted-refresh-token");
    setAuthRuntimeForTesting(
      createRuntimeMock({
        refreshSession: async () => {
          throw new Error("refresh failed");
        },
      }),
    );

    const authStore = useAuthStore();
    authStore.accessToken = "stale-access-token";
    seedAuthenticatedQueryCache();

    await expect(authStore.refreshAccessToken()).rejects.toThrow(
      "refresh failed",
    );

    expect(authStore.isAuthenticated).toBe(false);
    expect(authStore.accessToken).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(authStore.bootstrapComplete).toBe(true);
    expectAuthenticatedQueryCacheCleared();
  });

  it.each(["same-scope", "role", "workspace", "user"] as const)(
    "does not replay old scoped API requests or reuse cached projects after a changed refresh scope (%s)",
    async (change) => {
      const token = (role: string, workspaceId: string, sub: string, exp: number) =>
        `header.${btoa(JSON.stringify({ role, workspaceId, sub, exp }))}.signature`;
      const oldToken = token("admin", "workspace", "user", 1);
      const newToken = token(change === "role" ? "member" : "admin",
        change === "workspace" ? "different-workspace" : "workspace",
        change === "user" ? "different-user" : "user", 2);
      const refreshSession = vi.fn(async () => ({
        accessToken: newToken, refreshToken: "new-refresh", accessTokenExpiresIn: 900,
      }));
      const runtime = createRuntimeMock({ refreshSession });
      setAuthRuntimeForTesting(runtime);
      const store = useAuthStore();
      await store.establishSessionFromTokenPair({
        accessToken: oldToken, refreshToken: "old-refresh", accessTokenExpiresIn: 900,
      });
      await store.loadWorkspaceMemberships();
      const previousKey = userProjectsKeys.visibleProjects(getUserServerStateScope(oldToken));
      const nextKey = userProjectsKeys.visibleProjects(getUserServerStateScope(newToken));
      queryClient.setQueryData(previousKey, ["private-project"]);
      let completeOldRead!: (data: string[]) => void;
      const oldRead = queryClient.fetchQuery({
        queryKey: previousKey,
        queryFn: () => new Promise<string[]>((resolve) => { completeOldRead = resolve; }),
        staleTime: 0,
      }).catch(() => undefined);
      let cacheAtRotation: unknown;
      const stopWatching = watch(() => store.accessToken, () => {
        cacheAtRotation = queryClient.getQueryData(previousKey);
      }, { flush: "sync" });

      try {
        const refresh = store.refreshAccessTokenForRequest();
        if (change === "same-scope") {
          await expect(refresh).resolves.toBe(newToken);
          expect(cacheAtRotation).toEqual(["private-project"]);
          expect(nextKey).toEqual(previousKey);
          expect(store.workspaceMemberships).not.toEqual([]);
          completeOldRead(["still-authorized"]);
          await oldRead;
          expect(queryClient.getQueryData(nextKey)).toEqual(["still-authorized"]);
        } else {
          await expect(refresh).rejects.toMatchObject({ name: "SessionContextChangedError" });
          expect(cacheAtRotation).toBeUndefined();
          expect(nextKey).not.toEqual(previousKey);
          expect(store.workspaceMemberships).toEqual([]);
          await queryClient.fetchQuery({ queryKey: nextKey, queryFn: async () => ["visible-project"] });
          completeOldRead(["private-project"]);
          await oldRead;
          expect(queryClient.getQueryData(previousKey)).toBeUndefined();
          expect(queryClient.getQueryData(nextKey)).toEqual(["visible-project"]);
        }
        expect(store.accessToken).toBe(newToken);
        expect(store.isAuthenticated).toBe(true);
        expect(getRefreshToken()).toBe("new-refresh");
        expect(refreshSession).toHaveBeenCalledExactlyOnceWith("old-refresh");
      } finally {
        stopWatching();
      }
    },
  );

  it("logs in with email/password and persists rotated token pair", async () => {
    setAuthRuntimeForTesting(createRuntimeMock());

    const authStore = useAuthStore();
    seedAuthenticatedQueryCache();

    await authStore.loginWithEmailPassword("alex@example.com", "password123");

    expect(authStore.isAuthenticated).toBe(true);
    expect(authStore.accessToken).toBe("access-token");
    expect(getRefreshToken()).toBe("refresh-token-next");
    expect(authStore.bootstrapComplete).toBe(true);
    expect(authStore.profile?.email).toBe("alexey@example.com");
    expectAuthenticatedQueryCacheCleared();
  });

  it("keeps submitting state active through provider sign-in and token exchange", async () => {
    let releaseProviderStep!: () => void;
    let releaseExchangeStep!: () => void;
    const providerStep = new Promise<void>((resolve) => {
      releaseProviderStep = resolve;
    });
    const exchangeStep = new Promise<void>((resolve) => {
      releaseExchangeStep = resolve;
    });
    setAuthRuntimeForTesting(
      createRuntimeMock({
        loginWithFirebaseToken: async () => {
          await exchangeStep;
          return {
            accessToken: "access-token",
            accessTokenExpiresIn: 900,
            refreshToken: "refresh-token-next",
          };
        },
        signInWithEmailPassword: async () => {
          await providerStep;
          return "firebase-email-token";
        },
      }),
    );

    const authStore = useAuthStore();
    const loginPromise = authStore.loginWithEmailPassword(
      "alex@example.com",
      "password123",
    );

    expect(authStore.isSubmitting).toBe(true);

    releaseProviderStep();
    await Promise.resolve();

    expect(authStore.isSubmitting).toBe(true);

    releaseExchangeStep();
    await loginPromise;

    expect(authStore.isSubmitting).toBe(false);
  });

  it("updates the workspace label from shell workspace loading", () => {
    const authStore = useAuthStore();

    expect(authStore.workspaceName).toBe("Workspace");

    authStore.setWorkspaceName("Updated Workspace");

    expect(authStore.workspaceName).toBe("Updated Workspace");
  });

  it("loads workspace memberships and updates the current workspace label", async () => {
    const memberships: CurrentUserWorkspaceMembershipListResponse = {
      items: [
        {
          isCurrent: false,
          role: "member",
          workspaceId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001",
          workspaceName: "Workspace Alpha",
        },
        {
          isCurrent: true,
          role: "pm",
          workspaceId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002",
          workspaceName: "Workspace Beta",
        },
      ],
    };
    setAuthRuntimeForTesting(
      createRuntimeMock({
        listCurrentUserWorkspaces: async () => memberships,
      }),
    );

    const authStore = useAuthStore();
    authStore.accessToken = "current-access-token";

    await expect(authStore.loadWorkspaceMemberships()).resolves.toEqual(
      memberships.items,
    );
    expect(authStore.workspaceMemberships).toEqual(memberships.items);
    expect(authStore.workspaceName).toBe("Workspace Beta");
    expect(authStore.hasAlternativeWorkspaces).toBe(true);
  });

  it("switches workspace, reloads memberships, and resets switching state", async () => {
    const currentUser: UserResponse = {
      avatarUrl: null,
      canViewInvoices: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Alexey Tsukanov",
      email: "alexey@example.com",
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
      role: "pm",
      updatedAt: "2026-01-02T00:00:00.000Z",
    };
    const switchWorkspace = async () => ({
      accessToken: "switched-access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "switched-refresh-token",
    });
    const memberships: CurrentUserWorkspaceMembershipListResponse = {
      items: [
        {
          isCurrent: false,
          role: "member",
          workspaceId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001",
          workspaceName: "Workspace Alpha",
        },
        {
          isCurrent: true,
          role: "pm",
          workspaceId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002",
          workspaceName: "Workspace Beta",
        },
      ],
    };

    setAuthRuntimeForTesting(
      createRuntimeMock({
        getCurrentUser: async () => currentUser,
        listCurrentUserWorkspaces: async () => memberships,
        switchWorkspace,
      }),
    );

    const authStore = useAuthStore();
    setRefreshToken("persisted-refresh-token");
    authStore.accessToken = "current-access-token";
    seedAuthenticatedQueryCache();
    authStore.profile = {
      avatarUrl: null,
      canViewInvoices: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Alexey Tsukanov",
      email: "alexey@example.com",
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
      role: "member",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    const switchingPromise = authStore.switchWorkspace(
      "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002",
    );

    expect(authStore.switchingWorkspaceId).toBe(
      "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002",
    );

    await expect(switchingPromise).resolves.toEqual({
      profileReloaded: true,
      profileReloadError: null,
      membershipsReloaded: true,
      reloadError: null,
    });

    expect(authStore.accessToken).toBe("switched-access-token");
    expect(getRefreshToken()).toBe("switched-refresh-token");
    expect(authStore.profile?.role).toBe("pm");
    expect(authStore.workspaceMemberships).toEqual(memberships.items);
    expect(authStore.workspaceName).toBe("Workspace Beta");
    expect(authStore.switchingWorkspaceId).toBeNull();
    expectAuthenticatedQueryCacheCleared();
  });

  it.each(["resolve", "reject"] as const)("rejects a switched membership read after another tab replaces the credential (%s)", async (outcome) => {
    let finishRead!: (value: CurrentUserWorkspaceMembershipListResponse) => void;
    let rejectRead!: (reason: Error) => void;
    let readStarted!: () => void;
    const started = new Promise<void>((resolve) => { readStarted = resolve; });
    setAuthRuntimeForTesting(createRuntimeMock({
      listCurrentUserWorkspaces: () => new Promise((resolve, reject) => {
        finishRead = resolve;
        rejectRead = reject;
        readStarted();
      }),
    }));
    const authStore = useAuthStore();
    await authStore.loginWithFirebaseToken("firebase-id-token");
    const pending = authStore.switchWorkspace("018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002");
    const rejected = expect(pending).rejects.toMatchObject({ localSessionInvalidated: true });
    await started;
    expect(authStore.accessToken).toBe("switched-access-token");
    setRefreshToken("another-tab-refresh");
    if (outcome === "resolve") {
      finishRead({ items: [{
        workspaceId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002",
        workspaceName: "Obsolete membership",
        role: "member",
        isCurrent: true,
      }] });
    } else {
      rejectRead(new Error("membership request failed"));
    }
    await rejected;
    expect(authStore.accessToken).toBeNull();
    expect(authStore.profile).toBeNull();
    expect(authStore.workspaceMemberships).toEqual([]);
    expect(authStore.workspaceName).toBe("Workspace");
    expect(authStore.switchingWorkspaceId).toBeNull();
    expect(getRefreshToken()).toBe("another-tab-refresh");
  });

  it("discards a switched membership read superseded by a newer same-tab session", async () => {
    let finishRead!: (value: CurrentUserWorkspaceMembershipListResponse) => void;
    let readStarted!: () => void;
    const started = new Promise<void>((resolve) => { readStarted = resolve; });
    setAuthRuntimeForTesting(createRuntimeMock({
      listCurrentUserWorkspaces: () => new Promise((resolve) => {
        finishRead = resolve;
        readStarted();
      }),
    }));
    const authStore = useAuthStore();
    await authStore.loginWithFirebaseToken("firebase-id-token");
    const pending = authStore.switchWorkspace("018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002");
    const rejected = expect(pending).rejects.toMatchObject({ name: "SessionContextChangedError" });
    await started;
    await authStore.establishSessionFromTokenPair({
      accessToken: "new-access",
      refreshToken: "new-refresh",
      accessTokenExpiresIn: 900,
    });
    finishRead({ items: [{
      workspaceId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002",
      workspaceName: "Obsolete membership",
      role: "member",
      isCurrent: true,
    }] });
    await rejected;
    expect(authStore.accessToken).toBe("new-access");
    expect(authStore.workspaceMemberships).toEqual([]);
    expect(getRefreshToken()).toBe("new-refresh");
    expect(authStore.switchingWorkspaceId).toBeNull();
  });

  it("keeps the switched session when membership reload fails after switching", async () => {
    const currentUser: UserResponse = {
      avatarUrl: null,
      canViewInvoices: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Alexey Tsukanov",
      email: "alexey@example.com",
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
      role: "pm",
      updatedAt: "2026-01-02T00:00:00.000Z",
    };
    setAuthRuntimeForTesting(
      createRuntimeMock({
        getCurrentUser: async () => currentUser,
        listCurrentUserWorkspaces: async () => {
          throw new Error("membership reload failed");
        },
      }),
    );

    const authStore = useAuthStore();
    setRefreshToken("persisted-refresh-token");
    authStore.accessToken = "current-access-token";
    seedAuthenticatedQueryCache();
    authStore.profile = {
      avatarUrl: null,
      canViewInvoices: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Alexey Tsukanov",
      email: "alexey@example.com",
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
      role: "member",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    await expect(
      authStore.switchWorkspace("018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002"),
    ).resolves.toMatchObject({
      profileReloaded: true,
      membershipsReloaded: false,
    });

    expect(authStore.accessToken).toBe("switched-access-token");
    expect(getRefreshToken()).toBe("switched-refresh-token");
    expect(authStore.profile?.role).toBe("pm");
    expect(authStore.switchingWorkspaceId).toBeNull();
    expectAuthenticatedQueryCacheCleared();
  });

  it("keeps the switched session and reports partial recovery when profile reload fails", async () => {
    const memberships = {
      items: [
        {
          isCurrent: true,
          role: "pm" as const,
          workspaceId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002",
          workspaceName: "Workspace Beta",
        },
      ],
    };
    setAuthRuntimeForTesting(
      createRuntimeMock({
        getCurrentUser: async () => {
          throw new Error("profile reload failed");
        },
        listCurrentUserWorkspaces: async () => memberships,
      }),
    );

    const authStore = useAuthStore();
    setRefreshToken("persisted-refresh-token");
    authStore.accessToken = "current-access-token";
    authStore.profile = {
      avatarUrl: null,
      canViewInvoices: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Alexey Tsukanov",
      email: "alexey@example.com",
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
      role: "member",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    await expect(
      authStore.switchWorkspace("018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002"),
    ).resolves.toMatchObject({
      profileReloaded: false,
      membershipsReloaded: true,
    });

    expect(authStore.accessToken).toBe("switched-access-token");
    expect(getRefreshToken()).toBe("switched-refresh-token");
    expect(authStore.profile).toBeNull();
    expect(authStore.workspaceMemberships).toEqual(memberships.items);
    expect(authStore.workspaceName).toBe("Workspace Beta");
    expect(authStore.switchingWorkspaceId).toBeNull();
  });

  it("resets switching state when workspace switching fails", async () => {
    setAuthRuntimeForTesting(
      createRuntimeMock({
        switchWorkspace: async () => {
          throw new Error("switch failed");
        },
      }),
    );

    const authStore = useAuthStore();
    setRefreshToken("persisted-refresh-token");
    authStore.accessToken = "current-access-token";
    authStore.profile = {
      avatarUrl: null,
      canViewInvoices: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Alexey Tsukanov",
      email: "alexey@example.com",
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
      role: "member",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    await expect(
      authStore.switchWorkspace("018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002"),
    ).rejects.toThrow("switch failed");

    expect(authStore.accessToken).toBe("current-access-token");
    expect(getRefreshToken()).toBe("persisted-refresh-token");
    expect(authStore.profile?.role).toBe("member");
    expect(authStore.switchingWorkspaceId).toBeNull();
  });

  it("logs in with a Firebase token and persists the token pair", async () => {
    setAuthRuntimeForTesting(createRuntimeMock());

    const authStore = useAuthStore();

    await authStore.loginWithFirebaseToken("firebase-id-token");

    expect(authStore.isAuthenticated).toBe(true);
    expect(authStore.accessToken).toBe("access-token");
    expect(getRefreshToken()).toBe("refresh-token-next");
    expect(authStore.profile?.email).toBe("alexey@example.com");
    expect(authStore.bootstrapComplete).toBe(true);
  });

  it("establishes a session directly from an approved token pair", async () => {
    setAuthRuntimeForTesting(createRuntimeMock());

    const authStore = useAuthStore();
    seedAuthenticatedQueryCache();

    await authStore.establishSessionFromTokenPair({
      accessToken: "registered-access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "registered-refresh-token",
    });

    expect(authStore.isAuthenticated).toBe(true);
    expect(authStore.accessToken).toBe("registered-access-token");
    expect(getRefreshToken()).toBe("registered-refresh-token");
    expect(authStore.profile?.email).toBe("alexey@example.com");
    expect(authStore.bootstrapComplete).toBe(true);
    expectAuthenticatedQueryCacheCleared();
  });

  it("clears stale local session state when login exchange fails", async () => {
    setRefreshToken("stale-refresh-token");
    setAuthRuntimeForTesting(
      createRuntimeMock({
        loginWithFirebaseToken: async () => {
          throw new Error("login exchange failed");
        },
      }),
    );

    const authStore = useAuthStore();
    authStore.accessToken = "stale-access-token";
    authStore.profile = {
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
      authStore.loginWithEmailPassword("alex@example.com", "password123"),
    ).rejects.toThrow("login exchange failed");

    expect(authStore.isAuthenticated).toBe(false);
    expect(authStore.accessToken).toBeNull();
    expect(authStore.profile).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(authStore.bootstrapComplete).toBe(true);
    expect(authStore.isSubmitting).toBe(false);
  });

  it("logs in with Google and persists the token pair", async () => {
    setAuthRuntimeForTesting(createRuntimeMock());

    const authStore = useAuthStore();

    await authStore.loginWithGoogle();

    expect(authStore.isAuthenticated).toBe(true);
    expect(authStore.accessToken).toBe("access-token");
    expect(getRefreshToken()).toBe("refresh-token-next");
    expect(authStore.profile?.email).toBe("alexey@example.com");
    expect(authStore.bootstrapComplete).toBe(true);
  });

  it("exchanges a GitHub handoff code and persists the token pair", async () => {
    setAuthRuntimeForTesting(createRuntimeMock());

    const authStore = useAuthStore();

    await authStore.loginWithGithubSession("handoff-code");

    expect(authStore.isAuthenticated).toBe(true);
    expect(authStore.accessToken).toBe("github-access-token");
    expect(getRefreshToken()).toBe("github-refresh-token");
    expect(authStore.profile?.email).toBe("alexey@example.com");
    expect(authStore.bootstrapComplete).toBe(true);
  });

  it("clears stale local session state when Google login fails", async () => {
    setRefreshToken("stale-refresh-token");
    setAuthRuntimeForTesting(
      createRuntimeMock({
        signInWithGoogle: async () => {
          throw new Error("google sign in failed");
        },
      }),
    );

    const authStore = useAuthStore();
    authStore.accessToken = "stale-access-token";
    authStore.profile = {
      avatarUrl: null,
      canViewInvoices: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Stale User",
      email: "stale@example.com",
      id: "stale-user-id",
      role: "member",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    await expect(authStore.loginWithGoogle()).rejects.toThrow(
      "google sign in failed",
    );

    expect(authStore.isAuthenticated).toBe(false);
    expect(authStore.accessToken).toBeNull();
    expect(authStore.profile).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(authStore.bootstrapComplete).toBe(true);
    expect(authStore.isSubmitting).toBe(false);
  });

  it("clears tokens on logout when API logout succeeds", async () => {
    let logoutCalls = 0;
    setRefreshToken("persisted-refresh-token");
    setAuthRuntimeForTesting(
      createRuntimeMock({
        logoutSession: async () => {
          logoutCalls += 1;
        },
      }),
    );

    const authStore = useAuthStore();
    authStore.accessToken = "current-access-token";
    authStore.setWorkspaceName("Updated Workspace");
    seedAuthenticatedQueryCache();

    await authStore.logout();

    expect(logoutCalls).toBe(1);
    expect(authStore.isAuthenticated).toBe(false);
    expect(authStore.accessToken).toBeNull();
    expect(authStore.profile).toBeNull();
    expect(authStore.workspaceName).toBe("Workspace");
    expect(getRefreshToken()).toBeNull();
    expect(authStore.bootstrapComplete).toBe(true);
    expectAuthenticatedQueryCacheCleared();
  });

  it("clears tokens on logout even when API logout fails", async () => {
    setRefreshToken("persisted-refresh-token");
    setAuthRuntimeForTesting(
      createRuntimeMock({
        logoutSession: async () => {
          throw new Error("logout failed");
        },
      }),
    );

    const authStore = useAuthStore();
    authStore.accessToken = "current-access-token";
    authStore.setWorkspaceName("Updated Workspace");

    await authStore.logout();

    expect(authStore.isAuthenticated).toBe(false);
    expect(authStore.accessToken).toBeNull();
    expect(authStore.profile).toBeNull();
    expect(authStore.workspaceName).toBe("Workspace");
    expect(getRefreshToken()).toBeNull();
    expect(authStore.bootstrapComplete).toBe(true);
  });

  it("updates the current user profile from the shared runtime boundary", async () => {
    setAuthRuntimeForTesting(createRuntimeMock());

    const authStore = useAuthStore();
    authStore.accessToken = "current-access-token";
    authStore.profile = {
      avatarUrl: null,
      canViewInvoices: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Alexey Tsukanov",
      email: "alexey@example.com",
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
      role: "member",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    await authStore.updateProfile({ displayName: "Alexey Updated" });

    expect(authStore.profile?.displayName).toBe("Alexey Updated");
    expect(authStore.displayName).toBe("Alexey Updated");
  });
});
