import { createZodDto } from './../../common/zod-dto.js';
import { organizationSummarySchema } from '@gitiempo/shared';

export class OrganizationSummaryResponseDto extends createZodDto(
  organizationSummarySchema,
) {}
