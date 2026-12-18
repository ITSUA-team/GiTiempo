# Consensus review 6 — fixes and regression verification

Date: 2026-12-18. Branch: `spec/651-reduce-redundant-api-requests`. Base commit: `b01e6ab7`, plus the current uncommitted fixes.

**Result: PASS — 20/20 browser cases, 134/134 assertions, on both desktop and mobile emulation.** [Sanitized requests, assertions, automated counts and source SHA-256 hashes](review6-fix-trace.json).

## Fixes and browser evidence

Chrome for Testing 161.0.8219.4, desktop 1440×900 and mobile emulation 390×844. Isolated real SPAs and Nest API with a migrated/seeded PostgreSQL database and local test authentication. Permission changes, timing races and selected mutation responses were controlled through request interception.

| Regression scenario | Observed result on both viewports | Status |
| --- | --- | --- |
| Admin final profile 401 after renewal | Exactly one refresh after the initial 401, two denied profile reads, one redirect to login, persisted failed refresh credential removed. Subsequent focus did not retry authentication. | PASS 2/2 |
| Admin role change during an ordinary Settings request | One profile and one membership read following token renewal without focus; forbidden page handled once; session remained authenticated. The synthetic rotated token was not forwarded to the API. | PASS 2/2 |
| Timer project removed by successful authoritative project list | Unchanged full-scope focus issued one projects GET and zero task GETs. Removal issued one projects GET and zero stale task GETs; both selections cleared and Start disabled. | PASS 2/2 |
| Timer scope narrowed and own-time task access changed | One projects and one tasks GET, task selection disabled while verification pending; peer task removed, authorized own task selectable. Subsequent equal own-time project list and changed tasks triggered one authoritative task read and cleared the revoked selection. | PASS 2/2 |
| Running timer's project removed | Change task disabled; Stop remained enabled; intercepted exact-entry stop POST 200 closed dialog. No real stop mutation. | PASS 2/2 |
| Time Entries scope downgrade with task verification 503 | Draft preserved, explicit access-verification error visible, zero stale PATCH. Retry is covered by automated regression tests. | PASS 2/2 |
| Time Entries same own-time project payload, changed task access | One projects and one authoritative tasks GET; revoked peer task removed; zero stale PATCH. Valid historical original task could be saved with one intercepted PATCH 200 and dialog closed. | PASS 2/2 |
| Time Entries overlapping focus reconciliation | Two successive authoritative task GETs; Task and Save remained disabled through both pending requests. No third GET or stale PATCH. | PASS 2/2 |
| Time Entries history A → B → Back A | Cache restored project/URL in the same document with zero redundant A task GETs. Observed interval 1.959 seconds desktop and 1.939 seconds mobile. | PASS 2/2 |
| Time Entries GitHub pagination and workspace switch | Held old A page completed 200 without cancellation; zero A requests using B scope and zero cross-workspace cache keys. Old dialog closed. | PASS 2/2 |

## Automated verification

- `pnpm exec turbo run test --concurrency=1`: 5,325 package tests passed, including User SPA 929 and Admin SPA 1,676; all 11 Turbo tasks succeeded. `node --test .github/scripts/detect-ci-targets.test.mjs`: 5/5 passed. Earlier runs encountered UI timeouts under concurrent workloads; isolated InvoiceCreateDialog replay passed 132/132 and the final complete serial run passed.
- `pnpm exec turbo run typecheck lint --concurrency=1`: 19/19 tasks succeeded; existing lint and lockfile synchronization warnings remain.
- API E2E: 634/634 tests across 45 files passed. Direct execution against a separate migrated/seeded PostgreSQL tmpfs database replaced the Docker Compose wrapper because regular Docker volume storage was previously exhausted. An initial localhost URL expectation mismatch was resolved by correcting the test environment configuration before the successful full rerun.
- `pnpm exec openspec validate reduce-redundant-api-requests --strict`: PASS; all 18 tasks checked.
- `git diff --check`: PASS.

## Acceptance boundaries

Behavioral changes do not modify layout or design tokens. Relevant existing Pencil frames (LKDTn, R2FI0, hjdYE, yAu6B, FRM1d, RTaUW, eStIM) and UI guidelines were consulted. Browser evidence covers the changed interaction states; this is not a whole-app pixel-parity audit or a physical mobile device test. Live Firebase/GitHub sign-in, real permission mutations for the controlled scenarios and intercepted task/time-entry writes were not tested. Prior harness-only schema/throttling attempts are excluded from successful Admin evidence; final cases passed against unchanged Admin source. The disposable test services and databases were stopped. Screenshots and harnesses are local to `/tmp/gi651-review6-fix/`; the repository stores the sanitized evidence and source hashes. No commit or push performed.
