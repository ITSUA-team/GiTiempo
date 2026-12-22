import { createZodDto } from './../../common/zod-dto.js';
import { completeRegistrationRequestSchema } from '@gitiempo/shared';

/**
 * Body for `POST /auth/complete-registration`: the emailed verification token
 * plus the workspace-owner payload collected only after the mailbox is proven.
 */
export class CompleteRegistrationDto extends createZodDto(
  completeRegistrationRequestSchema,
) {}
