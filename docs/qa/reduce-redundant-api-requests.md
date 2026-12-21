# Issue #651 — redundant API request verification

Date: 2026-12-18. Baseline: `590763d759202f70a3aee0031ecea5a5d311eed9` (clean checked-in revision). Candidate: same revision on `spec/651-reduce-redundant-api-requests` with the implementation diff applied (uncommitted).

## Running API comparison

Environment: separate PostgreSQL 16 container, isolated `gitiempo_e2e_651qa` database, migrated and seeded with five test users, projects, tasks and 12 entries. Baseline and candidate were run against this database with `NODE_ENV=test` (fake Firebase provider) and explicit localhost origins; no developer, staging or production DB was used. The candidate was launched from a temporary copy with the production `src/main.ts` and `src/config/cors.config.ts` changes.

Actual HTTP results from `curl` against the running Nest bootstrap:

| Scenario | Baseline (port 5591) | Candidate (port 5592) | Status |
| --- | --- | --- | --- |
| Allowed web preflight for `GET /users/me` requesting Authorization | 204; exact origin; no Max-Age | 204; exact origin; `Access-Control-Max-Age: 7200` | PASS |
| Allowed extension preflight | Not measured | 204; exact extension origin; Max-Age 7200 | PASS |
| Unlisted origin preflight | Not measured | 204; **no** `Access-Control-Allow-Origin` | PASS |
| Protected GET without credentials after valid preflight | Not measured | 401 | PASS |

Allowed origins retained `Access-Control-Allow-Credentials: true`, `Access-Control-Allow-Methods: GET,POST,PUT,PATCH,DELETE,OPTIONS`, `Access-Control-Allow-Headers: Content-Type,Authorization,x-request-id`, and `Access-Control-Expose-Headers: x-request-id`.

The isolated Docker E2E suite independently verified the same production CORS options (including an empty allowlist), using database `gitiempo_e2e`. All six CORS HTTP tests passed; entire E2E suite: 45 files, 634 tests. API unit suite: 55 files, 895 tests. API lint and typecheck passed.

## Desktop and mobile navigation/focus acceptance

Browser: **Google Chrome for Testing 161.0.8219.4**, using the pinned official Playwright 1.66.1 Linux arm64 Docker image (`mcr.microsoft.com/playwright:v1.66.1-noble`). Native macOS Chrome for Testing 149 could not start under the runner's Mach-port permissions; no personal browser profile was used. The Docker browser connected to baseline SPAs (user 5573, admin 5574, API 5591) and candidate SPAs (user 5583, admin 5584, API 5592) via `host.docker.internal`. Each API used its own isolated migrated and seeded database (`gitiempo_e2e_651qa_base` and `gitiempo_e2e_651qa_candidate`), fake Firebase auth, and the real Nest bootstrap. Each SPA used the same Vite configuration and source for its revision. The test viewports were 1440×900 (desktop) and 390×844 (mobile emulation), with separate authenticated browser contexts.

The traces use Chrome DevTools Protocol network events, normalized endpoint paths and statuses, without credentials, header values other than CORS lifetime, or response body content beyond item counts. Real browsing scenarios are distinguished from intentionally intercepted errors/empty responses. Admin focus is triggered by controlled window focus events with a 61-second `Date.now` offset for the stale condition; the browser/network behavior is real, and the controlled timing is not claimed to measure real elapsed seconds. The User normal route-cache expiration scenario waits 30.5 seconds. The first Docker run exhausted VM disk space, terminating PostgreSQL; the isolated DB was re-seeded in tmpfs and only affected scenarios repeated. Bootstrap 429s were resolved by waiting/resetting the isolated processes' in-memory throttle, without modifying production application code. Harness selector issues were corrected and replayed. Pre-existing user images and databases were untouched.

### Admin: real before/after request counts

The table shows ordinary page reads / authorization reads, baseline → candidate. Counts were identical across the desktop and mobile viewports. Ordinary reads include page-dependent list/resource calls, not auth, saved preset reconciliation or preflights. Each eligible focus is two overlapping window events.

| Surface | Fresh route return | First eligible focus | Repeated focus within 60s | Stale eligible focus | Status |
| --- | ---: | ---: | ---: | ---: | --- |
| Settings (incl. GitHub status) | 3/0 → 0/0 | 3/4 → 0/2 | 3/4 → 0/0 | 3/4 → 0/2 | PASS |
| Reports | 2/0 → 0/0 | 4/4 → 0/2 | 4/4 → 0/0 | 4/4 → 0/2 | PASS |
| Invoices | 5/0 → 0/0 | 5/4 → 0/2 | 5/4 → 0/0 | 5/4 → 0/2 | PASS |

The two candidate authorization reads are exactly one `GET /users/me` and one `GET /users/me/workspaces`. Reports retained one saved-preset read on fresh return in each build, separately from ordinary page reads. After the stale route return, ordinary reads were Settings 3 → 3, Reports 2 → 4 (baseline Dashboard had already warmed the main report query; candidate deliberately loads stale data on return), Invoices 5 → 5. Corresponding OPTIONS counts were 3 → 0, 3 → 0, 5 → 0. Each candidate completed its real primary resource read on stale return. There is no claim that every stale navigation emits fewer GETs.

Both viewports rendered the populated Reports response and an actual historical empty-date report (`POST /reports/time` returning 200, zero items/total); the empty Invoices response rendered its empty state. The Admin Settings, Reports and Invoices primary requests were separately intercepted for one controlled 900 ms delay followed by HTTP 503. Real explicit retry recovered the primary request (Settings uses “Try again”; Reports/Invoices use “Retry”). Persistent error toasts on the mobile layout were dismissed through the existing UI before explicit retry. A separate populated-invoice scenario created one real isolated draft (201), confirmed the list had one item and the exact draft reference link was visible cold and after fresh return in each viewport, then deleted it (204). The populated return produced 5 ordinary reads (including 1 invoice-list GET) at baseline and 0 at candidate. All four fixtures were cleaned up.

### User: real before/after request counts

The following counts were identical in the desktop and mobile viewports. Initial, navigation, profile status and external timer start/stop scenarios used the real isolated API. Successful empty and delayed/failed responses were controlled browser-route responses (exact API origin/path); preflight counts from interception scenarios are not compared with real traffic. The Profile callback entry was controlled; no real GitHub provider credentials or OAuth operation were used. The provider-connection status and explicit retry use the actual API. The fake-GitHub environment returned an expected 404 for the separate owner-discovery endpoint.

| Scenario | Endpoint(s) measured | Baseline → candidate | Status |
| --- | --- | ---: | --- |
| Initial populated Projects | GET /projects | 2 → 1 | PASS |
| Fresh Projects → Time Entries → Projects | GET /projects | 2 → 0 | PASS |
| Initial successful empty Projects | GET /projects | 2 → 1 | PASS |
| Fresh return with successful empty Projects | GET /projects | 2 → 0 | PASS |
| Stale Projects remount (after 30.5s) | GET /projects | 1 → 1 | PASS |
| Fresh Profile return | GET /github/connection | 1 → 0 | PASS |
| Explicit Profile Refresh status | GET /github/connection | 1 → 1 | PASS |
| Controlled Profile callback | GET /github/connection | 1 → 1 | PASS |
| Projects 1.5s delayed HTTP 503, then explicit Retry | GET /projects (503, then 200) | 2+1 → 1+1 | PASS |
| Profile HTTP 503, then explicit Retry | GET /github/connection (503, then 200) | 1+1 → 1+1 | PASS |

Timer verification used separate actual API calls to start/stop a test entry and then simulated the browser's hidden→visible lifecycle using bubbling visibility events (headless Chrome reported all tabs visible). Those external mutations are outside the browser read counts; the temporary entries were stopped and removed. A separate controlled response test covered access loss (current timer becomes null and visible projects become empty). It checked that the timer's elapsed state and inaccessible selected context cleared.

| Focus scenario | Current timer GET | Visible projects GET | Last-entry GET | Task-list GET | Status |
| --- | ---: | ---: | ---: | ---: | --- |
| Real external start | 1 → 1 | 2 → 1 | 1 → 0 | 1 → 0 | PASS |
| Real external stop | 1 → 1 | 2 → 1 | 1 → 1 | 1 → 1 | PASS |
| Controlled external start | 1 → 1 | 2 → 1 | 1 → 0 | 1 → 0 | PASS |
| Controlled external stop + access loss | 1 → 1 | 2 → 1 | 1 → 1 | 0 → 0 | PASS |

The task-list read after a legitimate real stop is required to resolve the eligible idle/last-tracked context, not an unrelated stale page refresh. The access-loss scenario confirms no inaccessible task-list read. Required timer GETs during ordinary user route changes are intentionally not counted as redundant ordinary Projects requests. Server access enforcement and auth scope transitions are covered separately by the API and component/store regression suites.

### Cross-origin Chrome check

A fresh browser context on each Admin origin issued two authorized `GET /users/me` requests with identical request URL and headers, spaced 6.5 seconds apart. Chrome CDP events confirmed:

| Metric | Baseline | Candidate | Status |
| --- | ---: | ---: | --- |
| Successful protected GETs | 2 (200) | 2 (200) | PASS |
| Actual OPTIONS responses | 2 (204) | 1 (204) | PASS |
| Max-Age on observed preflight | Absent | 7200 | PASS |

This is a controlled same-resource preflight comparison, not a claim that all browser preflights disappear.

### Acceptance result and trace evidence

**PASS — task 4.1.** Admin: six standard candidate cases and two populated-invoice candidate cases passed; eight matching baseline reference cases were captured (baseline is measured, not expected to satisfy candidate optimization assertions). User: 60/60 scenarios passed across both builds and viewports. Cross-origin browser preflight: both comparisons passed. Exact endpoint calls, response statuses, scenario assertions and the source capture selection are preserved in:

- [Admin desktop/mobile sanitized trace](reduce-redundant-api-requests/admin-browser-trace.json)
- [User desktop/mobile sanitized trace](reduce-redundant-api-requests/user-browser-trace.json)
- [Chrome preflight trace](reduce-redundant-api-requests/cors-browser-trace.json)

Only the successful replay/complete reference captures are selected in the consolidated trace sets; initial disk exhaustion, throttle and harness failures are described explicitly in the accompanying methodology. No change to production source was necessary to complete browser acceptance. Mobile is browser viewport emulation, not a physical device. Live third-party GitHub OAuth and physical focus changes were not asserted; controlled browser events exercise the specified application paths, real network reads and UI recovery. The earlier automated authorization tests remain the evidence for workspace/role changes and renewal failure.


## Automated request-count evidence (component/store level)

Counts below refer to calls to the existing transport client mocks using app QueryClient behavior; they are not browser network totals. The boundary is measured from successful completion, using controlled time and deferred promises.

| Scenario | Observed request calls | Evidence |
| --- | --- | --- |
| Admin overlapping eligible focus; skip through 59,999ms; eligible at 60,000ms | 1 profile + 1 memberships read for overlapping events, 0 extra before deadline, then 1 + 1 | `apps/admin-web/src/stores/auth.spec.ts`: coalesces a slow first focus |
| Admin active stale page with identical access, renamed user/workspace and reordered memberships | 1 initial page read; 0 more page reads, clears or invalidations over both completed focus checks | `apps/admin-web/src/stores/auth.spec.ts`: keeps even stale active page queries intact |
| Settings, GitHub status, Members route return | 1 initial resource read; 0 extra at 29,999ms; 1 new read at 30,000ms | `apps/admin-web/src/views/SettingsView.spec.ts`, `MembersView.spec.ts` |
| User Projects → Time Entries → Projects, empty and populated | 1 initial visible projects read, 0 extra at 29,999ms and on ordinary route return; 1 at 30,000ms and 1 on explicit retry | `apps/user-web/src/composables/time-entries/useTimeEntriesData.spec.ts`: shares Projects and Time Entries visibility data |
| External timer stop and project access loss within 30s | 1 current-timer, 1 visible-projects, 1 own-entry read; 0 task reads; inaccessible context cleared | `apps/user-web/src/composables/timer/useTopBarTimerSummary.spec.ts`: shares authoritative focus reads |
| External timer start | 1 current-timer, 1 visible-projects, 0 unrelated task reads | Same test |
| Profile fresh return → provider callback → explicit failed and successful retries | Status GET counts at each step: initial 1, fresh return +0, callback +1, each retry +1; status change invalidates timer cache | `apps/user-web/src/composables/profile/useProfileGithubConnection.spec.ts`: reuses the same authenticated profile status |

The tests also isolate different query scopes and verify obsolete authorization/timer/provider responses cannot overwrite a newer context. The protected request's server enforcement is unchanged.

## Final verification

The independent code review found four P1 issues during implementation: detached Profile status updates, stale timer reconciliation after a stop conflict, protected Admin route rendering under outdated role claims, and stale Members reads following a detached mutation. Regression fixes were rechecked against the final implementation; no unresolved P0/P1 findings remained. The Admin suite also covers fresh-route saved-preset reconciliation and GitHub installation verification without invalidating unrelated data.

| Check | Result |
| --- | --- |
| `pnpm typecheck` | PASS — 11/11 Turbo tasks |
| `pnpm lint` | PASS — 11/11 tasks, no errors; existing Vue test-component warnings |
| Admin and User production builds | PASS — 5/5 tasks; Vite chunk-size warnings |
| `pnpm api:e2e:docker` | PASS — 45 files / 634 tests |
| Strict OpenSpec validation | PASS |
| `pnpm test` initial root run | 10/11 tasks; two timeouts in unchanged `ReportsTable.spec.ts` while other suites, builds and lint were running concurrently; independent Admin suite and the final focused reconciliation tests had passed |
| `pnpm test` isolated rerun | PASS — 11/11 Turbo tasks and 5/5 CI target-detection tests; Admin 120 files / 1,637 tests, User 63 files / 818 tests, API 55 files / 895 tests |

The original native-browser blocker was addressed with isolated Chrome for Testing in Docker; the subsequent browser evidence above is separate from component/store tests.

The isolated rerun passed both previously timed-out ReportsTable tests without changing those tests or their timeouts. All automated checks passed.

## Follow-up after consensus review — 2026-12-18

The original comparisons above use the clean specification-only HEAD as the production-code baseline. HEAD and the comparison base differ only in OpenSpec files. The post-review candidate remains uncommitted. Its exact changed app/package files and SHA-256 checksums are recorded with the results in [post-review-browser-trace.json](reduce-redundant-api-requests/post-review-browser-trace.json). Manifest SHA-256: `d92ae8504387f86185dd40a86ea6f3ef86ff0c0575c23bcc6bf0ee05484af672`.

The follow-up corrected session replacement before refresh (including the shared API-client rotation), inconsistent authorization pairs and switched context, project visibility history across Time Entries remounts, provider-dependent timer caches, Members role reconciliation and failed replacement of an initial load. A real keyboard-focus regression was also found and corrected: the Time Entries project filter stays enabled when a successful same-scope list exists and a background visibility read begins. Initial loading still disables the filter. Existing layout and PrimeVue components are unchanged.

| Check | Final result |
| --- | --- |
| Root typecheck, lint and test | PASS — 11/11 Turbo tasks each; 5 CI target-detection tests |
| Admin tests | PASS — 120 files / 1,647 tests |
| User tests | PASS — 63 files / 823 tests |
| Shared frontend tests | PASS — 47 files / 453 tests |
| API unit tests | PASS — 55 files / 895 tests (unchanged API implementation) |
| Admin and User production builds | PASS — 5/5 Turbo tasks |
| Strict OpenSpec validation | PASS |
| Admin Chrome for Testing candidate | PASS — six standard and two populated-invoice cases (desktop/mobile) |
| User Chrome for Testing candidate | PASS — 30/30 scenarios (desktop/mobile) |
| Browser regression: another tab's replaced credential, fresh Admin focus | PASS — both viewports, local login redirect, replacement preserved, zero refresh calls |
| Browser regression: Time Entries and Projects keyboard focus during authoritative visibility refresh | PASS — both pages, both viewports; Reports keyboard focus also retained during stale unchanged-authorization focus |
| Browser regression: revoked project visibility followed by Time Entries remount | PASS — both viewports, revoked rows hidden and no duplicate visible-project GET |
| Running API CORS recheck | PASS — allowed preflight 204 with Max-Age 7200, unlisted origin no grant, protected unauthenticated GET 401 |

The browser recheck used a new isolated PostgreSQL test database, real seeded API, and Chrome for Testing 161.0.8219.4. Temporary Vite host allowlisting and separate isolated API processes resolved initial harness access and login throttling failures. For the keyboard checks, visibility events bubble to the real focus listener and the final User run starts from a freshly restarted Vite server to include the filter fix. The final candidate traces include the actual preflight-independent request counts; baseline reference captures remain above. The previously run API Docker E2E suite (634 tests) was not repeated after the frontend-only review fixes. The API CORS production source matched the earlier isolated build byte-for-byte. Live third-party OAuth, a physical mobile device and OS-level focus changes were not tested; controlled provider callbacks and visibility events are labeled in the trace. No design layout or style was changed.

## Follow-up after second consensus review — 2026-12-18

The second follow-up resolves seven P1 findings in the existing candidate: shared bootstrap and refresh responses from a superseded credential, Admin focus redirection on lost session ownership, inconsistent Members/Projects read pairs after a mutation, project visibility revocation while Time Entries remains mounted or is detached, delayed GitHub disconnect confirmation, a skipped timer visibility query, and an invalid manually selected idle timer context. Independent targeted reviews also identified and verified corresponding fixes for workspace-switch credential ownership and a stale timer wave that could bypass the shared visibility cache.

The final candidate's 51 changed app/package files (relative to the specification-only HEAD, including the earlier implementation follow-up) are identified by SHA-256 in [second-review-browser-trace.json](reduce-redundant-api-requests/second-review-browser-trace.json). Manifest SHA-256: `0cd8aad37e5d021d6486229eff59716ca7d1f217e1c52f3598bce0eff4a5cb42` (canonical JSON of the revision object, excluding its own `sha256` field). The previous acceptance and follow-up traces remain historical evidence. No new UI layout, styles, API implementation, or dependency changes were introduced by this second follow-up.

| Check | Final result |
| --- | --- |
| `pnpm typecheck` and `pnpm lint` | PASS — 11/11 Turbo tasks each; existing lint warnings |
| `pnpm test` | PASS — 11/11 Turbo tasks; 5,165 package tests and 5 CI target-detection tests |
| Admin / User / shared frontend suites | PASS — 1,653 / 837 / 466 tests respectively |
| Admin and User production builds | PASS — 5/5 Turbo tasks; existing bundle-size warnings |
| Strict OpenSpec validation and `git diff --check` | PASS |
| Admin general and populated invoice Chrome cases | PASS — 8/8 |
| User general Chrome scenarios | PASS — 30/30 |
| Admin Members paired failure, recovery and cache isolation | PASS — 2/2 viewport cases; 26 assertions |
| Admin and User credential replacement during bootstrap / Admin focus renewal | PASS — 12/12 browser cases |
| Mixed-page and detached Time Entries revocation / delayed Profile confirmation | PASS — 6/6 browser scenarios |
| Timer project-filter, manual draft, task and project loss | PASS — 8/8 browser scenarios |
| API CORS and protected unauthenticated request recheck | PASS — allowed preflight 204, Max-Age 7200, unlisted origin no grant, protected GET 401 |

In total, 66/66 selected browser cases passed on desktop (1440×900) and mobile (390×844) Chrome for Testing 161.0.8219.4. The Members tests simulate the successful mutation and a failed parallel read without forwarding the write, and verify the late sibling response cannot replace the reconciled pair. The visibility tests preserve the unaffected rows and backend pagination during the forced own-list read, then accept the fresh authorized server result. Profile uses real browser navigation and controlled confirmation. The timer uses controlled project/task visibility responses and a fresh desktop context for the project-loss scenario; the original harness incorrectly expected an immediately reselectable task after it had just simulated that task disappearing. The corrected setup exercised the revocation behavior successfully; this is noted in the trace. Separate isolated browser contexts and controlled responses distinguish these edge cases from actual API mutation tests. No external OAuth login, real third-party membership mutation, physical mobile device, or native OS focus change was verified.

The API production source remains byte-for-byte identical to the earlier verified build. The earlier Docker E2E result (634 passing tests) remains applicable evidence; it was not rerun for these frontend-only fixes. Root tests, builds, typecheck, lint and strict validation have been rerun on the final working tree. Targeted independent reviews completed; a new full consensus review was not requested or run.

## Follow-up after third consensus review — 2026-12-18

The third follow-up resolves the six P1 findings from the repeated specification review: denied project-task queries must not continue displaying cached tasks; a focus wave must not accept a visibility request started before that wave; a failed same-wave visibility read must not trigger a second read; a failed workspace switch must not suppress a valid detached Members mutation reconciliation; ordinary Admin membership reads must not hide an effective access change from the next authorization check; and refresh and workspace switch must not concurrently consume the same single-use refresh token.

The associated session safeguards prevent an obsolete tab from revoking or deleting a newer credential, reject delayed profile and membership responses after session replacement, and redirect User SPA to login after actual authorization loss. A targeted independent recheck found another stale derived timer-options cache, now corrected with cache eviction, active picker clearing and a request-generation guard against late GitHub options. Additional regressions distinguish authoritative task denial (403/404) from transient failure (503) in the Time Entries create flow and prevent the task filter from suggesting revoked-project tasks even when own historical entries remain authorized by the backend. The final targeted independent recheck reported no new blocking findings in the affected paths. This was not another full consensus review.

The 65 changed app/package files in the final uncommitted candidate are identified in [third-review-browser-trace.json](reduce-redundant-api-requests/third-review-browser-trace.json). Manifest SHA-256: `e0a7ab7631173e94a4e5572889f7d82abe46a44f27260f3a999bf76a584b676f` (canonical JSON of the revision object, excluding its own `sha256` field).

| Check | Result |
| --- | --- |
| Root typecheck and lint | PASS — 11/11 Turbo tasks each; existing lint warnings, no errors |
| Root test | PASS — 11/11 Turbo tasks; 5,220 package tests and 5 CI target-detection tests |
| Admin / User / shared frontend tests | PASS — 1,661 / 864 / 486 tests |
| Admin and User production builds | PASS — 5/5 Turbo tasks; existing bundle-size warnings |
| API E2E (isolated migrated and seeded PostgreSQL database; host API test runner) | PASS — 45 files / 634 tests |
| Strict OpenSpec validation and `git diff --check` | PASS; no unchecked tasks |
| Admin general and populated invoice Chrome cases | PASS — 8/8, 74 measured steps |
| User general Chrome scenarios | PASS — 26/26 (controlled timer transitions) |
| Admin detached mutation, failed switch and ordinary rotation membership access change | PASS — 4/4 |
| Admin/User old-tab signout and delayed User profile write | PASS — 6/6; no obsolete logout request, replacement preserved, login redirect verified |
| Time Entries visibility, historical task filters and detached Profile confirmation | PASS — 8/8 |
| Projects/task denial, active and reopened timer pickers, overlapping focus waves, same-wave failure/recovery | PASS — 10/10 |
| API CORS live recheck | PASS — allowed preflight 204, Max-Age 7200, unlisted origin no grant, unauthenticated protected GET 401 |

A total of 62 selected browser cases passed on Chrome for Testing 161.0.8219.4 (desktop and mobile viewport). General route checks were captured during this correction round before the last targeted picker and session-ownership changes; the relevant targeted regressions were rerun after those changes. Initial browser harness attempts were corrected when Vite served an obsolete module, a toast intercepted a dialog-close action, and a late-PATCH harness tried to sign out after local authorization had already been lost. The final reruns checked the fresh module and actual login redirect. All final automated checks above were run against the final source tree. The four real-timer general scenarios from the prior round were not repeated in the 26-case general User run; current controlled timer edge cases and the fresh API E2E run supplement that prior evidence. No live external OAuth, actual provider or membership mutation, physical mobile device, or native OS-level focus transition was tested. The isolated verification database and processes were stopped after testing. No design layout or style changes were made.

## PR #679 review follow-up — 2026-12-18

Verified on `spec/651-reduce-redundant-api-requests`, HEAD `88624e18` plus the uncommitted follow-up diff. The scope is the six accepted review recommendations: OpenSpec/shared-auth alignment, documented authorization counters, typed project-task keys, removal of the unused error-version snapshot, neutral fail-closed shell status, and targeted disconnect/refetch regressions. No API or authorization policy, retention limit, or freshness window was changed.

| Check | Result |
| --- | --- |
| Root `pnpm lint` | PASS — 11/11 Turbo tasks, existing warnings only |
| Root `pnpm typecheck` | PASS — 11/11 Turbo tasks |
| Root `pnpm test` | PASS — 11/11 Turbo tasks; 5,399 package tests and 5 CI target-detection tests; admin-web 1,688 and user-web 989 tests |
| Strict OpenSpec validation / task checklist / `git diff --check` | PASS |
| Independent targeted review | PASS — no actionable regression identified |

### Local browser acceptance

Chrome for Testing 149.0.7827.55, local API `http://localhost:3000` (readiness OK), Admin `http://localhost:5174`, User `http://localhost:5173`; existing authenticated test sessions. No real writes or provider disconnect were sent. The authorization failure was controlled by aborting only the profile GET and dispatching the application's focus event after the freshness window elapsed; the route was unblocked and the normal request retried immediately afterward.

| Scenario | Expected | Actual / evidence | Result |
| --- | --- | --- | --- |
| Admin Reports, stale focus and failed profile read | Protected Reports view unmounted; neutral status shown; no stale protected rows | `/reports`, `resultsVisible: false`, sole main status `Page content is hidden until your access is verified.`; profile GET aborted, memberships GET returned 200 | PASS |
| Admin Reports, retry after network route restored | Same route shows authorized Reports again and removes neutral status | `/reports`, `blocked: false`, `resultsVisible: true` without reloading | PASS |
| User Time Entries and top-bar timer options | Existing entries render, timer picker opens, authorized project task choices load | Populated Time Entries and timer dialog rendered; the selected task and another available task plus New task option were present | PASS |
| User dialog dismissal and subsequent entry editing | Dialog closes normally and edit flow opens | Chrome reported `visibilityState: hidden`; the dialog was caught in simultaneous enter/leave CSS transition classes. Reopened the page without saving. A complete interactive edit/cancel scenario could not be confirmed | BLOCKED — background tab/transition limitation |
| User Profile external GitHub Disconnect and old-scope refetch races | Safe operation ownership and no stale data returned | Real provider mutation intentionally not attempted; focused automated regressions cover stale disconnect success/failure, newer operation ownership, and old-scope refetch | BLOCKED for real-provider/browser race acceptance; automated tests PASS |

Admin evidence: sanitized DOM/network observations above from `/tmp/gitiempo-679-reports-browser-check.log` (local temporary log, not committed). Test logs: `/tmp/gitiempo-679-followup-{lint,typecheck,test}.log`. The neutral status is an additive access-gate state, absent as a standalone frame in `GITiempo.pen`; the approved Admin Reports and standalone access-screen structure remains unchanged, with no PrimeVue-driven deviation. No physical mobile or independent mobile viewport acceptance was performed for this follow-up. API E2E and production builds were not rerun because this round has no API or shared runtime implementation diff. pnpm reported the existing node_modules/lockfile mismatch.
