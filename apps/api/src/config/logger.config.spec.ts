import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import {
  SENSITIVE_LOG_REDACT_PATHS,
  compactReqSerializer,
  sanitizeLoggedUrl,
} from './logger.config';

describe('SENSITIVE_LOG_REDACT_PATHS', () => {
  it('redacts session credentials and registration passwords', () => {
    expect(SENSITIVE_LOG_REDACT_PATHS).toContain('req.headers.authorization');
    expect(SENSITIVE_LOG_REDACT_PATHS).toContain('req.body.firebaseIdToken');
    expect(SENSITIVE_LOG_REDACT_PATHS).toContain('req.body.googleIdToken');
    expect(SENSITIVE_LOG_REDACT_PATHS).toContain('req.body.refreshToken');
    expect(SENSITIVE_LOG_REDACT_PATHS).toContain('req.body.password');
    expect(SENSITIVE_LOG_REDACT_PATHS).toContain('res.body.accessToken');
    expect(SENSITIVE_LOG_REDACT_PATHS).toContain('res.body.refreshToken');
  });
});

describe('sanitizeLoggedUrl', () => {
  it('keeps parameter names but redacts code, state and token values', () => {
    expect(
      sanitizeLoggedUrl('/auth/github/callback?code=abc123&state=xyz789'),
    ).toBe('/auth/github/callback?code=[REDACTED]&state=[REDACTED]');
    expect(sanitizeLoggedUrl('/invites/abcdef/accept?token=tok_1')).toBe(
      '/invites/abcdef/accept?token=[REDACTED]',
    );
  });

  it('leaves non-sensitive query parameters untouched', () => {
    expect(sanitizeLoggedUrl('/projects?page=2&sort=name')).toBe(
      '/projects?page=2&sort=name',
    );
  });

  it('redacts the verification token carried as a path segment', () => {
    expect(sanitizeLoggedUrl('/auth/registration/verification/abc123')).toBe(
      '/auth/registration/verification/[REDACTED]',
    );
    expect(
      sanitizeLoggedUrl('/auth/registration/verification/abc123?page=2'),
    ).toBe('/auth/registration/verification/[REDACTED]?page=2');
  });

  it('keeps the verification endpoint itself intact without a token segment', () => {
    expect(sanitizeLoggedUrl('/auth/registration/verification')).toBe(
      '/auth/registration/verification',
    );
  });

  it('drops every segment after the verification prefix so probed URLs cannot leak tokens', () => {
    expect(
      sanitizeLoggedUrl('/auth/registration/verification/other/endpoint'),
    ).toBe('/auth/registration/verification/[REDACTED]');
  });

  it('passes through URLs without a query string and undefined URLs', () => {
    expect(sanitizeLoggedUrl('/commons/health')).toBe('/commons/health');
    expect(sanitizeLoggedUrl(undefined)).toBeUndefined();
  });
});

describe('compactReqSerializer', () => {
  it('logs OAuth callback URLs with redacted query values', () => {
    const serialized = compactReqSerializer({
      method: 'GET',
      url: '/auth/github/callback?code=abc123&state=xyz789',
      id: 'req-1',
    } as IncomingMessage & { id?: string });

    expect(serialized.method).toBe('GET');
    expect(serialized.url).toBe(
      '/auth/github/callback?code=[REDACTED]&state=[REDACTED]',
    );
    expect(serialized.id).toBe('req-1');
  });

  it('logs verification preview URLs with a redacted token path segment', () => {
    const serialized = compactReqSerializer({
      method: 'GET',
      url: '/auth/registration/verification/abc123',
      id: 'req-2',
    } as IncomingMessage & { id?: string });

    expect(serialized.url).toBe('/auth/registration/verification/[REDACTED]');
  });
});
