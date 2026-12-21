<script setup lang="ts">
import ConfirmDialog from "primevue/confirmdialog";
import Toast from "primevue/toast";
import { watch } from "vue";
import { useRoute, useRouter } from "vue-router";

import { routeNames } from "@/constants/routes";
import { useAuthStore } from "@/stores/auth";

const authStore = useAuthStore();
const route = useRoute();
const router = useRouter();

watch(
  () => [authStore.isAuthenticated, authStore.isSubmitting, authStore.isSigningOut] as const,
  ([authenticated, submitting, signingOut], [wasAuthenticated, wasSubmitting, wasSigningOut]) => {
    if ((wasAuthenticated || wasSubmitting || wasSigningOut) && !authenticated && !submitting &&
      !signingOut && route.meta.requiresAuth) {
      void router.replace({ name: routeNames.login });
    }
  },
);
</script>

<template>
  <Toast
    position="top-right"
    :pt="{
      root: 'w-80',
    }"
  />
  <ConfirmDialog />
  <RouterView />
</template>
