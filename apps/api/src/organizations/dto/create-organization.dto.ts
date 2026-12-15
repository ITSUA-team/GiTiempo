import { createZodDto } from './../../common/zod-dto.js';
import { createOrganizationRequestSchema } from '@gitiempo/shared';

export class CreateOrganizationDto extends createZodDto(
  createOrganizationRequestSchema,
) {}
