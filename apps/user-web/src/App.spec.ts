// @vitest-environment jsdom

import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory } from "vue-router";

import type { UserResponse } from "@gitiempo/shared";
import { clearRefreshToken, getRefreshToken, setRefreshToken } from "@gitiempo/web-shared/session-storage";
import App from "./App.vue";
import { createAppRouter, routeNames } from "@/router";
import { getAuthRuntime, resetAuthRuntimeForTesting, setAuthRuntimeForTesting } from "@/services/auth-runtime";
import { useAuthStore } from "@/stores/auth";

const profile: UserResponse = {
  avatarUrl: null,
  canViewInvoices: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  displayName: "Current profile",
  email: "member@example.com",
  id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
  role: "member",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

async function establishSession(authStore: ReturnType<typeof useAuthStore>, name = "old") {
  await authStore.establishSessionFromTokenPair({
    accessToken: name + "-access",
    refreshToken: name + "-refresh",
    accessTokenExpiresIn: 900,
  });
}

const ToastHostStub = {
  props: ["position", "pt"],
  template:
    '<div data-testid="toast-host" :data-position="position" :data-root-class="pt && pt.root" />',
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

const RegisterViewStub = {
  template: '<section data-testid="register-view" />',
};

async function mountAppAt(
  path: string,
  prepare?: (authStore: ReturnType<typeof useAuthStore>) => Promise<void>,
) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const authStore = useAuthStore(pinia);
  await prepare?.(authStore);
  const router = createAppRouter({
    history: createMemoryHistory(),
    pinia,
  });

  await router.push(path);
  await router.isReady();

  const wrapper = mount(App, {
    global: {
      plugins: [pinia, router],
      stubs: {
        AppShell: true,
        AuthIntroPanel: AuthIntroPanelStub,
        AuthSignInForm: AuthSignInFormStub,
        ConfirmDialog: ConfirmDialogHostStub,
        RegisterView: RegisterViewStub,
        Toast: ToastHostStub,
      },
    },
  });

  await flushPromises();

  return { authStore, router, wrapper };
}

describe("user App", () => {
  beforeEach(() => {
    clearRefreshToken();
    resetAuthRuntimeForTesting();
    vi.stubEnv("VITE_ADMIN_APP_URL", "https://admin.example.test/login");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("renders one root overlay host pair around routed content", async () => {
    const { router, wrapper } = await mountAppAt("/login");

    expect(router.currentRoute.value.name).toBe(routeNames.login);
    expect(wrapper.find('[data-testid="auth-sign-in-form"]').text()).toBe("Sign in");
    expect(wrapper.findAll('[data-testid="toast-host"]')).toHaveLength(1);
    expect(wrapper.find('[data-testid="toast-host"]').attributes()).toMatchObject({
      "data-position": "top-right",
      "data-root-class": "w-80",
    });
    expect(wrapper.findAll('[data-testid="confirm-dialog-host"]')).toHaveLength(1);
  });

  it("renders the register route outside the authenticated app shell", async () => {
    const { router, wrapper } = await mountAppAt("/register");

    expect(router.currentRoute.value.name).toBe(routeNames.register);
    expect(wrapper.find('[data-testid="register-view"]').exists()).toBe(true);
    expect(wrapper.findAll('[data-testid="toast-host"]')).toHaveLength(1);
    expect(wrapper.findAll('[data-testid="confirm-dialog-host"]')).toHaveLength(1);
  });

  it("leaves a protected route after an obsolete profile response invalidates the local session", async () => {
    let finishUpdate!: (value: UserResponse) => void;
    setAuthRuntimeForTesting({
      ...getAuthRuntime(),
      getCurrentUser: async () => profile,
      updateCurrentUser: () => new Promise((resolve) => { finishUpdate = resolve; }),
    });
    const { authStore, router, wrapper } = await mountAppAt("/profile", establishSession);
    expect(router.currentRoute.value.name).toBe(routeNames.profile);
    const update = authStore.updateProfile({ displayName: "Old result" });
    const rejected = expect(update).rejects.toMatchObject({ localSessionInvalidated: true });
    setRefreshToken("replacement-refresh");
    finishUpdate({ ...profile, displayName: "Old result" });
    await rejected;
    await flushPromises();
    expect(router.currentRoute.value.name).toBe(routeNames.login);
    expect(authStore.profile).toBeNull();
    expect(getRefreshToken()).toBe("replacement-refresh");
    wrapper.unmount();
  });

  it.each([false, true])("waits for signout cleanup and does not redirect a newer session (new login: %s)", async (newLogin) => {
    let finishLogout!: () => void;
    setAuthRuntimeForTesting({
      ...getAuthRuntime(),
      getCurrentUser: async () => profile,
      logoutSession: () => new Promise((resolve) => { finishLogout = resolve; }),
      signOutIdentityProvider: async () => undefined,
    });
    const { authStore, router, wrapper } = await mountAppAt("/profile", establishSession);
    const logout = authStore.logout();
    await flushPromises();
    expect(router.currentRoute.value.name).toBe(routeNames.profile);
    if (newLogin) await establishSession(authStore, "new");
    finishLogout();
    await logout;
    await flushPromises();
    expect(router.currentRoute.value.name).toBe(newLogin ? routeNames.profile : routeNames.login);
    expect(authStore.isAuthenticated).toBe(newLogin);
    wrapper.unmount();
  });

});
