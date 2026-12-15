import { createZodDto } from './../../common/zod-dto.js';
import { convertToAllowedResponseSchema } from '@gitiempo/shared';

export class ConvertToAllowedResponseDto extends createZodDto(
  convertToAllowedResponseSchema,
) {}
