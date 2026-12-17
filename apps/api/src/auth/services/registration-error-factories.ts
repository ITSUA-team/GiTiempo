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
 * Internal signal that a registration identity is already taken. The register
 * flow rolls its transaction back and answers with success-shaped throwaway
 * credentials instead of a conflict, so the endpoint never discloses whether
 * an account exists (#650 item 1).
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
