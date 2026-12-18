import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import PrimeVue from "primevue/config";
import ToastService from "primevue/toastservice";
import { createMemoryHistory, createRouter } from "vue-router";
import type {
  CurrentUserWorkspaceMembershipListResponse,
  RegistrationVerificationResponse,
  TokenPairResponse,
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

const verificationToken = "verification-token";

type TokenPairResolver = Parameters<
  ConstructorParameters<typeof Promise<TokenPairResponse>>[0]
>[0];
type PreviewResolver = Parameters<
  ConstructorParameters<typeof Promise<RegistrationVerificationResponse>>[0]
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

function createCompleteRegistrationMock(
  implementation?: AuthRuntime["completeRegistration"],
) {
  return vi.fn(
    implementation
      ?? (async () => ({
        accessToken: "registered-access-token",
        accessTokenExpiresIn: 900,
        refreshToken: "registered-refresh-token",
      })),
  );
}

async function mountRegisterCompleteView(
  initialPath = `/register/complete/${verificationToken}`,
) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const router = createAppRouter({
    history: createMemoryHistory(),
    pinia,
  });
  await router.push(initialPath);
  await router.isReady();
  const RegisterCompleteView = (
    await import("./RegisterCompleteView.vue")
  ).default;

  const wrapper = mount(RegisterCompleteView, {
    global: {
      plugins: [pinia, router, [PrimeVue, giTiempoPrimeVueOptions], ToastService],
    },
  });

  await flushPromises();

  return { pinia, router, wrapper };
}

async function fillValidCompletionForm(
  wrapper: Awaited<ReturnType<typeof mountRegisterCompleteView>>["wrapper"],
): Promise<void> {
  await wrapper.get('[data-testid="register-complete-full-name"]').setValue("Owner Name");
  await wrapper.get('[data-testid="register-complete-workspace-name"]').setValue(
    "Workspace Alpha",
  );
  await wrapper.get('[data-testid="register-complete-password"]').setValue(
    "password123",
  );
  await wrapper.get('[data-testid="register-complete-confirm-password"]').setValue(
    "password123",
  );
  await acceptOwnerAcknowledgement(wrapper);
}

async function acceptOwnerAcknowledgement(
  wrapper: Awaited<ReturnType<typeof mountRegisterCompleteView>>["wrapper"],
): Promise<void> {
  await wrapper.get("input#register-complete-owner-acknowledgement").setValue(true);
  await flushPromises();
}

function createApiError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

describe("RegisterCompleteView", () => {
  beforeEach(() => {
    clearRefreshToken();
    resetAuthRuntimeForTesting();
    setAuthRuntimeForTesting(createRuntimeMock());
    toastAddSpy.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("requests the read-only preview on mount without consuming the token", async () => {
    const completeRegistration = createCompleteRegistrationMock();
    const getRegistrationVerification = vi.fn(async () => ({
      email: "owner@example.com",
      expiresAt: "2026-01-02T00:00:00.000Z",
    }));
    setAuthRuntimeForTesting(
      createRuntimeMock({ completeRegistration, getRegistrationVerification }),
    );
    const { wrapper } = await mountRegisterCompleteView();

    expect(getRegistrationVerification).toHaveBeenCalledWith(verificationToken);
    expect(wrapper.find('[data-testid="register-complete-form"]').exists()).toBe(true);
    expect(completeRegistration).not.toHaveBeenCalled();
    expect(getRefreshToken()).toBeNull();
  });

  it("shows the checking state while the preview request is pending", async () => {
    let resolvePreview: PreviewResolver = () => undefined;
    setAuthRuntimeForTesting(
      createRuntimeMock({
        getRegistrationVerification: () =>
          new Promise<RegistrationVerificationResponse>((resolve) => {
            resolvePreview = resolve;
          }),
      }),
    );
    const { wrapper } = await mountRegisterCompleteView();

    expect(wrapper.find('[data-testid="register-complete-checking"]').exists()).toBe(
      true,
    );
    expect(
      wrapper.find('[data-testid="register-complete-form"]').exists(),
    ).toBe(false);

    resolvePreview({
      email: "owner@example.com",
      expiresAt: "2026-01-02T00:00:00.000Z",
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="register-complete-form"]').exists()).toBe(true);
  });

  it("renders the completion form with the pending email as read-only", async () => {
    const { wrapper } = await mountRegisterCompleteView();

    expect(wrapper.get('[data-testid="register-complete-email-display"]').text()).toContain(
      "owner@example.com",
    );
    expect(wrapper.find('[data-testid="register-complete-email-display"] input').exists()).toBe(false);
    expect(wrapper.text()).toContain(
      "Confirm your email via the verification link and set the account details to create the first workspace owner account.",
    );
    expect(wrapper.find('[data-testid="register-complete-full-name"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="register-complete-workspace-name"]').exists()).toBe(true);
    expect(wrapper.text()).toContain("At least 8 characters.");
    expect(
      wrapper.get('[data-testid="register-complete-password"]').attributes("aria-describedby"),
    ).toBe("register-complete-password-help");
    expect(wrapper.find('[data-testid="register-complete-confirm-password"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="register-complete-owner-acknowledgement"]').exists()).toBe(true);
  });

  it("renders the invalid state when the preview fails and stores no credential", async () => {
    const getRegistrationVerification = vi.fn(async () => {
      throw createApiError("invalid_verification_token", "Unknown token");
    });
    setAuthRuntimeForTesting(createRuntimeMock({ getRegistrationVerification }));
    const { router, wrapper } = await mountRegisterCompleteView();

    expect(router.currentRoute.value.name).toBe(routeNames.registerComplete);
    expect(wrapper.find('[data-testid="register-complete-invalid-panel"]').exists()).toBe(
      true,
    );
    expect(
      wrapper.get('[data-testid="register-complete-invalid-panel"] p[role="alert"]').text(),
    ).toContain(
      "This registration link is invalid or expired. Request a new one from the register page.",
    );
    expect(wrapper.find('[data-testid="register-complete-form"]').exists()).toBe(false);
    expect(toastAddSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        detail:
          "This registration link is invalid or expired. Request a new one from the register page.",
        severity: "error",
      }),
    );
    expect(getRefreshToken()).toBeNull();
  });

  it("lets the user return to the register page from the invalid state", async () => {
    const getRegistrationVerification = vi.fn(async () => {
      throw createApiError("invalid_verification_token", "Unknown token");
    });
    setAuthRuntimeForTesting(createRuntimeMock({ getRegistrationVerification }));
    const { router, wrapper } = await mountRegisterCompleteView();
    const routeReady = waitForRoute(
      router,
      () => router.currentRoute.value.name === routeNames.register,
    );

    await wrapper.get('[data-testid="register-complete-back-to-register"]').trigger("click");
    await routeReady;

    expect(router.currentRoute.value.name).toBe(routeNames.register);
  });

  it("shows required-field validation and blocks submission", async () => {
    const completeRegistration = createCompleteRegistrationMock();
    setAuthRuntimeForTesting(createRuntimeMock({ completeRegistration }));
    const { wrapper } = await mountRegisterCompleteView();

    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("Enter your full name.");
    expect(wrapper.text()).toContain("Enter your workspace name.");
    expect(wrapper.text()).toContain("Enter a password.");
    expect(wrapper.text()).toContain("Confirm your password.");
    expect(wrapper.text()).toContain(
      "Accept the workspace owner responsibility to continue.",
    );
    expect(wrapper.get('[data-testid="register-complete-full-name"]').attributes("aria-describedby")).toBe(
      "register-complete-full-name-error",
    );
    expect(
      wrapper.get('[id="register-complete-full-name-error"]').attributes("role"),
    ).toBe("alert");
    expect(completeRegistration).not.toHaveBeenCalled();
  });

  it("blocks submission when the confirmation does not match", async () => {
    const completeRegistration = createCompleteRegistrationMock();
    setAuthRuntimeForTesting(createRuntimeMock({ completeRegistration }));
    const { wrapper } = await mountRegisterCompleteView();

    await wrapper.get('[data-testid="register-complete-full-name"]').setValue("Owner Name");
    await wrapper.get('[data-testid="register-complete-workspace-name"]').setValue("Workspace Alpha");
    await wrapper.get('[data-testid="register-complete-password"]').setValue("password123");
    await wrapper.get('[data-testid="register-complete-confirm-password"]').setValue("password456");
    await acceptOwnerAcknowledgement(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("Passwords do not match.");
    expect(completeRegistration).not.toHaveBeenCalled();
  });

  it("prevents duplicate submissions while completion is in flight", async () => {
    const resolvers: TokenPairResolver[] = [];
    const completeRegistration = createCompleteRegistrationMock(
      () =>
        new Promise<TokenPairResponse>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    setAuthRuntimeForTesting(createRuntimeMock({ completeRegistration }));
    const { wrapper } = await mountRegisterCompleteView();

    await fillValidCompletionForm(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(completeRegistration).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-testid="register-complete-submit"]').attributes("disabled")).toBeDefined();

    resolvers[0]?.({
      accessToken: "registered-access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "registered-refresh-token",
    });
    await flushPromises();
  });

  it("completes registration, establishes the session, and redirects to the dashboard", async () => {
    const completeRegistration = createCompleteRegistrationMock();
    setAuthRuntimeForTesting(createRuntimeMock({ completeRegistration }));
    const { pinia, router, wrapper } = await mountRegisterCompleteView();

    await fillValidCompletionForm(wrapper);
    const routeReady = waitForRoute(
      router,
      () => router.currentRoute.value.name === routeNames.dashboard,
    );
    await wrapper.get("form").trigger("submit");
    await routeReady;

    expect(completeRegistration).toHaveBeenCalledWith({
      token: verificationToken,
      fullName: "Owner Name",
      workspaceName: "Workspace Alpha",
      password: "password123",
      ownerAcknowledgement: true,
    });
    expect(getRefreshToken()).toBe("registered-refresh-token");
    expect(useAuthStore(pinia).accessToken).toBe("registered-access-token");
    expect(router.currentRoute.value.name).toBe(routeNames.dashboard);
  });

  it("does not send the confirmation password in the completion payload", async () => {
    const completeRegistration = createCompleteRegistrationMock();
    setAuthRuntimeForTesting(createRuntimeMock({ completeRegistration }));
    const { router, wrapper } = await mountRegisterCompleteView();

    await fillValidCompletionForm(wrapper);
    const routeReady = waitForRoute(
      router,
      () => router.currentRoute.value.name === routeNames.dashboard,
    );
    await wrapper.get("form").trigger("submit");
    await routeReady;

    const payload = completeRegistration.mock.calls[0]?.[0];

    expect(payload).not.toHaveProperty("confirmPassword");
  });

  it("keeps the user on the completion page and stores no credential on the generic token failure", async () => {
    const completeRegistration = createCompleteRegistrationMock(async () => {
      throw createApiError("invalid_verification_token", "Token already used");
    });
    setAuthRuntimeForTesting(createRuntimeMock({ completeRegistration }));
    const { pinia, router, wrapper } = await mountRegisterCompleteView();

    await fillValidCompletionForm(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.get('[data-testid="register-complete-inline-error"]').text()).toContain(
      "This registration link is invalid or expired. Request a new one from the register page.",
    );
    expect(wrapper.find('[data-testid="register-complete-request-new-link"]').exists()).toBe(
      true,
    );
    expect(toastAddSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: "error",
        summary: "Could not complete registration",
      }),
    );
    expect(router.currentRoute.value.name).toBe(routeNames.registerComplete);
    expect(getRefreshToken()).toBeNull();
    expect(useAuthStore(pinia).accessToken).toBeNull();
  });

  it("renders a fresh-link action that returns to the register page after the generic failure", async () => {
    const completeRegistration = createCompleteRegistrationMock(async () => {
      throw createApiError("invalid_verification_token", "Token already used");
    });
    setAuthRuntimeForTesting(createRuntimeMock({ completeRegistration }));
    const { router, wrapper } = await mountRegisterCompleteView();

    await fillValidCompletionForm(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    const routeReady = waitForRoute(
      router,
      () => router.currentRoute.value.name === routeNames.register,
    );
    await wrapper.get('[data-testid="register-complete-request-new-link"]').trigger("click");
    await routeReady;

    expect(router.currentRoute.value.name).toBe(routeNames.register);
  });

  it("shows the claimed-address failure inline", async () => {
    const completeRegistration = createCompleteRegistrationMock(async () => {
      throw createApiError(
        "email_registered_elsewhere",
        "Email registered elsewhere",
      );
    });
    setAuthRuntimeForTesting(createRuntimeMock({ completeRegistration }));
    const { wrapper } = await mountRegisterCompleteView();

    await fillValidCompletionForm(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.get('[data-testid="register-complete-inline-error"]').text()).toContain(
      "An account for this email already exists. Sign in instead.",
    );
    expect(getRefreshToken()).toBeNull();
  });

  it("maps throttling feedback inline", async () => {
    const completeRegistration = createCompleteRegistrationMock(async () => {
      throw createApiError("rate_limited", "Too many attempts");
    });
    setAuthRuntimeForTesting(createRuntimeMock({ completeRegistration }));
    const { wrapper } = await mountRegisterCompleteView();

    await fillValidCompletionForm(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.get('[data-testid="register-complete-inline-error"]').text()).toContain(
      "Too many completion attempts. Wait a moment, then try again.",
    );
  });

  it("maps weak-password backend failures to the password field", async () => {
    const completeRegistration = createCompleteRegistrationMock(async () => {
      throw createApiError("weak_password", "Weak password");
    });
    setAuthRuntimeForTesting(createRuntimeMock({ completeRegistration }));
    const { wrapper } = await mountRegisterCompleteView();

    await fillValidCompletionForm(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.get('[data-testid="register-complete-inline-error"]').text()).toContain(
      "Choose a stronger password and try again.",
    );
    expect(wrapper.text()).toContain("Choose a stronger password and try again.");
  });

  it("maps invalid workspace names to the workspace field", async () => {
    const completeRegistration = createCompleteRegistrationMock(async () => {
      throw createApiError("invalid_workspace_name", "Invalid workspace name");
    });
    setAuthRuntimeForTesting(createRuntimeMock({ completeRegistration }));
    const { wrapper } = await mountRegisterCompleteView();

    await fillValidCompletionForm(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.get('[data-testid="register-complete-inline-error"]').text()).toContain(
      "Enter a valid workspace name.",
    );
  });

  it("shows a retry state when the preview request hits rate limiting", async () => {
    const getRegistrationVerification = vi.fn<AuthRuntime["getRegistrationVerification"]>(
      async () => {
        throw createApiError("rate_limited", "Too many attempts");
      },
    );
    setAuthRuntimeForTesting(createRuntimeMock({ getRegistrationVerification }));
    const { wrapper } = await mountRegisterCompleteView();

    expect(wrapper.get('[data-testid="register-complete-retry-panel"]').text()).toContain(
      "Too many attempts. Wait a moment, then try again.",
    );
    expect(wrapper.find('[data-testid="register-complete-invalid-panel"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="register-complete-form"]').exists()).toBe(false);
    expect(getRefreshToken()).toBeNull();
    expect(toastAddSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: "Too many attempts. Wait a moment, then try again.",
        severity: "error",
        summary: "Could not load registration",
      }),
    );
  });

  it("shows a retry state instead of an invalid link when the preview request fails unexpectedly", async () => {
    const getRegistrationVerification = vi.fn<AuthRuntime["getRegistrationVerification"]>(
      async () => {
        throw new Error("network down");
      },
    );
    setAuthRuntimeForTesting(createRuntimeMock({ getRegistrationVerification }));
    const { wrapper } = await mountRegisterCompleteView();

    expect(wrapper.get('[data-testid="register-complete-retry-panel"]').text()).toContain(
      "Something went wrong loading your registration.",
    );
    expect(wrapper.find('[data-testid="register-complete-invalid-panel"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="register-complete-form"]').exists()).toBe(false);
    expect(getRefreshToken()).toBeNull();
    expect(toastAddSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: "Something went wrong loading your registration. Try again.",
        severity: "error",
      }),
    );
  });

  it("reloads the preview and recovers when the user retries after a failed preview", async () => {
    const getRegistrationVerification = vi.fn<
      AuthRuntime["getRegistrationVerification"]
    >()
      .mockRejectedValueOnce(createApiError("registration_service_unavailable", "Down"))
      .mockResolvedValue({
        email: "owner@example.com",
        expiresAt: "2026-01-02T00:00:00.000Z",
      });
    setAuthRuntimeForTesting(createRuntimeMock({ getRegistrationVerification }));
    const { wrapper } = await mountRegisterCompleteView();

    expect(wrapper.get('[data-testid="register-complete-retry-panel"]').text()).toContain(
      "Something went wrong loading your registration.",
    );
    expect(
      wrapper.find('[data-testid="register-complete-retry-back-to-register"]').exists(),
    ).toBe(true);

    await wrapper.get('[data-testid="register-complete-retry"]').trigger("click");
    await flushPromises();

    expect(getRegistrationVerification).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="register-complete-form"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="register-complete-email-display"]').text()).toContain(
      "owner@example.com",
    );
  });

  it("blocks submission when the full name exceeds the 255-character limit", async () => {
    const completeRegistration = createCompleteRegistrationMock();
    setAuthRuntimeForTesting(createRuntimeMock({ completeRegistration }));
    const { wrapper } = await mountRegisterCompleteView();

    await wrapper.get('[data-testid="register-complete-full-name"]').setValue(
      "a".repeat(256),
    );
    await wrapper.get('[data-testid="register-complete-workspace-name"]').setValue(
      "Workspace Alpha",
    );
    await wrapper.get('[data-testid="register-complete-password"]').setValue(
      "password123",
    );
    await wrapper.get('[data-testid="register-complete-confirm-password"]').setValue(
      "password123",
    );
    await acceptOwnerAcknowledgement(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.text()).toContain("Full name must be 255 characters or fewer.");
    expect(
      wrapper.get('[data-testid="register-complete-full-name"]').attributes("aria-describedby"),
    ).toBe("register-complete-full-name-error");
    expect(completeRegistration).not.toHaveBeenCalled();
  });

  it("caps the contract-limited inputs at 255 characters with a native maxlength", async () => {
    const { wrapper } = await mountRegisterCompleteView();

    expect(
      wrapper.get('[data-testid="register-complete-full-name"]').attributes("maxlength"),
    ).toBe("255");
    expect(
      wrapper.get('[data-testid="register-complete-workspace-name"]').attributes("maxlength"),
    ).toBe("255");
  });

  it("reloads the preview when the route token changes", async () => {
    const getRegistrationVerification = vi.fn(async (token: string) => ({
      email: token === verificationToken ? "owner@example.com" : "second@example.com",
      expiresAt: "2026-01-02T00:00:00.000Z",
    }));
    setAuthRuntimeForTesting(createRuntimeMock({ getRegistrationVerification }));
    const { router, wrapper } = await mountRegisterCompleteView();

    expect(getRegistrationVerification).toHaveBeenCalledWith(verificationToken);
    expect(wrapper.get('[data-testid="register-complete-email-display"]').text()).toContain(
      "owner@example.com",
    );

    await router.push("/register/complete/second-token");
    await flushPromises();

    expect(getRegistrationVerification).toHaveBeenCalledTimes(2);
    expect(getRegistrationVerification).toHaveBeenNthCalledWith(2, "second-token");
    expect(wrapper.get('[data-testid="register-complete-email-display"]').text()).toContain(
      "second@example.com",
    );
  });

  it("ignores a stale preview response that resolves after the token changed", async () => {
    let resolveStalePreview: ((value: RegistrationVerificationResponse) => void) | undefined;
    const getRegistrationVerification = vi.fn(async (token: string) => {
      if (token === verificationToken) {
        return new Promise<RegistrationVerificationResponse>((resolve) => {
          resolveStalePreview = resolve;
        });
      }

      return {
        email: "second@example.com",
        expiresAt: "2026-01-02T00:00:00.000Z",
      };
    });
    setAuthRuntimeForTesting(createRuntimeMock({ getRegistrationVerification }));
    const { router, wrapper } = await mountRegisterCompleteView();

    expect(wrapper.find('[data-testid="register-complete-checking"]').exists()).toBe(true);

    await router.push("/register/complete/second-token");
    await flushPromises();

    expect(wrapper.get('[data-testid="register-complete-email-display"]').text()).toContain(
      "second@example.com",
    );

    resolveStalePreview?.({
      email: "owner@example.com",
      expiresAt: "2026-01-02T00:00:00.000Z",
    });
    await flushPromises();

    expect(wrapper.get('[data-testid="register-complete-email-display"]').text()).toContain(
      "second@example.com",
    );
  });

  it("clears stale submit feedback when the route token changes", async () => {
    const completeRegistration = createCompleteRegistrationMock(async () => {
      throw createApiError("invalid_verification_token", "Token already used");
    });
    const getRegistrationVerification = vi.fn(async (token: string) => ({
      email: token === verificationToken ? "owner@example.com" : "second@example.com",
      expiresAt: "2026-01-02T00:00:00.000Z",
    }));
    setAuthRuntimeForTesting(
      createRuntimeMock({ completeRegistration, getRegistrationVerification }),
    );
    const { router, wrapper } = await mountRegisterCompleteView();

    await fillValidCompletionForm(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(wrapper.find('[data-testid="register-complete-inline-error"]').exists()).toBe(true);

    await router.push("/register/complete/second-token");
    await flushPromises();

    expect(wrapper.find('[data-testid="register-complete-inline-error"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="register-complete-email-display"]').text()).toContain(
      "second@example.com",
    );
    expect(getRegistrationVerification).toHaveBeenNthCalledWith(2, "second-token");
  });

  it("discards a late successful completion that resolves after the route token changed", async () => {
    let resolveStaleCompletion: TokenPairResolver | undefined;
    const completeRegistration = createCompleteRegistrationMock(async (input) => {
      if (input.token === verificationToken) {
        return new Promise<TokenPairResponse>((resolve) => {
          resolveStaleCompletion = resolve;
        });
      }

      throw createApiError("invalid_verification_token", "Token already used");
    });
    const getRegistrationVerification = vi.fn(async (token: string) => ({
      email: token === verificationToken ? "owner@example.com" : "second@example.com",
      expiresAt: "2026-01-02T00:00:00.000Z",
    }));
    setAuthRuntimeForTesting(
      createRuntimeMock({ completeRegistration, getRegistrationVerification }),
    );
    const { pinia, router, wrapper } = await mountRegisterCompleteView();

    await fillValidCompletionForm(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    expect(completeRegistration).toHaveBeenCalledTimes(1);

    await router.push("/register/complete/second-token");
    await flushPromises();

    expect(wrapper.get('[data-testid="register-complete-email-display"]').text()).toContain(
      "second@example.com",
    );

    resolveStaleCompletion?.({
      accessToken: "stale-access-token",
      accessTokenExpiresIn: 900,
      refreshToken: "stale-refresh-token",
    });
    await flushPromises();

    expect(router.currentRoute.value.name).toBe(routeNames.registerComplete);
    expect(router.currentRoute.value.params.token).toBe("second-token");
    expect(getRefreshToken()).toBeNull();
    expect(useAuthStore(pinia).accessToken).toBeNull();
  });

  it("discards a late failing completion that resolves after the route token changed", async () => {
    let rejectStaleCompletion: ((reason?: unknown) => void) | undefined;
    const completeRegistration = createCompleteRegistrationMock(async () => {
      return new Promise<TokenPairResponse>((_resolve, reject) => {
        rejectStaleCompletion = reject;
      });
    });
    setAuthRuntimeForTesting(createRuntimeMock({ completeRegistration }));
    const { router, wrapper } = await mountRegisterCompleteView();

    await fillValidCompletionForm(wrapper);
    await wrapper.get("form").trigger("submit");
    await flushPromises();

    await router.push("/register/complete/second-token");
    await flushPromises();

    expect(wrapper.find('[data-testid="register-complete-inline-error"]').exists()).toBe(false);

    rejectStaleCompletion?.(createApiError("rate_limited", "Too many attempts"));
    await flushPromises();

    expect(wrapper.find('[data-testid="register-complete-inline-error"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="register-complete-request-new-link"]').exists()).toBe(
      false,
    );
    expect(toastAddSpy).not.toHaveBeenCalled();
  });

  it("shows the invalid-token panel when the route has no token", async () => {
    const getRegistrationVerification = vi.fn(async () => ({
      email: "owner@example.com",
      expiresAt: "2026-01-02T00:00:00.000Z",
    }));
    setAuthRuntimeForTesting(createRuntimeMock({ getRegistrationVerification }));

    const pinia = createPinia();
    setActivePinia(pinia);
    const RegisterCompleteView = (await import("./RegisterCompleteView.vue")).default;
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: "/register/complete/:token?",
          name: routeNames.registerComplete,
          component: RegisterCompleteView,
        },
      ],
    });
    await router.push("/register/complete");
    await router.isReady();

    const wrapper = mount(RegisterCompleteView, {
      global: {
        plugins: [pinia, router, [PrimeVue, giTiempoPrimeVueOptions], ToastService],
      },
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="register-complete-checking"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="register-complete-invalid-panel"]').exists()).toBe(true);
    expect(getRegistrationVerification).not.toHaveBeenCalled();
  });
});
