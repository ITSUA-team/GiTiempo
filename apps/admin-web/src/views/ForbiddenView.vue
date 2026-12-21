<script setup lang="ts">
import {
  RouteErrorPanel,
  WorkspaceSwitchDialog,
  getCounterpartWorkspaceAppHref,
} from "@gitiempo/web-shared";
import { SessionContextChangedError } from "@gitiempo/web-shared/auth";
import { hasAllowedRole } from "@gitiempo/web-shared/router";
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";

import { useToasts } from "@/composables/feedback/useToasts";
import { appEnv } from "@/config/env";
import { routeNames } from "@/router";
import { navigateToExternalHref } from "@/services/external-navigation";
import { useAuthStore } from "@/stores/auth";

const router = useRouter();
const authStore = useAuthStore();
const { errorToast, infoToast } = useToasts();
const workspaceSwitchDialogVisible = ref(false);
const hasAlternativeWorkspaces = computed(
  () => authStore.workspaceMemberships.some((membership) => !membership.isCurrent),
);
const secondaryActionLabel = computed(() =>
  hasAlternativeWorkspaces.value ? "Switch workspace" : undefined,
);
const recoveryCopy =
  "Your current admin role cannot open this page. Switch workspace or return to the dashboard.";

async function goToDashboard(): Promise<void> {
  const dashboard = { name: routeNames.dashboard };
  const allowedRoles = router.resolve(dashboard).meta.allowedRoles;

  if (hasAllowedRole(allowedRoles, authStore.profile?.role)) {
    await router.push(dashboard);
    return;
  }

  navigateToExternalHref(
    getCounterpartWorkspaceAppHref({
      configuredUrl: appEnv.userAppUrl,
      fallbackPath: "/",
    }),
  );
}

onMounted(() => {
  if (!authStore.accessToken || authStore.workspaceMemberships.length > 0) {
    return;
  }

  void authStore.loadWorkspaceMemberships().catch(async (error) => {
    if (error instanceof SessionContextChangedError) {
      if (error.localSessionInvalidated && !authStore.isAuthenticated &&
        !authStore.isSubmitting && router.currentRoute.value.meta.requiresAuth) {
        await router.replace({ name: routeNames.login });
      }
      return;
    }
    const message =
      error instanceof Error ? error.message : "Could not load workspaces.";

    errorToast(message, {
      error,
      logContext: { action: "load-workspace-memberships", feature: "admin-403" },
    });
  });
});

function openWorkspaceSwitchDialog(): void {
  workspaceSwitchDialogVisible.value = true;
}

async function handleWorkspaceSwitch(workspaceId: string): Promise<void> {
  try {
    const switchResult = await authStore.switchWorkspace(workspaceId);

    if (switchResult.profileReloaded === false) {
      window.location.reload();
      return;
    }

    workspaceSwitchDialogVisible.value = false;

    await goToDashboard();

    if (!switchResult.membershipsReloaded) {
      infoToast(
        "Workspace switched. The workspace list could not be refreshed yet.",
      );
    }
  } catch (error) {
    if (!authStore.isAuthenticated) {
      if (!authStore.isSubmitting && router.currentRoute.value.meta.requiresAuth) {
        await router.replace({ name: routeNames.login });
      }
      return;
    }
    if (error instanceof SessionContextChangedError) return;
    const message =
      error instanceof Error ? error.message : "Could not switch workspace.";

    errorToast(message, {
      error,
      logContext: { action: "switch-workspace", feature: "admin-403" },
    });
  }
}
</script>

<template>
  <RouteErrorPanel
    :copy="recoveryCopy"
    eyebrow="403"
    icon-glyph="!"
    primary-action-label="Back to dashboard"
    :secondary-action-label="secondaryActionLabel"
    title="You do not have access"
    @primary-action="goToDashboard"
    @secondary-action="openWorkspaceSwitchDialog"
  />

  <WorkspaceSwitchDialog
    v-model:visible="workspaceSwitchDialogVisible"
    :switching-workspace-id="authStore.switchingWorkspaceId"
    :workspace-memberships="authStore.workspaceMemberships"
    @switch-workspace="handleWorkspaceSwitch"
  />
</template>
