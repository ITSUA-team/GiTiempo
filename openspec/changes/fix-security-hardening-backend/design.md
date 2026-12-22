# Design

## Context

See `proposal.md` for motivation. Current state shaping the approach:

- **Runtime defaults**: `apps/api/Dockerfile` sets `ENV NODE_ENV="development"` (line 36); `deploy/api/.env.example` sets `NODE_ENV=development` and `SWAGGER_ENABLED=true`; the deploy workflow copies the template to the VPS `.env` on first deploy, so a template-only environment boots in development mode. The existing `api-vps-docker-deploy` spec documents staging as deliberately `NODE_ENV=development` — production safety must come from defaults, not by changing staging's model.
- **Env validation**: `apps/api/src/config/env.validation.ts` is the single source of truth for runtime env (`AGENTS.md`), and already enforces some production rules (Firebase, SMTP, GitHub App vars, `ENCRYPTION_KEY` 32-byte check). It does not reject placeholder values, accepts `FIREBASE_AUTH_EMULATOR_HOST` in production, and has no OAuth-state variable.
- **Request logging**: `apps/api/src/config/logger.config.ts` compact serializer emits the full `req.url`; OAuth callbacks carry `code` and `state` in the query string, invite pages carry `token`.
- **Register**: `POST /auth/register` answers `409` with code `duplicate_email` on DB unique-index collision, on Firebase `auth/email-already-exists`, and on in-transaction duplicate detection. The response is throttled but fully discloses registration state.
- **Invites**: `invites.token` is a unique-indexed plaintext `varchar(255)` column filled with `randomBytes(32).toString('base64url')`; acceptance does `eq(invites.token, token)`; resend re-reads the stored token. The dev seed writes a plaintext `DEV_INVITE_TOKEN`.
- **OAuth state**: `AuthGithubService.signState`/`verifyBoundState` sign and verify the `gh-login-state` JWT with `JWT_ACCESS_SECRET` and no `algorithms` allowlist (jsonwebtoken defaults accept any HMAC that matches the key's shape).
- **Avatar**: `updateUserSchema.avatarUrl` (`packages/shared/src/contracts/users.ts`) is `z.url()` — scheme-agnostic.

## Goals / Non-Goals

**Goals:**

- Fail-loud, default-safe runtime configuration for production deployments and images.
- No security-relevant secret material (OAuth codes/state, invite tokens) in logs or at rest.
- Registration responses that do not disclose account existence.
- Invite acceptance secured against database-read-only compromise via token digests.
- OAuth state verification hardened with a dedicated secret and pinned algorithm, reusing the established project pattern (the Google ID-token verifier already pins algorithms).

**Non-Goals:**

- Frontend CSP work (#649), chrome extension hardening (#650 item 5), and the `firebase` bump (#650 item 6).
- Proxying avatars or migrating/normalizing previously stored `http://` avatar values (display-only contract data; future logins overwrite provider-owned avatars per the existing ownership rules).
- Rate-limit tuning, registration UX/product flow changes, or changes to the Firebase sign-in contract.
- Any `apps/user-web` / `apps/admin-web` code change (mapping to `duplicate_email` simply stops matching).

## Decisions

### 1. Production-safe runtime defaults (deploy + `apps/api`)

- **Dockerfile**: runtime stage gets `ENV NODE_ENV="production"` (staging Compose keeps overriding via `env_file`, so staging stays development per its spec scenario).
- **`deploy/api/.env.example`**: `NODE_ENV=production`, `SWAGGER_ENABLED=false`, plus an `OAUTH_STATE_SECRET=` placeholder near the JWT block, with a comment that staging opts into development explicitly.
- **env validation**: flip the `SWAGGER_ENABLED` schema default to `'false'` (matches template). Keep the `NODE_ENV` schema default as-is (changing it would surprise local dev); image/template/CI are the enforcement points for runtime mode.
- **Deploy workflow**: in the VPS rollout step, when the target environment is `production`, resolve the effective `api` service environment with `docker compose config` on the VPS (merging the managed `.env` and Compose environment exactly as the container would see it) and fail the step unless it resolves `NODE_ENV=production`. Staging and other non-production environments skip the assertion.
- Alternatives considered: enforcing prod-only at image build time (fragile — the same image serves staging dev mode by design); leaving the template as-is and only guarding the workflow (first-deploy template copies remain unsafe).

### 2. Env validation hardening (`apps/api/src/config/env.validation.ts` + spec)

- **Placeholder rejection in production**: maintain a list of known template placeholder fragments (e.g. `replace-with-`, `change-me`) and reject `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `DATABASE_URL`, `POSTGRES_PASSWORD`-adjacent values, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_SIGNIN_CLIENT_SECRET`, and `ENCRYPTION_KEY` when a value starts with or equals a known placeholder in production. Alternative considered: entropy checks only (weak and unpredictable); explicit placeholder fragments give deterministic, testable failures.
- **`FIREBASE_AUTH_EMULATOR_HOST`**: rejected (`must be unset`) when `NODE_ENV=production`.
- **`OAUTH_STATE_SECRET`**: always-required string (≥32 chars), mirroring `JWT_ACCESS_SECRET`/`JWT_REFRESH_SECRET`. Always-required keeps dev/test/prod uniform and avoids a silent dev fallback that would defeat the separation; test suites add the key once in their env fixtures.
- Keep the existing production-required GitHub App / URL / `ENCRYPTION_KEY` block; the new secret joins the required list, and the 32-byte `ENCRYPTION_KEY` check stays. Unit tests in `env.validation.spec.ts` cover every new rejection and an updated `makeBaseEnv` fixture.

### 3. Request-logging redaction (`apps/api/src/config/logger.config.ts`)

- Add a small URL sanitizer that parses the query string and rewrites the values of `code`, `state`, and `token` to `[REDACTED]` (keeping key names so failures stay debuggable), then apply it inside the request serializer(s). Both compact and extended logging paths go through the same helper so `LOG_EXTENDED` does not reintroduce raw URLs. The existing `redact.paths` list stays for headers/body material. Alternative considered: pino `redact` with string-replace censor — pino redacts whole JSON fields, not substrings inside `req.url`, so a serializer-level helper is the correct surface.

### 4. Neutral register response (`apps/api/src/auth/*`)

- **Chosen approach**: on a duplicate-email condition, perform the normal token-signing step over a *throwaway identity* — sign a fresh pair whose subject is a random non-existent user (real `HS256` signature, real TTLs, no persistence) — and return `201` with that body. The response shape, status, and headers then match the success path, and the credentials are verifiably useless (verification resolves to no user).
- Alternatives considered and rejected:
  - *Generic `200/201` with an empty or inert body* — distinguishable shape from the success contract; leaks existence via deviation.
  - *Keep `409` but strip the `duplicate_email` code* — status code alone still discloses registration.
  - *Dummy constant token strings* — trivially distinguishable and confusing to legit clients.
- Implementation surface: `auth.service.ts` replaces the three `createRegistrationConflict('duplicate_email')` sites with the neutral path (DB constraint catch, Firebase `auth/email-already-exists` catch, in-transaction precheck); `auth.controller.ts` drops the `@ApiConflictResponse('Duplicate email')` annotation; the shared `registrationErrorCodeSchema` keeps `duplicate_email` defined for frontend mapping compatibility (contracts delta), while backend code stops emitting it. Weak-password/workspace-name validation and the `rate_limited`/`registration_service_unavailable` paths are untouched.

### 5. Hashed invite tokens (`apps/api/src/invites/*`, migration, seed)

- **Digest**: SHA-256 hex of the base64url token, stored in `invites.token` (255 chars available even for future digest changes). SHA-256 over a 256-bit random token is sufficient — not a password KDF situation.
- **Code paths**: creation generates the raw token, computes the digest, and persists only the digest; acceptance hashes the presented token before lookup; resend generates a *fresh* token, rotates the stored digest to the fresh token's digest under a row lock (`SELECT … FOR UPDATE` inside one transaction, so concurrent resends serialize and delivery happens only after a committed rotation), then delivers the fresh raw token, and on delivery failure restores the previous digest — guarded by the fresh digest, so a later resend's rotation is never clobbered and the previously delivered link stays valid. Invite URL construction (`invite-url.helper.ts`) keeps embedding the raw token.
- **Migration**: a new Drizzle SQL migration hashes all existing plaintext tokens in place with `encode(digest(token, 'sha256'), 'hex')` (`CREATE EXTENSION IF NOT EXISTS pgcrypto;` included in the migration). Fallback if pgcrypto is unavailable in the target image: a one-shot Node re-hash executed by the migrate service — decide at implementation and keep only one path.
- **Seed**: `db/seed.ts` stores the digest of `DEV_INVITE_TOKEN` so the seeded invite keeps working with its documented token. If the e2e suite asserts on stored token plaintext, update fixtures accordingly.
- **Tests**: `invites.service.spec.ts`, `api-invite-negative-tests`, and e2e coverage updated to exercise token-in → digest-lookup and fresh-token resend.

### 6. OAuth state secret + algorithm pinning (`apps/api/src/auth/services/auth-github.service.ts` + spec)

- `signState` signs with `OAUTH_STATE_SECRET`; `verifyBoundState` calls `jwt.verify(token, secret, { algorithms: ['HS256'] })` and additionally tolerates no missing-key case. This mirrors the existing `GoogleIdTokenVerifier` pattern (it already rejects non-`RS256` headers and forged signatures).
- Update `env.validation.ts` (new required var), `deploy/api/.env.example`, and `apps/api/.env.example` for consistency. Auth GitHub service tests set the new variable in their fixture env and add cases: state signed with the legacy session secret is rejected; externally signed `RS256`-header token is rejected.

### File changes by package

**`apps/api`** (follows `apps/api/AGENTS.md` — env source of truth, DTO-over-shared-contracts, e2e database rules, and the `openapi:export` SWC gotcha):

- `apps/api/Dockerfile` — runtime `NODE_ENV`.
- `src/config/env.validation.ts`, `src/config/env.validation.spec.ts` — validation rules + tests.
- `src/config/logger.config.ts` (+ unit test if present) — URL query redaction.
- `src/auth/controllers/auth.controller.ts`, `src/auth/services/auth.service.ts`, `src/auth/registration-errors.ts` (+ controller/service specs) — neutral register response; remove API emission of `duplicate_email`.
- `src/auth/services/auth-github.service.ts`, `src/auth/services/auth-github.service.spec.ts` — dedicated state secret, pinned algorithms, new test cases.
- `src/invites/schemas/invites.schema.ts`, `src/invites/services/invites.service.ts`, `src/invites/services/invites.service.spec.ts` — digest storage, hashed lookup, fresh-token resend.
- `drizzle/00NN_<name>.sql` — in-place hash migration.
- `src/db/seed.ts` — digest for the seeded invite.
- `apps/api/.env.example` — `OAUTH_STATE_SECRET` placeholder and template alignment.

**`packages/shared`** (contract-focused package):

- `src/contracts/users.ts` — `updateUserSchema.avatarUrl` restricted to `https:` (scheme-checked URL, existing 2048 cap); keep `userResponseSchema.avatarUrl` permissive as response data.
- `src/contracts/auth.ts` — keep `duplicate_email` in `registrationErrorCodeSchema`; document the deprecation in the contract comment.
- `openapi.json` — regenerated via the build-based workflow (see `AGENTS.md` gotcha; `pnpm openapi:export` breaks under tsx/esbuild DI).

**Backend/shared coordination (`avatarUrl`)**: the contract change is the *only* place the rule lives; `PATCH /users/me` consumes `updateUserSchema` through `createZodDto` (users module), so the backend endpoint and every frontend form sharing that schema enforce https-only without duplicated logic. Both SPAs already consume `@gitiempo/shared`, so after the contract edit: build shared (`pnpm --filter @gitiempo/shared build`), run `pnpm openapi:export` (build-based workflow), and confirm both frontend suites stay green (no app code expected to change; forms that currently suggest `http://` URLs would surface the schema's standard validation message automatically). Frontend display code renders `avatarUrl` as contract data and needs no change.

**Deploy/infra**:

- `deploy/api/.env.example` — production-safe defaults + `OAUTH_STATE_SECRET`.
- `.github/workflows/deploy-api.yml` — production runtime-mode assertion in the VPS rollout step.

**Docs**:

- `docs/deployment.md` — new required runtime variable, production-mode guidance, staging development-mode opt-in note.

## Risks / Trade-offs

- [No client feedback on duplicate registration] → Accepted per issue guidance; throttled endpoint, first-owner-only flow, and Firebase password recovery remain available. Documented in specs.
- [Timing side-channels on register] → Content-only mitigation; endpoint is throttled (5/min) and review treats this as acceptable. No timing normalization beyond the neutral path doing comparable work.
- [Fresh-deploy staging environments copied from the template boot in production mode] → Staging `.env` explicitly sets `NODE_ENV=development` (documented + already deployed with that value); the workflow guard only blocks production.
- [Migration leaves mixed plaintext/digest rows if partially applied] → Drizzle migrations run inside one transaction per file; the migration completes or the deploy aborts before the API service is recreated.
- [pgcrypto unavailable in target Postgres] → Documented fallback (Node-side re-hash via the migrate service) chosen at implementation; only one path ships.
- [Resend token regeneration invalidates a previously delivered link] → Deliberate: the old link is the security liability being removed; successful resend replaces the digest only, so failures leave the old link valid. Invitees clicking a superseded link get the standard invite-not-found/acceptance flow error.
- [Missing `OAUTH_STATE_SECRET` on an existing deployment bricks sign-in until set] → Env validation fails loud at boot (readiness check fails), and `docs/deployment.md` lists the variable as a required rollout prerequisite. Sessions are unaffected — only new GitHub sign-ins need it.
- [Deprecation lag: frontend maps still reference `duplicate_email`] → Contract keeps the identifier; removal happens later in a dedicated cleanup, not in this change.

## Migration Plan

1. Land the shared contract + API changes and regenerate `openapi.json`; run lint/typecheck/unit tests and the Docker-backed e2e suite (`pnpm api:e2e:docker`).
2. Operators add `OAUTH_STATE_SECRET` (≥32 chars, random) to the VPS `.env` for each environment and set `NODE_ENV=production` / `SWAGGER_ENABLED=false` for production before rolling out the new image.
3. Deploy runs the migration service first: the invite-token re-hash migration executes, then the API service is recreated with the new image. Rollback = redeploy previous image tag + the old `.env`;
   the re-hash migration is not reversible (plaintext tokens are not recoverable), so rollback keeps digests — the previous image cannot resolve them and existing invite links must be resent after rollback. Document this in the deploy notes.
4. Verify post-deploy: readiness check passes, production logs contain no raw OAuth `code`/`state`/invite `token` query strings, and a duplicate registration answers with the neutral 201 body.
