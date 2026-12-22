<script setup lang="ts">
import { Form, type FormSubmitEvent } from "@primevue/forms";
import { zodResolver } from "@primevue/forms/resolvers/zod";
import { RouterLink } from "vue-router";
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import Message from "primevue/message";

import { routeNames } from "@/router";
import type { RegisterFormValues } from "@/validation/register";
import {
  registerFormInitialValues,
  registerFormSchema,
} from "@/validation/register";

defineProps<{
  inlineErrorMessage: string | null;
  isSubmitting: boolean;
}>();

const emit = defineEmits<{
  submit: [payload: RegisterFormValues];
}>();

const resolver = zodResolver(registerFormSchema);

function handleSubmit(event: FormSubmitEvent): void {
  if (!event.valid) {
    return;
  }

  emit("submit", event.values as RegisterFormValues);
}
</script>

<template>
  <div
    class="flex flex-col gap-6"
    data-testid="register-panel"
  >
    <div class="flex flex-col gap-2">
      <h2 class="text-[28px] leading-[1.12] font-bold">
        Create workspace
      </h2>
      <p class="text-text-muted text-sm leading-6">
        Enter your work email. We will send a verification link to finish creating the first workspace owner account.
      </p>
    </div>

    <Form
      v-slot="$form"
      class="flex flex-col gap-4"
      :initial-values="registerFormInitialValues"
      :resolver="resolver"
      @submit="handleSubmit"
    >
      <div class="flex flex-col gap-1">
        <label
          for="register-email"
          class="text-text-dark text-[13px] font-medium"
        >
          Work email
        </label>
        <InputText
          id="register-email"
          name="email"
          type="email"
          autocomplete="email"
          placeholder="you@workspace.com"
          class="h-[42px] w-full"
          :invalid="$form.email?.invalid"
          :aria-describedby="$form.email?.error?.message ? 'register-email-error' : undefined"
          data-testid="register-email"
          fluid
        />
        <Message
          v-if="$form.email?.error?.message"
          id="register-email-error"
          severity="error"
          size="small"
          variant="simple"
          class="text-xs"
          role="alert"
        >
          {{ $form.email?.error?.message }}
        </Message>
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
          type="submit"
          label="Create workspace"
          class="h-11"
          :loading="isSubmitting"
          :disabled="isSubmitting"
          data-testid="register-submit"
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
    </Form>
  </div>
</template>
