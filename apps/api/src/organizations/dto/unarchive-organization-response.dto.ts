import { createZodDto } from './../../common/zod-dto.js';
import { unarchiveOrganizationResponseSchema } from '@gitiempo/shared';

export class UnarchiveOrganizationResponseDto extends createZodDto(
  unarchiveOrganizationResponseSchema,
) {}
