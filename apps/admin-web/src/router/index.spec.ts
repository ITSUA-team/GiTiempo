import { beforeEach, describe, expect, it } from "vitest";
import { createMemoryHistory } from "vue-router";
import { createPinia, setActivePinia } from "pinia";
import {
  type CurrentUserWorkspaceMembershipListResponse,
  WorkspaceRoles,
  type UserResponse,
  type WorkspaceRole,
} from "@gitiempo/shared";

import {
  clearRefreshToken,
  setRefreshToken,
} from "@gitiempo/web-shared/session-storage";
import { createAppRouter, routeNames } from "@/router";
import {
  resetAuthRuntimeForTesting,
  setAuthRuntimeForTesting,
  type AuthRuntime,
} from "@/services/auth-runtime";
import { useAuthStore } from "@/stores/auth";
import ForgotPasswordView from "@/views/ForgotPasswordView.vue";
import ForbiddenView from "@/views/ForbiddenView.vue";
import NotFoundView from "@/views/NotFoundView.vue";
import ResetPasswordView from "@/views/ResetPasswordView.vue";

type LazyRouteComponent = () => Promise<{ default: unknown }>;

async function expectLazyRouteComponent(
  component: unknown,
  expectedComponent: unknown,
): Promise<void> {
  expect(component).toBeTypeOf("function");

  const loadedComponent = await (component as LazyRouteComponent)();

  expect(loadedComponent.default).toBe(expectedComponent);
}

function createUserResponse(
  role: WorkspaceRole = WorkspaceRoles.Admin,
  canViewInvoices = true,
): UserResponse {
  return {
    avatarUrl: null,
    canViewInvoices,
    createdAt: "2026-01-01T00:00:00.000Z",
    displayName: "Admin User",
    email: "admin@example.com",
    id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9f9f",
    role,
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function createRuntimeMock(
  overrides?: Partial<AuthRuntime>,
  role: WorkspaceRole = WorkspaceRoles.Admin,
): AuthRuntime {
  const currentUser = createUserResponse(role);
  const workspaceMemberships: CurrentUserWorkspaceMembershipListResponse = {
    items: [
      {
        isCurrent: true,
        role,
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
    refreshSession: async () => {
      throw new Error("no refresh token");
    },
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

function setRestorableSession(role: WorkspaceRole): void {
  setRefreshToken("refresh-token");
  setAuthRuntimeForTesting(
    createRuntimeMock(
      {
        refreshSession: async () => ({
          accessToken: "access-token",
          accessTokenExpiresIn: 900,
          refreshToken: "refresh-token-next",
        }),
      },
      role,
    ),
  );
}

function setAuthenticatedUser(
  pinia: ReturnType<typeof createPinia>,
  role: WorkspaceRole = WorkspaceRoles.Admin,
  canViewInvoices = true,
): ReturnType<typeof useAuthStore> {
  const authStore = useAuthStore(pinia);
  authStore.accessToken = `${role}-access-token`;
  authStore.bootstrapComplete = true;
  authStore.profile = createUserResponse(role, canViewInvoices);

  return authStore;
}

describe("admin router", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    clearRefreshToken();
    resetAuthRuntimeForTesting();
  });

  it("defines the documented admin route inventory", () => {
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia: createPinia(),
    });

    expect(router.hasRoute(routeNames.login)).toBe(true);
    expect(router.hasRoute(routeNames.dashboard)).toBe(true);
    expect(router.hasRoute(routeNames.reports)).toBe(true);
    expect(router.hasRoute(routeNames.invoiceDetail)).toBe(true);
    expect(router.hasRoute(routeNames.invoices)).toBe(true);
    expect(router.hasRoute(routeNames.timeEntries)).toBe(true);
    expect(router.hasRoute(routeNames.members)).toBe(true);
    expect(router.hasRoute(routeNames.addProject)).toBe(true);
    expect(router.hasRoute(routeNames.projectEdit)).toBe(true);
    expect(router.hasRoute(routeNames.forbidden)).toBe(true);
    expect(router.hasRoute(routeNames.notFound)).toBe(true);
    expect(router.hasRoute(routeNames.projects)).toBe(true);
    expect(router.hasRoute(routeNames.settings)).toBe(true);
    expect(router.hasRoute(routeNames.forgotPassword)).toBe(true);
    expect(router.hasRoute(routeNames.resetPassword)).toBe(true);
  });

  it("mounts documented admin product pages inside the shell while keeping standalone error routes outside it", async () => {
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia: createPinia(),
    });

    const protectedRoutes = [
      {
        allowedRoles: [WorkspaceRoles.Admin, WorkspaceRoles.PM],
        path: "/",
        name: routeNames.dashboard,
      },
      {
        allowedRoles: [WorkspaceRoles.Admin, WorkspaceRoles.PM],
        path: "/reports",
        name: routeNames.reports,
      },
      {
        allowedRoles: [WorkspaceRoles.Admin, WorkspaceRoles.PM],
        path: "/invoices",
        name: routeNames.invoices,
      },
      {
        allowedRoles: [WorkspaceRoles.Admin, WorkspaceRoles.PM],
        path: "/invoices/inv-1",
        name: routeNames.invoiceDetail,
      },
      {
        allowedRoles: [WorkspaceRoles.Admin, WorkspaceRoles.PM],
        path: "/time-entries",
        name: routeNames.timeEntries,
      },
      {
        allowedRoles: [WorkspaceRoles.Admin],
        path: "/members",
        name: routeNames.members,
      },
      {
        allowedRoles: [WorkspaceRoles.Admin],
        path: "/projects",
        name: routeNames.projects,
      },
      {
        allowedRoles: [WorkspaceRoles.Admin],
        path: "/projects/new",
        name: routeNames.addProject,
      },
      {
        allowedRoles: [WorkspaceRoles.Admin],
        path: "/projects/project-1/edit",
        name: routeNames.projectEdit,
      },
      {
        allowedRoles: [WorkspaceRoles.Admin],
        path: "/settings",
        name: routeNames.settings,
      },
    ] as const;

    for (const route of protectedRoutes) {
      const resolved = router.resolve(route.path);

      expect(resolved.name).toBe(route.name);
      expect(resolved.meta.requiresAuth).toBe(true);
      expect(resolved.meta.guestOnly).toBeUndefined();
      expect(resolved.meta.allowedRoles).toEqual(route.allowedRoles);
      expect(resolved.matched).toHaveLength(2);
      expect(resolved.matched[0]?.path).toBe("/");
      expect(resolved.matched[0]?.meta.requiresAuth).toBe(true);
      expect(resolved.matched[0]?.components?.default).not.toBeTypeOf("function");
      expect(resolved.matched[1]?.name).toBe(route.name);
      expect(resolved.matched[1]?.components?.default).toBeTypeOf("function");
    }

    const forbiddenRoute = router.resolve("/403");

    expect(forbiddenRoute.name).toBe(routeNames.forbidden);
    expect(forbiddenRoute.meta.requiresAuth).toBe(true);
    expect(forbiddenRoute.meta.guestOnly).toBeUndefined();
    expect(forbiddenRoute.meta.allowedRoles).toBeUndefined();
    expect(forbiddenRoute.matched).toHaveLength(1);
    await expectLazyRouteComponent(
      forbiddenRoute.matched[0]?.components?.default,
      ForbiddenView,
    );

    const notFoundRoute = router.resolve("/missing-page");

    expect(notFoundRoute.name).toBe(routeNames.notFound);
    expect(notFoundRoute.meta.requiresAuth).toBe(true);
    expect(notFoundRoute.meta.guestOnly).toBeUndefined();
    expect(notFoundRoute.meta.allowedRoles).toBeUndefined();
    expect(notFoundRoute.matched).toHaveLength(1);
    await expectLazyRouteComponent(
      notFoundRoute.matched[0]?.components?.default,
      NotFoundView,
    );

    const loginRoute = router.resolve("/login");

    expect(loginRoute.name).toBe(routeNames.login);
    expect(loginRoute.meta.guestOnly).toBe(true);
    expect(loginRoute.meta.requiresAuth).toBeUndefined();
    expect(loginRoute.meta.allowedRoles).toBeUndefined();
    expect(loginRoute.matched).toHaveLength(1);
    expect(loginRoute.matched[0]?.path).toBe("/login");
    expect(loginRoute.matched[0]?.components?.default).not.toBeTypeOf("function");
  });

  it("redirects anonymous users to login and preserves the requested route", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setAuthRuntimeForTesting(createRuntimeMock());
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/reports");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.login);
    expect(router.currentRoute.value.query.redirect).toBe("/reports");
  });

  it("redirects anonymous users from unknown routes to login", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setAuthRuntimeForTesting(createRuntimeMock());
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/missing-page");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.login);
    expect(router.currentRoute.value.query.redirect).toBe("/missing-page");
  });

  it("renders the authenticated not-found route after bootstrap succeeds", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setRestorableSession(WorkspaceRoles.Admin);
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/missing-page");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.notFound);
  });

  it("allows PM users to navigate to PM-safe routes and denies admin-only routes", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setAuthenticatedUser(pinia, WorkspaceRoles.PM);
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/reports");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.reports);

    await router.push("/members");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.forbidden);
    expect(router.currentRoute.value.matched).toHaveLength(1);
  });

  it("redirects PM users away from admin-only pages", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setRestorableSession(WorkspaceRoles.PM);
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/settings");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.forbidden);

    await router.push("/projects/project-1/edit");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.forbidden);
    expect(router.currentRoute.value.matched).toHaveLength(1);
  });

  it("redirects member users from admin product routes to the standalone forbidden route", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setAuthenticatedUser(pinia, WorkspaceRoles.Member);
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.forbidden);
    expect(router.currentRoute.value.matched[0]?.components?.default).toBe(
      ForbiddenView,
    );

    await router.push("/projects/project-1/edit");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.forbidden);
  });

  it("redirects authenticated users without a resolved profile role to forbidden", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const authStore = useAuthStore(pinia);
    authStore.accessToken = "profile-missing-access-token";
    authStore.bootstrapComplete = true;
    authStore.profile = null;
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/reports");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.forbidden);
  });

  it("redirects to login after bootstrap rejects a persisted refresh token", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setRefreshToken("stale-refresh-token");
    setAuthRuntimeForTesting(
      createRuntimeMock({
        refreshSession: async () => {
          throw new Error("invalid refresh token");
        },
      }),
    );

    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/projects");
    await router.isReady();

    const authStore = useAuthStore(pinia);
    expect(router.currentRoute.value.name).toBe(routeNames.login);
    expect(router.currentRoute.value.query.redirect).toBe("/projects");
    expect(authStore.isAuthenticated).toBe(false);
    expect(authStore.bootstrapComplete).toBe(true);
  });

  it("redirects authenticated users away from login to the default route", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setAuthenticatedUser(pinia);

    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/login");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.dashboard);
  });

  it("defines the public recovery routes as standalone guest-flow pages", async () => {
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia: createPinia(),
    });

    const forgotRoute = router.resolve("/auth/forgot-password");

    expect(forgotRoute.name).toBe(routeNames.forgotPassword);
    expect(forgotRoute.meta.guestOnly).toBe(true);
    expect(forgotRoute.meta.requiresAuth).toBeUndefined();
    expect(forgotRoute.meta.allowedRoles).toBeUndefined();
    expect(forgotRoute.matched).toHaveLength(1);
    expect(forgotRoute.matched[0]?.path).toBe("/auth/forgot-password");
    expect(forgotRoute.matched[0]?.components?.default).toBeTypeOf("function");
    await expectLazyRouteComponent(
      forgotRoute.matched[0]?.components?.default,
      ForgotPasswordView,
    );

    const resetRoute = router.resolve("/auth/reset-password");

    expect(resetRoute.name).toBe(routeNames.resetPassword);
    expect(resetRoute.meta.allowAuthenticatedGuestFlow).toBe(true);
    expect(resetRoute.meta.guestOnly).toBeUndefined();
    expect(resetRoute.meta.requiresAuth).toBeUndefined();
    expect(resetRoute.meta.allowedRoles).toBeUndefined();
    expect(resetRoute.matched).toHaveLength(1);
    expect(resetRoute.matched[0]?.path).toBe("/auth/reset-password");
    expect(resetRoute.matched[0]?.components?.default).toBeTypeOf("function");
    await expectLazyRouteComponent(
      resetRoute.matched[0]?.components?.default,
      ResetPasswordView,
    );
  });

  it("redirects authenticated users away from the guest-only recovery request route", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setAuthenticatedUser(pinia);

    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/auth/forgot-password");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.dashboard);
  });

  it("lets authenticated users land on the reset route from an action-code email", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setAuthenticatedUser(pinia);

    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/auth/reset-password?mode=resetPassword&oobCode=valid-code");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.resetPassword);
  });

  it("resumes a valid preserved redirect for authenticated login visits", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setAuthenticatedUser(pinia);

    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/login?redirect=%2Fsettings");
    await router.isReady();

    expect(router.currentRoute.value.fullPath).toBe("/settings");
  });

  it("falls back to the default authenticated route for invalid redirect queries", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setAuthenticatedUser(pinia);

    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/login?redirect=https://example.com/escape");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.dashboard);
  });

  it("redirects authenticated members from the admin shell entry to forbidden", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setRestorableSession(WorkspaceRoles.Member);
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.forbidden);
  });

  it("allows PM users to open PM-allowed admin pages", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setRestorableSession(WorkspaceRoles.PM);
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/reports");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.reports);
  });

  it("redirects PM users away from admin-only pages", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setRestorableSession(WorkspaceRoles.PM);
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/settings");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.forbidden);
  });

  it("redirects PM users without invoice view permission from invoice pages", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setAuthenticatedUser(pinia, WorkspaceRoles.PM, false);
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/invoices");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.forbidden);

    await router.push("/invoices/3d9f2f0e-1111-4111-8111-000000000001");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.forbidden);
  });

  it.each([
    [WorkspaceRoles.Admin, routeNames.timeEntries],
    [WorkspaceRoles.PM, routeNames.timeEntries],
    [WorkspaceRoles.Member, routeNames.forbidden],
  ])("applies time entry route permission for %s independently of invoice permission", async (role, expected) => {
    const pinia = createPinia();
    setAuthenticatedUser(pinia, role, false);
    const router = createAppRouter({ history: createMemoryHistory(), pinia });

    await router.push("/time-entries");

    expect(router.currentRoute.value.name).toBe(expected);
  });

  it("allows PM users with invoice view permission to open invoice pages", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setAuthenticatedUser(pinia, WorkspaceRoles.PM, true);
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/invoices");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.invoices);

    await router.push("/invoices/3d9f2f0e-1111-4111-8111-000000000001");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.invoiceDetail);
  });

  it("allows admins to open invoice pages regardless of invoice view permission", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setAuthenticatedUser(pinia, WorkspaceRoles.Admin, false);
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/invoices");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.invoices);
  });

  it("allows admin users to open admin-only pages", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setRestorableSession(WorkspaceRoles.Admin);
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/settings");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.settings);

    await router.push("/projects/project-1/edit");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.projectEdit);
  });

  it("keeps the standalone forbidden route reachable for lower-privilege users", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    setRestorableSession(WorkspaceRoles.Member);
    const router = createAppRouter({
      history: createMemoryHistory(),
      pinia,
    });

    await router.push("/403");
    await router.isReady();

    expect(router.currentRoute.value.name).toBe(routeNames.forbidden);
  });
});
