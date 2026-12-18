<script setup lang="ts">
import { Form, type FormSubmitEvent } from "@primevue/forms";
import { zodResolver } from "@primevue/forms/resolvers/zod";
import { RouterLink } from "vue-router";
import { LabeledCheckbox } from "@gitiempo/web-shared";
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import Message from "primevue/message";
import Password from "primevue/password";

import { routeNames } from "@/router";
import type { RegisterCompleteFieldErrors } from "@/composables/auth/useRegisterComplete";
import type { RegisterCompleteFormValues } from "@/validation/register";
import {
  registerCompleteFormInitialValues,
  registerCompleteFormSchema,
} from "@/validation/register";

defineProps<{
  email: string;
  fieldErrors: RegisterCompleteFieldErrors;
  inlineErrorAction: "register" | null;
  inlineErrorMessage: string | null;
  isSubmitting: boolean;
}>();

const emit = defineEmits<{
  requestNewLink: [];
  submit: [payload: RegisterCompleteFormValues];
}>();

const resolver = zodResolver(registerCompleteFormSchema);

function getFieldMessage(
  formMessage: string | undefined,
  apiMessage: string | null | undefined,
): string | null {
  return formMessage ?? apiMessage ?? null;
}

function handleSubmit(event: FormSubmitEvent): void {
  if (!event.valid) {
    return;
  }

  emit("submit", event.values as RegisterCompleteFormValues);
}
</script>

<template>
  <div
    class="flex flex-col gap-6"
    data-testid="register-complete-form"
  >
    <div class="flex flex-col gap-2">
      <h2 class="text-[28px] leading-[1.12] font-bold">
        Create workspace
      </h2>
      <p class="text-text-muted text-sm leading-6">
        Confirm your email via the verification link and set the account details to create the first workspace owner account.
      </p>
    </div>

    <div
      class="bg-accent-tint text-brand flex items-center gap-2.5 rounded-sm px-3 py-3 text-[13px] font-medium"
      data-testid="register-complete-email-display"
    >
      <span aria-hidden="true">@</span>
      <span>Completing registration for {{ email }}</span>
    </div>

    <Form
      v-slot="$form"
      class="flex flex-col gap-4"
      :initial-values="registerCompleteFormInitialValues"
      :resolver="resolver"
      @submit="handleSubmit"
    >
      <div class="flex flex-col gap-1">
        <label
          for="register-complete-full-name"
          class="text-text-dark text-[13px] font-medium"
        >
          Full name
        </label>
        <InputText
          id="register-complete-full-name"
          name="fullName"
          autocomplete="name"
          maxlength="255"
          placeholder="Alexey Tsukanov"
          class="h-[42px] w-full"
          :invalid="$form.fullName?.invalid || !!fieldErrors.fullName"
          :aria-describedby="getFieldMessage($form.fullName?.error?.message, fieldErrors.fullName)
            ? 'register-complete-full-name-error'
            : undefined"
          data-testid="register-complete-full-name"
          fluid
        />
        <Message
          v-if="getFieldMessage($form.fullName?.error?.message, fieldErrors.fullName)"
          id="register-complete-full-name-error"
          severity="error"
          size="small"
          variant="simple"
          class="text-xs"
          role="alert"
        >
          {{ getFieldMessage($form.fullName?.error?.message, fieldErrors.fullName) }}
        </Message>
      </div>

      <div class="flex flex-col gap-1">
        <label
          for="register-complete-workspace-name"
          class="text-text-dark text-[13px] font-medium"
        >
          Workspace name
        </label>
        <InputText
          id="register-complete-workspace-name"
          name="workspaceName"
          autocomplete="organization"
          maxlength="255"
          placeholder="Workspace Alpha"
          class="h-[42px] w-full"
          :invalid="$form.workspaceName?.invalid || !!fieldErrors.workspaceName"
          :aria-describedby="getFieldMessage($form.workspaceName?.error?.message, fieldErrors.workspaceName)
            ? 'register-complete-workspace-name-error'
            : undefined"
          data-testid="register-complete-workspace-name"
          fluid
        />
        <Message
          v-if="getFieldMessage($form.workspaceName?.error?.message, fieldErrors.workspaceName)"
          id="register-complete-workspace-name-error"
          severity="error"
          size="small"
          variant="simple"
          class="text-xs"
          role="alert"
        >
          {{ getFieldMessage($form.workspaceName?.error?.message, fieldErrors.workspaceName) }}
        </Message>
      </div>

      <div class="flex flex-col gap-1">
        <label
          for="register-complete-password"
          class="text-text-dark text-[13px] font-medium"
        >
          Password
        </label>
        <Password
          name="password"
          input-id="register-complete-password"
          autocomplete="new-password"
          placeholder="••••••••••"
          :feedback="false"
          :toggle-mask="false"
          :invalid="$form.password?.invalid || !!fieldErrors.password"
          :input-props="{
            'aria-describedby': getFieldMessage($form.password?.error?.message, fieldErrors.password)
              ? 'register-complete-password-help register-complete-password-error'
              : 'register-complete-password-help',
          }"
          fluid
          input-class="h-[42px] w-full"
          :pt="{ pcInputText: { root: { 'data-testid': 'register-complete-password' } } }"
        />
        <p
          id="register-complete-password-help"
          class="text-text-muted text-xs leading-5"
        >
          At least 8 characters.
        </p>
        <Message
          v-if="getFieldMessage($form.password?.error?.message, fieldErrors.password)"
          id="register-complete-password-error"
          severity="error"
          size="small"
          variant="simple"
          class="text-xs"
          role="alert"
        >
          {{ getFieldMessage($form.password?.error?.message, fieldErrors.password) }}
        </Message>
      </div>

      <div class="flex flex-col gap-1">
        <label
          for="register-complete-confirm-password"
          class="text-text-dark text-[13px] font-medium"
        >
          Confirm password
        </label>
        <Password
          name="confirmPassword"
          input-id="register-complete-confirm-password"
          autocomplete="new-password"
          placeholder="••••••••••"
          :feedback="false"
          :toggle-mask="false"
          :invalid="$form.confirmPassword?.invalid || !!fieldErrors.confirmPassword"
          :input-props="{
            'aria-describedby': getFieldMessage($form.confirmPassword?.error?.message, fieldErrors.confirmPassword)
              ? 'register-complete-confirm-password-error'
              : undefined,
          }"
          fluid
          input-class="h-[42px] w-full"
          :pt="{ pcInputText: { root: { 'data-testid': 'register-complete-confirm-password' } } }"
        />
        <Message
          v-if="getFieldMessage($form.confirmPassword?.error?.message, fieldErrors.confirmPassword)"
          id="register-complete-confirm-password-error"
          severity="error"
          size="small"
          variant="simple"
          class="text-xs"
          role="alert"
        >
          {{ getFieldMessage($form.confirmPassword?.error?.message, fieldErrors.confirmPassword) }}
        </Message>
      </div>

      <div class="flex flex-col gap-1.5">
        <LabeledCheckbox
          input-id="register-complete-owner-acknowledgement"
          input-test-id="register-complete-owner-acknowledgement"
          label="I agree to receive workspace email and accept the workspace owner responsibility."
          label-class="text-text-muted text-[13px] leading-5"
          name="ownerAcknowledgement"
          root-class="border-divider bg-surface-primary flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5"
          :invalid="$form.ownerAcknowledgement?.invalid || !!fieldErrors.ownerAcknowledgement"
        />
        <Message
          v-if="getFieldMessage($form.ownerAcknowledgement?.error?.message, fieldErrors.ownerAcknowledgement)"
          id="register-complete-owner-acknowledgement-error"
          severity="error"
          size="small"
          variant="simple"
          class="text-xs"
          role="alert"
        >
          {{ getFieldMessage($form.ownerAcknowledgement?.error?.message, fieldErrors.ownerAcknowledgement) }}
        </Message>
      </div>

      <p
        v-if="inlineErrorMessage"
        class="border-destructive/20 bg-destructive/5 text-destructive rounded-sm border px-3 py-2 text-sm"
        data-testid="register-complete-inline-error"
        role="alert"
      >
        {{ inlineErrorMessage }}
      </p>

      <Button
        v-if="inlineErrorAction === 'register'"
        type="button"
        label="Request a new link"
        class="h-11"
        severity="secondary"
        variant="outlined"
        data-testid="register-complete-request-new-link"
        @click="emit('requestNewLink')"
      />

      <div class="flex flex-col gap-3 pt-1">
        <Button
          type="submit"
          label="Create workspace"
          class="h-11"
          :loading="isSubmitting"
          :disabled="isSubmitting"
          data-testid="register-complete-submit"
        />

        <div class="flex items-center justify-center gap-1 text-[13px]">
          <span class="text-text-muted">
            Already have an account?
          </span>
          <RouterLink
            :to="{ name: routeNames.login }"
            class="text-brand font-semibold hover:underline"
            data-testid="register-complete-sign-in-link"
          >
            Sign in
          </RouterLink>
        </div>
      </div>
    </Form>
  </div>
</template>
