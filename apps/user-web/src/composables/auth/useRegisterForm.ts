import { ref } from "vue";
import { useToast } from "primevue/usetoast";
import { createAppToast, getErrorMessage } from "@gitiempo/web-shared";

import { getAuthRuntime } from "@/services/auth-runtime";
import { type RegisterFormValues } from "@/validation/register";
import { getRegistrationErrorCode } from "./registration-error-code";

const RESEND_COOLDOWN_MILLIS = 10_000;

function mapRegistrationErrorMessage(error: unknown): string {
  switch (getRegistrationErrorCode(error)) {
    case "rate_limited":
      return "Too many registration attempts. Wait a moment, then try again.";
    case "registration_service_unavailable":
      return "Registration is temporarily unavailable. Try again in a moment.";
    default:
      return getErrorMessage(error, "Could not send the verification email.");
  }
}

export function useRegisterForm() {
  const toast = useToast();
  const appToast = createAppToast(toast);

  const confirmedEmail = ref<string | null>(null);
  const inlineErrorMessage = ref<string | null>(null);
  const isResendCooldownActive = ref(false);
  const isResending = ref(false);
  const isSubmitting = ref(false);
  let resendCooldownTimer: ReturnType<typeof setTimeout> | null = null;

  function clearSubmissionError(): void {
    inlineErrorMessage.value = null;
  }

  function clearResendCooldown(): void {
    if (resendCooldownTimer !== null) {
      clearTimeout(resendCooldownTimer);
      resendCooldownTimer = null;
    }
    isResendCooldownActive.value = false;
  }

  function startResendCooldown(): void {
    clearResendCooldown();
    isResendCooldownActive.value = true;
    resendCooldownTimer = setTimeout(() => {
      resendCooldownTimer = null;
      isResendCooldownActive.value = false;
    }, RESEND_COOLDOWN_MILLIS);
  }

  function reportSubmissionError(message: string, error: unknown): void {
    inlineErrorMessage.value = message;
    appToast.showErrorToast({
      detail: message,
      error,
      logContext: {
        action: "register-verification-request",
        feature: "workspace-registration",
      },
      summary: "Could not send verification email",
    });
  }

  async function submitRegistrationEmail(email: string): Promise<unknown | null> {
    try {
      await getAuthRuntime().requestRegistrationEmail({ email });
      confirmedEmail.value = email;
      return null;
    } catch (error) {
      reportSubmissionError(mapRegistrationErrorMessage(error), error);
      return error;
    }
  }

  async function handleRegister(values: RegisterFormValues): Promise<void> {
    if (isSubmitting.value || isResending.value) {
      return;
    }

    clearSubmissionError();
    isSubmitting.value = true;

    try {
      await submitRegistrationEmail(values.email);
      clearResendCooldown();
    } finally {
      isSubmitting.value = false;
    }
  }

  async function handleResend(): Promise<void> {
    if (
      !confirmedEmail.value
      || isSubmitting.value
      || isResendCooldownActive.value
      || isResending.value
    ) {
      return;
    }

    clearSubmissionError();
    isResending.value = true;

    try {
      const failure = await submitRegistrationEmail(confirmedEmail.value);

      if (failure === null) {
        clearResendCooldown();
      } else if (getRegistrationErrorCode(failure) === "rate_limited") {
        startResendCooldown();
      }
    } finally {
      isResending.value = false;
    }
  }

  function resetToForm(): void {
    clearSubmissionError();
    clearResendCooldown();
    confirmedEmail.value = null;
  }

  return {
    confirmedEmail,
    handleRegister,
    handleResend,
    inlineErrorMessage,
    isResendCooldownActive,
    isResending,
    isSubmitting,
    resetToForm,
  };
}
