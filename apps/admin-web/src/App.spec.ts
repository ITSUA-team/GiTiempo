// @vitest-environment jsdom

import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory } from "vue-router";
import { nextTick } from "vue";
import type { CurrentUserWorkspaceMembershipListResponse, TokenPairResponse, UserResponse } from "@gitiempo/shared";
import PrimeVue from "primevue/config";
import { giTiempoPrimeVueOptions } from "@gitiempo/web-config/theme";
import { clearRefreshToken, getRefreshToken, setRefreshToken } from "@gitiempo/web-shared/session-storage";
import { ApiError } from "@gitiempo/web-shared/http";
import App from "./App.vue";
import { createAppRouter, routeNames } from "@/router";
import { getAuthRuntime, resetAuthRuntimeForTesting, setAuthRuntimeForTesting } from "@/services/auth-runtime";
import { useAuthStore } from "@/stores/auth";

const toastMocks = vi.hoisted(() => ({ errorToast: vi.fn(), infoToast: vi.fn() }));
const settingsMocks = vi.hoisted(() => ({ getWorkspace: vi.fn() }));

vi.mock("@/composables/feedback/useToasts", () => ({
  useToasts: () => toastMocks,
}));

vi.mock("@/services/admin-settings-client", () => ({
  getAdminSettingsClient: () => ({ getWorkspace: settingsMocks.getWorkspace }),
}));

const ToastHostStub = {
  props: ["position", "pt"],
  template:
    '<div data-testid="toast-host" :data-position="position" :data-root-class="pt?.root?.class ?? pt?.root" :data-bottom="pt?.root?.style?.bottom" :data-close-class="pt?.closeButton" />',
};

const ConfirmDialogHostStub = {
  template: '<div data-testid="confirm-dialog-host" />',
};

const AuthIntroPanelStub = {
  template: '<section data-testid="auth-intro-panel" />',
};

const AuthSignInFormStub = {
  props: ["title"],
  template: '<form data-testid="auth-sign-in-form">{{ title }}</form>',
};

function createProfile(role: UserResponse["role"]): UserResponse {
  return {
    avatarUrl: null,
    canViewInvoices: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    displayName: "Admin User",
    email: "admin@example.com",
    id: "admin-user-id",
    role,
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

async function mountAppAt(
  path: string,
  setupAuth?: (authStore: ReturnType<typeof useAuthStore>) => void | Promise<void>,
  realShell = false,
) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const authStore = useAuthStore(pinia);
  await setupAuth?.(authStore);
  const router = createAppRouter({
    history: createMemoryHistory(),
    pinia,
  });

  await router.push(path);
  await router.isReady();

  const wrapper = mount(App, {
    global: {
      plugins: [pinia, router, [PrimeVue, giTiempoPrimeVueOptions]],
      stubs: {
        ...(realShell
          ? { WorkspaceHeader: true, WorkspaceNavigation: true }
          : { AdminAppShell: { template: "<RouterView />" } }),
        AuthIntroPanel: AuthIntroPanelStub,
        AuthSignInForm: AuthSignInFormStub,
        ConfirmDialog: ConfirmDialogHostStub,
        ForbiddenView: {
          template: '<div data-testid="forbidden-view" />',
        },
        InvoiceDetailView: {
          template: '<div data-testid="invoice-detail-view" />',
        },
        InvoicesView: {
          template: '<div data-testid="invoices-view" />',
        },
        ReportsView: {
          template: '<div data-testid="reports-view" />',
        },
        SettingsView: {
          template: '<div data-testid="settings-view" />',
        },
        Toast: ToastHostStub,
      },
    },
  });

  await flushPromises();

  return { authStore, router, wrapper };
}

async function mountAppWithPendingShellMembership() {
  const profile = createProfile("admin");
  const memberships: CurrentUserWorkspaceMembershipListResponse = {
    items: [{ isCurrent: true, role: "admin", workspaceId: "workspace", workspaceName: "Workspace" }],
  };
  let resolveMembership!: (response: CurrentUserWorkspaceMembershipListResponse) => void;
  let rejectMembership!: (error: Error) => void;
  const getCurrentUser = vi.fn(async (_token: string) => profile);
  const listCurrentUserWorkspaces = vi.fn(async (_token: string) => memberships)
    .mockImplementationOnce(() => new Promise((resolve, reject) => {
      resolveMembership = resolve;
      rejectMembership = reject;
    }));
  const refreshSession = vi.fn(async (_token: string) => ({
    accessToken: "renewed-access", refreshToken: "renewed-refresh", accessTokenExpiresIn: 900,
  }));
  setAuthRuntimeForTesting({
    ...getAuthRuntime(), getCurrentUser, listCurrentUserWorkspaces, refreshSession,
  });
  const mounted = await mountAppAt("/reports", async (store) => {
    await store.establishSessionFromTokenPair({
      accessToken: "initial-access", refreshToken: "initial-refresh", accessTokenExpiresIn: 900,
    });
  }, true);
  return { ...mounted, getCurrentUser, listCurrentUserWorkspaces, refreshSession, rejectMembership,
    resolveMembership: () => resolveMembership(memberships) };
}

describe("admin App", () => {
  beforeEach(() => {
    clearRefreshToken();
    resetAuthRuntimeForTesting();
    settingsMocks.getWorkspace.mockReset().mockResolvedValue({ name: "Workspace" });
    vi.stubEnv("VITE_USER_APP_URL", "https://user.example.test/login");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    toastMocks.errorToast.mockReset();
  });

  it("positions the single interactive toast away from Reports actions on both layouts", async () => {
    const viewport = Object.assign(new EventTarget(), { matches: true });
    const matchMedia = vi.fn(() => viewport);
    vi.stubGlobal("matchMedia", matchMedia);
    const { router, wrapper } = await mountAppAt("/reports", (store) => {
      store.accessToken = "admin-access-token";
      store.bootstrapComplete = true;
      store.profile = createProfile("admin");
    });
    const toast = () => wrapper.get('[data-testid="toast-host"]');
    try {
      expect(toast().attributes("data-position")).toBe("bottom-center");
      expect(matchMedia).toHaveBeenCalledWith("(max-width: 639px)");
      expect(toast().attributes("data-root-class")).toContain("reports-toast");
      expect(toast().attributes("data-root-class")).not.toContain("pointer-events-none");
      expect(toast().attributes("data-bottom")).toBe("5rem");
      expect(toast().attributes("data-close-class")).toBeUndefined();
      expect(wrapper.findAll('[data-testid="toast-host"]')).toHaveLength(1);
      expect(wrapper.findAll('[data-testid="confirm-dialog-host"]')).toHaveLength(1);

      viewport.dispatchEvent(Object.assign(new Event("change"), { matches: false }));
      await nextTick();
      expect(toast().attributes("data-position")).toBe("bottom-right");
      expect(toast().attributes("data-root-class")).toContain("reports-toast");
      expect(toast().attributes("data-bottom")).toBeUndefined();

      viewport.dispatchEvent(Object.assign(new Event("change"), { matches: true }));
      await nextTick();
      expect(toast().attributes("data-position")).toBe("bottom-center");

      await router.push("/invoices");
      expect(toast().attributes("data-position")).toBe("top-right");
      expect(toast().attributes("data-root-class")).toBe("w-80");
      expect(toast().attributes("data-close-class")).toBeUndefined();
    } finally {
      wrapper.unmount();
    }
  }, 30000);

  it("renders one root overlay host pair around the login route", async () => {
    const { router, wrapper } = await mountAppAt("/login");

    expect(router.currentRoute.value.name).toBe(routeNames.login);
    expect(wrapper.find('[data-testid="auth-sign-in-form"]').text()).toBe(
      "Admin sign in",
    );
    expect(wrapper.findAll('[data-testid="toast-host"]')).toHaveLength(1);
    expect(wrapper.find('[data-testid="toast-host"]').attributes()).toMatchObject({
      "data-position": "top-right",
      "data-root-class": "w-80",
    });
    expect(wrapper.findAll('[data-testid="confirm-dialog-host"]')).toHaveLength(1);
    wrapper.unmount();
  });

  it("does not enter the invoices route after a stale initial profile grants access revoked by a newer focus", async () => {
    setRefreshToken("persisted-refresh");
    const oldProfile = createProfile("pm");
    const deniedProfile = { ...oldProfile, canViewInvoices: false };
    let finishBootstrap!: (value: UserResponse) => void;
    const getCurrentUser = vi.fn(async () => deniedProfile)
      .mockImplementationOnce(() => new Promise((resolve) => { finishBootstrap = resolve; }));
    const listCurrentUserWorkspaces = vi.fn(async () => ({
      items: [{ isCurrent: true as const, role: "pm" as const, workspaceId: "workspace", workspaceName: "Workspace" }],
    }));
    const refreshSession = vi.fn(async () => ({
      accessToken: "bootstrap-access", refreshToken: "bootstrap-refresh", accessTokenExpiresIn: 900,
    }));
    setAuthRuntimeForTesting({
      ...getAuthRuntime(), getCurrentUser, listCurrentUserWorkspaces, refreshSession,
    });
    const pinia = createPinia();
    setActivePinia(pinia);
    const authStore = useAuthStore(pinia);
    const history = createMemoryHistory();
    history.push("/invoices");
    const router = createAppRouter({ history, pinia });
    const wrapper = mount(App, {
      global: {
        plugins: [pinia, router, [PrimeVue, giTiempoPrimeVueOptions]],
        stubs: {
          WorkspaceHeader: true, WorkspaceNavigation: true,
          Toast: ToastHostStub, ConfirmDialog: ConfirmDialogHostStub,
          InvoicesView: { template: '<div data-testid="invoices-view" />' },
          ForbiddenView: { template: '<div data-testid="forbidden-view" />' },
        },
      },
    });
    try {
      await vi.waitFor(() => expect(getCurrentUser).toHaveBeenCalledTimes(1));
      expect(authStore.isBootstrapping).toBe(true);
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("focus"));
      await vi.waitFor(() => expect(authStore.profile).toEqual(deniedProfile));
      expect(authStore.bootstrapComplete).toBe(false);
      expect(wrapper.find('[data-testid="invoices-view"]').exists()).toBe(false);
      finishBootstrap(oldProfile);
      await router.isReady();
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe(routeNames.forbidden));
      expect(authStore.profile).toEqual(deniedProfile);
      expect(wrapper.find('[data-testid="invoices-view"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="forbidden-view"]').exists()).toBe(true);
      window.dispatchEvent(new Event("focus"));
      await flushPromises();
      expect(getCurrentUser).toHaveBeenCalledTimes(2);
      expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(1);
      expect(refreshSession).toHaveBeenCalledExactlyOnceWith("persisted-refresh");
      expect(toastMocks.errorToast).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it("refreshes authorization on focus and redirects a demoted active report route", async () => {
    const { authStore, router, wrapper } = await mountAppAt(
      "/reports",
      (store) => {
        store.accessToken = "admin-access-token";
        store.bootstrapComplete = true;
        store.profile = createProfile("admin");
      },
    );
    const refreshAuthorizationContext = vi
      .spyOn(authStore, "refreshAuthorizationContext")
      .mockImplementation(async () => {
        authStore.profile = createProfile("member");
        return true;
      });

    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe(routeNames.forbidden);
    });

    expect(refreshAuthorizationContext).toHaveBeenCalledOnce();

    wrapper.unmount();
    window.dispatchEvent(new Event("focus"));

    expect(refreshAuthorizationContext).toHaveBeenCalledOnce();
  });

  it("keeps the protected route after a failed focus refresh and recovers on retry", async () => {
    const { authStore, router, wrapper } = await mountAppAt("/reports", (store) => {
      store.accessToken = "admin-access-token";
      store.bootstrapComplete = true;
      store.profile = createProfile("admin");
    });
    const replace = vi.spyOn(router, "replace");
    const refreshAuthorizationContext = vi
      .spyOn(authStore, "refreshAuthorizationContext")
      .mockImplementationOnce(async () => {
        authStore.profile = null;
        return true;
      })
      .mockImplementationOnce(async () => {
        authStore.profile = createProfile("admin");
        return true;
      });

    try {
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("focus"));
      await vi.waitFor(() => expect(toastMocks.errorToast).toHaveBeenCalledOnce());

      expect(toastMocks.errorToast).toHaveBeenCalledWith(
        "Could not refresh your access. Please try again.",
        expect.any(Object),
      );
      expect(replace).not.toHaveBeenCalled();
      expect(router.currentRoute.value.path).toBe("/reports");

      window.dispatchEvent(new Event("focus"));
      await vi.waitFor(() => {
        expect(refreshAuthorizationContext).toHaveBeenCalledTimes(2);
        expect(authStore.profile?.role).toBe("admin");
      });

      expect(replace).not.toHaveBeenCalled();
      expect(router.currentRoute.value.path).toBe("/reports");
      expect(toastMocks.errorToast).toHaveBeenCalledOnce();
    } finally {
      wrapper.unmount();
    }
  });

  it("keeps the active page mounted when focus joins a successful initial shell membership read", async () => {
    const { authStore, router, wrapper, getCurrentUser, listCurrentUserWorkspaces, refreshSession, resolveMembership } =
      await mountAppWithPendingShellMembership();
    const replace = vi.spyOn(router, "replace");
    try {
      const page = wrapper.get('[data-testid="reports-view"]').element;
      const version = authStore.authenticatedDataVersion;
      expect(authStore.workspaceMemberships).toEqual([]);
      expect(listCurrentUserWorkspaces).toHaveBeenCalledExactlyOnceWith("initial-access");

      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("focus"));
      await vi.waitFor(() => expect(getCurrentUser).toHaveBeenCalledTimes(2));
      resolveMembership();
      await flushPromises();

      expect(authStore.workspaceMemberships).toHaveLength(1);
      expect(authStore.authenticatedDataVersion).toBe(version);
      expect(wrapper.get('[data-testid="reports-view"]').element).toBe(page);
      expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(1);
      expect(refreshSession).not.toHaveBeenCalled();
      expect(toastMocks.errorToast).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();

      window.dispatchEvent(new Event("focus"));
      await flushPromises();
      expect(getCurrentUser).toHaveBeenCalledTimes(2);
      expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(1);
    } finally {
      wrapper.unmount();
    }
  });

  it.each([503, 401])("handles a shared shell-first membership %i only through the focus check", async (status) => {
    const { authStore, router, wrapper, getCurrentUser, listCurrentUserWorkspaces, refreshSession, rejectMembership } =
      await mountAppWithPendingShellMembership();
    const replace = vi.spyOn(router, "replace");
    try {
      expect(listCurrentUserWorkspaces).toHaveBeenCalledExactlyOnceWith("initial-access");
      expect(getCurrentUser).toHaveBeenCalledExactlyOnceWith("initial-access");
      expect(wrapper.find('[data-testid="reports-view"]').exists()).toBe(true);

      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("focus"));
      await vi.waitFor(() => expect(getCurrentUser).toHaveBeenCalledTimes(2));
      expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(1);

      let finishRotation!: (pair: TokenPairResponse) => void;
      if (status === 401) {
        refreshSession.mockImplementationOnce(() => new Promise(resolve => { finishRotation = resolve; }));
      }
      rejectMembership(new ApiError("Membership request failed", { status }));
      await flushPromises();

      if (status === 503) {
        expect(toastMocks.errorToast).toHaveBeenCalledExactlyOnceWith(
          "Could not refresh your access. Please try again.",
          expect.objectContaining({ logContext: { action: "refresh-authorization", feature: "auth" } }),
        );
        expect(authStore.profile).toBeNull();
        expect(wrapper.find('[data-testid="reports-view"]').exists()).toBe(false);
        expect(refreshSession).not.toHaveBeenCalled();
        expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(1);

        window.dispatchEvent(new Event("focus"));
        await flushPromises();
        expect(getCurrentUser.mock.calls.map(([token]) => token)).toEqual([
          "initial-access", "initial-access", "initial-access",
        ]);
        expect(listCurrentUserWorkspaces.mock.calls.map(([token]) => token)).toEqual([
          "initial-access", "initial-access",
        ]);
        expect(toastMocks.errorToast).toHaveBeenCalledTimes(1);
      } else {
        expect(refreshSession).toHaveBeenCalledExactlyOnceWith("initial-refresh");
        const errorsDuringRenewal = toastMocks.errorToast.mock.calls.length;
        finishRotation({ accessToken: "renewed-access", refreshToken: "renewed-refresh", accessTokenExpiresIn: 900 });
        await flushPromises();
        expect(errorsDuringRenewal).toBe(0);
        expect(getCurrentUser.mock.calls.map(([token]) => token)).toEqual([
          "initial-access", "initial-access", "renewed-access",
        ]);
        expect(listCurrentUserWorkspaces.mock.calls.map(([token]) => token)).toEqual([
          "initial-access", "renewed-access",
        ]);
        expect(settingsMocks.getWorkspace).toHaveBeenCalledTimes(2);
        expect(toastMocks.errorToast).not.toHaveBeenCalled();
      }

      expect(authStore.profile?.role).toBe("admin");
      expect(wrapper.find('[data-testid="reports-view"]').exists()).toBe(true);
      expect(router.currentRoute.value.path).toBe("/reports");
      expect(replace).not.toHaveBeenCalled();
      window.dispatchEvent(new Event("focus"));
      await flushPromises();
      expect(getCurrentUser).toHaveBeenCalledTimes(3);
      expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(2);
    } finally {
      wrapper.unmount();
    }
  });

  it("keeps shell-only membership error feedback when no focus check joins the request", async () => {
    const { authStore, wrapper, listCurrentUserWorkspaces, rejectMembership } =
      await mountAppWithPendingShellMembership();
    try {
      expect(listCurrentUserWorkspaces).toHaveBeenCalledExactlyOnceWith("initial-access");
      rejectMembership(new ApiError("Shell membership unavailable", { status: 503 }));
      await flushPromises();
      expect(toastMocks.errorToast).toHaveBeenCalledExactlyOnceWith(
        "Shell membership unavailable",
        expect.objectContaining({ logContext: { action: "load-workspace-context", feature: "admin-shell" } }),
      );
      expect(authStore.profile?.role).toBe("admin");
      expect(wrapper.find('[data-testid="reports-view"]').exists()).toBe(true);
    } finally {
      wrapper.unmount();
    }
  });

  it("ignores late shared membership failure after focus has already rejected the profile", async () => {
    const { authStore, wrapper, getCurrentUser, listCurrentUserWorkspaces, rejectMembership } =
      await mountAppWithPendingShellMembership();
    try {
      getCurrentUser.mockRejectedValueOnce(new ApiError("Profile unavailable", { status: 503 }));
      window.dispatchEvent(new Event("focus"));
      await flushPromises();
      expect(authStore.profile).toBeNull();
      expect(toastMocks.errorToast).toHaveBeenCalledOnce();
      expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(1);
      rejectMembership(new ApiError("Membership unavailable", { status: 503 }));
      await flushPromises();
      expect(toastMocks.errorToast).toHaveBeenCalledOnce();
    } finally {
      wrapper.unmount();
    }
  });

  it("leaves the protected route when focus refresh expires the session", async () => {
    const { authStore, router, wrapper } = await mountAppAt("/reports", (store) => {
      store.accessToken = "admin-access-token";
      store.bootstrapComplete = true;
      store.profile = createProfile("admin");
    });
    vi.spyOn(authStore, "refreshAuthorizationContext").mockImplementation(async () => {
      authStore.accessToken = null;
      authStore.profile = null;
      return false;
    });

    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe(routeNames.login));

    expect(toastMocks.errorToast).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("returns to login once when the authorization retry rejects the renewed token", async () => {
    const profile = createProfile("admin");
    const memberships: CurrentUserWorkspaceMembershipListResponse = {
      items: [{ isCurrent: true, role: "admin", workspaceId: "workspace", workspaceName: "Workspace" }],
    };
    const getCurrentUser = vi.fn(async (_token: string) => profile);
    const listCurrentUserWorkspaces = vi.fn(async (_token: string) => memberships);
    const refreshSession = vi.fn(async (_token: string) => ({
      accessToken: "renewed-access", refreshToken: "renewed-refresh", accessTokenExpiresIn: 900,
    }));
    setAuthRuntimeForTesting({
      ...getAuthRuntime(), getCurrentUser, listCurrentUserWorkspaces, refreshSession,
    });
    const { authStore, router, wrapper } = await mountAppAt("/reports", async (store) => {
      await store.establishSessionFromTokenPair({
        accessToken: "initial-access", refreshToken: "initial-refresh", accessTokenExpiresIn: 900,
      });
    }, true);
    const replace = vi.spyOn(router, "replace");
    try {
      getCurrentUser.mockClear().mockRejectedValue(new ApiError("Unauthorized", { status: 401 }));
      listCurrentUserWorkspaces.mockClear();
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("focus"));
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe(routeNames.login));
      await flushPromises();
      expect(refreshSession).toHaveBeenCalledExactlyOnceWith("initial-refresh");
      expect(getCurrentUser.mock.calls.map(([token]) => token)).toEqual(["initial-access", "renewed-access"]);
      expect(listCurrentUserWorkspaces.mock.calls.map(([token]) => token)).toEqual(["initial-access", "renewed-access"]);
      expect(replace).toHaveBeenCalledOnce();
      expect(authStore.isAuthenticated).toBe(false);
      expect(getRefreshToken()).toBeNull();
      expect(wrapper.find('[data-testid="reports-view"]').exists()).toBe(false);
      expect(toastMocks.errorToast).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it("keeps a same-document GitHub callback when an obsolete focus check returns 401 before its exchange finishes", async () => {
    const profile = createProfile("admin");
    const memberships: CurrentUserWorkspaceMembershipListResponse = {
      items: [{ isCurrent: true, role: "admin", workspaceId: "workspace", workspaceName: "Workspace" }],
    };
    let rejectOldProfile!: (error: Error) => void;
    let rejectOldMemberships!: (error: Error) => void;
    let completeExchange!: (pair: TokenPairResponse) => void;
    const getCurrentUser = vi.fn(async (_token: string) => profile);
    const listCurrentUserWorkspaces = vi.fn(async (_token: string) => memberships);
    const exchangeGithubSession = vi.fn((_code: string) => new Promise<TokenPairResponse>((resolve) => {
      completeExchange = resolve;
    }));
    const refreshSession = vi.fn(async () => {
      throw new ApiError("Revoked old credential", { status: 401 });
    });
    setAuthRuntimeForTesting({
      ...getAuthRuntime(), getCurrentUser, listCurrentUserWorkspaces, exchangeGithubSession, refreshSession,
    });
    const { authStore, router, wrapper } = await mountAppAt("/reports", async (store) => {
      await store.establishSessionFromTokenPair({
        accessToken: "initial-access", refreshToken: "initial-refresh", accessTokenExpiresIn: 900,
      });
    }, true);
    const replace = vi.spyOn(router, "replace");
    try {
      getCurrentUser.mockImplementationOnce(() => new Promise((_, reject) => { rejectOldProfile = reject; }));
      listCurrentUserWorkspaces.mockImplementationOnce(() => new Promise((_, reject) => { rejectOldMemberships = reject; }));
      window.dispatchEvent(new Event("focus"));
      await vi.waitFor(() => {
        expect(getCurrentUser).toHaveBeenCalledTimes(2);
        expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(2);
      });
      await router.push("/auth/github/callback?code=handoff&redirect=%2Freports");
      await vi.waitFor(() => expect(exchangeGithubSession).toHaveBeenCalledExactlyOnceWith("handoff"));

      rejectOldProfile(new ApiError("Expired old token", { status: 401 }));
      rejectOldMemberships(new ApiError("Expired old token", { status: 401 }));
      await flushPromises();
      expect(authStore.isSubmitting).toBe(true);
      expect(getRefreshToken()).toBe("initial-refresh");
      expect(refreshSession).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();

      completeExchange({ accessToken: "replacement-access", refreshToken: "replacement-refresh", accessTokenExpiresIn: 900 });
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe(routeNames.reports));
      expect(authStore.isSubmitting).toBe(false);
      expect(authStore.accessToken).toBe("replacement-access");
      expect(getRefreshToken()).toBe("replacement-refresh");
      expect(getCurrentUser).toHaveBeenLastCalledWith("replacement-access");
      expect(wrapper.find('[data-testid="reports-view"]').exists()).toBe(true);
      expect(refreshSession).not.toHaveBeenCalled();
      expect(replace).toHaveBeenCalledExactlyOnceWith("/reports");
      expect(toastMocks.errorToast).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it.each(["admin", "pm"] as const)("reconciles a normal token rotation to %s without a window focus", async (role) => {
    const initialProfile = createProfile("admin");
    let profile = initialProfile;
    function token(role: UserResponse["role"], exp: number): string {
      return `header.${btoa(JSON.stringify({ sub: profile.id, workspaceId: "workspace", role, exp }))}.signature`;
    }
    const initialToken = token("admin", 1);
    const rotatedToken = token(role, 2);
    const getCurrentUser = vi.fn(async (_token: string) => profile);
    const listCurrentUserWorkspaces = vi.fn(async (_token: string) => ({
      items: [{ isCurrent: true, role: profile.role, workspaceId: "workspace", workspaceName: "Workspace" }],
    }));
    const refreshSession = vi.fn(async (_token: string) => ({
      accessToken: rotatedToken, refreshToken: "renewed-refresh", accessTokenExpiresIn: 900,
    }));
    setAuthRuntimeForTesting({
      ...getAuthRuntime(), getCurrentUser, listCurrentUserWorkspaces, refreshSession,
    });
    const { authStore, router, wrapper } = await mountAppAt("/settings", async (store) => {
      await store.establishSessionFromTokenPair({
        accessToken: initialToken, refreshToken: "initial-refresh", accessTokenExpiresIn: 900,
      });
    }, true);
    const replace = vi.spyOn(router, "replace");
    try {
      expect(wrapper.find('[data-testid="settings-view"]').exists()).toBe(true);
      const dataVersion = authStore.authenticatedDataVersion;
      getCurrentUser.mockClear();
      listCurrentUserWorkspaces.mockClear();
      profile = { ...initialProfile, role };

      await authStore.refreshAccessToken();
      await vi.waitFor(() => expect(authStore.workspaceMemberships[0]?.role).toBe(role));
      await flushPromises();

      expect(refreshSession).toHaveBeenCalledExactlyOnceWith("initial-refresh");
      expect(listCurrentUserWorkspaces).toHaveBeenCalledExactlyOnceWith(rotatedToken);
      expect(authStore.profile?.role).toBe(role);
      if (role === "pm") {
        await vi.waitFor(() => expect(router.currentRoute.value.name).toBe(routeNames.forbidden));
        expect(wrapper.find('[data-testid="settings-view"]').exists()).toBe(false);
        expect(getCurrentUser).toHaveBeenCalledExactlyOnceWith(rotatedToken);
        expect(replace).toHaveBeenCalledOnce();
        expect(authStore.authenticatedDataVersion).toBe(dataVersion + 1);
      } else {
        expect(router.currentRoute.value.name).toBe(routeNames.settings);
        expect(wrapper.find('[data-testid="settings-view"]').exists()).toBe(true);
        expect(getCurrentUser).not.toHaveBeenCalled();
        expect(replace).not.toHaveBeenCalled();
        expect(authStore.authenticatedDataVersion).toBe(dataVersion);
      }
      expect(toastMocks.errorToast).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it("handles the rotated authorization result while a focus read for the previous token is pending", async () => {
    const profile = createProfile("admin");
    const renewedProfile = createProfile("pm");
    const token = (role: UserResponse["role"]) =>
      `header.${btoa(JSON.stringify({ sub: profile.id, workspaceId: "workspace", role }))}.signature`;
    const initialToken = token("admin");
    const rotatedToken = token("pm");
    const getCurrentUser = vi.fn(async (_token: string) => profile);
    const listCurrentUserWorkspaces = vi.fn(async (accessToken: string) => ({
      items: [{ isCurrent: true, role: accessToken === initialToken ? "admin" as const : "pm" as const, workspaceId: "workspace", workspaceName: "Workspace" }],
    }));
    const refreshSession = vi.fn(async (_token: string) => ({
      accessToken: rotatedToken, refreshToken: "renewed-refresh", accessTokenExpiresIn: 900,
    }));
    setAuthRuntimeForTesting({
      ...getAuthRuntime(), getCurrentUser, listCurrentUserWorkspaces, refreshSession,
    });
    const { authStore, router, wrapper } = await mountAppAt("/settings", async (store) => {
      await store.establishSessionFromTokenPair({
        accessToken: initialToken, refreshToken: "initial-refresh", accessTokenExpiresIn: 900,
      });
    }, true);
    const replace = vi.spyOn(router, "replace");
    try {
      let resolveOldProfile!: (profile: UserResponse) => void;
      getCurrentUser.mockClear().mockImplementation((accessToken) =>
        accessToken === initialToken
          ? new Promise<UserResponse>((resolve) => { resolveOldProfile = resolve; })
          : Promise.resolve(renewedProfile));
      listCurrentUserWorkspaces.mockClear();
      window.dispatchEvent(new Event("focus"));
      await vi.waitFor(() => expect(resolveOldProfile).toBeTypeOf("function"));

      await authStore.refreshAccessToken();
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe(routeNames.forbidden));
      resolveOldProfile(profile);
      await flushPromises();

      expect(authStore.profile?.role).toBe("pm");
      expect(authStore.workspaceMemberships[0]?.role).toBe("pm");
      expect(getCurrentUser.mock.calls.map(([accessToken]) => accessToken)).toEqual([initialToken, rotatedToken]);
      expect(listCurrentUserWorkspaces.mock.calls.map(([accessToken]) => accessToken)).toEqual([initialToken, rotatedToken]);
      expect(refreshSession).toHaveBeenCalledOnce();
      expect(replace).toHaveBeenCalledOnce();
      expect(toastMocks.errorToast).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
    }
  });

  it.each(["success", "failure"] as const)(
    "redirects once when another tab replaces the credential during a focus rotation ending in %s",
    async (outcome) => {
      const runtime = getAuthRuntime();
      setAuthRuntimeForTesting({ ...runtime, getCurrentUser: async () => createProfile("admin") });
      const { authStore, router, wrapper } = await mountAppAt("/reports", async (store) => {
        await store.establishSessionFromTokenPair({
          accessToken: "old-access",
          refreshToken: "old-refresh",
          accessTokenExpiresIn: 900,
        });
      });
      let finishRotation!: (value: TokenPairResponse) => void;
      let rejectRotation!: (error: Error) => void;
      const refreshSession = vi.fn(() => new Promise<TokenPairResponse>((resolve, reject) => {
        finishRotation = resolve;
        rejectRotation = reject;
      }));
      setAuthRuntimeForTesting({
        ...runtime,
        getCurrentUser: async () => { throw new ApiError("Expired", { status: 401 }); },
        listCurrentUserWorkspaces: async () => ({ items: [] }),
        refreshSession,
      });
      const replace = vi.spyOn(router, "replace");
      try {
        window.dispatchEvent(new Event("focus"));
        window.dispatchEvent(new Event("focus"));
        await vi.waitFor(() => expect(refreshSession).toHaveBeenCalledExactlyOnceWith("old-refresh"));
        setRefreshToken("new-tab-refresh");
        if (outcome === "success") finishRotation({
          accessToken: "late-access", refreshToken: "late-refresh", accessTokenExpiresIn: 900,
        });
        else rejectRotation(new Error("Refresh rejected"));
        await vi.waitFor(() => expect(router.currentRoute.value.name).toBe(routeNames.login));
        expect(replace).toHaveBeenCalledOnce();
        expect(getRefreshToken()).toBe("new-tab-refresh");
        expect(authStore.isAuthenticated).toBe(false);
        expect(authStore.profile).toBeNull();
        expect(toastMocks.errorToast).not.toHaveBeenCalled();
      } finally {
        wrapper.unmount();
      }
    },
  );

  it("redirects a PM to forbidden when canViewInvoices is revoked on focus refresh", async () => {
    const { authStore, router, wrapper } = await mountAppAt(
      "/invoices",
      (store) => {
        store.accessToken = "pm-access-token";
        store.bootstrapComplete = true;
        store.profile = { ...createProfile("pm"), canViewInvoices: true };
      },
    );

    vi.spyOn(authStore, "refreshAuthorizationContext").mockImplementation(async () => {
      authStore.profile = { ...createProfile("pm"), canViewInvoices: false };
      return true;
    });

    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe(routeNames.forbidden);
    });

    wrapper.unmount();
  });

  it.each(["/invoices", "/invoices/3d9f2f0e-1111-4111-8111-000000000001"])(
    "checks remotely revoked PM permission at the 60-second boundary on %s", async (path) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      let canViewInvoices = true;
      const getCurrentUser = vi.fn(async () => ({ ...createProfile("pm"), canViewInvoices }));
      const listCurrentUserWorkspaces = vi.fn(async () => ({
        items: [{ isCurrent: true, role: "pm" as const, workspaceId: "workspace", workspaceName: "Workspace" }],
      }));
      setAuthRuntimeForTesting({ ...getAuthRuntime(), getCurrentUser, listCurrentUserWorkspaces });
      const { router, wrapper } = await mountAppAt(path, (store) => {
        store.accessToken = "pm-access-token";
        store.bootstrapComplete = true;
        store.profile = createProfile("pm");
      });
      const replace = vi.spyOn(router, "replace");
      try {
        window.dispatchEvent(new Event("focus"));
        await flushPromises();
        const completedAt = Date.now();
        expect(router.currentRoute.value.path).toBe(path);
        canViewInvoices = false;

        vi.setSystemTime(completedAt + 59_999);
        window.dispatchEvent(new Event("focus"));
        await flushPromises();
        expect(router.currentRoute.value.path).toBe(path);
        expect(getCurrentUser).toHaveBeenCalledTimes(1);
        expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(1);

        vi.setSystemTime(completedAt + 60_000);
        window.dispatchEvent(new Event("focus"));
        window.dispatchEvent(new Event("focus"));
        await vi.waitFor(() => expect(router.currentRoute.value.name).toBe(routeNames.forbidden));
        expect(getCurrentUser).toHaveBeenCalledTimes(2);
        expect(listCurrentUserWorkspaces).toHaveBeenCalledTimes(2);
        expect(replace).toHaveBeenCalledTimes(1);
      } finally {
        wrapper.unmount();
      }
    },
  );

  it("keeps a PM with canViewInvoices on the invoices route after focus refresh", async () => {
    const { authStore, router, wrapper } = await mountAppAt(
      "/invoices",
      (store) => {
        store.accessToken = "pm-access-token";
        store.bootstrapComplete = true;
        store.profile = { ...createProfile("pm"), canViewInvoices: true };
      },
    );

    vi.spyOn(authStore, "refreshAuthorizationContext").mockImplementation(async () => {
      return true;
    });

    window.dispatchEvent(new Event("focus"));
    await flushPromises();

    expect(router.currentRoute.value.name).toBe(routeNames.invoices);
    wrapper.unmount();
  });
});
