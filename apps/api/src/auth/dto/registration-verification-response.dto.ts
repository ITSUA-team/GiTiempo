import { createZodDto } from './../../common/zod-dto.js';
import { registrationVerificationResponseSchema } from '@gitiempo/shared';

/** Response for `GET /auth/registration/verification/:token` preview. */
export class RegistrationVerificationResponseDto extends createZodDto(
  registrationVerificationResponseSchema,
) {}
