import { createZodDto } from './../../common/zod-dto.js';
import { archiveOrganizationResponseSchema } from '@gitiempo/shared';

export class ArchiveOrganizationResponseDto extends createZodDto(
  archiveOrganizationResponseSchema,
) {}
