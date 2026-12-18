<script setup lang="ts">
import { computed, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import Button from "primevue/button";
import { StandaloneSplitPage, SurfaceCard } from "@gitiempo/web-shared";

import RegisterCompleteFormPanel from "@/components/auth/RegisterCompleteFormPanel.vue";
import RegisterIntroPanel from "@/components/auth/RegisterIntroPanel.vue";
import {
  GENERIC_TOKEN_FAILURE_MESSAGE,
  useRegisterComplete,
} from "@/composables/auth/useRegisterComplete";
import { routeNames } from "@/router";
import { type RegisterCompleteFormValues } from "@/validation/register";

const route = useRoute();
const router = useRouter();
const {
  fieldErrors,
  handleComplete,
  inlineErrorAction,
  inlineErrorMessage,
  isSubmitting,
  loadVerificationPreview,
  previewState,
  previewStateMessage,
  resetVerificationPreview,
  verifiedEmail,
} = useRegisterComplete();

const genericTokenFailureMessage = GENERIC_TOKEN_FAILURE_MESSAGE;

const isRetryingPreview = computed(
  () => previewState.value === "rateLimited" || previewState.value === "serviceUnavailable",
);

const token = computed(() =>
  typeof route.params.token === "string" ? route.params.token : "",
);

watch(
  token,
  (newToken, oldToken) => {
    if (newToken && newToken !== oldToken) {
      void loadVerificationPreview(newToken);
    } else if (!newToken && oldToken !== newToken) {
      // Transition to the invalid-token panel without a network call and
      // discard any state left over from the previously loaded token.
      resetVerificationPreview();
    }
  },
  { immediate: true },
);

function onFormSubmit(values: RegisterCompleteFormValues): void {
  void handleComplete(values, token.value);
}

function retryPreview(): void {
  void loadVerificationPreview(token.value);
}

function goToRegister(): void {
  void router.push({ name: routeNames.register });
}
</script>

<template>
  <StandaloneSplitPage left-panel-class="bg-brand">
    <template #left>
      <RegisterIntroPanel :show-mobile="false" />
    </template>

    <template #right>
      <section class="bg-app-bg flex w-full flex-1 flex-col">
        <RegisterIntroPanel :show-desktop="false" />

        <div
          class="flex w-full flex-1 items-start justify-center px-5 py-6 sm:px-8 sm:py-8 lg:items-center lg:px-12 lg:py-12"
          data-testid="register-complete-view"
        >
          <SurfaceCard
            v-if="previewState === 'ready'"
            border
            padding-class="p-6"
            class="w-full max-w-[500px]"
          >
            <RegisterCompleteFormPanel
              :email="verifiedEmail ?? ''"
              :field-errors="fieldErrors"
              :inline-error-action="inlineErrorAction"
              :inline-error-message="inlineErrorMessage"
              :is-submitting="isSubmitting"
              @request-new-link="goToRegister"
              @submit="onFormSubmit"
            />
          </SurfaceCard>

          <SurfaceCard
            v-else-if="previewState === 'checking'"
            border
            padding-class="p-6"
            class="w-full max-w-[500px]"
            data-testid="register-complete-checking"
          >
            <div class="flex flex-col gap-1.5">
              <h2 class="text-[28px] leading-[1.12] font-bold">
                Checking registration link...
              </h2>
              <p class="text-text-muted text-sm leading-6">
                We are validating your verification link before showing the
                registration form.
              </p>
            </div>
          </SurfaceCard>

          <SurfaceCard
            v-else-if="isRetryingPreview"
            border
            padding-class="p-6"
            class="w-full max-w-[500px]"
            data-testid="register-complete-retry-panel"
          >
            <div class="flex flex-col gap-4">
              <div class="flex flex-col gap-1.5">
                <h2 class="text-[28px] leading-[1.12] font-bold">
                  Could not load registration
                </h2>
                <p
                  class="text-text-muted text-sm leading-6"
                  role="alert"
                >
                  {{ previewStateMessage }}
                </p>
              </div>

              <Button
                type="button"
                label="Try again"
                class="h-11"
                data-testid="register-complete-retry"
                @click="retryPreview"
              />

              <Button
                type="button"
                label="Back to register"
                class="h-11"
                severity="secondary"
                variant="outlined"
                data-testid="register-complete-retry-back-to-register"
                @click="goToRegister"
              />
            </div>
          </SurfaceCard>

          <SurfaceCard
            v-else
            border
            padding-class="p-6"
            class="w-full max-w-[500px]"
            data-testid="register-complete-invalid-panel"
          >
            <div class="flex flex-col gap-4">
              <div class="flex flex-col gap-1.5">
                <h2 class="text-[28px] leading-[1.12] font-bold">
                  Registration link is not valid
                </h2>
                <p
                  class="text-text-muted text-sm leading-6"
                  role="alert"
                >
                  {{ genericTokenFailureMessage }}
                </p>
              </div>

              <Button
                type="button"
                label="Back to register"
                class="h-11"
                data-testid="register-complete-back-to-register"
                @click="goToRegister"
              />
            </div>
          </SurfaceCard>
        </div>
      </section>
    </template>
  </StandaloneSplitPage>
</template>
