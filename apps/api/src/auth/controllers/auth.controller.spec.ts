import { HttpStatus } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AuthController } from './auth.controller';
import { AuthService } from '../services/auth.service';

describe('AuthController', () => {
  let controller: AuthController;
  const authService = {
    login: vi.fn(),
    register: vi.fn(),
    getRegistrationVerification: vi.fn(),
    completeRegistration: vi.fn(),
    refresh: vi.fn(),
    logout: vi.fn(),
    switchWorkspace: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    }).compile();
    controller = module.get(AuthController);
  });

  it('POST /auth/login delegates to AuthService.login', async () => {
    const pair = {
      accessToken: 'a',
      refreshToken: 'r',
      accessTokenExpiresIn: 900,
    };
    authService.login.mockResolvedValue(pair);
    await expect(
      controller.login({ firebaseIdToken: 'test:u:e@x.com' } as never),
    ).resolves.toBe(pair);
    expect(authService.login).toHaveBeenCalledWith('test:u:e@x.com', undefined);
  });

  it('POST /auth/login forwards the optional Google proof to AuthService.login', async () => {
    const pair = {
      accessToken: 'a',
      refreshToken: 'r',
      accessTokenExpiresIn: 900,
    };
    authService.login.mockResolvedValue(pair);

    await expect(
      controller.login({
        firebaseIdToken: 'test:u:e@x.com',
        googleIdToken: 'google-proof',
      } as never),
    ).resolves.toBe(pair);

    expect(authService.login).toHaveBeenCalledWith(
      'test:u:e@x.com',
      'google-proof',
    );
  });

  it('POST /auth/refresh delegates to AuthService.refresh', async () => {
    const pair = {
      accessToken: 'a',
      refreshToken: 'r2',
      accessTokenExpiresIn: 900,
    };
    authService.refresh.mockResolvedValue(pair);
    await expect(
      controller.refresh({ refreshToken: 'raw' } as never),
    ).resolves.toBe(pair);
    expect(authService.refresh).toHaveBeenCalledWith('raw');
  });

  it('POST /auth/register delegates the email-only step-1 payload and answers with no body', async () => {
    authService.register.mockResolvedValue(undefined);
    await expect(
      controller.register({ email: 'owner@example.com' } as never),
    ).resolves.toBeUndefined();
    expect(authService.register).toHaveBeenCalledWith({
      email: 'owner@example.com',
    });
  });

  it('GET /auth/registration/verification delegates the token to AuthService.getRegistrationVerification', async () => {
    const preview = {
      email: 'owner@example.com',
      expiresAt: '2026-12-18T00:00:00.000Z',
    };
    authService.getRegistrationVerification.mockResolvedValue(preview);
    await expect(
      controller.getRegistrationVerification('verification-token'),
    ).resolves.toBe(preview);
    expect(authService.getRegistrationVerification).toHaveBeenCalledWith(
      'verification-token',
    );
  });

  it('POST /auth/complete-registration delegates to AuthService.completeRegistration', async () => {
    const pair = {
      accessToken: 'a-ver',
      refreshToken: 'r-ver',
      accessTokenExpiresIn: 900,
    };
    authService.completeRegistration.mockResolvedValue(pair);
    const body = {
      token: 'verification-token',
      fullName: 'Owner Person',
      workspaceName: 'Acme Studio',
      password: 'password123',
      ownerAcknowledgement: true,
    };
    await expect(controller.completeRegistration(body as never)).resolves.toBe(
      pair,
    );
    expect(authService.completeRegistration).toHaveBeenCalledWith(body);
  });

  it('POST /auth/logout passes subject + token to AuthService.logout', async () => {
    authService.logout.mockResolvedValue(undefined);
    await expect(
      controller.logout('user-1', { refreshToken: 'raw' } as never),
    ).resolves.toBeUndefined();
    expect(authService.logout).toHaveBeenCalledWith('raw', 'user-1');
  });

  it('POST /auth/switch-workspace delegates to AuthService.switchWorkspace', async () => {
    const pair = {
      accessToken: 'a-next',
      refreshToken: 'r-next',
      accessTokenExpiresIn: 900,
    };
    const user = {
      sub: 'user-1',
      email: 'user@example.com',
      firebaseUid: 'firebase-user-1',
      workspaceId: 'workspace-1',
      role: 'member' as const,
    };

    authService.switchWorkspace.mockResolvedValue(pair);

    await expect(
      controller.switchWorkspace(user, {
        refreshToken: 'refresh-current',
        workspaceId: 'workspace-2',
      } as never),
    ).resolves.toBe(pair);
    expect(authService.switchWorkspace).toHaveBeenCalledWith(
      user,
      'workspace-2',
      'refresh-current',
    );
  });

  describe('registration endpoint metadata', () => {
    function methodMetadata<T>(key: string, method: string): T {
      return Reflect.getMetadata(key, AuthController.prototype[method]!);
    }

    function throttleLimit(method: string): number {
      return methodMetadata<number>('THROTTLER:LIMITdefault', method);
    }

    function throttleTtlMs(method: string): number {
      return methodMetadata<number>('THROTTLER:TTLdefault', method);
    }

    function throttleErrorCode(method: string): string {
      return methodMetadata<string>('throttle:error-code', method);
    }

    it('keeps the step-1 register throttle at 5 requests per minute per client', () => {
      expect(throttleLimit('register')).toBe(5);
      expect(throttleTtlMs('register')).toBe(60_000);
    });

    it('limits verification previews to 30 requests per minute per client', () => {
      expect(throttleLimit('getRegistrationVerification')).toBe(30);
      expect(throttleTtlMs('getRegistrationVerification')).toBe(60_000);
    });

    it('limits completion attempts to 10 per minute per client', () => {
      expect(throttleLimit('completeRegistration')).toBe(10);
      expect(throttleTtlMs('completeRegistration')).toBe(60_000);
    });

    it('answers step-1 with 202 accepted and completion with 200', () => {
      expect(methodMetadata<number>('__httpCode__', 'register')).toBe(
        HttpStatus.ACCEPTED,
      );
      expect(
        methodMetadata<number>('__httpCode__', 'completeRegistration'),
      ).toBe(HttpStatus.OK);
    });

    it('maps both registration endpoints to the shared rate_limited code', () => {
      expect(throttleErrorCode('register')).toBe('rate_limited');
      expect(throttleErrorCode('completeRegistration')).toBe('rate_limited');
      expect(throttleErrorCode('getRegistrationVerification')).toBe(
        'rate_limited',
      );
    });
  });
});
