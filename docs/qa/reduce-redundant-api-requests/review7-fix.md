# Consensus review 7 — fixes and regression confirmation

Date: 2026-12-18. Branch: `spec/651-reduce-redundant-api-requests`. HEAD: `b01e6ab7` plus the uncommitted review 6 and review 7 fixes. The [sanitized trace](review7-fix-trace.json) records the current worktree hashes, observed request paths/statuses, assertions, screenshots and the final timer candidate hashes. This follows the seven reproduced defects in [review 7](review7-manual.md).

## Browser regression results

**PASS — all seven reproduced defects resolved.** Chrome for Testing 161.0.8219.4, desktop 1440×900 and mobile emulation 390×844: 32 distinct scenarios including controls and variants. Across the initial successful retest and 12 targeted reruns after independent review, 44/44 completed executions and 266/266 assertions passed. Reruns supersede the corresponding earlier cases; they are not additional distinct scenarios.

| Finding | Fixed behavior confirmed on desktop and mobile |
| --- | --- |
| 1 — obsolete authorization during login | Old profile and membership 401 responses cannot start a refresh, erase the persisted credential or discard a pending new callback. Valid exchange finishes on Members with the replacement credential and profile. Inverse-order control passes. |
| 2 — updating running timer | Each description/task change performs one exact-entry PATCH 200 and one authoritative current-timer GET 200. |
| 3 — Profile focus with open timer picker | One authoritative projects GET removes the revoked project and task. No stale target-task GET. Change task disabled; exact-entry Stop 200 still closes the dialog. Time Entries control passes. |
| 4 — focus during initial projects read | One replacement projects GET and one selected-project tasks GET; controls stay locked until the current result. The delayed old 200 deliberately omits the active project but cannot overwrite the current selection. Reopen uses cache. No-focus control passes. |
| 5 — PM switches to invoice-denied workspace | After accepting the new profile, route changes to Dashboard while memberships are genuinely pending; permission-restricted invoice content disappears. Credential and route survive the eventual memberships response, including switch within a fresh 60-second authorization window. |
| 6 — unchanged own-time project loses task | Two successive fresh focus events each read projects and the affected own-time task collection once, with zero unrelated full-access task GETs. Revoked task removed; authorized task retained. |
| 7 — transient GitHub failure | Owners/boards prefetch 503 retries on first open; explicit first open 503 then reopen also retries. Board issues 503 retry on reselection. Recovery uses one resource GET 200 and subsequent healthy reopen performs zero duplicate provider reads. |

## Independent follow-up and regression coverage

- Admin: navigation rejection after the workspace switch no longer aborts memberships reconciliation; the guarded fallback retries navigation or reports its error. Component tests cover success on retry and both pushes rejecting. Normal browser switch repeated on the final shell.
- Projects: pre-focus task responses cannot satisfy the current focus check; parallel manual refreshes and focus share current-wave results. A manual cache write is not a network response. Scope changes isolate the previous operation. Final normal focus regression repeated in Chrome.
- Timer: each accepted visibility generation has its own task-read wave. A completed previous wave, manual cache write or pre-focus response cannot replace a required read. Same-wave settled provider/task error does not generate a duplicate GET. Final focus, held replacement, and stop control repeated with matching SHA-256 hashes and no HMR.

## Verification

- Strict OpenSpec validation passed; all change task checkboxes are checked.
- Full monorepo typecheck and lint passed: 19/19 Turbo tasks; pre-existing lint warnings in StatCard.vue, ReportsTable.spec.ts, AppShell.spec.ts and query/index.spec.ts; no errors.
- Full monorepo unit/integration suite: 5,356/5,356 tests across 338 files, 11/11 Turbo tasks; both frontend suites passed (User 951, Admin 1,683) and shared frontend 513. CI target detection: 5/5.
- API E2E: 45/45 files, 634/634 tests passed against a freshly migrated isolated test DB with standard SPA localhost URLs. The first attempt with browser-specific URLs passed 633/634; the single invite URL assertion was an environment mismatch, corrected without backend source changes.
- `git diff --check` passed.

## Scope and limitations

Actual SPA interactions and real local API use test authentication, seeded disposable PostgreSQL and controlled HTTP responses for races, permission removal, writes and provider 503/200. No live GitHub OAuth, physical mobile device or real non-auth writes. No UI-layout changes or new PrimeVue/design compromise; design references from review 7 preserved. Full pixel parity and the previously unconfirmed idle GitHub materialization finding are outside this targeted run. Intermediate harness-only provider block was corrected and a successful valid run replaced it. The source hashes and request evidence are retained in the trace. Local screenshots and harnesses are under `/tmp/gi651-review7-fix/`. Isolated API, Vite servers and DB were stopped; no commit/push.
