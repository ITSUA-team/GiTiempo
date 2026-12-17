import { reactive, ref } from "vue";
import { useRouter } from "vue-router";
import { useToast } from "primevue/usetoast";
import { type RegistrationErrorCode } from "@gitiempo/shared";
import { createAppToast, getErrorMessage } from "@gitiempo/web-shared";

import { routeNames } from "@/router";
import { getAuthRuntime } from "@/services/auth-runtime";
import { useAuthStore } from "@/stores/auth";
import { type RegisterCompleteFormValues } from "@/validation/register";

export type RegisterCompletePanelState = "checking" | "invalid" | "ready";

export type RegisterCompleteFieldErrors = Record<
  keyof RegisterCompleteFormValues,
  string | null
>;

const GENERIC_TOKEN_FAILURE_MESSAGE =
  "This registration link is invalid or expired. Request a new one from the register page.";
const WORKSPACE_REGISTRATION_LOG_CONTEXT = {
  feature: "workspace-registration",
} as const;

function createEmptyFieldErrors(): RegisterCompleteFieldErrors {
  return {
    confirmPassword: null,
    fullName: null,
    ownerAcknowledgement: null,
    password: null,
    workspaceName: null,
  };
}

function getRegistrationErrorCode(error: unknown): RegistrationErrorCode | null {
  return error instanceof Error && "code" in error && typeof error.code === "string"
    ? (error.code as RegistrationErrorCode)
    : null;
}

interface CompletionErrorFeedback {
  field: keyof RegisterCompleteFieldErrors | null;
  message: string;
}

function mapCompletionError(error: unknown): CompletionErrorFeedback {
  switch (getRegistrationErrorCode(error)) {
    case "email_registered_elsewhere":
      return {
        field: null,
        message: "An account for this email already exists. Sign in instead.",
      };
    case "invalid_verification_token":
      return {
        field: null,
        message: GENERIC_TOKEN_FAILURE_MESSAGE,
      };
    case "invalid_workspace_name":
      return {
        field: "workspaceName",
        message: "Enter a valid workspace name.",
      };
    case "rate_limited":
      return {
        field: null,
        message: "Too many completion attempts. Wait a moment, then try again.",
      };
    case "registration_service_unavailable":
      return {
        field: null,
        message: "Registration is temporarily unavailable. Try again in a moment.",
      };
    case "weak_password":
      return {
        field: "password",
        message: "Choose a stronger password and try again.",
      };
    default:
      return {
        field: null,
        message: getErrorMessage(error, "Could not complete the registration."),
      };
  }
}

export function useRegisterComplete() {
  const authStore = useAuthStore();
  const router = useRouter();
  const toast = useToast();
  const appToast = createAppToast(toast);

  const previewState = ref<RegisterCompletePanelState>("checking");
  const verifiedEmail = ref<string | null>(null);
  const fieldErrors = reactive<RegisterCompleteFieldErrors>(
    createEmptyFieldErrors(),
  );
  const inlineErrorMessage = ref<string | null>(null);
  const inlineErrorAction = ref<"register" | null>(null);
  const isSubmitting = ref(false);

  async function loadVerificationPreview(token: string): Promise<void> {
    previewState.value = "checking";

    try {
      const preview = await getAuthRuntime().getRegistrationVerification(token);

      verifiedEmail.value = preview.email;
      previewState.value = "ready";
    } catch (error) {
      verifiedEmail.value = null;
      previewState.value = "invalid";
      appToast.showErrorToast({
        detail: GENERIC_TOKEN_FAILURE_MESSAGE,
        error,
        logContext: {
          ...WORKSPACE_REGISTRATION_LOG_CONTEXT,
          action: "load-registration-verification",
        },
        summary: "Registration link is not usable",
      });
    }
  }

  async function handleComplete(
    values: RegisterCompleteFormValues,
    token: string,
  ): Promise<void> {
    if (isSubmitting.value) {
      return;
    }

    inlineErrorMessage.value = null;
    inlineErrorAction.value = null;
    Object.assign(fieldErrors, createEmptyFieldErrors());
    isSubmitting.value = true;

    try {
      const tokenPair = await getAuthRuntime().completeRegistration({
        fullName: values.fullName,
        ownerAcknowledgement: values.ownerAcknowledgement,
        password: values.password,
        token,
        workspaceName: values.workspaceName,
      });

      await authStore.establishSessionFromTokenPair(tokenPair);
      await router.replace({ name: routeNames.dashboard });
    } catch (error) {
      const feedback = mapCompletionError(error);

      inlineErrorMessage.value = feedback.message;
      inlineErrorAction.value
        = getRegistrationErrorCode(error) === "invalid_verification_token"
          ? "register"
          : null;
      if (feedback.field) {
        fieldErrors[feedback.field] = feedback.message;
      }
      appToast.showErrorToast({
        detail: feedback.message,
        error,
        logContext: {
          ...WORKSPACE_REGISTRATION_LOG_CONTEXT,
          action: "complete-registration",
        },
        summary: "Could not complete registration",
      });
    } finally {
      isSubmitting.value = false;
    }
  }

  return {
    fieldErrors,
    handleComplete,
    inlineErrorAction,
    inlineErrorMessage,
    isSubmitting,
    loadVerificationPreview,
    previewState,
    verifiedEmail,
  };
}
