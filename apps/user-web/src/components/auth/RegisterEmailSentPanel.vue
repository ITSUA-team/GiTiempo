<script setup lang="ts">
import { onMounted, ref } from "vue";
import { RouterLink } from "vue-router";
import Button from "primevue/button";

import { routeNames } from "@/router";

defineProps<{
  email: string;
  inlineErrorMessage: string | null;
  isResendCooldownActive: boolean;
  isResending: boolean;
}>();

const emit = defineEmits<{
  editEmail: [];
  resend: [];
}>();

const headingElement = ref<HTMLHeadingElement | null>(null);

onMounted(() => {
  headingElement.value?.focus();
});
</script>

<template>
  <div
    class="flex flex-col gap-6"
    data-testid="register-sent-panel"
  >
    <div class="flex flex-col gap-2">
      <h2
        ref="headingElement"
        class="text-[28px] leading-[1.12] font-bold outline-none"
        tabindex="-1"
        data-testid="register-sent-panel-heading"
      >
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
      role="alert"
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
        :disabled="isResending || isResendCooldownActive"
        data-testid="register-resend"
        @click="emit('resend')"
      />

      <p
        v-if="isResendCooldownActive"
        class="text-text-muted text-xs leading-5"
        data-testid="register-resend-cooldown"
        role="status"
      >
        Try again in a minute.
      </p>

      <div class="flex items-center justify-center gap-1 text-[13px]">
        <span class="text-text-muted">
          Wrong email?
        </span>
        <button
          type="button"
          class="focus-visible:outline-brand text-brand font-semibold transition hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
          data-testid="register-edit-email"
          @click="emit('editEmail')"
        >
          Edit email
        </button>
      </div>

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
