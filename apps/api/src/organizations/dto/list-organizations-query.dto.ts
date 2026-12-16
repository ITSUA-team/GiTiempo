import { createZodDto } from './../../common/zod-dto.js';
import { organizationsListQuerySchema } from '@gitiempo/shared';

export class ListOrganizationsQueryDto extends createZodDto(
  organizationsListQuerySchema,
) {}
