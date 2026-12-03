import { z } from 'zod';
import { organizationIdQuerySchema } from '@gitiempo/shared';
import { createZodDto } from '../../common/zod-dto';

export class OrganizationIdQueryDto extends createZodDto(
  z.object({ organizationId: organizationIdQuerySchema }),
) {}
