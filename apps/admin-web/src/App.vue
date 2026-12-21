<script setup lang="ts">
import { WorkspaceRoles } from "@gitiempo/shared";
import { useIsMobileViewport } from "@gitiempo/web-shared";
import { hasAllowedRole } from "@gitiempo/web-shared/router";
import ConfirmDialog from "primevue/confirmdialog";
import Toast from "primevue/toast";
import { computed, onBeforeUnmount, onMounted } from "vue";
import { useRoute, useRouter } from "vue-router";

import { routeNames } from "@/constants/routes";
import { useToasts } from "@/composables/feedback/useToasts";
import { useAuthStore } from "@/stores/auth";

const authStore = useAuthStore();
const route = useRoute();
const router = useRouter();
const { errorToast } = useToasts();
const isMobileViewport = useIsMobileViewport();
const isReports = computed(() => route.name === routeNames.reports);
const isMobileReports = computed(
  () => isReports.value && isMobileViewport.value,
);
const toastPosition = computed(() =>
  isReports.value ? (isMobileReports.value ? "bottom-center" : "bottom-right") : "top-right",
);

async function refreshAuthorizationOnFocus(): Promise<void> {
  const authorizationChanged = await authStore.refreshAuthorizationContext();

  if (!authStore.isAuthenticated && route.matched.some((record) => record.meta.requiresAuth)) {
    await router.replace({ name: routeNames.login });
    return;
  }

  if (authorizationChanged && authStore.accessToken && !authStore.profile) {
    errorToast("Could not refresh your access. Please try again.", {
      logContext: { action: "refresh-authorization", feature: "auth" },
    });
    return;
  }

  if (
    authorizationChanged &&
    !hasAllowedRole(route.meta.allowedRoles, authStore.profile?.role)
  ) {
    await router.replace({ name: routeNames.forbidden });
    return;
  }

  if (
    authorizationChanged &&
    route.meta.requiresInvoiceViewPermission &&
    authStore.profile?.role === WorkspaceRoles.PM &&
    !authStore.profile?.canViewInvoices
  ) {
    await router.replace({ name: routeNames.forbidden });
    return;
  }
}

onMounted(() => {
  window.addEventListener("focus", refreshAuthorizationOnFocus);
});

onBeforeUnmount(() => {
  window.removeEventListener("focus", refreshAuthorizationOnFocus);
});
</script>

<template>
  <Toast
    :position="toastPosition"
    :pt="isReports
      ? {
        root: {
          class: 'reports-toast w-80 max-w-[calc(100%-2rem)] max-h-48 overflow-y-auto',
          style: isMobileReports ? { bottom: '5rem' } : undefined,
        },
      }
      : { root: 'w-80' }"
  />
  <ConfirmDialog
    :pt="{
      root: 'w-[min(375px,calc(100vw-2rem))]',
      footer: 'flex flex-row-reverse justify-between gap-2',
    }"
  />
  <RouterView />
</template>
