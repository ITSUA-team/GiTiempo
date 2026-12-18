# Tasks

## 1. Shared contracts and web-shared client

- [x] 1.1 In `packages/shared/src/contracts/auth.ts` shrink `registerRequestSchema` to the email-only step-1 payload, add `completeRegistrationRequestSchema` (`token`, `fullName`, `workspaceName`, `password`, `ownerAcknowledgement` literal `true`), and add the verification preview response schema (`email`, ISO `expiresAt`); verify with `pnpm --filter @gitiempo/shared build` and the shared package tests
- [x] 1.2 Extend `registrationErrorCodeSchema` with `invalid_verification_token` and `email_registered_elsewhere` while keeping existing identifiers; verify the enum exports typecheck and shared tests pass (`pnpm --filter @gitiempo/shared test`)
- [x] 1.3 Update `packages/web-shared/src/auth/http-client.ts` with `requestRegistrationEmail()`, `getRegistrationVerification()`, and `completeRegistration()` typings and calls, replacing the register-returns-token-pair typing; verify with `pnpm --filter @gitiempo/web-shared test` (update `http-client.spec.ts` expectations)
- [x] 1.4 Update the API DTO registry to wrap the new schemas (`createZodDto`) and regenerate `packages/shared/openapi.json` via the build-based workflow noted in `apps/api/AGENTS.md` (not `pnpm openapi:export`); verify the exported document contains the new payloads and no `409 Duplicate email` on `/auth/register`

## 2. API persistence, queue, and worker

- [x] 2.1 Add `apps/api/src/auth/schemas/pending-email-verifications.schema.ts` (normalized email unique, 64-char token hash unique, expiry/consumption/last-issuance timestamps, no foreign keys) and `registration-email-jobs.schema.ts` (normalized email, lifecycle status, attempts, availability/processed timestamps, no foreign keys); verify the files compile with `pnpm --filter @gitiempo/api typecheck` and export through `apps/api/src/db/schema.ts`
- [x] 2.2 Add the Drizzle migration creating both tables with the documented indexes (token hash, status/availability, normalized email); verify `pnpm --filter @gitiempo/api db:migrate` applies it cleanly against the E2E Docker database (`pnpm api:e2e:docker` provisioning path)
- [x] 2.3 Implement the durable enqueue service (same insert for every address state, failure surfaced as a typed error) with unit coverage asserting identical inserts for new, existing, and already-pending addresses (`pnpm --filter @gitiempo/api test`)
- [x] 2.4 Implement the in-process worker (`SELECT … FOR UPDATE SKIP LOCKED` lease, reset of in-flight rows after lease lapses, bounded attempts/backoff, `failed` state after exhaustion, idle poll interval) with unit tests for resume-after-restart, retry bounding, and failure marking (`pnpm --filter @gitiempo/api test`)
- [x] 2.5 Implement account-state check + pending-record upsert policy in the worker (registered address → skip silently and mark processed; no account → issue token hash, expiry, and supersede the previous record via the same upsert; per-address cooldown gate on `last_issued_at` that skips delivery without any HTTP signal) with unit tests for skip, issue, supersede, and cooldown paths (`pnpm --filter @gitiempo/api test`)
- [x] 2.6 Add the retention purge for consumed/expired pending records and processed/failed job records (configurable retention, default 30 days) wired to the existing maintenance/worker loop; verify with a unit test that purged and surviving records match the thresholds

## 3. API email delivery

- [x] 3.1 Add the registration email delivery service mirroring `InviteDeliveryService`: nodemailer + `SMTP_*`/`EMAIL_FROM` env, dev console fallback flag with URL/token sanitization, and link building on `USER_SPA_URL` path segment `/register/complete/<token>` (never `APP_URL`, which is the API origin); verify with unit tests asserting the console fallback logs a sanitized link and production path sends the completion link pointing at the user SPA
- [x] 3.2 Extend the worker to deliver through that service and record the operational log events (delivered, skipped-existing, skipped-cooldown, failed) with the redaction rules for token/link values; verify with worker unit tests asserting log events carry no raw token
- [x] 3.3 Add validated env keys in `apps/api/src/config/env.validation.ts` and `apps/api/.env.example` (`REGISTRATION_VERIFICATION_TOKEN_TTL` default 24h, `REGISTRATION_VERIFICATION_RESEND_COOLDOWN_SECONDS` default 60, retention setting, registration email console fallback); verify `env.validation` tests pass and the example documents each key

## 4. API registration endpoints

- [x] 4.1 Rework `POST /auth/register` to accept the email-only DTO, normalize the email, durably enqueue, and return the fixed generic `202` with no tokens; remove `createNeutralRegistrationTokens()` and its call sites, keeping pseudonymized duplicate logging; verify with unit tests that validation (`400`), enqueue failure (`503`), and acceptance (`202`) behave identically across address states (`pnpm --filter @gitiempo/api test`)
- [x] 4.2 Add `GET /auth/registration/verification/:token` read-only preview resolving `{ email, expiresAt }` from the pending record without consuming it, with the generic `invalid_verification_token` failure for unknown/expired/used tokens and a per-IP throttle; verify with a unit test asserting repeated previews keep the token claimable
- [x] 4.3 Add `POST /auth/complete-registration` with the atomic conditional token claim inside the provisioning transaction (reusing `reserveRegistrationIdentity`, identity reservation locks, bounded-wait Firebase creation, and `createRegisteredSessionInTransaction`), rollback of the claim on any failure, and the stable error mapping (`invalid_verification_token`, `email_registered_elsewhere`, `weak_password`, `invalid_workspace_name`, `rate_limited`, `registration_service_unavailable`); verify with unit tests covering success, each error branch, and claim rollback after a simulated Firebase timeout (`pnpm --filter @gitiempo/api test`)
- [x] 4.4 Apply the endpoint throttles: unchanged step-1 per-IP limit, completion at 10 attempts per minute per IP, both mapped to `rate_limited`; verify with `apps/api/test/auth-throttling.e2e-spec.ts` additions (see 6.x) and a unit check of the throttle metadata
- [x] 4.5 Update Swagger decorators/OpenAPI annotations for the three endpoints (`202` for register, preview response, completion `200`, removed `409`); verify the regenerated `packages/shared/openapi.json` reflects the annotations after running the export task from 1.4

## 5. User-web frontend

- [x] 5.1 Convert `RegisterView.vue` and `RegisterFormPanel.vue` to the email-only step-1 form with the inbox-confirmation state and resend action, and update `useRegisterForm.ts` to call `requestRegistrationEmail()` with single-flight handling and no token storage; verify with updated `RegisterView.spec.ts` covering render, validation, single-flight, and confirmation states (`pnpm --filter user-web test`)
- [x] 5.2 Update `apps/user-web/src/validation/register.ts` to the step-1 and step-2 shapes (email-only; completion fields with password confirmation and owner acknowledgement); verify with the validation unit tests
- [x] 5.3 Create `RegisterCompleteView.vue` with the read-only pre-filled email from `getRegistrationVerification()`, the completion payload submit through `completeRegistration()`, and failure feedback states (generic token failure, claimed-address failure, validation, throttling); verify with a new `RegisterCompleteView.spec.ts` asserting page-open does not consume the token and no credential is stored on failure (`pnpm --filter user-web test`)
- [x] 5.4 Wire the `/register/complete/:token` route in `apps/user-web/src/router/index.ts` as a standalone guest page and remove the register-establishes-session path from the auth flows; verify with router-level tests covering the route render and guest-shell behavior, then run `pnpm --filter user-web lint && pnpm --filter user-web typecheck`
- [x] 5.5 Update `docs/ui/pages-user.md` (and the approved `.pen` screen set, per `docs/ui/INDEX.md`) for the email-only register state, inbox confirmation, completion page, and read-only email field; verify the doc section names the routes and fields implemented above and the final review compares against the frame

## 6. Cross-cutting E2E verification

- [x] 6.1 Rewrite `apps/api/test/auth.e2e-spec.ts` registration coverage to the two-step flow: step-1 `202` with no credentials and identical body/headers for new, existing, and already-pending addresses; preview keeps the token claimable; completion succeeds and issues an owner token pair; verify with `pnpm api:e2e:docker`
- [x] 6.2 Add e2e coverage for verification lifecycle: invalid, expired, used, and superseded tokens all fail with the one generic error; resend through `POST /auth/register` supersedes the prior token; cooldown and per-address skips produce no HTTP difference; verify with `pnpm api:e2e:docker`
- [x] 6.3 Add e2e coverage for concurrency and partial failure: two concurrent completions create at most one owner and workspace (the loser gets a stable failure), an account created between enqueue and completion skips delivery, and a Firebase-timeout retry completes with the same token without duplicates; verify with `pnpm api:e2e:docker`
- [x] 6.4 Add e2e coverage for oracle elimination: after step-1 only, `POST /auth/refresh` and protected endpoint calls are rejected exactly like any unauthenticated caller, and response latency distributions for step-1 across address states show no trackable drift within the suite's sampling tolerance; verify with `pnpm api:e2e:docker`
- [x] 6.5 Run the full verification battery for the change set: `pnpm api:e2e:docker` (provisions, migrates, seeds, tears down the `gitiempo_e2e` database), plus `pnpm typecheck` and `pnpm lint` at the root, and both frontend suites because `packages/web-shared` changed; record results in the change notes

## 7. Documentation and staging parity

- [x] 7.1 Update `docs/API-ENDPOINTS.md` for step-1 `202`, preview, and completion request/response/error tables; verify the documented shapes match `packages/shared/openapi.json` field-for-field
- [x] 7.2 Update `docs/DATA-MODEL.md` and `docs/deployment.md` for the two new tables, retention, and the new validated env keys (TTL, cooldown, retention, console fallback, SMTP reuse); verify every documented variable exists in `env.validation.ts` and the example file
- [ ] 7.3 Run the staging comparison from acceptance-criteria #1: capture step-1 latency distributions for new, existing, and already-pending addresses under the deployed staging stack, and record the comparison artifact with the change; verification is the recorded distributions with no state-dependent separation beyond noise

## Workflow follow-up

- Coordinate archive ordering with `fix-security-hardening-backend` (its neutral throwaway-token requirement is superseded by this change) and, after archive, sweep the now-redundant neutral-registration scenarios out of the main specs.
- Consider option (b) — a neutral duplicate-notification email — only after staging feedback if silent skips confuse users.
