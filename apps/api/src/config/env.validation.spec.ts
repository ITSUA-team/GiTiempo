import { describe, expect, it } from 'vitest';
import { validate } from './env.validation';

function makeBaseEnv(
  overrides?: Record<string, unknown>,
): Record<string, unknown> {
  return {
    DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/gitiempo',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    OAUTH_STATE_SECRET: 'c'.repeat(32),
    FIREBASE_PROJECT_ID: 'project-id',
    FIREBASE_CLIENT_EMAIL: 'firebase@example.com',
    FIREBASE_PRIVATE_KEY:
      '-----BEGIN PRIVATE KEY-----\\nkey\\n-----END PRIVATE KEY-----',
    USER_SPA_URL: 'https://user.example.com',
    ADMIN_SPA_URL: 'https://admin.example.com',
    APP_URL: 'https://api.example.com',
    GITHUB_APP_ID: '1',
    GITHUB_APP_CLIENT_ID: 'client-id',
    GITHUB_APP_CLIENT_SECRET: 'client-secret',
    ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
    SMTP_HOST: 'smtp.example.com',
    INVITES_EMAIL_CONSOLE_FALLBACK: 'false',
    ...overrides,
  };
}

describe('validate', () => {
  it('defaults SWAGGER_ENABLED to disabled', () => {
    expect(validate(makeBaseEnv()).SWAGGER_ENABLED).toBe(false);
  });

  it('keeps SWAGGER_ENABLED opt-in when set explicitly', () => {
    expect(
      validate(makeBaseEnv({ SWAGGER_ENABLED: 'true' })).SWAGGER_ENABLED,
    ).toBe(true);
  });

  it('requires OAUTH_STATE_SECRET in every environment', () => {
    expect(() =>
      validate(makeBaseEnv({ OAUTH_STATE_SECRET: undefined })),
    ).toThrow(/OAUTH_STATE_SECRET/);
  });

  it('rejects an OAUTH_STATE_SECRET shorter than 32 characters', () => {
    expect(() =>
      validate(makeBaseEnv({ OAUTH_STATE_SECRET: 'c'.repeat(31) })),
    ).toThrow(/OAUTH_STATE_SECRET/);
  });

  it('rejects an OAUTH_STATE_SECRET equal to a JWT secret', () => {
    const shared = 'd'.repeat(32);
    expect(() =>
      validate({
        ...makeBaseEnv(),
        JWT_ACCESS_SECRET: shared,
        OAUTH_STATE_SECRET: shared,
      }),
    ).toThrow(/OAUTH_STATE_SECRET/);
    expect(() =>
      validate({
        ...makeBaseEnv(),
        JWT_REFRESH_SECRET: shared,
        OAUTH_STATE_SECRET: shared,
      }),
    ).toThrow(/OAUTH_STATE_SECRET/);
  });

  it('rejects a JWT_REFRESH_SECRET equal to JWT_ACCESS_SECRET', () => {
    const shared = 'e'.repeat(32);
    expect(() =>
      validate({
        ...makeBaseEnv(),
        JWT_ACCESS_SECRET: shared,
        JWT_REFRESH_SECRET: shared,
      }),
    ).toThrow(/JWT_REFRESH_SECRET/);
  });

  it('rejects production secrets left at their template placeholders', () => {
    const placeholderValues: Record<string, string> = {
      DATABASE_URL: 'postgresql://gitiempo:change-me@postgres:5432/gitiempo',
      JWT_ACCESS_SECRET: 'replace-with-at-least-32-characters',
      JWT_REFRESH_SECRET: 'replace-with-at-least-32-characters',
      OAUTH_STATE_SECRET: 'replace-with-at-least-32-characters',
      GITHUB_APP_CLIENT_SECRET: 'change-me',
      GITHUB_APP_PRIVATE_KEY:
        '-----BEGIN PRIVATE KEY-----\\nreplace-with-github-app-private-key',
      GITHUB_APP_WEBHOOK_SECRET: 'replace-with-github-app-webhook-secret',
      GITHUB_SIGNIN_CLIENT_SECRET: 'change-me',
      FIREBASE_CLIENT_EMAIL: 'replace-with-firebase-client-email@example.com',
      FIREBASE_PRIVATE_KEY:
        '-----BEGIN PRIVATE KEY-----\\nreplace-with-firebase-private-key',
      SMTP_PASSWORD: 'replace-with-smtp-password',
      ENCRYPTION_KEY: 'change-me',
    };
    for (const [key, value] of Object.entries(placeholderValues)) {
      expect(
        () => validate(makeBaseEnv({ NODE_ENV: 'production', [key]: value })),
        `${key} should be rejected in production`,
      ).toThrow(new RegExp(key));
    }
  });

  it('accepts placeholder-shaped secrets outside production', () => {
    const validated = validate(
      makeBaseEnv({
        NODE_ENV: 'development',
        JWT_ACCESS_SECRET: 'replace-with-at-least-32-characters',
        DATABASE_URL: 'postgresql://gitiempo:change-me@postgres:5432/gitiempo',
      }),
    );
    expect(validated.JWT_ACCESS_SECRET).toBe(
      'replace-with-at-least-32-characters',
    );
  });

  it('rejects the Firebase deploy template placeholders in production', () => {
    expect(() =>
      validate(
        makeBaseEnv({
          NODE_ENV: 'production',
          FIREBASE_CLIENT_EMAIL:
            'firebase-admin@example.iam.gserviceaccount.com',
        }),
      ),
    ).toThrow(/FIREBASE_CLIENT_EMAIL/);
    expect(() =>
      validate(
        makeBaseEnv({
          NODE_ENV: 'production',
          FIREBASE_PRIVATE_KEY:
            '-----BEGIN PRIVATE KEY-----\\n...\\n-----END PRIVATE KEY-----',
        }),
      ),
    ).toThrow(/FIREBASE_PRIVATE_KEY/);
  });

  it('accepts Firebase template-shaped values outside production', () => {
    const validated = validate(
      makeBaseEnv({
        NODE_ENV: 'development',
        FIREBASE_CLIENT_EMAIL: 'firebase-admin@example.iam.gserviceaccount.com',
        FIREBASE_PRIVATE_KEY:
          '-----BEGIN PRIVATE KEY-----\\n...\\n-----END PRIVATE KEY-----',
      }),
    );
    expect(validated.FIREBASE_CLIENT_EMAIL).toBe(
      'firebase-admin@example.iam.gserviceaccount.com',
    );
  });

  it('rejects FIREBASE_AUTH_EMULATOR_HOST in production', () => {
    expect(() =>
      validate(
        makeBaseEnv({
          NODE_ENV: 'production',
          FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099',
        }),
      ),
    ).toThrow(/FIREBASE_AUTH_EMULATOR_HOST/);
  });

  it('allows FIREBASE_AUTH_EMULATOR_HOST outside production', () => {
    expect(
      validate(
        makeBaseEnv({
          NODE_ENV: 'development',
          FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099',
        }),
      ).FIREBASE_AUTH_EMULATOR_HOST,
    ).toBe('localhost:9099');
  });

  it('accepts a safe production combination including the OAuth state secret', () => {
    const validated = validate(
      makeBaseEnv({
        NODE_ENV: 'production',
        GITHUB_APP_SLUG: 'gitiempo-app',
        GITHUB_APP_PRIVATE_KEY:
          '-----BEGIN PRIVATE KEY-----\\nkey\\n-----END PRIVATE KEY-----',
        GITHUB_APP_WEBHOOK_SECRET: 'webhook-secret',
        GITHUB_SIGNIN_CLIENT_ID: 'signin-client-id',
        GITHUB_SIGNIN_CLIENT_SECRET: 'signin-client-secret',
      }),
    );
    expect(validated.NODE_ENV).toBe('production');
    expect(validated.SWAGGER_ENABLED).toBe(false);
    expect(validated.OAUTH_STATE_SECRET).toBe('c'.repeat(32));
  });

  it('requires SMTP_HOST in production even if console fallback is enabled', () => {
    expect(() =>
      validate(
        makeBaseEnv({
          NODE_ENV: 'production',
          SMTP_HOST: '',
          INVITES_EMAIL_CONSOLE_FALLBACK: 'true',
        }),
      ),
    ).toThrow(/SMTP_HOST/);
  });

  it('requires ADMIN_SPA_URL in production so admin sign-in cannot fall back to localhost', () => {
    expect(() =>
      validate(makeBaseEnv({ NODE_ENV: 'production', ADMIN_SPA_URL: '' })),
    ).toThrow(/ADMIN_SPA_URL/);
  });

  it('rejects a production USER_SPA_URL that resolves to the APP_URL origin', () => {
    for (const userSpaUrl of [
      'https://api.example.com',
      'https://api.example.com/',
    ]) {
      expect(
        () =>
          validate(
            makeBaseEnv({
              NODE_ENV: 'production',
              USER_SPA_URL: userSpaUrl,
            }),
          ),
        `${userSpaUrl} should be rejected in production`,
      ).toThrow(/USER_SPA_URL/);
    }
  });

  it('rejects invite console secret logging outside development', () => {
    expect(() =>
      validate(
        makeBaseEnv({
          NODE_ENV: 'test',
          INVITES_EMAIL_CONSOLE_FALLBACK_SHOW_SECRETS: 'true',
        }),
      ),
    ).toThrow(/INVITES_EMAIL_CONSOLE_FALLBACK_SHOW_SECRETS/);

    expect(() =>
      validate(
        makeBaseEnv({
          NODE_ENV: 'production',
          INVITES_EMAIL_CONSOLE_FALLBACK_SHOW_SECRETS: 'true',
        }),
      ),
    ).toThrow(/INVITES_EMAIL_CONSOLE_FALLBACK_SHOW_SECRETS/);
  });

  it('allows invite console secret logging in development only', () => {
    expect(
      validate(
        makeBaseEnv({
          NODE_ENV: 'development',
          INVITES_EMAIL_CONSOLE_FALLBACK: 'true',
          INVITES_EMAIL_CONSOLE_FALLBACK_SHOW_SECRETS: 'true',
          SMTP_HOST: '',
        }),
      ).INVITES_EMAIL_CONSOLE_FALLBACK_SHOW_SECRETS,
    ).toBe(true);
  });

  it('parses Chrome extension origins in the CORS allowlist', () => {
    expect(
      validate(
        makeBaseEnv({
          ALLOWED_ORIGINS:
            'https://app.example.com,chrome-extension://jecefpocaddielfbclbfgnepokjlabed',
        }),
      ).ALLOWED_ORIGINS,
    ).toEqual([
      'https://app.example.com',
      'chrome-extension://jecefpocaddielfbclbfgnepokjlabed',
    ]);
  });

  it('splits a comma-separated operator allowlist into an array of user IDs', () => {
    expect(
      validate(makeBaseEnv({ PLATFORM_OPERATOR_USER_IDS: 'a,b,c' }))
        .PLATFORM_OPERATOR_USER_IDS,
    ).toEqual(['a', 'b', 'c']);
  });

  it('trims whitespace around operator allowlist entries', () => {
    expect(
      validate(makeBaseEnv({ PLATFORM_OPERATOR_USER_IDS: ' a , b ' }))
        .PLATFORM_OPERATOR_USER_IDS,
    ).toEqual(['a', 'b']);
  });

  it('defaults an empty operator allowlist to an empty array', () => {
    expect(
      validate(makeBaseEnv({ PLATFORM_OPERATOR_USER_IDS: '' }))
        .PLATFORM_OPERATOR_USER_IDS,
    ).toEqual([]);
  });

  it('defaults a missing operator allowlist to an empty array', () => {
    expect(validate(makeBaseEnv()).PLATFORM_OPERATOR_USER_IDS).toEqual([]);
  });

  it('accepts duration strings for the aged reservation threshold', () => {
    const thresholds = ['24h', '3600s', '7d'] as const;
    for (const threshold of thresholds) {
      expect(
        validate(makeBaseEnv({ AUTH_AGED_RESERVATION_THRESHOLD: threshold }))
          .AUTH_AGED_RESERVATION_THRESHOLD,
      ).toBe(threshold);
    }
  });

  it('defaults the aged reservation threshold to 24h when missing', () => {
    expect(validate(makeBaseEnv()).AUTH_AGED_RESERVATION_THRESHOLD).toBe('24h');
  });

  it('rejects an empty aged reservation threshold', () => {
    expect(() =>
      validate(makeBaseEnv({ AUTH_AGED_RESERVATION_THRESHOLD: '' })),
    ).toThrow(/AUTH_AGED_RESERVATION_THRESHOLD/);
  });

  it('defaults the registration verification settings', () => {
    const validated = validate(makeBaseEnv());
    expect(validated.REGISTRATION_VERIFICATION_TOKEN_TTL).toBe('24h');
    expect(validated.REGISTRATION_VERIFICATION_RESEND_COOLDOWN_SECONDS).toBe(
      60,
    );
    expect(validated.REGISTRATION_VERIFICATION_RETENTION_DAYS).toBe(30);
    expect(validated.REGISTRATION_EMAIL_CONSOLE_FALLBACK).toBe(false);
  });

  it('accepts explicit registration verification settings', () => {
    const validated = validate(
      makeBaseEnv({
        REGISTRATION_VERIFICATION_TOKEN_TTL: '12h',
        REGISTRATION_VERIFICATION_RESEND_COOLDOWN_SECONDS: '120',
        REGISTRATION_VERIFICATION_RETENTION_DAYS: '45',
        REGISTRATION_EMAIL_CONSOLE_FALLBACK: 'true',
      }),
    );
    expect(validated.REGISTRATION_VERIFICATION_TOKEN_TTL).toBe('12h');
    expect(validated.REGISTRATION_VERIFICATION_RESEND_COOLDOWN_SECONDS).toBe(
      120,
    );
    expect(validated.REGISTRATION_VERIFICATION_RETENTION_DAYS).toBe(45);
    expect(validated.REGISTRATION_EMAIL_CONSOLE_FALLBACK).toBe(true);
  });

  it('rejects an empty registration verification token TTL', () => {
    expect(() =>
      validate(makeBaseEnv({ REGISTRATION_VERIFICATION_TOKEN_TTL: '' })),
    ).toThrow(/REGISTRATION_VERIFICATION_TOKEN_TTL/);
  });

  it('rejects a misformatted registration verification token TTL', () => {
    expect(() =>
      validate(makeBaseEnv({ REGISTRATION_VERIFICATION_TOKEN_TTL: '24hours' })),
    ).toThrow(/REGISTRATION_VERIFICATION_TOKEN_TTL/);
  });

  it('rejects a registration verification token TTL beyond the 7-day cap', () => {
    expect(() =>
      validate(makeBaseEnv({ REGISTRATION_VERIFICATION_TOKEN_TTL: '8d' })),
    ).toThrow(/REGISTRATION_VERIFICATION_TOKEN_TTL/);
  });

  it('accepts a registration verification token TTL at the 7-day cap', () => {
    expect(
      validate(makeBaseEnv({ REGISTRATION_VERIFICATION_TOKEN_TTL: '7d' }))
        .REGISTRATION_VERIFICATION_TOKEN_TTL,
    ).toBe('7d');
  });

  it('rejects a zero registration verification token TTL', () => {
    const zeroTtls = ['0s', '0', '0m'] as const;
    for (const ttl of zeroTtls) {
      expect(() =>
        validate(makeBaseEnv({ REGISTRATION_VERIFICATION_TOKEN_TTL: ttl })),
      ).toThrow(/REGISTRATION_VERIFICATION_TOKEN_TTL/);
    }
  });

  it('accepts a one-second registration verification token TTL', () => {
    expect(
      validate(makeBaseEnv({ REGISTRATION_VERIFICATION_TOKEN_TTL: '1s' }))
        .REGISTRATION_VERIFICATION_TOKEN_TTL,
    ).toBe('1s');
  });

  it('rejects a non-positive registration resend cooldown', () => {
    expect(() =>
      validate(
        makeBaseEnv({ REGISTRATION_VERIFICATION_RESEND_COOLDOWN_SECONDS: '0' }),
      ),
    ).toThrow(/REGISTRATION_VERIFICATION_RESEND_COOLDOWN_SECONDS/);
  });

  it('rejects non-numeric registration resend cooldowns and retention', () => {
    expect(() =>
      validate(
        makeBaseEnv({
          REGISTRATION_VERIFICATION_RESEND_COOLDOWN_SECONDS: 'soon',
        }),
      ),
    ).toThrow(/REGISTRATION_VERIFICATION_RESEND_COOLDOWN_SECONDS/);
    expect(() =>
      validate(
        makeBaseEnv({ REGISTRATION_VERIFICATION_RETENTION_DAYS: 'soon' }),
      ),
    ).toThrow(/REGISTRATION_VERIFICATION_RETENTION_DAYS/);
  });

  it('rejects a non-positive registration retention', () => {
    expect(() =>
      validate(makeBaseEnv({ REGISTRATION_VERIFICATION_RETENTION_DAYS: '0' })),
    ).toThrow(/REGISTRATION_VERIFICATION_RETENTION_DAYS/);
  });
});
