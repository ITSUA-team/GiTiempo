<script setup lang="ts">
import { RouterLink } from "vue-router";
import Button from "primevue/button";

import { routeNames } from "@/router";

defineProps<{
  email: string;
  inlineErrorMessage: string | null;
  isResending: boolean;
}>();

const emit = defineEmits<{
  resend: [];
}>();
</script>

<template>
  <div
    class="flex flex-col gap-6"
    data-testid="register-sent-panel"
  >
    <div class="flex flex-col gap-2">
      <h2 class="text-[28px] leading-[1.12] font-bold">
        Check your email
      </h2>
      <p class="text-text-muted text-sm leading-6">
        We sent a verification link to
        <span
          class="text-text-dark font-medium"
          data-testid="register-sent-email"
        >{{ email }}</span>.
        Open the link to finish creating the first workspace owner account.
      </p>
    </div>

    <p
      v-if="inlineErrorMessage"
      class="border-destructive/20 bg-destructive/5 text-destructive rounded-sm border px-3 py-2 text-sm"
      data-testid="register-inline-error"
    >
      {{ inlineErrorMessage }}
    </p>

    <div class="flex flex-col gap-3 pt-1">
      <Button
        type="button"
        label="Resend verification email"
        class="h-11"
        severity="secondary"
        variant="outlined"
        :loading="isResending"
        :disabled="isResending"
        data-testid="register-resend"
        @click="emit('resend')"
      />

      <div class="flex items-center justify-center gap-1 text-[13px]">
        <span class="text-text-muted">
          Already have an account?
        </span>
        <RouterLink
          :to="{ name: routeNames.login }"
          class="text-brand font-semibold hover:underline"
          data-testid="register-sign-in-link"
        >
          Sign in
        </RouterLink>
      </div>
    </div>
  </div>
</template>
