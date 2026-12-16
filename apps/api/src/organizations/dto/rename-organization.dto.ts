import { createZodDto } from './../../common/zod-dto.js';
import { renameOrganizationRequestSchema } from '@gitiempo/shared';

export class RenameOrganizationDto extends createZodDto(
  renameOrganizationRequestSchema,
) {}
