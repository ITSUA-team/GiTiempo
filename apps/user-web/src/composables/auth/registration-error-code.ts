import { type RegistrationErrorCode } from "@gitiempo/shared";

export function getRegistrationErrorCode(
  error: unknown,
): RegistrationErrorCode | null {
  return error instanceof Error && "code" in error && typeof error.code === "string"
    ? (error.code as RegistrationErrorCode)
    : null;
}
