# Design — add-email-verification-registration

## Context

The current `POST /auth/register` (one-shot contract) provisions Firebase identity, local user, workspace, owner membership, and a session synchronously, and answers duplicates with `createNeutralRegistrationTokens()` — a genuinely signed token pair over a throwaway, never-persisted identity (`apps/api/src/auth/services/auth.service.ts`). That closes the `409 duplicate_email` oracle but leaves three open oracles: refresh `401` vs `200`, protected-endpoint `401` vs `200`, and the ~5–50 ms vs ~200–1500 ms timing gap. The API stack has no message broker: no Redis, no BullMQ, nothing in `apps/api/src` matching queue/bull/redis. Email delivery today is synchronous nodemailer SMTP inside `apps/api/src/invites/services/invite-delivery.service.ts`, with an env-driven console fallback in non-production (`SMTP_*`, `EMAIL_FROM`, `INVITES_EMAIL_CONSOLE_FALLBACK`). Persisting a synthetic refresh family is not viable because `refresh_tokens` declares `NOT NULL` FKs on `user_id`, `workspace_id`, and `workspace_member_id` (`apps/api/src/auth/schemas/refresh-tokens.schema.ts`).

The two review decisions that shape this design (issue #673): make the HTTP response identical for every valid, rate-limit-eligible address by moving all email-dependent work behind a durable enqueue, and collect the password and profile fields only after email ownership is proven via a single-use emailed token.

See proposal.md for motivation and the spec deltas for behavior.

## Goals / Non-Goals

**Goals**

- Remove all three enumeration oracles for the registration path.
- Issue credentials only for proven mailbox owners, while reusing the existing Firebase reservation, workspace-foundation, and recovery machinery so its guarantees stay in one place.
- Achieve uniform step-1 responses without new infrastructure beyond PostgreSQL the deployment already runs.

**Non-Goals**

- Email-change verification or any other generic email-proof flow (the new capability boundary allows adding it later without rework).
- A broker (Redis/RabbitMQ/BullMQ), a separate worker deployment, or LISTEN/NOTIFY eventing.
- Changing invite acceptance, social sign-in, identity recovery, or the login/refresh contracts.
- Sending a neutral "someone tried to register" email for duplicates (option (a) for now; option (b) is a future template-only addition — see Open Questions).

## Decisions

### D1 — Durable queue = two PostgreSQL tables + in-process worker

A step-1 acceptance writes one row into a `registration_email_jobs` table (the durable processing record) and returns `202`; an in-process interval worker in the API process claims rows with `SELECT … FOR UPDATE SKIP LOCKED`, so a crashed or restarted API resumes them. This is the only approach that satisfies "delayed SMTP cannot delay the response" and "queue failures handled consistently" without introducing new infrastructure.

- *Why not BullMQ/Redis*: no Redis exists anywhere in the stack (`apps/api`, VPS compose deploy specs, `apps/api/AGENTS.md`); adding a broker for ~5 jobs/minute is unjustified operational surface.
- *Why not an in-memory queue*: loses the durability the acceptance criteria demand (restart survival, bounded retries).
- *Why not LISTEN/NOTIFY*: adds a persistent-connection eventing path that does not survive missed notifications by itself and still needs the same table for durability; polling with a short interval (a few seconds) is simpler and sufficient for an email flow.
- Retry policy: attempts counter with bounded backoff, exhausted rows marked `failed` and surfaced only in operational logs — never as a client-visible difference.
- Retention: processed/failed job rows and consumed/expired pending rows are purged after a configured retention period (default 30 days).

### D2 — Data model: `pending_email_verifications` + `registration_email_jobs`

New schemas under `apps/api/src/auth/schemas/` with a single Drizzle migration:

- `pending_email_verifications`: `normalized_email` (unique), `token_hash` (unique, 64-char sha256), `expires_at`, `consumed_at`, `last_issued_at`, `created_at`, `updated_at`. **No foreign keys** — the whole point is that the row references an account that does not exist yet, so nothing cascades and completion cannot depend on account rows. One row per normalized email; a superseded issuance overwrites `token_hash`/`expires_at`/`last_issued_at` in the same upsert that issues the new token, which is exactly how earlier links die.
- `registration_email_jobs`: `normalized_email`, `status` (`pending|processing|processed|failed`), `attempts`, `available_at`, `created_at`, `processed_at`. No FKs; lease is `status = 'pending' AND available_at <= now()` under `SKIP LOCKED`, reset to `pending` on crash-in-flight rows after their lease lapses.

`normalized_email` uses the same normalization the register endpoint already applies (`normalizeEmail`), so worker, pending record, and completion agree on identity.

### D3 — Tokens, links, and the non-consuming preview

- Token: cryptographically random, base64url-encoded opaque string (≥ 32 bytes of entropy), `sha256`-hashed at rest — the same pattern as refresh and invite tokens in this codebase. TTL default 24h (`REGISTRATION_VERIFICATION_TOKEN_TTL`).
- Email link uses a **path segment** (`{USER_SPA_URL}/register/complete/<token>`), resolving open question #4: no referer leakage of query params and no `GET ?token=` log-redaction coupling. The link opens the user SPA (`USER_SPA_URL`), never the API origin (`APP_URL`).
- Opening the link must not consume the token, so the completion page reads `GET /auth/registration/verification/:token` → `{ email, expiresAt }`. It is a strict read of the pending record: no consumption, no state change; unusable tokens get the generic error (plus a per-IP throttle to keep link-probing cheap for nobody).
- Log hygiene: verification links and tokens are masked wherever URLs are logged (path segment included) — a scenario in the `email-verification` spec.

### D4 — Two-step contract and atomic completion

- Step 1: `POST /auth/register` body `{ email }` (strict shared schema) → durable enqueue → `202` with a fixed empty body; per-IP throttle unchanged (5/min), plus a per-address cooldown enforced only in the worker (D6). Validation (`400`/`429`) fires before the enqueue and depends solely on the caller's own payload/behavior, so it leaks nothing. Enqueue failure → generic `503` for every address state.
- Step 2: `POST /auth/complete-registration` body `{ token, fullName, workspaceName, password, ownerAcknowledgement }` → one DB transaction that (1) conditionally claims the token (`UPDATE … SET consumed_at = now() WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > now()`), (2) runs the existing `register()` pipeline — `reserveRegistrationIdentity()`, `lockIdentityReservationKeys()`, bounded-wait `createEmailPasswordUser()`, reservation confirm, user + workspace + owner membership + refresh-family creation via `createRegisteredSessionInTransaction()` — and returns the normal `TokenPairResponse`. Any failure rolls back the claim, so the token stays reusable (acceptance-criteria #3: retries after a Firebase timeout). Mail-scanner safety comes free: `GET`/page-open is side-effect-free by construction.
- Error mapping: invalid/expired/used/superseded/malformed token → one generic `invalid_verification_token`; token valid but the address gained an account meanwhile (including `auth/email-already-exists`, `RegistrationIdentityTakenError`, or duplicate-constraint races) → `email_registered_elsewhere` (visible only to a valid token holder — enumeration-safe because the requester holds mailbox proof); validation/throttle/unavailable identifiers keep their existing codes. Throttle: 10 completion attempts/min/IP (acceptance-criteria #4).
- Password handling: passed only into `createEmailPasswordUser()`; never stored in any column; already covered by the existing registration-payload log redaction, and the email-verification spec adds a no-persistence scenario.

### D5 — Worker account-state policy

At processing time the worker checks the **local users table** only (normalized email lookup). Registered → skip silently (option (a): no neutral duplicate email). Otherwise create/refresh the pending record and send. Firebase-only identities (e.g., an invited Firebase user who has not accepted) are not local users → the email is sent, but completion cannot double-create: Firebase creation fails with `email-already-exists` → `email_registered_elsewhere`. Rationale: keeping the SMTP loop free of Firebase latency and keeping e2e tests hermetic (`FakeFirebaseAdminService` per `apps/api/AGENTS.md`); Firebase is authoritative at completion time anyway.

### D6 — Resend as a re-submission of step 1

Resend reuses `POST /auth/register` (same 202 envelope). The worker's upsert is the cooldown gate: if `last_issued_at` is inside `REGISTRATION_VERIFICATION_RESEND_COOLDOWN_SECONDS` (default 60 s), it records the job as processed and skips the send — no HTTP signal. Superseded tokens die via the single-row upsert. Existing per-IP throttles bound endpoint volume; the per-address bounds live in the worker.

### D7 — Shared contracts and error codes

`packages/shared/src/contracts/auth.ts` (per `apps/api/AGENTS.md`, DTOs wrap these with `createZodDto`, then regenerate `packages/shared/openapi.json`):

- `registerRequestSchema` → shrinks to `{ email }`; new `completeRegistrationRequestSchema`; new preview response schema (`email`, ISO `expiresAt`).
- `registrationErrorCodeSchema` → add `invalid_verification_token` and `email_registered_elsewhere`; `duplicate_email` stays (already deprecated by its own comment; removal remains the separate cleanup change).
- The stale OpenAPI `409 Duplicate email` response on `/auth/register` disappears with the regeneration.

### D8 — Frontend (user-web) and web-shared client

Per the root AGENTS.md frontend rules (read `docs/ui/INDEX.md`, then `docs/ui/pages-user.md`; treat the approved `.pen` screens as the parity checklist — new `.pen` screen or doc update for the completion page is part of the docs tasks):

- `apps/user-web/src/views/RegisterView.vue` + `components/auth/RegisterFormPanel.vue` → email-only step 1; new inbox-confirmation state with a resend action; `useRegisterForm` no longer calls `establishSessionFromTokenPair`.
- New `RegisterCompleteView.vue` (route `/register/complete/:token`, path segment per D3; standalone guest layout like `/register`): read-only pre-filled email from the preview, remaining fields as today, success enters the normal session (same token-storage path as login).
- `apps/user-web/src/validation/register.ts` splits into step-1 and step-2 shapes; `packages/web-shared/src/auth/http-client.ts` gains `requestRegistrationEmail()`, `getRegistrationVerification()`, `completeRegistration()`; `registerWorkspaceOwner` typing is updated/removed from the user flow.
- Router gains the completion route; `stores/auth.ts` is untouched beyond the removed register-session path.

### D9 — Cross-layer coordination and in-flight change interface

- API, shared, and user-web change together (root AGENTS.md: contracts + both clients in one review; `pnpm openapi:export` runs through the build-based workflow noted in `apps/api/AGENTS.md`).
- The in-flight `fix-security-hardening-backend` change introduces the neutral throwaway-token response for registration. This change supersedes that mechanism: once both archive, no neutral tokens exist because step 1 mints no tokens at all. If the hardening change archives first, its `Registration Does Not Reveal Account Existence` requirement remains satisfied (a `202` acceptance carries no usable credentials and no existence signal); the cleanup of its now-redundant scenarios is expected to ride on this change's archive.
- `refactor-auth-identity-recovery` (data-model delta) and this change both extend `data-model` with disjoint, differently-named requirements — no conflicts.

## Risks / Trade-offs

- [Queue insert adds a write to the step-1 response path] → Identical single-insert work for every address state; staging latency-distribution comparison (task) verifies parity; the insert is tiny vs the previous Firebase round-trip.
- [Worker outage delays emails] → Jobs persist and resume on restart; bounded retries with backoff; exhaustion is only an operational log event. A stopped worker degrades deliverability, never correctness or enumeration-safety.
- [Verification links/tokens leaking via logs] → Tokens stored hashed; URLs with the token path segment masked in logs; email bodies are the only raw-token transit.
- [Mailbox verification tokens as spam vector] → Existing 5/min/IP step-1 throttle, 60 s per-address cooldown, completion throttle 10/min/IP; SMTP credentials unchanged from the invite flow.
- [Two in-flight changes both reshaping registration] → This design pins the end state on the delta specs; archive ordering is addressed by D9.
- [Pending-table growth] → One row per normalized email plus bounded retention purge keeps it O(live addresses).
- [Users losing the email vs re-registering flow confusion] → Resend is deliberately the same endpoint/UI surface as step 1; completion page links back to `/register` for a fresh link after the generic failure.

## Migration Plan

1. Land the migration adding both tables (no destructive change; old flow keeps running until cutover).
2. Merge API + contracts + user-web in one change set; deploy staging first: run staging e2e, then the timing-parity comparison (step-1 latency distributions for new vs existing vs pending addresses).
3. Deploy user-web with the API in staging, then production (API and SPA deploy together because step 1 stops returning credentials — the old SPA cannot work against the new endpoint and vice versa).
4. Rollback: revert to the previous images; the old API/SPA flow resumes working unchanged (new tables are inert leftovers; no data migration back).

## Open Questions

- Resend cooldown default (60 s) and completion throttle (10/min/IP) are proposal-level values; exact numbers may be tuned during implementation without spec impact — both are behavior-visible only as limits, which the specs fix as "bounded", not as constants.
- Registration email content/branding (copy, sender name) and whether the completion link also appears inside an existing app notification — template craft, deferred to implementation following the invite-delivery text pattern.
- Option (b) neutral duplicate-notification email stays out of scope; revisit only after staging data shows user confusion from silent skips.
