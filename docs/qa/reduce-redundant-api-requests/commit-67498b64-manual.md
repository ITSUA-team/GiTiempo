# Manual browser QA — commit 67498b64

Date: 2026-12-18. Branch: `spec/651-reduce-redundant-api-requests`. Revision: `67498b64d24c707f3ef2e3390cb5bbe1d883827e`. Clean working tree at test start; no application source edits during QA.

**Overall: FAIL / NOT READY.** Standard request-budget scenarios passed, but all seven distinct P1 findings in the last specification review were reproduced with actual browser interactions on the committed revision.

## Environment and evidence

Google Chrome for Testing 161.0.8219.4 in the Playwright Docker image `mcr.microsoft.com/playwright:v1.66.1-noble`. Desktop 1440×900 and mobile emulation 390×844. The current shared package and Nest API were built, the two Vite SPAs were started from the checked-in source, and requests used a dedicated migrated/seeded PostgreSQL database (`gitiempo_e2e_651manual`) with fake Firebase. Actual isolated HTTP calls and controlled intercepted errors/responses are distinguished below. No developer/staging/production data or live OAuth was used. Browser tests use scripted user interactions; focus transitions use controlled window/visibility events. Old-tab and login tests use two tabs or controlled replaced storage. The earlier baseline traces remain historical evidence; this run measures the final commit, not another baseline rerun.

[Sanitized committed-revision trace](commit-67498b64-manual-trace.json) records scenario assertions, status and request counts. Screenshots for focus failures and the login race were captured locally under `/tmp/gi651-manual-67498/`; they are supplementary and are not stored in the repository.

## Passed checks

| Surface | Expected and observed result | Status |
| --- | --- | --- |
| Admin Settings, Reports, Invoices (both viewports) | Cold load, fresh remount (0 ordinary GETs/reads), first overlapping focus (1 GET /users/me + 1 GET /users/me/workspaces, 0 page reads), repeat focus within 60s (0 auth/page reads), stale focus (same 1+1 auth pair, 0 page reads), stale remount, 503/retry recovery. Reports retains its necessary saved-preset read. | PASS — 6 cases, 66 steps |
| Populated Invoices (both viewports) | Real isolated draft creation, visibility and 0 ordinary reads on fresh remount; temporary draft deleted. | PASS — 2 cases, 6 steps |
| User Projects, Time Entries (both viewports) | Initial populated/empty project GET exactly 1; fresh Projects → Time Entries → Projects 0 extra project GETs; stale remount 1; slow 503 shows error rather than empty, retry 1 and recovers. | PASS |
| User Profile (both viewports) | Fresh return 0 extra connection GETs; explicit refresh and controlled provider callback 1 each; controlled 503 and real retry recover. | PASS |
| User timer (both viewports) | Real external start/stop reconciled; controlled access loss clears inaccessible context. Each authoritative focus wave has 1 current-timer GET and 1 project GET; no unrelated task read on start. Temporary actual entries cleaned up. | PASS |
| User general total | Fifteen scenarios per viewport covering above. | PASS — 30 scenarios |
| Browser CORS | 2 authorized GET /users/me (200), actual OPTIONS count 1 (204) across 6.5s gap; Max-Age 7200. | PASS — 1 comparison |
| Direct API CORS | Allowed web and extension origins 204 with exact grant and 7200; unlisted origin no grant; protected unauthenticated GET 401. Existing TECHNICAL-REQUIREMENTS CORS paragraph matches. | PASS — 4 direct HTTP checks |
| Previously repaired authorization races | Old-tab logout in Admin and User (both viewports) preserves replacement credential, sends no logout request; delayed User profile PATCH after replaced storage redirects to login. | PASS — 6 cases |
| Timer warm cache control | Reopening picker within 30s reuses valid task options and sends 0 GETs. | PASS — 2 cases |
| OpenSpec validation | `pnpm exec openspec validate reduce-redundant-api-requests --strict` | PASS |

## Confirmed P1 regressions

Each row below describes an independent defect. Each was reproduced on 1440×900 and 390×844, except the login race, reproduced in desktop User and Admin SPAs.

| ID | Scenario / expected | Actual browser result |
| --- | --- | --- |
| 1 | Admin: held initial membership GET shared by shell and focus; one error toast on 503; no stale error toast after successful 401 renewal. | **FAIL** — one shared HTTP 503 produces two toasts. For 401, one refresh + one successful membership retry restores content, but one misleading error toast remains. Four failing viewport/status cases. |
| 2 | User Time Entries: switch A → B, load B, navigate Projects → Time Entries within freshness window; expect 0 same-scope own-entry GETs. | **FAIL** — 1 duplicate B own-entry GET on each viewport. Controlled alternate workspace/tokens and requests; real seed workspace A. |
| 3 | User Time Entries: task endpoint returns authoritative 403; denied task should not be suggested from historical entries. | **FAIL** — one filter-triggered 403 clears selected task, but typing the task again offers it from own historical entries. |
| 4 | User Time Entries: after a successful empty project list and newly available projects, user should have an explicit refresh action. | **FAIL** — initial 1 GET, 0 additional project GETs on search and on opening New time entry, 0 visible refresh/retry actions in page or dialog. |
| 5 | Timer task picker: after a successful warm list and >30s, reopen same project; expect authoritative task read and updated options. | **FAIL** — actual waits 32.005s desktop and 32.017s mobile (no focus events); 0 GET, old task remains offered. New controlled successful response was armed but never requested. |
| 6 | Timer task picker: successful focus task list removes task; expect reopened picker not to show it. | **FAIL** — exactly 1 successful 200 task GET, Projects correctly removes task, timer summary displays No eligible task; reopening same project sends 0 GET and suggests the removed task. |
| 7 | Concurrent login: tab A begins login exchange, B successfully logs in and bootstraps, then A's exchange fails. B's newer credential must survive. | **FAIL** — controlled GitHub session exchange returns 503 in A; B's real isolated refresh credential is deleted and reload redirects B to /login. Reproduced in both SPAs (desktop). No live third-party login. |

Final browser tally: **47 PASS, 16 FAIL** (8 Admin cases, 30 User general scenarios, 1 browser CORS comparison, 6 repaired auth regression cases, 2 warm-cache controls; 16 failure reproductions across the seven defects). The 72 Admin measured steps are substeps, not additional cases. Direct HTTP checks and strict specification validation are separate from the browser tally. Initial mobile Admin old-tab logout capture and first retry timed out before the target UI loaded (only refresh request seen); after cooldown the instrumented rerun returned HTTP 200 and passed. Only the final completed replay enters the tally.

## Scope limitations

No physical mobile device, native OS focus switching, live Firebase/Google/GitHub sign-in, staging/production or empty CORS-allowlist restart were tested during this committed-revision replay. Actual Google sign-in failure was not tested; the equivalent shared login failure path was reproduced using the GitHub callback. No UI design change or pixel-parity audit was performed; these checks targeted behavior and network budgets. No PrimeVue design exception was introduced. Full unit/E2E suites were not rerun in this manual test; prior reports are historical. Source remains unchanged. Recommend resolving all seven reproduced P1 regressions before merge/release.
