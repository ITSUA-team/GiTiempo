import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ServiceUnavailableException } from '@nestjs/common';
import type { DrizzleDB } from '../../db/db.types';
import { registrationEmailJobs } from '../schemas/registration-email-jobs.schema';
import { RegistrationEmailQueueService } from './registration-email-queue.service';

const FROZEN_NOW = new Date('2026-06-01T12:00:00Z');

describe('RegistrationEmailQueueService', () => {
  let service: RegistrationEmailQueueService;
  let insert: ReturnType<typeof vi.fn>;
  let select: ReturnType<typeof vi.fn>;
  let values: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers({ now: FROZEN_NOW });
    vi.clearAllMocks();
    values = vi.fn().mockResolvedValue([]);
    insert = vi.fn().mockReturnValue({ values });
    select = vi.fn();
    service = new RegistrationEmailQueueService({
      insert,
      select,
    } as unknown as DrizzleDB);
  });

  describe('enqueue', () => {
    it('performs the same insert for new, existing, and already-pending addresses', async () => {
      const payloads: Array<Record<string, unknown>> = [];
      values.mockImplementation(async (payload: Record<string, unknown>) => {
        payloads.push(payload);
        return [];
      });

      await service.enqueue('new-user@example.com');
      await service.enqueue('registered-user@example.com');
      await service.enqueue('already-pending-user@example.com');

      const lifecycleShapes = payloads.map((payload) => ({
        status: payload.status,
        attempts: payload.attempts,
        availableAt: payload.availableAt,
      }));
      expect(insert).toHaveBeenCalledWith(registrationEmailJobs);
      expect(lifecycleShapes).toEqual([
        {
          status: 'pending',
          attempts: 0,
          availableAt: FROZEN_NOW,
        },
        {
          status: 'pending',
          attempts: 0,
          availableAt: FROZEN_NOW,
        },
        {
          status: 'pending',
          attempts: 0,
          availableAt: FROZEN_NOW,
        },
      ]);
      expect(
        payloads.map((p) => (p as { normalizedEmail: string }).normalizedEmail),
      ).toEqual([
        'new-user@example.com',
        'registered-user@example.com',
        'already-pending-user@example.com',
      ]);
    });

    it('resolves without reading account or verification state', async () => {
      await expect(
        service.enqueue('user@example.com'),
      ).resolves.toBeUndefined();
      expect(select).not.toHaveBeenCalled();
    });

    it('maps queue failures to the shared registration unavailable error', async () => {
      values.mockRejectedValue(new Error('pool exhausted'));

      const error = await service
        .enqueue('user@example.com')
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect(
        (error as ServiceUnavailableException).getResponse(),
      ).toMatchObject({
        code: 'registration_service_unavailable',
      });
    });
  });
});
