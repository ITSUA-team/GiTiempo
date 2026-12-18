# Tasks

## 1. Shared contracts (packages/shared)

- [x] 1.1 Restrict `updateUserSchema.avatarUrl` in `packages/shared/src/contracts/users.ts` to `https:` URLs (keep `max(2048)`, nullability, and the at-least-one-field refine) and verify with new cases in the shared contract unit tests: `https://` URL accepted, `http://`/`javascript:`/scheme-relative rejected, null and absent unchanged (`pnpm --filter @gitiempo/shared test`).
- [x] 1.2 Mark `duplicate_email` in `packages/shared/src/contracts/auth.ts` as deprecated-for-API-responses (keep it in `registrationErrorCodeSchema` so frontend mappings typecheck unchanged) and verify the schema still accepts the full identifier set (`pnpm --filter @gitiempo/shared test`).
- [x] 1.3 Build shared (`pnpm --filter @gitiempo/shared build`) and regenerate `packages/shared/openapi.json` via the build-based workflow, then verify both web apps still typecheck and their suites pass (`pnpm --filter admin-web typecheck && pnpm --filter admin-web test && pnpm --filter user-web typecheck && pnpm --filter user-web test`).

## 2. API — runtime validation and logging (#648)

- [x] 2.1 Flip `SWAGGER_ENABLED` default to disabled in `apps/api/src/config/env.validation.ts` and verify existing tests stay green (`pnpm --filter @gitiempo/api test -- src/config/env.validation.spec.ts`).
- [x] 2.2 Add production validation rules for placeholder secrets (fragment-based rejection), `FIREBASE_AUTH_EMULATOR_HOST` (must be unset), the new always-required `OAUTH_STATE_SECRET` (min 32 chars), and confirm the existing GitHub App / `ENCRYPTION_KEY` 32-byte checks; extend `apps/api/src/config/env.validation.spec.ts` with one test per rejection plus safe-combination acceptance.
- [x] 2.3 Add a URL sanitizer in `apps/api/src/config/logger.config.ts` that redacts `code`, `state`, and `token` query values from logged request URLs in both compact and extended modes and verify with a unit test that a callback-shaped URL logs redacted values and paths stay intact.

## 3. API — neutral register response (#650 item 1)

- [x] 3.1 In `apps/api/src/auth/services/auth.service.ts`, replace the three `duplicate_email` conflict paths (DB constraint, Firebase `auth/email-already-exists`, in-transaction duplicate) with the neutral success-like response carrying throwaway-identity tokens per design, and verify `auth.service.spec.ts` covers: duplicate returns 201-shaped body with non-verifying tokens, no `duplicate_email` code in any response.
- [x] 3.2 Remove the `@ApiConflictResponse('Duplicate email')` annotation from `apps/api/src/auth/controllers/auth.controller.ts`, keep validation/throttle (`weak_password`, `invalid_workspace_name`, `rate_limited`, `registration_service_unavailable`) responses unchanged, and verify `auth.controller.spec.ts` still passes with the conflict annotation gone.
- [x] 3.3 Drop now-unused `duplicate_email` emission from `apps/api/src/auth/registration-errors.ts` while keeping the other identifiers, and verify via grep that no API response path references `duplicate_email` anymore.

## 4. API — hashed invite tokens (#650 item 3)

- [x] 4.1 Add a Drizzle SQL migration that enables pgcrypto (or the documented Node re-hash fallback) and re-hashes every existing `invites.token` in place with SHA-256 hex; verify locally with `db:migrate` against an empty database plus one seeded invite that the column contains a digest and the seeded raw token still resolves.
- [x] 4.2 Update `apps/api/src/invites/services/invites.service.ts` and `apps/api/src/db/seed.ts` so creates/resends persist only digests, acceptance and resend look up by hashing the presented token, resend rotates the stored digest under a row lock (`SELECT … FOR UPDATE`) before delivery, then delivers the fresh raw token and restores the previous digest on delivery failure (guarded by the fresh digest so a concurrent resend's rotation is never clobbered), and the seed stores the digest of `DEV_INVITE_TOKEN`; verify with `invites.service.spec.ts` cases for digest-only persistence, hashed lookup, fresh-token resend, concurrent resend serialization, and old-token invalidation after successful resend.
- [x] 4.3 Update invite-related e2e/negative-test suites (`api-invite-negative-tests`, e2e specs using invite tokens) to exercise tokens as raw-in-link/digest-at-rest and verify `pnpm api:e2e:docker` passes.

## 5. API — OAuth state signing (#650 item 4)

- [x] 5.1 In `apps/api/src/auth/services/auth-github.service.ts`, sign state JWTs with `OAUTH_STATE_SECRET` and verify with `algorithms: ['HS256']` pinned in `signState`/`verifyBoundState`; update `auth-github.service.spec.ts` fixtures to supply the new secret and verify cases for: state signed with the legacy session secret rejected, foreign/algorithm-confused token rejected, normal flows still pass.

## 6. API verification

- [x] 6.1 Run `pnpm --filter @gitiempo/api lint && pnpm --filter @gitiempo/api typecheck && pnpm --filter @gitiempo/api test` and fix any regressions in this change's scope.
- [x] 6.2 Run `pnpm openapi:export` (build-based workflow, per `apps/api/AGENTS.md`) and confirm the exported contract reflects the dropped register-409 annotation and unchanged token-pair register schema.

## 7. Deploy / infra (#648)

- [x] 7.1 Change the runtime stage of `apps/api/Dockerfile` to `ENV NODE_ENV="production"` and verify `./scripts/api-smoke-docker.sh` boots the image with readiness passing.
- [x] 7.2 Update `deploy/api/.env.example` (and `apps/api/.env.example` for consistency): `NODE_ENV=production`, `SWAGGER_ENABLED=false`, add the `OAUTH_STATE_SECRET=` placeholder with a staging-opts-into-development comment; verify the file diff against `docs/deployment.md` wording.
- [x] 7.3 Add a production-only step to `.github/workflows/deploy-api.yml` (in the VPS rollout portion) that resolves the effective `api` service environment with `docker compose config` on the VPS and fails the job unless it resolves `NODE_ENV=production`, skipped for non-production environments; verify by dry-running the guard script body in CI parity (bash syntax check) and by reviewing environment selection wiring.

## 8. Docs

- [x] 8.1 Update `docs/deployment.md`: new required `OAUTH_STATE_SECRET` variable, production-mode default guidance, staging development-mode opt-in note, and a rollback note that re-hashed invite tokens are not reversible; verify the documented values match `deploy/api/.env.example` line for line.

## 9. Monorepo-wide verification (Definition of Done)

- [x] 9.1 Run `pnpm typecheck && pnpm lint` at the repo root and confirm no new errors.
- [x] 9.2 Run `pnpm test` at the repo root; both frontend suites included because shared contracts changed.
- [x] 9.3 Run `pnpm test:e2e` (Docker-backed API e2e) since auth registration, invites, and env wiring changed.
- [ ] 9.4 Manually verify against the specs: duplicate register behaves neutrally, log lines for OAuth callback routes carry redacted `code`/`state`, and an invite accept works with a delivered-token link against a digest-only database. (Requires a staging deployment — manual verification against a deployed environment.)
