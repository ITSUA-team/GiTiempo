import { createZodDto } from './../../common/zod-dto.js';
import { organizationsListResponseSchema } from '@gitiempo/shared';

export class OrganizationsListResponseDto extends createZodDto(
  organizationsListResponseSchema,
) {}
