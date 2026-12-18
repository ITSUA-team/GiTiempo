# Proposal

## Why

GitHub issues #648 and #650 (items 1–4, parent #641) record findings from the December 2026 security review: production-unsafe runtime defaults can silently ship the API in development mode, OAuth callback query strings leak authorization codes and state into request logs, and four low-severity backend weaknesses (register email enumeration, unrestricted avatar URLs, plaintext invite tokens, OAuth state JWTs sharing the access-token secret) should be hardened now while they are small and isolated.

## What Changes

All changes are backend (`apps/api`) and shared contracts (`packages/shared`). Frontend apps are not touched; the chrome extension (#650 item 5) and the firebase dependency bump (#650 item 6) are out of scope.

### Runtime defaults and request logging (#648)

- Default the API Docker runtime image and `deploy/api/.env.example` to `NODE_ENV=production`; disable Swagger by default in the template.
- The API deploy workflow asserts `NODE_ENV=production` for production deployments before rollout.
- Startup environment validation rejects placeholder secrets carried over from `.env.example` values (e.g. `replace-with-at-least-32-characters` JWT secrets, `change-me` database passwords), rejects `FIREBASE_AUTH_EMULATOR_HOST` in production, and in production keeps requiring the GitHub App configuration plus an `ENCRYPTION_KEY` that decodes to a 32-byte key. Unsafe combinations fail startup with unit-test coverage.
- Request logs no longer contain sensitive URL query parameters: `code`, `state`, and `token` are redacted from logged request URLs (OAuth callback routes and invite links).

### Register email enumeration (#650 item 1)

- **BREAKING (API response semantics)**: `POST /auth/register` no longer answers `409 duplicate_email` for an already-registered address. It returns a neutral success-like response that does not reveal whether the email exists. The shared registration error contract retires the identifier from API responses; rate limiting and weak-password validation behavior are unchanged.

### avatarUrl scheme restriction (#650 item 2)

- **BREAKING (shared contract)**: `updateUserSchema.avatarUrl` accepts only `https:` URLs; `http:`, `javascript:`, and other schemes are rejected at validation. This stops admins' member lists from loading attacker-controlled tracking pixels. Previously stored `http://` values remain display-only contract data and are not migrated.

### Invite tokens stored hashed (#650 item 3)

- **BREAKING (database)**: `invites.token` stops storing the raw bearer token; a hash is persisted instead. Invite acceptance looks invites up by presenting token hash, and the raw token only travels through the delivered invite link/email. Because the original token can no longer be read back, resending a pending invite delivers a freshly generated token (replacing the stored hash) instead of redelivering the original one.

### OAuth state JWT signing (#650 item 4)

- **BREAKING (runtime env)**: GitHub sign-in state JWTs are signed with a dedicated OAuth-state secret (`OAUTH_STATE_SECRET`) that is distinct from `JWT_ACCESS_SECRET`, and state verification pins `algorithms: ['HS256']`. Production requires the new secret; states signed with the legacy shared secret stop validating.

## Capabilities

### New Capabilities

None. All changes land inside existing capability boundaries.

### Modified Capabilities

- `api-vps-docker-deploy`: image and template default to production mode, the deploy workflow guards `NODE_ENV=production`, the template gains the OAuth state secret placeholder, and production runtime env validation rules are specified.
- `auth`: registration no longer reveals account existence; sensitive-data redaction covers URL query parameters (OAuth `code`/`state`, invite tokens).
- `contracts`: current-user update validation restricts avatar URLs to `https:`; the registration error contract stops returning `duplicate_email` from the API while the identifier stays defined for frontend compatibility.
- `users`: backend current-user update endpoint behavior follows the https-only avatar rule.
- `workspace-invites`: invite tokens are stored hashed at rest; resend delivers a fresh token.
- `github-signin`: the login-scoped OAuth flow signs state JWTs with a dedicated secret and pins the JWT algorithm on verification.

## Impact

- **`apps/api`**: `Dockerfile`, env validation + its unit tests, logger config, auth register controller/service/DTO/OpenAPI annotations, GitHub sign-in service state signing/verification, invites service/schema, a new Drizzle migration for the invite token hash, and the dev seed (which must persist the seeded token's hash).
- **`packages/shared`**: `updateUserSchema.avatarUrl` (https-only) and registration error contract docs; OpenAPI export (`pnpm openapi:export`) must be re-run.
- **`deploy/api` + `.github/workflows/deploy-api.yml`**: production-safe template defaults, `OAUTH_STATE_SECRET` placeholder, production-mode rollout guard.
- **Frontend apps**: no code changes required; register forms mapped to `duplicate_email` simply stop matching. Admin/user avatar display behavior is unchanged for `https:` avatars.
- **Operations**: production `.env` files must add `OAUTH_STATE_SECRET`, set `NODE_ENV=production`, and keep `SWAGGER_ENABLED` opt-in; existing pending invites remain acceptable only with their raw token (hash lookup covers tokens issued before the migration only if the migration re-hashes stored plaintext tokens in place).
