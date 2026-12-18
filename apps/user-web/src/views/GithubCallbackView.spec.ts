import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryHistory } from "vue-router";
import { createPinia, setActivePinia } from "pinia";
import type {
  CurrentUserWorkspaceMembershipListResponse,
  UserResponse,
} from "@gitiempo/shared";
import PrimeVue from "primevue/config";
import { giTiempoPrimeVueOptions } from "@gitiempo/web-config/theme";
import { ApiError } from "@gitiempo/web-shared/http";

import { waitForRoute } from "@gitiempo/web-shared/testing";
import {
  clearRefreshToken,
  getRefreshToken,
  setRefreshToken,
} from "@gitiempo/web-shared/session-storage";
import { createAppRouter, routeNames } from "@/router";
import {
  resetAuthRuntimeForTesting,
  setAuthRuntimeForTesting,
  type AuthRuntime,
} from "@/services/auth-runtime";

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
  const pair = {
    accessToken: "github-access-token",
    accessTokenExpiresIn: 900,
    refreshToken: "github-refresh-token",
  };

  return {
    getCurrentUser: async () => currentUser,
    listCurrentUserWorkspaces: async () => workspaceMemberships,
    loginWithFirebaseToken: async () => pair,
    exchangeGithubSession: async () => pair,
    logoutSession: async () => undefined,
    requestRegistrationEmail: async () => undefined,
    getRegistrationVerification: async () => ({
      email: "owner@example.com",
      expiresAt: "2026-01-02T00:00:00.000Z",
    }),
    completeRegistration: async () => pair,
    refreshSession: async () => pair,
    switchWorkspace: async () => pair,
    signInWithEmailPassword: async () => "firebase-email-token",
    signInWithGoogle: async () => "firebase-google-token",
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

async function mountCallbackView(initialPath: string) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const router = createAppRouter({
    history: createMemoryHistory(),
    pinia,
  });
  await router.push(initialPath);
  await router.isReady();
  const GithubCallbackView = (await import("./GithubCallbackView.vue")).default;

  return {
    router,
    wrapper: mount(GithubCallbackView, {
      global: {
        plugins: [pinia, router, [PrimeVue, giTiempoPrimeVueOptions]],
      },
    }),
  };
}

describe("GithubCallbackView", () => {
  beforeEach(() => {
    clearRefreshToken();
    resetAuthRuntimeForTesting();
  });

  it("boots a provisioned admin session from the GitHub token pair and redirects to the dashboard", async () => {
    setAuthRuntimeForTesting(createRuntimeMock({
      getCurrentUser: async () => ({
        avatarUrl: null,
        canViewInvoices: false,
        createdAt: "2026-01-01T00:00:00.000Z",
        displayName: "Workspace Admin",
        email: "provisioned@example.com",
        id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
        role: "admin",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }),
      exchangeGithubSession: async () => ({
        accessToken: "provisioned-github-access-token",
        accessTokenExpiresIn: 900,
        refreshToken: "provisioned-github-refresh-token",
      }),
    }));
    const { router, wrapper } = await mountCallbackView(
      "/auth/github/callback?code=handoff-code",
    );
    await waitForRoute(
      router,
      () => router.currentRoute.value.name === routeNames.dashboard,
    );

    expect(router.currentRoute.value.name).toBe(routeNames.dashboard);
    expect(getRefreshToken()).toBe("provisioned-github-refresh-token");
    wrapper.unmount();
  });

  it("returns the user to a preserved redirect target after sign-in", async () => {
    setAuthRuntimeForTesting(createRuntimeMock());
    const { router, wrapper } = await mountCallbackView(
      "/auth/github/callback?code=handoff-code&redirect=%2Ftime-entries",
    );
    await waitForRoute(
      router,
      () => router.currentRoute.value.fullPath === "/time-entries",
    );

    expect(router.currentRoute.value.fullPath).toBe("/time-entries");
    wrapper.unmount();
  });

  it("falls back to the dashboard when the preserved redirect is unsafe", async () => {
    setAuthRuntimeForTesting(createRuntimeMock());
    const { router, wrapper } = await mountCallbackView(
      "/auth/github/callback?code=handoff-code&redirect=%2F%2Fevil.example%2Fescape",
    );
    await waitForRoute(
      router,
      () => router.currentRoute.value.name === routeNames.dashboard,
    );

    expect(router.currentRoute.value.name).toBe(routeNames.dashboard);
    wrapper.unmount();
  });

  it("funnels a callback githubError to the login page as a code", async () => {
    setAuthRuntimeForTesting(createRuntimeMock());
    const { router } = await mountCallbackView(
      "/auth/github/callback?githubError=email",
    );
    await flushPromises();

    // The message is shown by the login page (which decodes the code), not by
    // this transient callback view, so it survives the navigation.
    expect(router.currentRoute.value.name).toBe(routeNames.login);
    expect(router.currentRoute.value.query.githubError).toBe("email");
  });

  it("funnels a failed session exchange to the login page", async () => {
    setRefreshToken("stale-refresh-token");
    setAuthRuntimeForTesting(
      createRuntimeMock({
        exchangeGithubSession: async () => {
          throw new Error("boom");
        },
      }),
    );
    const { router } = await mountCallbackView(
      "/auth/github/callback?code=bad-code",
    );
    await flushPromises();

    expect(router.currentRoute.value.name).toBe(routeNames.login);
    expect(router.currentRoute.value.query.githubError).toBe("failed");
    expect(getRefreshToken()).toBeNull();
  });

  it("preserves identity proof recovery errors on the login page", async () => {
    setAuthRuntimeForTesting(
      createRuntimeMock({
        exchangeGithubSession: async () => {
          throw new ApiError("Proof required", {
            code: "identity_proof_required",
            status: 401,
          });
        },
      }),
    );
    const { router } = await mountCallbackView(
      "/auth/github/callback?code=handoff-code",
    );
    await flushPromises();

    expect(router.currentRoute.value.name).toBe(routeNames.login);
    expect(router.currentRoute.value.query.githubError).toBe(
      "identity_proof_required",
    );
  });
});
