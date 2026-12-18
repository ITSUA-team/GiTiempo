import { z } from 'zod';

import { parseDurationToSeconds } from '../commons/utils/duration';

const firebaseProjectIdSchema = z.string().min(1);
const firebaseClientEmailSchema = z.string().email();
const firebasePrivateKeySchema = z
  .string()
  .min(1)
  // `.env` files store PEM newlines as literal `\n`; normalize here.
  .transform((val) => val.replace(/\\n/g, '\n'));
const optionalNonEmptyString = z.preprocess(
  (val) => (val === '' ? undefined : val),
  z.string().min(1).optional(),
);
const optionalUrl = z.preprocess(
  (val) => (val === '' ? undefined : val),
  z.string().url().optional(),
);
const secretPlaceholderFragments = [
  'replace-with-',
  'change-me',
  '...',
] as const;
const productionPlaceholderGuardedEnvKeys = [
  'DATABASE_URL',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'OAUTH_STATE_SECRET',
  'GITHUB_APP_CLIENT_SECRET',
  'GITHUB_APP_PRIVATE_KEY',
  'GITHUB_APP_WEBHOOK_SECRET',
  'GITHUB_SIGNIN_CLIENT_SECRET',
  'SMTP_PASSWORD',
  'FIREBASE_CLIENT_EMAIL',
  'FIREBASE_PRIVATE_KEY',
  'ENCRYPTION_KEY',
] as const;

/** Caps the single-use registration token's interception window. */
const MAX_REGISTRATION_VERIFICATION_TOKEN_TTL_SECONDS = 7 * 86_400;

function isRegistrationVerificationTokenTtlWithinMax(value: string): boolean {
  try {
    const seconds = parseDurationToSeconds(value);
    return (
      seconds > 0 && seconds <= MAX_REGISTRATION_VERIFICATION_TOKEN_TTL_SECONDS
    );
  } catch {
    return false;
  }
}

export const envSchema = z
  .object({
    // --- Application ---
    PORT: z.coerce.number().int().positive().default(3000),
    NODE_ENV: z
      .enum(['development', 'production', 'test'])
      .default('development'),

    // --- Database ---
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

    // --- CORS ---
    ALLOWED_ORIGINS: z
      .string()
      .default('')
      .transform((val) =>
        val
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    GOOGLE_OAUTH_CLIENT_IDS: z
      .string()
      .default('')
      .transform((val) =>
        val
          .split(',')
          .map((clientId) => clientId.trim())
          .filter(Boolean),
      ),

    // --- Logging ---
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    LOG_EXTENDED: z
      .string()
      .default('false')
      .transform((val) => val === 'true'),

    // --- Swagger ---
    // Disabled by default so a template-only environment never exposes docs;
    // environments opt in explicitly via SWAGGER_ENABLED=true.
    SWAGGER_ENABLED: z
      .string()
      .default('false')
      .transform((val) => val === 'true'),
    SWAGGER_PATH: z.string().default('docs'),

    // --- Rate limiting ---
    THROTTLE_TTL_MS: z.coerce.number().int().positive().default(60_000),
    THROTTLE_LIMIT: z.coerce.number().int().positive().default(100),

    // --- JWT (access + refresh token secrets) ---
    JWT_ACCESS_SECRET: z
      .string()
      .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: z
      .string()
      .min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    // Dedicated signing secret for GitHub sign-in state tokens, required in
    // every environment so state verification never falls back to another
    // secret, which would defeat its separation from the JWT secrets.
    OAUTH_STATE_SECRET: z
      .string()
      .min(32, 'OAUTH_STATE_SECRET must be at least 32 characters'),
    JWT_ACCESS_TTL: z.string().min(1).default('15m'),
    JWT_REFRESH_TTL: z.string().min(1).default('7d'),
    JWT_ISSUER: z.string().min(1).default('gitiempo-api'),
    JWT_AUDIENCE: z.string().min(1).default('gitiempo-clients'),
    // Age threshold that surfaces unbound registration reservations as
    // observable; observation is read-only and never mutates reservations.
    AUTH_AGED_RESERVATION_THRESHOLD: z.string().min(1).default('24h'),
    // Comma-separated user IDs permitted to invoke the platform-operator
    // identity-recovery endpoints. There is no platform-operator role, so the
    // authenticated subject is checked against this allowlist.
    PLATFORM_OPERATOR_USER_IDS: z
      .string()
      .default('')
      .transform((val) =>
        val
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),

    // --- Application URLs ---
    APP_URL: optionalUrl.default('http://localhost:3000'),
    USER_SPA_URL: z.string().url().default('http://localhost:5173'),
    // No localhost default on purpose: the GitHub sign-in callback redirects the
    // browser (with a one-time handoff code) to `${ADMIN_SPA_URL}/auth/github/
    // callback`, so a stale localhost default would silently misroute admin
    // sign-in in production. It is required in production (below), and
    // `requireConfig` fails loud if consumed while unset in any environment.
    ADMIN_SPA_URL: optionalUrl,

    // --- GitHub App (repo/issue integration) ---
    GITHUB_APP_ID: optionalNonEmptyString,
    GITHUB_APP_SLUG: optionalNonEmptyString,
    GITHUB_APP_CLIENT_ID: optionalNonEmptyString,
    GITHUB_APP_CLIENT_SECRET: optionalNonEmptyString,
    // GitHub App installation credentials. These are backend-only and are
    // deliberately distinct from OAuth client credentials above.
    GITHUB_APP_PRIVATE_KEY: z
      .preprocess(
        (val) => (val === '' ? undefined : val),
        z.string().min(1).optional(),
      )
      .transform((val) => val?.replace(/\\n/g, '\n')),
    GITHUB_APP_WEBHOOK_SECRET: optionalNonEmptyString,

    // --- GitHub OAuth App (sign-in, account linking and organization discovery) ---
    GITHUB_SIGNIN_CLIENT_ID: optionalNonEmptyString,
    GITHUB_SIGNIN_CLIENT_SECRET: optionalNonEmptyString,
    // Where the GitHub sign-in callback returns the browser for the browser
    // extension, e.g. `https://<extension-id>.chromiumapp.org/`. Read only from
    // configuration and never from the request: the handoff code travels in this
    // URL, so a caller-supplied destination would be an exfiltration primitive.
    // No localhost default, for the same reason recorded for `ADMIN_SPA_URL`, and
    // the extension id differs between an unpacked build and a published one, so
    // this is per-environment. `requireConfig` fails loud if consumed while unset.
    GITHUB_SIGNIN_EXTENSION_REDIRECT_URL: optionalUrl,
    GITHUB_SIGNIN_EXTENSION_FIREFOX_REDIRECT_URL: optionalUrl,

    // --- Token encryption ---
    ENCRYPTION_KEY: optionalNonEmptyString,

    // --- Invite email delivery ---
    SMTP_HOST: optionalNonEmptyString,
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_USER: optionalNonEmptyString,
    SMTP_PASSWORD: optionalNonEmptyString,
    EMAIL_FROM: z.string().email().default('noreply@example.com'),
    INVITES_EMAIL_CONSOLE_FALLBACK: z
      .string()
      .default('false')
      .transform((val) => val === 'true'),
    INVITES_EMAIL_CONSOLE_FALLBACK_SHOW_SECRETS: z
      .string()
      .default('false')
      .transform((val) => val === 'true'),

    // --- Registration verification email delivery ---
    // Duration string (e.g. 24h, 3600s, 86400) for the single-use completion
    // token TTL. Positivity, format and the 7d interception-window cap are
    // validated here so a zero value cannot masquerade as a valid link and a
    // bad value fails at env validation, not at the worker's bootstrap parse.
    // The cooldown and retention keys stay numeric because the worker
    // maps those inferred numbers through unchanged.
    REGISTRATION_VERIFICATION_TOKEN_TTL: z
      .string()
      .min(1)
      .default('24h')
      .refine(isRegistrationVerificationTokenTtlWithinMax, {
        message:
          'must be a positive duration of at most 7 days (e.g. 24h, 3600s, 86400)',
      }),
    // Per-address resend cooldown, enforced by the worker with no HTTP signal.
    REGISTRATION_VERIFICATION_RESEND_COOLDOWN_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(60),
    // Days processed/failed job rows and consumed/expired verification
    // records survive the worker's retention purge.
    REGISTRATION_VERIFICATION_RETENTION_DAYS: z.coerce
      .number()
      .int()
      .positive()
      .default(30),
    // Same semantics as INVITES_EMAIL_CONSOLE_FALLBACK: non-production only,
    // and registration links are always token-redacted when logged.
    REGISTRATION_EMAIL_CONSOLE_FALLBACK: z
      .string()
      .default('false')
      .transform((val) => val === 'true'),

    // --- Firebase Admin ---
    // Required in non-test environments. In test mode the fake provider is used,
    // so missing values are allowed to keep CI runs hermetic.
    FIREBASE_PROJECT_ID: firebaseProjectIdSchema.optional(),
    FIREBASE_CLIENT_EMAIL: firebaseClientEmailSchema.optional(),
    FIREBASE_PRIVATE_KEY: firebasePrivateKeySchema.optional(),
    // Optional. When set, firebase-admin routes token verification to the
    // Firebase Auth Emulator instead of production Firebase.
    FIREBASE_AUTH_EMULATOR_HOST: optionalNonEmptyString,
  })
  .superRefine((env, ctx) => {
    if (
      env.NODE_ENV !== 'development' &&
      env.INVITES_EMAIL_CONSOLE_FALLBACK_SHOW_SECRETS
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['INVITES_EMAIL_CONSOLE_FALLBACK_SHOW_SECRETS'],
        message:
          'INVITES_EMAIL_CONSOLE_FALLBACK_SHOW_SECRETS is only allowed when NODE_ENV=development',
      });
    }

    if (
      env.OAUTH_STATE_SECRET === env.JWT_ACCESS_SECRET ||
      env.OAUTH_STATE_SECRET === env.JWT_REFRESH_SECRET
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['OAUTH_STATE_SECRET'],
        message:
          'OAUTH_STATE_SECRET must differ from JWT_ACCESS_SECRET and JWT_REFRESH_SECRET',
      });
    }

    // The access and refresh token families weaken their key separation when
    // they share a signing secret, so reuse is rejected just like the
    // OAUTH_STATE_SECRET collision above.
    if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_REFRESH_SECRET must differ from JWT_ACCESS_SECRET',
      });
    }

    if (env.NODE_ENV === 'test') return;
    const required: Array<keyof typeof env> = [
      'FIREBASE_PROJECT_ID',
      'FIREBASE_CLIENT_EMAIL',
      'FIREBASE_PRIVATE_KEY',
    ];
    for (const key of required) {
      if (!env[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} is required when NODE_ENV=${env.NODE_ENV}`,
        });
      }
    }

    if (
      (env.NODE_ENV === 'production' || !env.INVITES_EMAIL_CONSOLE_FALLBACK) &&
      !env.SMTP_HOST
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_HOST'],
        message:
          env.NODE_ENV === 'production'
            ? 'SMTP_HOST is required when NODE_ENV=production'
            : 'SMTP_HOST is required when INVITES_EMAIL_CONSOLE_FALLBACK=false',
      });
    }

    if (env.NODE_ENV === 'production') {
      const requiredGithub: Array<keyof typeof env> = [
        'GITHUB_APP_ID',
        'GITHUB_APP_SLUG',
        'GITHUB_APP_CLIENT_ID',
        'GITHUB_APP_CLIENT_SECRET',
        'GITHUB_APP_PRIVATE_KEY',
        'GITHUB_APP_WEBHOOK_SECRET',
        'ENCRYPTION_KEY',
        'APP_URL',
        'USER_SPA_URL',
        'ADMIN_SPA_URL',
      ];
      for (const key of requiredGithub) {
        if (!env[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is required when NODE_ENV=production`,
          });
        }
      }

      // Values copied verbatim from `.env.example` templates must never reach
      // production, so any guarded value containing a template placeholder
      // fragment fails startup.
      for (const key of productionPlaceholderGuardedEnvKeys) {
        const value = env[key];
        if (!value) continue;
        const matched = secretPlaceholderFragments.some((fragment) =>
          value.includes(fragment),
        );
        if (matched) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} still carries its template placeholder value`,
          });
        }
      }

      // The Firebase deploy template's dummy client email is a valid shape
      // that carries no placeholder fragment, so it needs its own guard.
      if (
        env.FIREBASE_CLIENT_EMAIL ===
        'firebase-admin@example.iam.gserviceaccount.com'
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['FIREBASE_CLIENT_EMAIL'],
          message:
            'FIREBASE_CLIENT_EMAIL still carries its template placeholder value',
        });
      }

      if (env.FIREBASE_AUTH_EMULATOR_HOST) {
        ctx.addIssue({
          code: 'custom',
          path: ['FIREBASE_AUTH_EMULATOR_HOST'],
          message:
            'FIREBASE_AUTH_EMULATOR_HOST must be unset when NODE_ENV=production',
        });
      }

      if (
        env.ENCRYPTION_KEY &&
        Buffer.from(env.ENCRYPTION_KEY, 'base64').length !== 32
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['ENCRYPTION_KEY'],
          message: 'ENCRYPTION_KEY must be a base64-encoded 32-byte key',
        });
      }

      // The registration completion link email and invite links resolve
      // against USER_SPA_URL; pointing it at the API origin sends those links
      // to a server that never serves the SPA, so the origins must differ.
      if (
        env.APP_URL &&
        env.USER_SPA_URL &&
        new URL(env.APP_URL).origin === new URL(env.USER_SPA_URL).origin
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['USER_SPA_URL'],
          message: 'USER_SPA_URL must differ from APP_URL',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

/**
 * Validates environment variables at startup.
 * Compatible with NestJS ConfigModule's `validate` option.
 */
export function validate(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    const errors = result.error.issues
      .map((issue) => `  ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Environment validation failed:\n${errors}`);
  }
  return result.data;
}
