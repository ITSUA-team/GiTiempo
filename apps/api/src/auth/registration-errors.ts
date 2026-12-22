type RegistrationErrorCode =
  | 'email_registered_elsewhere'
  | 'invalid_verification_token'
  | 'invalid_workspace_name'
  | 'rate_limited'
  | 'registration_service_unavailable'
  | 'weak_password';

export const REGISTRATION_ERROR_MESSAGES: Record<
  RegistrationErrorCode,
  string
> = {
  email_registered_elsewhere:
    'This email address is already registered. Try signing in instead.',
  invalid_verification_token:
    'This verification link is no longer valid. Request a new registration email.',
  invalid_workspace_name: 'Enter a valid workspace name.',
  rate_limited: 'Too many registration attempts. Please try again later.',
  registration_service_unavailable:
    'Registration is temporarily unavailable. Please try again later.',
  weak_password: 'Choose a stronger password and try again.',
};

type RegistrationValidationCode = Extract<
  RegistrationErrorCode,
  'invalid_workspace_name' | 'invalid_verification_token' | 'weak_password'
>;

interface ValidationIssueLike {
  path: (string | number)[];
}

export function getRegistrationValidationCode(
  issues: ValidationIssueLike[],
): RegistrationValidationCode | null {
  const issuePaths = issues.map((issue) => issue.path[0]);

  if (issuePaths.length > 0 && issuePaths.every((path) => path === 'token')) {
    return 'invalid_verification_token';
  }

  if (
    issuePaths.length > 0 &&
    issuePaths.every((path) => path === 'password')
  ) {
    return 'weak_password';
  }

  if (
    issuePaths.length > 0 &&
    issuePaths.every((path) => path === 'workspaceName')
  ) {
    return 'invalid_workspace_name';
  }

  return null;
}
