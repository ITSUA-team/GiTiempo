import { createZodDto } from './../../common/zod-dto.js';
import { deleteOrganizationResponseSchema } from '@gitiempo/shared';

export class DeleteOrganizationResponseDto extends createZodDto(
  deleteOrganizationResponseSchema,
) {}
