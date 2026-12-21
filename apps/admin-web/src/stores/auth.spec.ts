import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { QueryObserver } from "@tanstack/vue-query";
import type {
  CurrentUserWorkspaceMembershipListResponse,
  TokenPairResponse,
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
import { useAuthStore } from "@/stores/auth";
import { ApiError } from "@gitiempo/web-shared/http";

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
    canViewInvoices: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    displayName: "Admin User",
    email: "admin@example.com",
    id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
    role: "admin",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const workspaceMemberships: CurrentUserWorkspaceMembershipListResponse = {
    items: [
      {
        isCurrent: true,
        role: "admin",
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
    verifyPasswordResetCode: async () => "admin@example.com",
    confirmPasswordReset: async () => undefined,
    updateCurrentUser: async (_accessToken, input) => ({
      ...currentUser,
      ...input,
    }),
    ...overrides,
  };
}

describe("useAuthStore", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    setActivePinia(createPinia());
    clearRefreshToken();
    queryClient.clear();
    resetAuthRuntimeForTesting();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("exposes guest auth labels from the app wrapper", () => {
    const authStore = useAuthStore();

    expect(authStore.displayName).toBe("Admin User");
    expect(authStore.userInitials).toBe("AU");
    expect(authStore.workspaceName).toBe("Workspace Admin");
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
    expect(authStore.displayName).toBe("Admin User");
  });

  it.each(["focus-first", "bootstrap-first", "bootstrap-error", "focus-error"] as const)(
    "does not commit obsolete bootstrap permissions when a newer authorization check starts (%s)",
    async (order) => {
      setRefreshToken("persisted-refresh");
      const store = useAuthStore();
      const runtime = createRuntimeMock();
      const oldProfile = { ...(await runtime.getCurrentUser("fixture")), role: "pm" as const, canViewInvoices: true };
      const deniedProfile = { ...oldProfile, canViewInvoices: false };
      const memberships = { items: (await runtime.listCurrentUserWorkspaces("fixture")).items.map((item) => ({
        ...item, role: "pm" as const,
      })) };
      let resolveBootstrap!: (profile: UserResponse) => void;
      let rejectBootstrap!: (error: Error) => void;
      let resolveFocus!: (profile: UserResponse) => void;
      let rejectFocus!: (error: Error) => void;
      const getCurrentUser = vi.fn<AuthRuntime["getCurrentUser"]>(async () => deniedProfile)
        .mockImplementationOnce(() => new Promise((resolve, reject) => {
          resolveBootstrap = resolve;
          rejectBootstrap = reject;
        }))
        .mockImplementationOnce(() => new Promise((resolve, reject) => {
          resolveFocus = resolve;
          rejectFocus = reject;
        }));
      const listCurrentUserWorkspaces = vi.fn(async () => memberships);
      setAuthRuntimeForTesting({ ...runtime, getCurrentUser, listCurrentUserWorkspaces });
      const bootstrap = store.bootstrapSession();
      await vi.waitFor(() => expect(getCurrentUser).toHaveBeenCalledTimes(1));
      const focus = store.refreshAuthorizationContext();
      const coalescedFocus = store.refreshAuthorizationContext();
      await vi.waitFor(() => expect(getCurrentUser).toHaveBeenCalledTimes(2));

      if (order === "bootstrap-first") {
        resolveBootstrap(oldProfile);
        await Promise.resolve();
        await Promise.resolve();
        expect(store.bootstrapComplete).toBe(false);
        expect(store.profile).toBeNull();
        resolveFocus(deniedProfile);
        await focus;
      } else {
        if (order === "focus-error") rejectFocus(new ApiError("Unavailable", { status: 503 }));
        else resolveFocus(deniedProfile);
        await focus;
        expect(store.profile).toEqual(order === "focus-error" ? null : deniedProfile);
        if (order === "bootstrap-error") rejectBootstrap(new ApiError("Obsolete failure", { status: 503 }));
        else resolveBootstrap(oldProfile);
      }
      await bootstrap;
      expect(await coalescedFocus).toBe(await focus);
      expect(store.bootstrapComplete).toBe(true);
      expect(store.isBootstrapping).toBe(false);
      expect(store.profile).toEqual(order === "focus-error" ? null : deniedProfile);
      expect(store.isAuthenticated).toBe(true);
      expect(getCurrentUser).toHaveBeenCalledTimes(2);
      expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(1);
      if (order === "focus-error") {
        expect(store.workspaceMemberships).toEqual([]);
        await expect(store.refreshAuthorizationContext()).resolves.toBe(true);
        expect(getCurrentUser).toHaveBeenCalledTimes(3);
        expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(2);
        expect(store.profile).toEqual(deniedProfile);
      } else {
        await expect(store.loadWorkspaceMemberships()).resolves.toEqual(memberships.items);
        await expect(store.refreshAuthorizationContext()).resolves.toBe(false);
        expect(getCurrentUser).toHaveBeenCalledTimes(2);
        expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(1);
      }
    },
  );

  it("refreshes the current authorization context and clears broader cached data", async () => {
    let role: UserResponse["role"] = "admin";
    const authStore = useAuthStore();
    authStore.accessToken = "existing-access-token";
    authStore.profile = {
      avatarUrl: null,
      canViewInvoices: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Admin User",
      email: "admin@example.com",
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
      role,
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    setAuthRuntimeForTesting(
      createRuntimeMock({
        getCurrentUser: async () => ({
          avatarUrl: null,
          canViewInvoices: true,
          createdAt: "2026-01-01T00:00:00.000Z",
          displayName: "Admin User",
          email: "admin@example.com",
          id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
          role,
          updatedAt: "2026-01-01T00:00:00.000Z",
        }),
        listCurrentUserWorkspaces: async () => ({
          items: [
            {
              isCurrent: true,
              role,
              workspaceId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001",
              workspaceName: "Workspace Alpha",
            },
          ],
        }),
      }),
    );
    await authStore.loadWorkspaceMemberships();
    seedAuthenticatedQueryCache();

    role = "member";

    await expect(authStore.refreshAuthorizationContext()).resolves.toBe(true);

    expect(authStore.profile?.role).toBe("member");
    expect(authStore.workspaceMemberships[0]?.role).toBe("member");
    expectAuthenticatedQueryCacheCleared();
  });

  describe("own role reconciliation", () => {
    const expected = { userId: "admin-user", workspaceId: "workspace-1" };
    function token(role: UserResponse["role"]) {
      return `header.${btoa(JSON.stringify({ sub: expected.userId, workspaceId: expected.workspaceId, role }))}.signature`;
    }

    async function arrange(role: UserResponse["role"]) {
      const runtime = createRuntimeMock();
      const profile = { ...await runtime.getCurrentUser("unused"), id: expected.userId };
      setAuthRuntimeForTesting(createRuntimeMock({
        getCurrentUser: async () => ({ ...profile, role }),
        listCurrentUserWorkspaces: async () => ({
          items: [{ isCurrent: true, role, workspaceId: expected.workspaceId, workspaceName: "First" }],
        }),
        refreshSession: async () => ({
          accessToken: token(role), refreshToken: "renewed", accessTokenExpiresIn: 900,
        }),
      }));
      const store = useAuthStore();
      store.profile = profile;
      store.accessToken = token("admin");
      setRefreshToken("existing");
      seedAuthenticatedQueryCache();
      return store;
    }

    it.each(["pm", "member"] as const)("applies the saved %s role to token, profile and memberships", async (role) => {
      const store = await arrange(role);
      const pending = store.reconcileOwnRoleChange(expected, role);
      expect(store.profile).toBeNull();
      expectAuthenticatedQueryCacheCleared();
      expect(await store.refreshAuthorizationContext()).toBe(false);
      expect(await pending).toBe("restricted");
      expect(store.accessToken).toBe(token(role));
      expect(store.profile?.role).toBe(role);
      expect(store.workspaceMemberships[0]).toMatchObject({ role, isCurrent: true, workspaceId: expected.workspaceId });
    });

    it("rejects an older focus result following own-role renewal", async () => {
      const store = await arrange("pm");
      const runtime = createRuntimeMock();
      const profile = { ...await runtime.getCurrentUser("unused"), id: expected.userId };
      let resolveOld!: (profile: UserResponse) => void;
      const listCurrentUserWorkspaces = vi.fn(async (accessToken: string) => ({
        items: [{ isCurrent: true, role: accessToken === token("admin") ? "admin" as const : "pm" as const,
          workspaceId: expected.workspaceId, workspaceName: "Workspace" }],
      }));
      setAuthRuntimeForTesting(createRuntimeMock({
        getCurrentUser: vi.fn<AuthRuntime["getCurrentUser"]>(async () => ({ ...profile, role: "pm" }))
          .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; })),
        listCurrentUserWorkspaces,
        refreshSession: async () => ({
          accessToken: token("pm"), refreshToken: "renewed", accessTokenExpiresIn: 900,
        }),
      }));
      const older = store.refreshAuthorizationContext();
      await expect(store.reconcileOwnRoleChange(expected, "pm")).resolves.toBe("restricted");
      seedAuthenticatedQueryCache();
      resolveOld(profile);
      await expect(older).resolves.toBe(false);
      expect(store.profile?.role).toBe("pm");
      expect(store.workspaceMemberships[0]?.role).toBe("pm");
      expect(queryClient.getQueryData(authenticatedQueryCacheProbeKey)).toBe("stale-data");
      await expect(store.refreshAuthorizationContext()).resolves.toBe(false);
      expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(2);
    });

    it("rotates again when an in-flight refresh returns the old role", async () => {
      const store = await arrange("member");
      const nextRuntime = createRuntimeMock();
      const adminProfile = await nextRuntime.getCurrentUser("unused");
      let release!: () => void;
      const beforeSave = new Promise<void>((resolve) => { release = resolve; });
      const refreshSession = vi.fn<AuthRuntime["refreshSession"]>()
        .mockImplementationOnce(async () => {
          await beforeSave;
          return { accessToken: token("admin"), refreshToken: "first", accessTokenExpiresIn: 900 };
        })
        .mockResolvedValue({ accessToken: token("member"), refreshToken: "second", accessTokenExpiresIn: 900 });
      setAuthRuntimeForTesting(createRuntimeMock({
        refreshSession,
        getCurrentUser: async () => ({ ...adminProfile, id: expected.userId, role: "member" }),
        listCurrentUserWorkspaces: async () => ({
          items: [{ isCurrent: true, role: "member", workspaceId: expected.workspaceId, workspaceName: "First" }],
        }),
      }));
      const oldRotation = store.refreshAccessToken();
      const reconciliation = store.reconcileOwnRoleChange(expected, "member");
      release();
      await oldRotation;
      expect(await reconciliation).toBe("restricted");
      expect(refreshSession).toHaveBeenCalledTimes(2);
      expect(store.accessToken).toBe(token("member"));
    });

    it("requires explicit recovery when the requested demotion is still unconfirmed", async () => {
      const store = await arrange("admin");
      expect(await store.reconcileOwnRoleChange(expected, "pm")).toBe("unavailable");
      expect(await store.refreshAuthorizationContext()).toBe(false);
      expect(store.profile).toBeNull();
      expect(store.isAuthenticated).toBe(false);
      expect(getRefreshToken()).toBeNull();
      expect(store.workspaceMemberships).toEqual([]);
      expectAuthenticatedQueryCacheCleared();
    });

    it("keeps a credential that another tab replaced before reconciliation", async () => {
      const store = await arrange("admin");
      await store.establishSessionFromTokenPair({
        accessToken: token("admin"), refreshToken: "original", accessTokenExpiresIn: 900,
      });
      setRefreshToken("other-tab");
      const refreshSession = vi.fn<AuthRuntime["refreshSession"]>();
      setAuthRuntimeForTesting(createRuntimeMock({ refreshSession }));

      expect(await store.reconcileOwnRoleChange(expected, "member")).toBe("unavailable");
      await expect(store.refreshAccessToken()).rejects.toThrow("Your session changed");
      expect(refreshSession).not.toHaveBeenCalled();
      expect(getRefreshToken()).toBe("other-tab");
      expect(store.isAuthenticated).toBe(false);
      expect(store.profile).toBeNull();
    });

    it.each(["rotation", "authorization context"] as const)(
      "preserves another tab's credential during %s and clears local access",
      async (phase) => {
        const store = await arrange("member");
        const runtime = createRuntimeMock();
        const profile = await runtime.getCurrentUser("unused");
        setAuthRuntimeForTesting(createRuntimeMock({
          refreshSession: async () => {
            if (phase === "rotation") setRefreshToken("other-tab");
            return { accessToken: token("member"), refreshToken: "local", accessTokenExpiresIn: 900 };
          },
          getCurrentUser: async () => {
            if (phase === "authorization context") setRefreshToken("other-tab");
            return { ...profile, id: expected.userId, role: "member" };
          },
          listCurrentUserWorkspaces: async () => ({
            items: [{ isCurrent: true, role: "member", workspaceId: expected.workspaceId, workspaceName: "First" }],
          }),
        }));

        expect(await store.reconcileOwnRoleChange(expected, "member")).toBe("unavailable");
        expect(getRefreshToken()).toBe("other-tab");
        expect(store.isAuthenticated).toBe(false);
        expect(store.profile).toBeNull();
        expect(store.workspaceMemberships).toEqual([]);
        expect(await store.refreshAuthorizationContext()).toBe(false);
      },
    );

    it("denies access when renewal fails", async () => {
      const store = await arrange("pm");
      setAuthRuntimeForTesting(createRuntimeMock({ refreshSession: async () => { throw new Error("offline"); } }));
      expect(await store.reconcileOwnRoleChange(expected, "pm")).toBe("unavailable");
      expect(store.profile).toBeNull();
      expect(store.accessToken).toBeNull();
    });
  });

  it.each([false, true])("handles an initial joined membership read with changed invoice access: %s", async (changed) => {
    const store = useAuthStore();
    const runtime = createRuntimeMock();
    const profile = await runtime.getCurrentUser("token");
    const memberships = await runtime.listCurrentUserWorkspaces("token");
    const token = `header.${btoa(JSON.stringify({ sub: profile.id, workspaceId: memberships.items[0]!.workspaceId, role: profile.role }))}.signature`;
    let resolveMemberships!: (response: CurrentUserWorkspaceMembershipListResponse) => void;
    const listCurrentUserWorkspaces = vi.fn(runtime.listCurrentUserWorkspaces).mockImplementationOnce(
      () => new Promise(resolve => { resolveMemberships = resolve; }),
    );
    const getCurrentUser = vi.fn(runtime.getCurrentUser).mockResolvedValueOnce(profile)
      .mockResolvedValueOnce({ ...profile, canViewInvoices: !changed });
    setAuthRuntimeForTesting({ ...runtime, getCurrentUser, listCurrentUserWorkspaces });
    await store.establishSessionFromTokenPair({ accessToken: token, refreshToken: "original", accessTokenExpiresIn: 900 });
    seedAuthenticatedQueryCache();
    const version = store.authenticatedDataVersion;
    const shell = store.loadWorkspaceMemberships();
    const focus = store.refreshAuthorizationContext();
    expect(listCurrentUserWorkspaces).toHaveBeenCalledExactlyOnceWith(token);
    resolveMemberships(memberships);
    await expect(focus).resolves.toBe(changed);
    await expect(shell).resolves.toEqual(memberships.items);
    expect(store.profile?.canViewInvoices).toBe(!changed);
    expect(store.workspaceMemberships).toEqual(memberships.items);
    expect(store.authenticatedDataVersion).toBe(version + Number(changed));
    if (changed) expectAuthenticatedQueryCacheCleared();
    else expect(queryClient.getQueryData(authenticatedQueryCacheProbeKey)).toBe("stale-data");
    vi.setSystemTime(Date.now() + 59_999);
    await expect(store.refreshAuthorizationContext()).resolves.toBe(false);
    expect(getCurrentUser).toHaveBeenCalledTimes(2);
    expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(1);
  });

  it.each(["missing-current", "wrong-workspace"] as const)("rejects an initial joined membership read with %s", async (problem) => {
    const store = useAuthStore();
    const runtime = createRuntimeMock();
    const profile = await runtime.getCurrentUser("token");
    const memberships = await runtime.listCurrentUserWorkspaces("token");
    const token = `header.${btoa(JSON.stringify({ sub: profile.id, workspaceId: memberships.items[0]!.workspaceId, role: profile.role }))}.signature`;
    let resolveMemberships!: (response: CurrentUserWorkspaceMembershipListResponse) => void;
    const listCurrentUserWorkspaces = vi.fn(runtime.listCurrentUserWorkspaces).mockImplementationOnce(
      () => new Promise(resolve => { resolveMemberships = resolve; }),
    );
    setAuthRuntimeForTesting({ ...runtime, listCurrentUserWorkspaces });
    await store.establishSessionFromTokenPair({ accessToken: token, refreshToken: "original", accessTokenExpiresIn: 900 });
    seedAuthenticatedQueryCache();
    const shell = store.loadWorkspaceMemberships();
    const focus = store.refreshAuthorizationContext();
    resolveMemberships({ items: problem === "missing-current" ? [] : [{ ...memberships.items[0]!, workspaceId: "different" }] });
    await expect(focus).resolves.toBe(true);
    await expect(shell).resolves.toEqual([]);
    expect(store.profile).toBeNull();
    expect(store.workspaceMemberships).toEqual([]);
    expectAuthenticatedQueryCacheCleared();
    if (problem === "missing-current") {
      expect(store.accessToken).toBe(token);
      await expect(store.refreshAuthorizationContext()).resolves.toBe(true);
      expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(2);
      expect(store.workspaceMemberships).toEqual(memberships.items);
    } else {
      expect(store.accessToken).toBeNull();
    }
  });

  it("keeps even stale active page queries intact for unchanged access and display updates", async () => {
    const authStore = useAuthStore();
    authStore.accessToken = "existing-access-token";
    const runtime = createRuntimeMock();
    const profile = await runtime.getCurrentUser("token");
    const memberships = (await runtime.listCurrentUserWorkspaces("token")).items;
    memberships.push({ isCurrent: false, role: "pm", workspaceId: "other", workspaceName: "Other" });
    authStore.profile = profile;
    authStore.workspaceMemberships = memberships;

    let nextProfile = profile;
    let nextMemberships = memberships;
    setAuthRuntimeForTesting(createRuntimeMock({
      getCurrentUser: async () => nextProfile,
      listCurrentUserWorkspaces: async () => ({ items: nextMemberships }),
    }));
    const pageRead = vi.fn(async () => "page");
    await queryClient.fetchQuery({ queryKey: ["page"], queryFn: pageRead });
    const observer = new QueryObserver(queryClient, { queryKey: ["page"], queryFn: pageRead });
    const stop = observer.subscribe(() => undefined);
    const clear = vi.spyOn(queryClient, "clear");
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    try {
      vi.setSystemTime(Date.now() + 30_000);
      await expect(authStore.refreshAuthorizationContext()).resolves.toBe(false);
      nextProfile = { ...profile, displayName: "Renamed user" };
      nextMemberships = [...memberships].reverse().map((membership) => ({
        ...membership,
        workspaceName: membership.isCurrent ? "Renamed workspace" : membership.workspaceName,
      }));
      vi.setSystemTime(Date.now() + 60_000);
      await expect(authStore.refreshAuthorizationContext()).resolves.toBe(false);

      expect(authStore.profile?.displayName).toBe("Renamed user");
      expect(authStore.workspaceName).toBe("Renamed workspace");
      expect(authStore.workspaceMemberships).toEqual(nextMemberships);
      expect(clear).not.toHaveBeenCalled();
      expect(invalidate).not.toHaveBeenCalled();
      expect(pageRead).toHaveBeenCalledTimes(1);
      expect(queryClient.getQueryData(["page"])).toBe("page");
    } finally {
      stop();
    }
  });

  it.each(["removed", "role", "display"] as const)(
    "reconciles a %s membership change detected by the shell after ordinary rotation",
    async (change) => {
      const runtime = createRuntimeMock();
      const profile = await runtime.getCurrentUser("unused");
      const [current] = (await runtime.listCurrentUserWorkspaces("unused")).items;
      if (!current) throw new Error("Test membership is missing");
      const other = { isCurrent: false, role: "admin" as const, workspaceId: "other", workspaceName: "Other" };
      const token = (expires: number) =>
        `header.${btoa(JSON.stringify({ sub: profile.id, workspaceId: current.workspaceId, role: "admin", exp: expires }))}.signature`;
      const initialMemberships = [current, other];
      let memberships: CurrentUserWorkspaceMembershipListResponse["items"] = initialMemberships;
      const readProfile = vi.fn(async () => profile);
      const readMemberships = vi.fn(async () => ({ items: memberships }));
      setAuthRuntimeForTesting(createRuntimeMock({
        getCurrentUser: readProfile,
        listCurrentUserWorkspaces: readMemberships,
        refreshSession: async () => ({ accessToken: token(2), refreshToken: "next", accessTokenExpiresIn: 900 }),
      }));
      const store = useAuthStore();
      await store.establishSessionFromTokenPair({ accessToken: token(1), refreshToken: "initial", accessTokenExpiresIn: 900 });
      seedAuthenticatedQueryCache();
      await store.loadWorkspaceMemberships();
      // Initial shell loading does not clear a freshly populated authorized page.
      expect(queryClient.getQueryData(authenticatedQueryCacheProbeKey)).toBe("stale-data");
      await expect(store.refreshAuthorizationContext()).resolves.toBe(false);

      memberships = change === "removed" ? [current]
        : change === "role" ? [current, { ...other, role: "pm" }]
        : [{ ...other, workspaceName: "Renamed" }, current];
      vi.setSystemTime(Date.now() + 1_000);
      const dataVersion = store.authenticatedDataVersion;
      const sessionVersion = store.authenticatedSessionVersion;
      await store.refreshAccessToken();
      await store.loadWorkspaceMemberships();
      expect(store.workspaceMemberships).toEqual(memberships);
      expect(store.authenticatedSessionVersion).toBe(sessionVersion);

      expect(store.authenticatedDataVersion).toBe(dataVersion + (change === "display" ? 0 : 1));
      expect(queryClient.getQueryData(authenticatedQueryCacheProbeKey)).toBe(
        change === "display" ? "stale-data" : undefined,
      );
      queryClient.setQueryData(authenticatedQueryCacheProbeKey, "reloaded");
      readProfile.mockClear();
      readMemberships.mockClear();
      await expect(store.refreshAuthorizationContext()).resolves.toBe(false);
      expect(readProfile).toHaveBeenCalledTimes(change === "display" ? 0 : 1);
      expect(readMemberships).toHaveBeenCalledTimes(change === "display" ? 0 : 1);
      expect(queryClient.getQueryData(authenticatedQueryCacheProbeKey)).toBe("reloaded");
    },
  );

  it("hides the old page context when a standalone shell read detects a conflicting current membership", async () => {
    const runtime = createRuntimeMock();
    const profile = await runtime.getCurrentUser("unused");
    const memberships = (await runtime.listCurrentUserWorkspaces("unused")).items;
    let current = memberships;
    const readProfile = vi.fn(async () => profile);
    setAuthRuntimeForTesting(createRuntimeMock({
      getCurrentUser: readProfile,
      listCurrentUserWorkspaces: async () => ({ items: current }),
    }));
    const store = useAuthStore();
    store.accessToken = "current-token";
    store.profile = profile;
    await store.loadWorkspaceMemberships();
    await store.refreshAuthorizationContext();
    seedAuthenticatedQueryCache();

    current = memberships.map((membership) => ({ ...membership, role: "pm" }));
    await expect(store.loadWorkspaceMemberships()).rejects.toThrow("Incomplete or inconsistent authorization context");
    expect(store.profile).toBeNull();
    expect(store.workspaceMemberships).toEqual([]);
    expectAuthenticatedQueryCacheCleared();
    current = memberships;
    readProfile.mockClear();
    await expect(store.refreshAuthorizationContext()).resolves.toBe(true);
    expect(readProfile).toHaveBeenCalledTimes(1);
    expect(store.profile).toEqual(profile);
  });

  it.each(["profile-id", "role", "invoice", "membership", "membership-role", "current"] as const)(
    "clears unsafe page cache for an effective %s change", async (change) => {
      const store = useAuthStore();
      store.accessToken = "token";
      const runtime = createRuntimeMock();
      const profile = await runtime.getCurrentUser("token");
      const memberships = [
        ...(await runtime.listCurrentUserWorkspaces("token")).items,
        { isCurrent: false, role: "admin" as const, workspaceId: "other-workspace", workspaceName: "Other" },
      ];
      store.profile = profile;
      store.workspaceMemberships = memberships;
      seedAuthenticatedQueryCache();

      const nextProfile = change === "profile-id" ? { ...profile, id: "different" }
        : change === "role" ? { ...profile, role: "pm" as const }
        : change === "invoice" ? { ...profile, canViewInvoices: false } : profile;
      const nextMemberships = change === "membership" ? memberships.filter((membership) => membership.isCurrent) : memberships.map((membership) => ({
        ...membership,
        role: change === "role" && membership.isCurrent || change === "membership-role" && !membership.isCurrent
          ? "pm" as const : membership.role,
        isCurrent: change === "current" ? !membership.isCurrent : membership.isCurrent,
      }));
      setAuthRuntimeForTesting(createRuntimeMock({
        getCurrentUser: async () => nextProfile,
        listCurrentUserWorkspaces: async () => ({ items: nextMemberships }),
      }));

      await expect(store.refreshAuthorizationContext()).resolves.toBe(true);
      expectAuthenticatedQueryCacheCleared();
      expect(store.profile).toEqual(nextProfile);
      expect(store.workspaceMemberships).toEqual(nextMemberships);
    },
  );

  it.each(["missing-current", "multiple-current", "role-mismatch"] as const)(
    "rejects an inconsistent authorization pair (%s) without granting freshness", async (problem) => {
      const store = useAuthStore();
      const runtime = createRuntimeMock();
      const profile = await runtime.getCurrentUser("token");
      const { items } = await runtime.listCurrentUserWorkspaces("token");
      const token = `header.${btoa(JSON.stringify({ sub: profile.id, workspaceId: items[0]!.workspaceId, role: profile.role }))}.signature`;
      setAuthRuntimeForTesting(runtime);
      await store.establishSessionFromTokenPair({ accessToken: token, refreshToken: "original", accessTokenExpiresIn: 900 });
      await store.refreshAuthorizationContext();
      vi.setSystemTime(Date.now() + 60_000);
      seedAuthenticatedQueryCache();

      const badMemberships = problem === "missing-current" ? []
        : problem === "multiple-current" ? [...items, { ...items[0]!, workspaceId: "other" }]
        : items.map((membership) => ({ ...membership, role: "pm" as const }));
      const readMemberships = vi.fn(runtime.listCurrentUserWorkspaces)
        .mockResolvedValueOnce({ items: badMemberships });
      const readUser = vi.fn(runtime.getCurrentUser);
      const refreshSession = vi.fn(runtime.refreshSession);
      setAuthRuntimeForTesting({ ...runtime, getCurrentUser: readUser, listCurrentUserWorkspaces: readMemberships, refreshSession });

      await expect(store.refreshAuthorizationContext()).resolves.toBe(true);
      expect(store.profile).toBeNull();
      expect(store.workspaceMemberships).toEqual([]);
      expect(store.accessToken).toBe(token);
      expectAuthenticatedQueryCacheCleared();

      await expect(store.refreshAuthorizationContext()).resolves.toBe(true);
      expect(store.profile).toEqual(profile);
      expect(store.workspaceMemberships).toEqual(items);
      expect(readUser).toHaveBeenCalledTimes(2);
      expect(readMemberships).toHaveBeenCalledTimes(2);
      expect(refreshSession).not.toHaveBeenCalled();
      await expect(store.refreshAuthorizationContext()).resolves.toBe(false);
      expect(readUser).toHaveBeenCalledTimes(2);
    },
  );

  it("ignores a stale focus refresh after the access token changes", async () => {
    let resolveProfile!: (profile: UserResponse) => void;
    const authStore = useAuthStore();
    authStore.accessToken = "old-access-token";
    authStore.profile = {
      avatarUrl: null,
      canViewInvoices: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "New Admin",
      email: "new@example.com",
      id: "new-user-id",
      role: "admin",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    setAuthRuntimeForTesting(
      createRuntimeMock({
        getCurrentUser: () =>
          new Promise<UserResponse>((resolve) => {
            resolveProfile = resolve;
          }),
        listCurrentUserWorkspaces: async () => ({ items: [] }),
      }),
    );

    const refresh = authStore.refreshAuthorizationContext();
    authStore.accessToken = "new-access-token";
    resolveProfile({
      avatarUrl: null,
      canViewInvoices: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Old Member",
      email: "old@example.com",
      id: "old-user-id",
      role: "member",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });

    await expect(refresh).resolves.toBe(false);
    expect(authStore.profile?.id).toBe("new-user-id");
  });

  it("coalesces a slow first focus and uses the completion-based 60-second window without sliding it", async () => {
    const runtime = createRuntimeMock();
    const profile = await runtime.getCurrentUser("token");
    const membershipResponse = await runtime.listCurrentUserWorkspaces("token");
    let resolveProfile!: (profile: UserResponse) => void;
    let resolveMemberships!: (response: CurrentUserWorkspaceMembershipListResponse) => void;
    const getCurrentUser = vi.fn(runtime.getCurrentUser).mockImplementationOnce(
      () => new Promise((resolve) => { resolveProfile = resolve; }),
    );
    const listCurrentUserWorkspaces = vi.fn(runtime.listCurrentUserWorkspaces).mockImplementationOnce(
      () => new Promise((resolve) => { resolveMemberships = resolve; }),
    );
    setAuthRuntimeForTesting({ ...runtime, getCurrentUser, listCurrentUserWorkspaces });
    const store = useAuthStore();
    store.accessToken = "token";
    const first = store.refreshAuthorizationContext();
    vi.setSystemTime(Date.now() + 90_000);
    const overlapping = store.refreshAuthorizationContext();
    expect(getCurrentUser).toHaveBeenCalledTimes(1);
    expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(1);
    resolveProfile(profile);
    resolveMemberships(membershipResponse);
    await expect(Promise.all([first, overlapping])).resolves.toEqual([true, true]);

    const completedAt = Date.now();
    vi.setSystemTime(completedAt + 59_999);
    await expect(store.refreshAuthorizationContext()).resolves.toBe(false);
    expect(getCurrentUser).toHaveBeenCalledTimes(1);
    expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(1);
    vi.setSystemTime(completedAt + 60_000);
    await expect(store.refreshAuthorizationContext()).resolves.toBe(false);
    expect(getCurrentUser).toHaveBeenCalledTimes(2);
    expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(2);
  });

  it("retains the session after a failed authorization read and recovers on retry", async () => {
    setRefreshToken("persisted-refresh-token");
    const authStore = useAuthStore();
    authStore.accessToken = "existing-access-token";
    const runtime = createRuntimeMock();
    setAuthRuntimeForTesting(runtime);
    await authStore.refreshAuthorizationContext();
    vi.setSystemTime(Date.now() + 60_000);
    seedAuthenticatedQueryCache();
    setAuthRuntimeForTesting({
      ...runtime,
      listCurrentUserWorkspaces: async () => {
        throw new Error("network unavailable");
      },
    });

    await expect(authStore.refreshAuthorizationContext()).resolves.toBe(true);

    expect(authStore.profile).toBeNull();
    expect(authStore.workspaceMemberships).toEqual([]);
    expectAuthenticatedQueryCacheCleared();
    expect(authStore.accessToken).toBe("existing-access-token");
    expect(getRefreshToken()).toBe("persisted-refresh-token");

    setAuthRuntimeForTesting(runtime);
    await expect(authStore.refreshAuthorizationContext()).resolves.toBe(true);

    expect(authStore.profile?.role).toBe("admin");
    expect(authStore.workspaceMemberships[0]?.workspaceName).toBe("Workspace Alpha");
    expect(authStore.workspaceName).toBe("Workspace Alpha");
    expect(authStore.accessToken).toBe("existing-access-token");
  });

  it("refreshes an expired access token once before retrying authorization reads", async () => {
    setRefreshToken("persisted-refresh-token");
    const authStore = useAuthStore();
    authStore.accessToken = "expired-access-token";
    const runtime = createRuntimeMock();
    const readUser = vi.fn(async (token: string) => {
      if (token === "expired-access-token") {
        throw new ApiError("Expired access token", { status: 401 });
      }
      return runtime.getCurrentUser(token);
    });
    const readMemberships = vi.fn(runtime.listCurrentUserWorkspaces);
    const refreshSession = vi.fn(runtime.refreshSession);
    setAuthRuntimeForTesting({ ...runtime, getCurrentUser: readUser,
      listCurrentUserWorkspaces: readMemberships, refreshSession });

    const first = authStore.refreshAuthorizationContext();
    const second = authStore.refreshAuthorizationContext();
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);

    expect(refreshSession).toHaveBeenCalledExactlyOnceWith("persisted-refresh-token");
    expect(readUser.mock.calls.map(([token]) => token)).toEqual([
      "expired-access-token", "restored-access-token",
    ]);
    expect(readMemberships.mock.calls.map(([token]) => token)).toEqual([
      "expired-access-token", "restored-access-token",
    ]);
    expect(authStore.accessToken).toBe("restored-access-token");
    expect(getRefreshToken()).toBe("restored-refresh-token");
    expect(authStore.profile?.role).toBe("admin");
  });

  it("clears the session and protected data if the authorization retry also returns 401", async () => {
    setRefreshToken("persisted-refresh-token");
    const authStore = useAuthStore();
    authStore.accessToken = "expired-access-token";
    const runtime = createRuntimeMock();
    setAuthRuntimeForTesting(runtime);
    await authStore.refreshAuthorizationContext();
    vi.setSystemTime(Date.now() + 60_000);
    seedAuthenticatedQueryCache();
    const refreshSession = vi.fn(runtime.refreshSession);
    setAuthRuntimeForTesting({ ...runtime, refreshSession,
      getCurrentUser: async () => {
        throw new ApiError("Membership unavailable", { status: 401 });
      },
    });

    await expect(authStore.refreshAuthorizationContext()).resolves.toBe(true);

    expect(refreshSession).toHaveBeenCalledOnce();
    expect(authStore.accessToken).toBeNull();
    expect(authStore.isAuthenticated).toBe(false);
    expect(getRefreshToken()).toBeNull();
    expect(authStore.profile).toBeNull();
    expect(authStore.workspaceMemberships).toEqual([]);
    expectAuthenticatedQueryCacheCleared();
  });

  it.each(["local login", "another tab"] as const)("does not clear the replacement credential when the renewed authorization retry fails after %s", async (replacement) => {
    const store = useAuthStore();
    const runtime = createRuntimeMock();
    setAuthRuntimeForTesting(runtime);
    await store.establishSessionFromTokenPair({
      accessToken: "original-access", refreshToken: "original-refresh", accessTokenExpiresIn: 900,
    });
    let rejectRetry!: (error: Error) => void;
    const refreshSession = vi.fn(runtime.refreshSession);
    setAuthRuntimeForTesting({
      ...runtime, refreshSession,
      getCurrentUser: async (token) => {
        if (token === "original-access") throw new ApiError("Expired", { status: 401 });
        if (token === "restored-access-token") {
          return new Promise<UserResponse>((_resolve, reject) => { rejectRetry = reject; });
        }
        return runtime.getCurrentUser(token);
      },
    });
    const pending = store.refreshAuthorizationContext();
    await vi.waitFor(() => expect(rejectRetry).toBeTypeOf("function"));
    if (replacement === "local login") {
      await store.establishSessionFromTokenPair({
        accessToken: "replacement-access", refreshToken: "replacement-refresh", accessTokenExpiresIn: 900,
      });
      seedAuthenticatedQueryCache();
    } else {
      setRefreshToken("replacement-refresh");
    }
    rejectRetry(new ApiError("Retry rejected", { status: 401 }));
    await expect(pending).resolves.toBe(replacement === "another tab");
    expect(refreshSession).toHaveBeenCalledOnce();
    expect(getRefreshToken()).toBe("replacement-refresh");
    if (replacement === "local login") {
      expect(store.accessToken).toBe("replacement-access");
      expect(store.profile).not.toBeNull();
      expect(queryClient.getQueryData(authenticatedQueryCacheProbeKey)).toBe("stale-data");
    } else {
      expect(store.isAuthenticated).toBe(false);
      expect(store.profile).toBeNull();
      expectAuthenticatedQueryCacheCleared();
    }
  });

  it("ignores an older 401 instead of refreshing a newer session", async () => {
    let rejectProfile!: (error: Error) => void;
    const authStore = useAuthStore();
    authStore.accessToken = "old-access-token";
    const runtime = createRuntimeMock();
    const refreshSession = vi.fn(runtime.refreshSession);
    setAuthRuntimeForTesting({ ...runtime, refreshSession,
      getCurrentUser: () => new Promise<UserResponse>((_resolve, reject) => {
        rejectProfile = reject;
      }),
    });
    const older = authStore.refreshAuthorizationContext();
    authStore.accessToken = "new-access-token";
    rejectProfile(new ApiError("Expired old token", { status: 401 }));

    await expect(older).resolves.toBe(false);

    expect(refreshSession).not.toHaveBeenCalled();
    expect(authStore.accessToken).toBe("new-access-token");
  });

  it("does not renew with another tab's replacement credential after a pending focus returns 401", async () => {
    const store = useAuthStore();
    const runtime = createRuntimeMock();
    setAuthRuntimeForTesting(runtime);
    await store.establishSessionFromTokenPair({
      accessToken: "original-access-token", refreshToken: "original-refresh-token", accessTokenExpiresIn: 900,
    });
    seedAuthenticatedQueryCache();
    let rejectProfile!: (error: Error) => void;
    const refreshSession = vi.fn(runtime.refreshSession);
    setAuthRuntimeForTesting({ ...runtime, refreshSession,
      getCurrentUser: () => new Promise<UserResponse>((_resolve, reject) => { rejectProfile = reject; }),
    });
    const first = store.refreshAuthorizationContext();
    const second = store.refreshAuthorizationContext();
    setRefreshToken("another-session-refresh-token");
    rejectProfile(new ApiError("Expired", { status: 401 }));

    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(refreshSession).not.toHaveBeenCalled();
    expect(getRefreshToken()).toBe("another-session-refresh-token");
    expect(store.isAuthenticated).toBe(false);
    expect(store.profile).toBeNull();
    expect(store.workspaceMemberships).toEqual([]);
    expectAuthenticatedQueryCacheCleared();
  });

  it("does not reuse a fresh authorization check when another tab replaces the session", async () => {
    const store = useAuthStore();
    const runtime = createRuntimeMock();
    const readUser = vi.fn(runtime.getCurrentUser);
    const refreshSession = vi.fn(runtime.refreshSession);
    setAuthRuntimeForTesting({ ...runtime, getCurrentUser: readUser, refreshSession });
    await store.establishSessionFromTokenPair({
      accessToken: "original-access-token", refreshToken: "original-refresh-token", accessTokenExpiresIn: 900,
    });
    await store.refreshAuthorizationContext();
    seedAuthenticatedQueryCache();
    setRefreshToken("another-session-refresh-token");

    await expect(store.refreshAuthorizationContext()).resolves.toBe(true);
    expect(getRefreshToken()).toBe("another-session-refresh-token");
    expect(readUser).toHaveBeenCalledTimes(2);
    expect(refreshSession).not.toHaveBeenCalled();
    expect(store.isAuthenticated).toBe(false);
    expectAuthenticatedQueryCacheCleared();
  });

  it("clears the session when the expired-token refresh is rejected", async () => {
    setRefreshToken("revoked-refresh-token");
    const authStore = useAuthStore();
    authStore.accessToken = "expired-access-token";
    seedAuthenticatedQueryCache();
    setAuthRuntimeForTesting(createRuntimeMock({
      getCurrentUser: async () => {
        throw new ApiError("Expired access token", { status: 401 });
      },
      refreshSession: async () => {
        throw new ApiError("Revoked session", { status: 401 });
      },
    }));

    await authStore.refreshAuthorizationContext();

    expect(authStore.isAuthenticated).toBe(false);
    expect(authStore.profile).toBeNull();
    expect(authStore.workspaceMemberships).toEqual([]);
    expect(getRefreshToken()).toBeNull();
    expectAuthenticatedQueryCacheCleared();
  });

  it("invalidates an older focus read when a new login establishes its context", async () => {
    let resolveOlder!: (profile: UserResponse) => void;
    const authStore = useAuthStore();
    authStore.accessToken = "access-token";
    const runtime = createRuntimeMock();
    const readUser = vi.fn(runtime.getCurrentUser).mockImplementationOnce(
      () => new Promise<UserResponse>((resolve) => { resolveOlder = resolve; }),
    );
    setAuthRuntimeForTesting({ ...runtime, getCurrentUser: readUser });
    const older = authStore.refreshAuthorizationContext();
    // Reusing the fixture token proves that context versioning, rather than
    // token-string equality alone, protects the newly established profile.
    await authStore.loginWithEmailPassword("admin@example.com", "password123");
    seedAuthenticatedQueryCache();
    resolveOlder({ ...(await runtime.getCurrentUser("access-token")), role: "member" });

    await expect(older).resolves.toBe(false);

    expect(authStore.profile?.role).toBe("admin");
    expect(queryClient.getQueryData(authenticatedQueryCacheProbeKey)).toBe("stale-data");
  });

  it.each(["success", "failure"] as const)("discards an older focus read ending in %s while the replacement login is still exchanging", async (outcome) => {
    const store = useAuthStore();
    const runtime = createRuntimeMock();
    const profile = await runtime.getCurrentUser("old-access");
    let finishProfile!: (profile: UserResponse) => void;
    let rejectProfile!: (error: Error) => void;
    let finishExchange!: (pair: TokenPairResponse) => void;
    const getCurrentUser = vi.fn(runtime.getCurrentUser);
    setAuthRuntimeForTesting({ ...runtime, getCurrentUser,
      exchangeGithubSession: () => new Promise(resolve => { finishExchange = resolve; }),
    });
    await store.establishSessionFromTokenPair({
      accessToken: "old-access", refreshToken: "old-refresh", accessTokenExpiresIn: 900,
    });
    getCurrentUser.mockImplementationOnce(() => new Promise((resolve, reject) => {
      finishProfile = resolve;
      rejectProfile = reject;
    }));
    const focus = store.refreshAuthorizationContext();
    const login = store.loginWithGithubSession("new-handoff");
    seedAuthenticatedQueryCache();
    if (outcome === "success") finishProfile({ ...profile, role: "pm" });
    else rejectProfile(new ApiError("Unavailable", { status: 503 }));
    await expect(focus).resolves.toBe(false);
    expect(store.isSubmitting).toBe(true);
    expect(store.profile).toEqual(profile);
    expect(getRefreshToken()).toBe("old-refresh");
    expect(queryClient.getQueryData(authenticatedQueryCacheProbeKey)).toBe("stale-data");

    finishExchange({ accessToken: "new-access", refreshToken: "new-refresh", accessTokenExpiresIn: 900 });
    await login;
    expect(store.profile).toEqual(profile);
    expect(store.accessToken).toBe("new-access");
    expect(getRefreshToken()).toBe("new-refresh");
    expectAuthenticatedQueryCacheCleared();
  });

  it("discards late authorization and shell membership reads after logout", async () => {
    const store = useAuthStore();
    store.accessToken = "token";
    const runtime = createRuntimeMock();
    let resolveProfile!: (profile: UserResponse) => void;
    let resolveMemberships!: (response: CurrentUserWorkspaceMembershipListResponse) => void;
    setAuthRuntimeForTesting({ ...runtime,
      getCurrentUser: () => new Promise(resolve => { resolveProfile = resolve; }),
      listCurrentUserWorkspaces: () => new Promise(resolve => { resolveMemberships = resolve; }),
    });
    const shell = store.loadWorkspaceMemberships().catch(error => error);
    const focus = store.refreshAuthorizationContext();
    await store.logout();
    resolveProfile(await runtime.getCurrentUser("token"));
    resolveMemberships(await runtime.listCurrentUserWorkspaces("token"));
    await expect(focus).resolves.toBe(false);
    await shell;
    expect(store.profile).toBeNull();
    expect(store.workspaceMemberships).toEqual([]);
    expect(store.workspaceName).toBe("Workspace Admin");
  });

  it("supersedes a pending focus read immediately on workspace switch", async () => {
    const store = useAuthStore();
    store.accessToken = "old";
    setRefreshToken("persisted");
    const runtime = createRuntimeMock();
    let resolveOld!: (profile: UserResponse) => void;
    const profile = await runtime.getCurrentUser("old");
    setAuthRuntimeForTesting({ ...runtime,
      getCurrentUser: vi.fn<AuthRuntime["getCurrentUser"]>(async () => ({ ...profile, role: "pm" }))
        .mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; })),
      listCurrentUserWorkspaces: async (token) => ({
        items: [{ role: token === "old" ? "admin" : "pm", isCurrent: true,
          workspaceId: token === "old" ? "old" : "new", workspaceName: token === "old" ? "Old" : "New" }],
      }),
    });
    const oldFocus = store.refreshAuthorizationContext();
    await expect(store.switchWorkspace("new")).resolves.toMatchObject({
      profileReloaded: true,
      membershipsReloaded: true,
    });
    seedAuthenticatedQueryCache();
    resolveOld(profile);
    await expect(oldFocus).resolves.toBe(false);
    expect(store.profile?.role).toBe("pm");
    expect(store.workspaceMemberships[0]?.workspaceId).toBe("new");
    expect(store.workspaceName).toBe("New");
    expect(queryClient.getQueryData(authenticatedQueryCacheProbeKey)).toBe("stale-data");
  });

  it("uses the newly rotated credential for a switch while superseding the focus that renewed it", async () => {
    const store = useAuthStore();
    const runtime = createRuntimeMock();
    setAuthRuntimeForTesting(runtime);
    await store.establishSessionFromTokenPair({
      accessToken: "old", refreshToken: "persisted", accessTokenExpiresIn: 900,
    });
    const profile = await runtime.getCurrentUser("old");
    const getCurrentUser = vi.fn<AuthRuntime["getCurrentUser"]>(async (token) => {
      if (token === "old") throw new ApiError("Expired access token", { status: 401 });
      return token === "switched" ? { ...profile, role: "pm" } : profile;
    });
    const listCurrentUserWorkspaces = vi.fn<AuthRuntime["listCurrentUserWorkspaces"]>(async (token) => ({
      items: [{ role: token === "switched" ? "pm" : "admin", isCurrent: true,
        workspaceId: token === "switched" ? "new" : "old", workspaceName: token === "switched" ? "New" : "Old" }],
    }));
    let finishRefresh!: (pair: Awaited<ReturnType<AuthRuntime["refreshSession"]>>) => void;
    const refreshSession = vi.fn<AuthRuntime["refreshSession"]>(() => new Promise(resolve => { finishRefresh = resolve; }));
    const switchWorkspace = vi.fn<AuthRuntime["switchWorkspace"]>(async (accessToken, refreshToken) => {
      if (accessToken !== "renewed" || refreshToken !== "rotated") {
        throw new ApiError("Credential already used", { status: 401 });
      }
      return { accessToken: "switched", refreshToken: "destination", accessTokenExpiresIn: 900 };
    });
    setAuthRuntimeForTesting({ ...runtime, getCurrentUser, listCurrentUserWorkspaces, refreshSession, switchWorkspace });
    const version = store.authenticatedSessionVersion;
    const focus = store.refreshAuthorizationContext();
    await vi.waitFor(() => expect(refreshSession).toHaveBeenCalledExactlyOnceWith("persisted"));
    const switching = store.switchWorkspace("new");
    expect(store.switchingWorkspaceId).toBe("new");
    expect(switchWorkspace).not.toHaveBeenCalled();
    finishRefresh({ accessToken: "renewed", refreshToken: "rotated", accessTokenExpiresIn: 900 });

    await expect(focus).resolves.toBe(false);
    await expect(switching).resolves.toMatchObject({ profileReloaded: true, membershipsReloaded: true });
    expect(switchWorkspace).toHaveBeenCalledExactlyOnceWith("renewed", "rotated", "new");
    expect(store.authenticatedSessionVersion).toBe(version + 1);
    expect(store.accessToken).toBe("switched");
    expect(getRefreshToken()).toBe("destination");
    expect(store.profile?.role).toBe("pm");
    expect(store.workspaceName).toBe("New");
    expect(getCurrentUser.mock.calls.map(([token]) => token)).toEqual(["old", "switched"]);
    expect(listCurrentUserWorkspaces.mock.calls.map(([token]) => token)).toEqual(["old", "switched"]);
    await expect(store.refreshAuthorizationContext()).resolves.toBe(false);
  });

  it("does not let a duplicate switch attempt supersede the in-progress switch", async () => {
    const store = useAuthStore();
    const runtime = createRuntimeMock();
    setAuthRuntimeForTesting(runtime);
    await store.establishSessionFromTokenPair({
      accessToken: "old", refreshToken: "persisted", accessTokenExpiresIn: 900,
    });
    let finishSwitch!: (pair: Awaited<ReturnType<AuthRuntime["switchWorkspace"]>>) => void;
    const switchWorkspace = vi.fn<AuthRuntime["switchWorkspace"]>(() => new Promise(resolve => { finishSwitch = resolve; }));
    const listCurrentUserWorkspaces = vi.fn<AuthRuntime["listCurrentUserWorkspaces"]>(async () => ({
      items: [{ workspaceId: "new", workspaceName: "New", role: "admin", isCurrent: true }],
    }));
    setAuthRuntimeForTesting({ ...runtime, switchWorkspace, listCurrentUserWorkspaces });
    const switching = store.switchWorkspace("new");
    const version = store.authorizationContextVersion;
    await expect(store.switchWorkspace("duplicate")).rejects.toHaveProperty("name", "SessionContextChangedError");
    expect(store.authorizationContextVersion).toBe(version);
    expect(store.switchingWorkspaceId).toBe("new");
    finishSwitch({ accessToken: "switched", refreshToken: "switched-refresh", accessTokenExpiresIn: 900 });
    await expect(switching).resolves.toMatchObject({ profileReloaded: true, membershipsReloaded: true });
    expect(switchWorkspace).toHaveBeenCalledExactlyOnceWith("old", "persisted", "new");
    expect(store.workspaceName).toBe("New");
    expect(store.switchingWorkspaceId).toBeNull();
  });

  it("does not accept a switched context when another tab replaces its credential during membership loading", async () => {
    const store = useAuthStore();
    const runtime = createRuntimeMock();
    setAuthRuntimeForTesting(runtime);
    await store.establishSessionFromTokenPair({
      accessToken: "old", refreshToken: "persisted", accessTokenExpiresIn: 900,
    });
    let finishMemberships!: (response: CurrentUserWorkspaceMembershipListResponse) => void;
    const listCurrentUserWorkspaces = vi.fn<AuthRuntime["listCurrentUserWorkspaces"]>(
      () => new Promise(resolve => { finishMemberships = resolve; }),
    );
    setAuthRuntimeForTesting({ ...runtime, listCurrentUserWorkspaces });
    const switching = store.switchWorkspace("new");
    await vi.waitFor(() => expect(listCurrentUserWorkspaces).toHaveBeenCalledOnce());
    expect(store.accessToken).toBe("switched-access-token");
    expect(store.profile?.role).toBe("admin");
    seedAuthenticatedQueryCache();
    setRefreshToken("unrelated-session");
    finishMemberships({ items: [{ workspaceId: "new", workspaceName: "New", role: "admin", isCurrent: true }] });
    await expect(switching).rejects.toMatchObject({ name: "SessionContextChangedError", localSessionInvalidated: true });
    expect(store.isAuthenticated).toBe(false);
    expect(store.profile).toBeNull();
    expect(store.workspaceMemberships).toEqual([]);
    expect(store.workspaceName).toBe("Workspace Admin");
    expect(getRefreshToken()).toBe("unrelated-session");
    expectAuthenticatedQueryCacheCleared();
  });

  it("does not clear a newer session when an older authorization read fails", async () => {
    let rejectProfile!: (error: Error) => void;
    const authStore = useAuthStore();
    authStore.accessToken = "old-access-token";
    setAuthRuntimeForTesting(createRuntimeMock({
      getCurrentUser: () => new Promise<UserResponse>((_resolve, reject) => {
        rejectProfile = reject;
      }),
    }));
    const older = authStore.refreshAuthorizationContext();

    authStore.accessToken = "new-access-token";
    setAuthRuntimeForTesting(createRuntimeMock());
    await authStore.refreshAuthorizationContext();
    vi.setSystemTime(Date.now() + 60_000);
    seedAuthenticatedQueryCache();
    rejectProfile(new Error("old request failed"));

    await expect(older).resolves.toBe(false);

    expect(authStore.profile?.role).toBe("admin");
    expect(authStore.workspaceMemberships[0]?.workspaceName).toBe("Workspace Alpha");
    expect(authStore.accessToken).toBe("new-access-token");
    expect(queryClient.getQueryData(authenticatedQueryCacheProbeKey)).toBe("stale-data");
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

  it("logs in with email/password and persists rotated token pair", async () => {
    setAuthRuntimeForTesting(createRuntimeMock());

    const authStore = useAuthStore();
    seedAuthenticatedQueryCache();

    await authStore.loginWithEmailPassword("admin@example.com", "password123");

    expect(authStore.isAuthenticated).toBe(true);
    expect(authStore.accessToken).toBe("access-token");
    expect(getRefreshToken()).toBe("refresh-token-next");
    expect(authStore.bootstrapComplete).toBe(true);
    expect(authStore.profile?.email).toBe("admin@example.com");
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
      canViewInvoices: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Stale Admin",
      email: "stale@example.com",
      id: "stale-user-id",
      role: "admin",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };

    await expect(
      authStore.loginWithEmailPassword("admin@example.com", "password123"),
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
    expect(authStore.profile?.email).toBe("admin@example.com");
    expect(authStore.bootstrapComplete).toBe(true);
  });

  it("exchanges a GitHub handoff code and persists the token pair", async () => {
    setAuthRuntimeForTesting(createRuntimeMock());

    const authStore = useAuthStore();

    await authStore.loginWithGithubSession("handoff-code");

    expect(authStore.isAuthenticated).toBe(true);
    expect(authStore.accessToken).toBe("github-access-token");
    expect(getRefreshToken()).toBe("github-refresh-token");
    expect(authStore.profile?.email).toBe("admin@example.com");
    expect(authStore.bootstrapComplete).toBe(true);
  });

  it("clears tokens and signs out identity provider on successful logout", async () => {
    let logoutCalls = 0;
    let identitySignOutCalls = 0;
    setRefreshToken("persisted-refresh-token");
    setAuthRuntimeForTesting(
      createRuntimeMock({
        logoutSession: async () => {
          logoutCalls += 1;
        },
        signOutIdentityProvider: async () => {
          identitySignOutCalls += 1;
        },
      }),
    );

    const authStore = useAuthStore();
    authStore.accessToken = "current-access-token";
    authStore.setWorkspaceName("Updated Workspace");
    seedAuthenticatedQueryCache();

    await authStore.logout();

    expect(logoutCalls).toBe(1);
    expect(identitySignOutCalls).toBe(1);
    expect(authStore.isAuthenticated).toBe(false);
    expect(authStore.accessToken).toBeNull();
    expect(authStore.profile).toBeNull();
    expect(authStore.workspaceName).toBe("Workspace Admin");
    expect(getRefreshToken()).toBeNull();
    expect(authStore.bootstrapComplete).toBe(true);
    expectAuthenticatedQueryCacheCleared();
  });

  it("updates the workspace label from workspace settings flows", () => {
    const authStore = useAuthStore();

    expect(authStore.workspaceName).toBe("Workspace Admin");

    authStore.setWorkspaceName("Updated Workspace");

    expect(authStore.workspaceName).toBe("Updated Workspace");
  });

  it("loads workspace memberships and updates the current workspace label", async () => {
    const memberships: CurrentUserWorkspaceMembershipListResponse = {
      items: [
        {
          isCurrent: false,
          role: "admin",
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
      canViewInvoices: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Admin User",
      email: "admin@example.com",
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
      role: "pm",
      updatedAt: "2026-01-02T00:00:00.000Z",
    };
    const memberships: CurrentUserWorkspaceMembershipListResponse = {
      items: [
        {
          isCurrent: false,
          role: "admin",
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
      }),
    );

    const authStore = useAuthStore();
    setRefreshToken("persisted-refresh-token");
    authStore.accessToken = "current-access-token";
    seedAuthenticatedQueryCache();
    authStore.profile = {
      avatarUrl: null,
      canViewInvoices: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Admin User",
      email: "admin@example.com",
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
      role: "admin",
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

  it("rejects an inconsistent switched context and checks again immediately", async () => {
    const store = useAuthStore();
    const runtime = createRuntimeMock();
    const profile = await runtime.getCurrentUser("token");
    const membership = (await runtime.listCurrentUserWorkspaces("token")).items[0]!;
    const workspaceId = "destination";
    const switchedToken = `header.${btoa(JSON.stringify({ sub: profile.id, workspaceId, role: "admin" }))}.signature`;
    const destination = { ...membership, workspaceId };
    const readMemberships = vi.fn(runtime.listCurrentUserWorkspaces)
      .mockResolvedValueOnce({ items: [{ ...destination, role: "pm" }] })
      .mockResolvedValue({ items: [destination] });
    setAuthRuntimeForTesting({ ...runtime,
      listCurrentUserWorkspaces: readMemberships,
      switchWorkspace: async () => ({ accessToken: switchedToken, refreshToken: "switched", accessTokenExpiresIn: 900 }),
    });
    await store.establishSessionFromTokenPair({ accessToken: "old", refreshToken: "original", accessTokenExpiresIn: 900 });
    seedAuthenticatedQueryCache();

    await expect(store.switchWorkspace(workspaceId)).resolves.toMatchObject({ profileReloaded: false });
    expect(store.profile).toBeNull();
    expect(store.workspaceMemberships).toEqual([]);
    expectAuthenticatedQueryCacheCleared();
    await expect(store.refreshAuthorizationContext()).resolves.toBe(true);
    expect(store.profile).toEqual(profile);
    expect(store.workspaceMemberships).toEqual([destination]);
    expect(readMemberships).toHaveBeenCalledTimes(2);
    await expect(store.refreshAuthorizationContext()).resolves.toBe(false);
    expect(readMemberships).toHaveBeenCalledTimes(2);
  });

  it("keeps the switched admin session when membership reload fails after switching", async () => {
    const currentUser: UserResponse = {
      avatarUrl: null,
      canViewInvoices: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Admin User",
      email: "admin@example.com",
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
      canViewInvoices: true,
      createdAt: "2026-01-01T00:00:00.000Z",
      displayName: "Admin User",
      email: "admin@example.com",
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
      role: "admin",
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

  it("clears tokens on logout even when API logout fails", async () => {
    let identitySignOutCalls = 0;
    setRefreshToken("persisted-refresh-token");
    setAuthRuntimeForTesting(
      createRuntimeMock({
        logoutSession: async () => {
          throw new Error("logout failed");
        },
        signOutIdentityProvider: async () => {
          identitySignOutCalls += 1;
        },
      }),
    );

    const authStore = useAuthStore();
    authStore.accessToken = "current-access-token";

    await authStore.logout();

    expect(identitySignOutCalls).toBe(1);
    expect(authStore.isAuthenticated).toBe(false);
    expect(authStore.accessToken).toBeNull();
    expect(authStore.profile).toBeNull();
    expect(getRefreshToken()).toBeNull();
    expect(authStore.bootstrapComplete).toBe(true);
  });
});
