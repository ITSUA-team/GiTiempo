import {
  batchProjectTasksRequestSchema,
  batchProjectTasksResponseSchema,
} from '@gitiempo/shared';
import { createZodDto } from '../../common/zod-dto';

export class BatchProjectTasksRequestDto extends createZodDto(
  batchProjectTasksRequestSchema,
) {}

export class BatchProjectTasksResponseDto extends createZodDto(
  batchProjectTasksResponseSchema,
) {}
