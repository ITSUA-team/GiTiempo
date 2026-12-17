import { flushPromises, mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import PrimeVue from "primevue/config";
import ToastService from "primevue/toastservice";
import { createMemoryHistory } from "vue-router";
import type {
  CurrentUserWorkspaceMembershipListResponse,
  UserResponse,
} from "@gitiempo/shared";
import { giTiempoPrimeVueOptions } from "@gitiempo/web-config/theme";
import { clearRefreshToken, getRefreshToken } from "@gitiempo/web-shared/session-storage";
import { waitForRoute } from "@gitiempo/web-shared/testing";

import { createAppRouter, routeNames } from "@/router";
import {
  resetAuthRuntimeForTesting,
  setAuthRuntimeForTesting,
  type AuthRuntime,
} from "@/services/auth-runtime";
import { useAuthStore } from "@/stores/auth";

const toastAddSpy = vi.fn();

vi.mock("primevue/usetoast", () => ({
  useToast: () => ({ add: toastAddSpy }),
}));

type PendingResolver = Parameters<
  ConstructorParameters<typeof Promise<void>>[0]
>[0];

function createRuntimeMock(overrides?: Partial<AuthRuntime>): AuthRuntime {
  const currentUser: UserResponse = {
    avatarUrl: null,
    canViewInvoices: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    displayName: "Owner Name",
    email: "owner@example.com",
    id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
    role: "admin",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const workspaceMemberships: CurrentUserWorkspaceMembershipListResponse = {
    items: [
      {
        isCurrent: true,
        role: "admin",
        workspaceId: "018f08cc-7f7f-7f7f-7f7f-9f9f9f9f9001",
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
    exchangeGithubSession: async () => ({
      accessToken: "github-access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "github-refresh-token",
    }),
    signOutIdentityProvider: async () => undefined,
    requestPasswordReset: async () => undefined,
    verifyPasswordResetCode: async () => "user@example.com",
    confirmPasswordReset: async () => undefined,
    updateCurrentUser: async (_accessToken, input) => ({
      ...currentUser,
      ...input,
    }),
    ...overrides,
  };
}

function createRequestRegistrationEmailMock(
  implementation?: AuthRuntime["requestRegistrationEmail"],
) {
  return vi.fn(implementation ?? (async () => undefined));
}

async function mountRegisterView(initialPath = "/register", attachTo: boolean = false) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const router = createAppRouter({
    history: createMemoryHistory(),
    pinia,
  });
  await router.push(initialPath);
  await router.isReady();
  const RegisterView = (await import("./RegisterView.vue")).default;

  const wrapper = mount(RegisterView, {
    attachTo: attachTo ? document.body : undefined,
    global: {
      plugins: [pinia, router, [PrimeVue, giTiempoPrimeVueOptions], ToastService],
    },
  });

  await flushPromises();

  return { pinia, router, wrapper };
}

async function fillValidEmail(
  wrapper: Awaited<ReturnType<typeof mountRegisterView>>["wrapper"],
): Promise<void> {
  await wrapper.get('[data-testid="register-email"]').setValue("owner@example.com");
}

function createApiError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

describe("RegisterView", () => {
  beforeEach(() => {
    clearRefreshToken();
    resetAuthRuntimeForTesting();
    setAuthRuntimeForTesting(createRuntimeMock());
    toastAddSpy.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders the default desktop and mobile register branches", async () => {
    const { wrapper } = await mountRegisterView();

    expect(wrapper.get('[data-testid="register-desktop-intro"]').text()).toContain(
      "Create the first workspace owner account.",
    );
    expect(wrapper.get('[data-testid="register-mobile-hero"]').text()).toContain(
      "Create workspace",
    );
    expect(wrapper.get('[data-testid="register-panel"]').text()).toContain(
      "Enter your work email.",
    );
  });

  it("renders only the email field before submission", async () => {
    const { wrapper } = await mountRegisterView();

    expect(wrapper.find('[data-testid="register-email"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="register-full-name"]').exists()).toBe(false);
    expect(
      wrapper.find('[data-testid="register-workspace-name"]').exists(),
    ).toBe(false);
    expect(wrapper.find('[data-testid="register-password"]').exists()).toBe(false);
    expect(
      wrapper.find('[data-testid="register-confirm-password"]').exists(),
    ).toBe(false);
    expect(
      wrapper.find('[data-testid="register-owner-acknowledgement"]').exists(),
    ).toBe(false);
  });

  it("shows required-field validation and blocks submission", async () => {
    const requestRegistrationEmail = createRequestRegistrationEmailMock();
    setAuthRuntimeForTesting(createRuntimeMock({ requestRegistrationEmail }));
    const { wrapper } = await mountRegisterView();

    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("Enter your work email.");
    expect(requestRegistrationEmail).not.toHaveBeenCalled();
  });

  it("rejects invalid email formats and blocks submission", async () => {
    const requestRegistrationEmail = createRequestRegistrationEmailMock();
    setAuthRuntimeForTesting(createRuntimeMock({ requestRegistrationEmail }));
    const { wrapper } = await mountRegisterView();

    await wrapper.get('[data-testid="register-email"]').setValue("not-an-email");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("Enter a valid work email address.");
    expect(requestRegistrationEmail).not.toHaveBeenCalled();
    expect(
      wrapper.get('[data-testid="register-email"]').attributes("aria-describedby"),
    ).toBe("register-email-error");
    expect(wrapper.get('[id="register-email-error"]').attributes("role")).toBe("alert");
  });

  it("prevents duplicate submissions while a verification request is in flight", async () => {
    const resolvers: PendingResolver[] = [];
    const requestRegistrationEmail = createRequestRegistrationEmailMock(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    setAuthRuntimeForTesting(createRuntimeMock({ requestRegistrationEmail }));
    const { wrapper } = await mountRegisterView();

    await fillValidEmail(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(requestRegistrationEmail).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-testid="register-submit"]').attributes("disabled")).toBeDefined();

    resolvers[0]?.();
    await flushPromises();
  });

  it("shows the inbox confirmation after the verification request succeeds without storing a session", async () => {
    const requestRegistrationEmail = createRequestRegistrationEmailMock();
    setAuthRuntimeForTesting(createRuntimeMock({ requestRegistrationEmail }));
    const { pinia, router, wrapper } = await mountRegisterView();

    await fillValidEmail(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(requestRegistrationEmail).toHaveBeenCalledWith({
      email: "owner@example.com",
    });
    expect(wrapper.get('[data-testid="register-sent-panel"]').text()).toContain(
      "owner@example.com",
    );
    expect(wrapper.find('[data-testid="register-panel"]').exists()).toBe(false);
    expect(getRefreshToken()).toBeNull();
    expect(useAuthStore(pinia).accessToken).toBeNull();
    expect(router.currentRoute.value.name).toBe(routeNames.register);
  });

  it("moves focus to the sent panel heading after the verification email is sent", async () => {
    const { wrapper } = await mountRegisterView("/register", true);

    await fillValidEmail(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(document.activeElement?.textContent).toContain("Check your email");

    wrapper.unmount();
  });

  it("starts a resend cooldown with guidance when a resend is rate-limited", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const requestRegistrationEmail = vi.fn<
        AuthRuntime["requestRegistrationEmail"]
      >()
        .mockResolvedValueOnce(undefined)
        .mockImplementation(async () => {
          throw createApiError("rate_limited", "Too many attempts");
        });
      setAuthRuntimeForTesting(createRuntimeMock({ requestRegistrationEmail }));
      const { wrapper } = await mountRegisterView();

      await fillValidEmail(wrapper);
      await wrapper.get("form").trigger("submit");
      await flushPromises();

      await wrapper.get('[data-testid="register-resend"]').trigger("click");
      await flushPromises();

      expect(wrapper.get('[data-testid="register-resend-cooldown"]').text()).toContain(
        "Try again in a minute.",
      );
      expect(wrapper.get('[data-testid="register-resend"]').attributes("disabled")).toBeDefined();

      await vi.advanceTimersByTimeAsync(10_000);
      await nextTick();

      expect(
        wrapper.get('[data-testid="register-resend"]').attributes("disabled"),
      ).toBeUndefined();
      expect(wrapper.find('[data-testid="register-resend-cooldown"]').exists()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns to the register form when the user chooses to edit the submitted email", async () => {
    const requestRegistrationEmail = vi.fn<
      AuthRuntime["requestRegistrationEmail"]
    >()
      .mockResolvedValueOnce(undefined)
      .mockImplementation(async () => {
        throw createApiError("rate_limited", "Too many attempts");
      });
    setAuthRuntimeForTesting(createRuntimeMock({ requestRegistrationEmail }));
    const { wrapper } = await mountRegisterView();

    await fillValidEmail(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    await wrapper.get('[data-testid="register-resend"]').trigger("click");
    await flushPromises();

    expect(wrapper.find('[data-testid="register-inline-error"]').exists()).toBe(true);

    await wrapper.get('[data-testid="register-edit-email"]').trigger("click");
    await flushPromises();

    expect(wrapper.find('[data-testid="register-sent-panel"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="register-panel"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="register-inline-error"]').exists()).toBe(false);

    requestRegistrationEmail.mockImplementation(async () => undefined);
    await wrapper.get('[data-testid="register-email"]').setValue("fixed@example.com");
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(requestRegistrationEmail).toHaveBeenLastCalledWith({
      email: "fixed@example.com",
    });
    expect(wrapper.find('[data-testid="register-sent-panel"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="register-resend"]').attributes("disabled")).toBeUndefined();
    expect(wrapper.find('[data-testid="register-resend-cooldown"]').exists()).toBe(false);
  });

  it("prevents duplicate resends while a resend is in flight", async () => {
    let resolvers: PendingResolver[] = [];
    const requestRegistrationEmail = createRequestRegistrationEmailMock(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    setAuthRuntimeForTesting(createRuntimeMock({ requestRegistrationEmail }));
    const { wrapper } = await mountRegisterView();

    await fillValidEmail(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    resolvers[0]?.();
    await flushPromises();

    expect(wrapper.find('[data-testid="register-sent-panel"]').exists()).toBe(true);

    await wrapper.get('[data-testid="register-resend"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="register-resend"]').trigger("click");
    await flushPromises();

    expect(requestRegistrationEmail).toHaveBeenCalledTimes(2);
    expect(requestRegistrationEmail).toHaveBeenLastCalledWith({
      email: "owner@example.com",
    });
    expect(wrapper.get('[data-testid="register-resend"]').attributes("disabled")).toBeDefined();

    resolvers[1]?.();
    await flushPromises();
    expect(requestRegistrationEmail).toHaveBeenCalledTimes(2);
    resolvers = [];
  });

  it("re-submits the same address on resend through the initial endpoint", async () => {
    const requestRegistrationEmail = createRequestRegistrationEmailMock();
    setAuthRuntimeForTesting(createRuntimeMock({ requestRegistrationEmail }));
    const { wrapper } = await mountRegisterView();

    await fillValidEmail(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    await wrapper.get('[data-testid="register-resend"]').trigger("click");
    await flushPromises();

    expect(requestRegistrationEmail).toHaveBeenCalledTimes(2);
    expect(requestRegistrationEmail).toHaveBeenLastCalledWith({
      email: "owner@example.com",
    });
    expect(wrapper.find('[data-testid="register-sent-panel"]').exists()).toBe(true);
  });

  it("keeps the confirmation panel and shows inline feedback when resending is rate-limited", async () => {
    const requestRegistrationEmail = vi.fn<
      AuthRuntime["requestRegistrationEmail"]
    >()
      .mockResolvedValueOnce(undefined)
      .mockImplementation(async () => {
        throw createApiError("rate_limited", "Too many attempts");
      });
    setAuthRuntimeForTesting(createRuntimeMock({ requestRegistrationEmail }));
    const { wrapper } = await mountRegisterView();

    await fillValidEmail(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    await wrapper.get('[data-testid="register-resend"]').trigger("click");
    await flushPromises();

    expect(wrapper.get('[data-testid="register-inline-error"]').text()).toContain(
      "Too many registration attempts. Wait a moment, then try again.",
    );
    expect(wrapper.find('[data-testid="register-sent-panel"]').exists()).toBe(true);
    expect(toastAddSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: "error",
        summary: "Could not send verification email",
      }),
    );
  });

  it("shows rate-limit guidance from the backend", async () => {
    const requestRegistrationEmail = createRequestRegistrationEmailMock(async () => {
      throw createApiError("rate_limited", "Too many attempts");
    });
    setAuthRuntimeForTesting(createRuntimeMock({ requestRegistrationEmail }));
    const { router, wrapper } = await mountRegisterView();

    await fillValidEmail(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.get('[data-testid="register-inline-error"]').text()).toContain(
      "Too many registration attempts. Wait a moment, then try again.",
    );
    expect(wrapper.get('[data-testid="register-inline-error"]').attributes("role")).toBe("alert");
    expect(wrapper.find('[data-testid="register-sent-panel"]').exists()).toBe(false);
    expect(router.currentRoute.value.name).toBe(routeNames.register);
  });

  it("shows service-unavailable guidance from the backend", async () => {
    const requestRegistrationEmail = createRequestRegistrationEmailMock(async () => {
      throw createApiError(
        "registration_service_unavailable",
        "Registration unavailable",
      );
    });
    setAuthRuntimeForTesting(createRuntimeMock({ requestRegistrationEmail }));
    const { wrapper } = await mountRegisterView();

    await fillValidEmail(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.get('[data-testid="register-inline-error"]').text()).toContain(
      "Registration is temporarily unavailable. Try again in a moment.",
    );
  });

  it("passes unexpected submission failures through the shared error-message shape", async () => {
    const requestRegistrationEmail = createRequestRegistrationEmailMock(async () => {
      throw new Error("network down");
    });
    setAuthRuntimeForTesting(createRuntimeMock({ requestRegistrationEmail }));
    const { wrapper } = await mountRegisterView();

    await fillValidEmail(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.get('[data-testid="register-inline-error"]').text()).toContain(
      "network down",
    );
  });

  it("routes existing users back to login from the inline sign-in link", async () => {
    const { router, wrapper } = await mountRegisterView();
    const routeReady = waitForRoute(
      router,
      () => router.currentRoute.value.name === routeNames.login,
    );

    await wrapper.get('[data-testid="register-sign-in-link"]').trigger("click");
    await routeReady;

    expect(router.currentRoute.value.name).toBe(routeNames.login);
  });
});
