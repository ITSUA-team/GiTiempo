import {
  BadRequestException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { REGISTRATION_ERROR_MESSAGES } from '../registration-errors';

export function createRegistrationBadRequest(
  code: 'invalid_workspace_name' | 'weak_password',
): BadRequestException {
  return new BadRequestException({
    code,
    error: 'BadRequest',
    message: REGISTRATION_ERROR_MESSAGES[code],
  });
}

/**
 * One generic failure for every unusable verification token — unknown,
 * malformed, expired, already consumed, or superseded by a newer issuance.
 * The causes are deliberately indistinguishable from the response.
 */
export function createInvalidVerificationToken(): BadRequestException {
  return new BadRequestException({
    code: 'invalid_verification_token',
    error: 'BadRequest',
    message: REGISTRATION_ERROR_MESSAGES.invalid_verification_token,
  });
}

/**
 * The verification token was valid, but an account for the pending address
 * exists by now. Only a valid-token holder can observe this, so it stays
 * enumeration-safe (D4).
 */
export function createEmailRegisteredElsewhere(): BadRequestException {
  return new BadRequestException({
    code: 'email_registered_elsewhere',
    error: 'BadRequest',
    message: REGISTRATION_ERROR_MESSAGES.email_registered_elsewhere,
  });
}

/**
 * Internal signal that a registration identity is already taken. The
 * completion flow rolls its transaction back and answers with the stable
 * `email_registered_elsewhere` identifier, visible only to a holder of a
 * valid verification token.
 */
export class RegistrationIdentityTakenError extends Error {
  constructor() {
    super('Registration identity is already taken');
    this.name = 'RegistrationIdentityTakenError';
  }
}

export function createRegistrationUnavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'registration_service_unavailable',
    error: 'ServiceUnavailable',
    message: REGISTRATION_ERROR_MESSAGES.registration_service_unavailable,
  });
}

export function createIdentityProofRequired(): UnauthorizedException {
  return new UnauthorizedException({
    code: 'identity_proof_required',
    error: 'Unauthorized',
    message: 'Authenticate with the identity already linked to this account.',
  });
}
