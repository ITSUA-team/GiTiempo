<script setup lang="ts">
import { computed, watch } from "vue";
import { RouterView, useRoute, useRouter } from "vue-router";
import {
  MAIN_CONTENT_ELEMENT_ID,
  SkipToContentLink,
  WorkspaceHeader,
  WorkspaceNavigation,
} from "@gitiempo/web-shared";
import { hasAllowedRole } from "@gitiempo/web-shared/router";
import { getAdminServerStateScope } from "@/lib/server-state-scope";
import { SessionContextChangedError } from "@gitiempo/web-shared/auth";
import { WorkspaceRoles } from "@gitiempo/shared";
import {
  getCounterpartWorkspaceAppHref,
  getCounterpartWorkspaceHref,
} from "@gitiempo/web-shared/workspace-link";

import {
  ADMIN_BASE_NAV_ITEMS,
  ADMIN_COUNTERPART_LABEL,
  ADMIN_PAGE_NAMES_BY_ROUTE_NAME,
  ADMIN_SETTINGS_ICON,
  ADMIN_SETTINGS_LABEL,
} from "@/constants/admin-shell";
import { useToasts } from "@/composables/feedback/useToasts";
import { appEnv } from "@/config/env";
import { routeNames } from "@/constants/routes";
import { getAdminSettingsClient } from "@/services/admin-settings-client";
import { navigateToExternalHref } from "@/services/external-navigation";
import { useAuthStore } from "@/stores/auth";

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const { errorToast, infoToast } = useToasts();
const userWorkspaceHref = getCounterpartWorkspaceHref({
  configuredUrl: appEnv.userAppUrl,
  fallbackPath: "/login",
});
const userWorkspaceAppHref = getCounterpartWorkspaceAppHref({
  configuredUrl: appEnv.userAppUrl,
  fallbackPath: "/",
});

let workspaceNameRequestToken: string | null = null;

const currentRole = computed(() => authStore.profile?.role ?? null);
const navItems = computed(() =>
  ADMIN_BASE_NAV_ITEMS.filter((item) => {
    const routeMeta = router.resolve({ name: item.name }).meta;

    if (!hasAllowedRole(routeMeta.allowedRoles, currentRole.value)) {
      return false;
    }

    if (routeMeta.requiresInvoiceViewPermission) {
      const profile = authStore.profile;
      if (profile?.role === WorkspaceRoles.PM && !profile.canViewInvoices) {
        return false;
      }
    }

    return true;
  }),
);
const canRenderRoute = computed(() => {
  if (route.name === routeNames.forbidden || route.name === routeNames.notFound) return true;
  const profile = authStore.profile;
  if (!profile || !authStore.isAuthenticated) return false;
  const scope = getAdminServerStateScope(authStore.accessToken);
  if ((scope.userId && scope.userId !== profile.id) || (scope.role && scope.role !== profile.role)) return false;

  return hasAllowedRole(route.meta.allowedRoles, profile.role) &&
    !(route.meta.requiresInvoiceViewPermission && profile.role === WorkspaceRoles.PM && !profile.canViewInvoices);
});
const showSettings = computed(() =>
  hasAllowedRole(
    router.resolve({ name: routeNames.settings }).meta.allowedRoles,
    currentRole.value,
  ),
);
const pageName = computed(
  () =>
    ADMIN_PAGE_NAMES_BY_ROUTE_NAME[route.name?.toString() ?? ''] ??
    ADMIN_PAGE_NAMES_BY_ROUTE_NAME[routeNames.dashboard],
);

// TODO: Replace with an `activeNames` prop on WorkspaceNavigation when a second project subpage arrives.
const activeName = computed(() => {
  const name = route.name?.toString();

  if (name === routeNames.addProject) {
    return routeNames.projects;
  }

  if (name === routeNames.invoiceDetail) {
    return routeNames.invoices;
  }

  return name;
});
const usesCompactListLayout = computed(
  () => activeName.value === routeNames.invoices || activeName.value === routeNames.timeEntries,
);

async function handleSignOut(): Promise<void> {
  await authStore.logout();
  await router.push({ name: routeNames.login });
}

async function handleSwitchWorkspace(workspaceId: string): Promise<void> {
  try {
    const switchResult = await authStore.switchWorkspace(workspaceId, async () => {
      if (route.meta.requiresInvoiceViewPermission &&
        authStore.profile?.role === WorkspaceRoles.PM &&
        !authStore.profile.canViewInvoices) {
        try {
          await router.push({ name: routeNames.dashboard });
        } catch {
          // Let the workspace switch reconcile memberships before retrying navigation.
        }
      }
    });

    if (switchResult.profileReloaded === false) {
      window.location.reload();
      return;
    }

    const nextRole = authStore.profile?.role ?? null;
    const canAccessDashboard = hasAllowedRole(
      router.resolve({ name: routeNames.dashboard }).meta.allowedRoles,
      nextRole,
    );

    if (!canAccessDashboard) {
      navigateToExternalHref(userWorkspaceAppHref);
      return;
    }

    if (
      route.name === routeNames.forbidden ||
      route.name === routeNames.notFound ||
      !hasAllowedRole(route.meta.allowedRoles, nextRole) ||
      (route.meta.requiresInvoiceViewPermission &&
        nextRole === WorkspaceRoles.PM &&
        !authStore.profile?.canViewInvoices)
    ) {
      await router.push({ name: routeNames.dashboard });
    }

    if (!switchResult.membershipsReloaded) {
      infoToast(
        "Workspace switched. The workspace list could not be refreshed yet.",
      );
    }
  } catch (error) {
    if (!authStore.isAuthenticated) {
      if (!authStore.isSubmitting && route.meta.requiresAuth) {
        await router.replace({ name: routeNames.login });
      }
      return;
    }
    if (error instanceof SessionContextChangedError) return;
    const message =
      error instanceof Error ? error.message : "Could not switch workspace.";

    errorToast(message, {
      error,
      logContext: { action: "switch-workspace", feature: "admin-shell" },
    });
  }
}

watch(
  () => authStore.accessToken,
  async (accessToken) => {
    if (!accessToken || workspaceNameRequestToken === accessToken) return;

    workspaceNameRequestToken = accessToken;
    const isSwitchingWorkspace = authStore.switchingWorkspaceId !== null;

    try {
      if (isSwitchingWorkspace) {
        const workspace = await getAdminSettingsClient().getWorkspace();
        if (authStore.accessToken === accessToken) authStore.setWorkspaceName(workspace.name);
        return;
      }

      const [workspace] = await Promise.all([
        getAdminSettingsClient().getWorkspace(),
        authStore.loadWorkspaceMemberships(),
      ]);
      if (authStore.accessToken === accessToken) authStore.setWorkspaceName(workspace.name);
    } catch (error) {
      if (error instanceof SessionContextChangedError && error.localSessionInvalidated &&
        !authStore.isAuthenticated && !authStore.isSubmitting && route.meta.requiresAuth) {
        await router.replace({ name: routeNames.login });
        return;
      }
      if (isSwitchingWorkspace || authStore.accessToken !== accessToken || error instanceof SessionContextChangedError) {
        return;
      }

      workspaceNameRequestToken = null;
      const message =
        error instanceof Error
          ? error.message
          : "Could not load workspace context.";

      errorToast(message, {
        error,
        logContext: {
          action: "load-workspace-context",
          feature: "admin-shell",
        },
      });
    }
  },
  { immediate: true },
);
</script>

<template>
  <!-- overflow-x-clip is a viewport-scroll guard covering the header and the
       content: any accidental horizontal spill (an over-long grid value, a
       full-bleed row) is clipped instead of scrolling the whole page sideways
       on mobile. It clips only the horizontal axis, so vertical scroll and the
       sticky header are untouched; wide tables keep their own overflow-x-auto,
       and overlays/menus teleport to <body>, outside this subtree. -->
  <div
    class="bg-app-bg text-text-dark relative flex min-h-screen flex-col overflow-x-clip"
  >
    <SkipToContentLink />

    <WorkspaceHeader
      :counterpart-href="userWorkspaceHref"
      :counterpart-label="ADMIN_COUNTERPART_LABEL"
      :display-name="authStore.displayName"
      :page-name="pageName"
      product-name="GiTiempo Admin"
      :profile-context-label="authStore.workspaceName"
      :settings-icon="ADMIN_SETTINGS_ICON"
      :settings-label="ADMIN_SETTINGS_LABEL"
      :settings-to="{ name: routeNames.settings }"
      :show-settings="showSettings"
      :switching-workspace-id="authStore.switchingWorkspaceId"
      :user-avatar-url="authStore.avatarUrl"
      :user-initials="authStore.userInitials"
      :workspace-memberships="authStore.workspaceMemberships"
      :workspace-name="authStore.workspaceName"
      @sign-out="handleSignOut"
      @switch-workspace="handleSwitchWorkspace"
    />

    <div
      class="flex flex-1"
      :class="{ 'sm:[&>aside]:w-[60px]': usesCompactListLayout }"
    >
      <WorkspaceNavigation
        :active-name="activeName"
        :items="navItems"
      />

      <main
        :id="MAIN_CONTENT_ELEMENT_ID"
        class="min-w-0 flex-1 pb-20 sm:pb-6"
        :class="usesCompactListLayout || activeName === routeNames.settings ? 'px-4 pt-4 sm:px-6 sm:pt-6' : 'px-6 pt-6'"
        tabindex="-1"
      >
        <RouterView
          v-if="canRenderRoute"
          :key="authStore.authenticatedDataVersion"
        />
        <p
          v-else
          class="text-text-muted py-12 text-center text-sm"
          role="status"
        >
          Page content is hidden until your access is verified.
        </p>
      </main>
    </div>
  </div>
</template>
