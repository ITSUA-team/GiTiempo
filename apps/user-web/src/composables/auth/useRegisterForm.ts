import { ref } from "vue";
import { useToast } from "primevue/usetoast";
import { type RegistrationErrorCode } from "@gitiempo/shared";
import { createAppToast, getErrorMessage } from "@gitiempo/web-shared";

import { getAuthRuntime } from "@/services/auth-runtime";
import { type RegisterFormValues } from "@/validation/register";

function getRegistrationErrorCode(error: unknown): RegistrationErrorCode | null {
  return error instanceof Error && "code" in error && typeof error.code === "string"
    ? (error.code as RegistrationErrorCode)
    : null;
}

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
  const isResending = ref(false);
  const isSubmitting = ref(false);

  function clearSubmissionError(): void {
    inlineErrorMessage.value = null;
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

  async function submitRegistrationEmail(email: string): Promise<void> {
    try {
      await getAuthRuntime().requestRegistrationEmail({ email });
      confirmedEmail.value = email;
    } catch (error) {
      reportSubmissionError(mapRegistrationErrorMessage(error), error);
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
    } finally {
      isSubmitting.value = false;
    }
  }

  async function handleResend(): Promise<void> {
    if (!confirmedEmail.value || isSubmitting.value || isResending.value) {
      return;
    }

    clearSubmissionError();
    isResending.value = true;

    try {
      await submitRegistrationEmail(confirmedEmail.value);
    } finally {
      isResending.value = false;
    }
  }

  return {
    confirmedEmail,
    handleRegister,
    handleResend,
    inlineErrorMessage,
    isResending,
    isSubmitting,
  };
}
