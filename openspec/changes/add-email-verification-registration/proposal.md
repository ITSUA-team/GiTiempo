# Proposal — add-email-verification-registration

## Why

GitHub issue #673 (part of the security-hardening epic #641, follow-up to #650 item 1). The neutral register response added by hardening returns `201` with throwaway-identity tokens to hide the `409 duplicate_email` oracle, but three enumeration oracles remain open: (1) the throwaway refresh token is never persisted so `/auth/refresh` answers `401` for duplicates and `200` for real registrations, (2) the neutral path is ~5–50 ms while real registration is ~200–1500 ms (Firebase user creation), and (3) the throwaway access token carries a random `sub` so protected endpoints answer `401` vs `200`. Persisting a synthetic refresh family is blocked by the foreign keys on `refresh_tokens` (`user_id`, `workspace_id`, `workspace_member_id` are all `NOT NULL`). The clean fix is to prove email ownership before any provisioning or credential issuance instead of answering duplicates with fake credentials.

## What Changes

- **BREAKING** — `POST /auth/register` becomes step 1 of a two-step public registration: it accepts only `{ email }` and, for every valid, rate-limit-eligible request, durably enqueues the same email-verification job and returns the same generic `202 Accepted` with no credentials, no session, and no account-state signal. The current single-shot contract (`201` + token pair) is removed.
- **BREAKING** — Account creation moves to a new `POST /auth/complete-registration` endpoint that accepts `{ token, fullName, workspaceName, password, ownerAcknowledgement }`, derives the email from a pending verification record, atomically claims the single-use token, reuses the existing Firebase identity reservation / user / workspace / owner-membership pipeline, and issues the normal API token pair only after successful completion. The password is passed to Firebase identity creation and never persisted.
- New durable queue and in-process worker so account-state checks, pending-verification creation, and SMTP delivery happen off the HTTP response path; queue failures are handled identically for new, existing, and already-pending addresses.
- New pending verification records storing only the normalized email, a hash of a random single-use token, and lifecycle timestamps (no FKs to account tables); tokens start with 24-hour expiry; opening the email link does not consume the token; invalid, expired, and used tokens are rejected with one generic error.
- Resend loops through the initial endpoint: it is the same `202` response, with a per-address cooldown enforced in the worker and per-IP limits on the registration endpoints; issuing a superseding link invalidates earlier ones.
- User-web register flow becomes an email-only step 1 with an inbox-confirmation state, plus a new completion page opened by the email link (token as path segment, email pre-filled read-only) with no auto-login at step 1.
- Shared contracts, admin-free API documentation, OpenAPI export, and end-to-end coverage are updated together; the current throwaway-token registration expectations are replaced by two-step e2e coverage.

## Capabilities

### New Capabilities

- `email-verification` — the mailbox-proof subsystem for public registration: uniform response parity for the initial request, durable off-response-path processing, single-use hashed verification token issuance and claim, resend cooldown, and neutral delivery skip for existing accounts.

### Modified Capabilities

- `workspace-registration` — the public first-owner registration flow becomes two steps (email request + verified completion), with updated request validation, error mapping (generic token errors, no account-state signals), and rate limiting.
- `auth` — API sessions are issued only after verified-email completion instead of immediately at registration.
- `contracts` — registration request schemas split into step-1 and completion payloads; new verification preview/202/completion response contracts; new error identifiers.
- `data-model` — pending verification records and durable email-verification job records are persisted.
- `frontend-auth` — the user-web register page becomes the email-only step 1, the old establish-session registration submission is removed, and a new completion page handles the email link.

## Impact

- **Backend (`apps/api`)** — auth module: register endpoint rework, new complete-registration and verification-preview endpoints, new Drizzle schemas (`pending_email_verifications`, registration email job queue) with a migration, Postgres-backed queue with an in-process worker, registration email delivery service (reusing SMTP env and console-fallback pattern), Firebase admin read-only email lookup for account-state checks, updated throttling; contract DTOs regenerate `packages/shared/openapi.json`.
- **Shared (`packages/shared`, `packages/web-shared`)** — auth contract schemas and types (step-1 request, completion request, preview response, error codes); auth HTTP client gains the new calls and loses register-with-credentials typing on the user side.
- **Frontend (`apps/user-web`)** — register view and form panel to email-only step 1, new completion view and route, router update, auth store no longer establishes a session from `/auth/register`.
- **Contracts/auth behavior** — this change modifies authentication behavior and the registration API contract; the neutral throwaway-token response semantics from the in-flight hardening change are superseded (that response mode is replaced by the two-step flow rather than kept).
- **Docs/tests** — `docs/API-ENDPOINTS.md`, `docs/DATA-MODEL.md`, `docs/deployment.md` (new env vars incl. SMTP reuse and cooldown/TTL settings), API e2e suites (auth, throttling, registration recovery), user-web unit tests, and a staging latency-parity check required by colleague review.
