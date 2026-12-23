# Issue #652 — batch User Projects task reads

Date: 2026-12-23. Branch: `spec/652-batch-user-project-tasks`. Baseline revision: `72ff2d11a4cceeb8289a18552771870867ee1de1`. Candidate: that revision with the uncommitted implementation diff. Scope: the two criteria in the [proposal](../../openspec/changes/batch-user-project-tasks/proposal.md). The issue's reported 11 requests are the baseline for AC1; a separate instrumented baseline run was not performed.

Follow-up: [review remediation and candidate-specific QA](batch-user-project-tasks/review-fixes.md). The evidence below describes the original implementation, not the later fix diff.

## Environment

- macOS host, Node 24.19.0, pnpm 10.34.9.
- Isolated PostgreSQL 16 Docker container (`gitiempo-652-qa-db`); separate migrated and seeded databases for API E2E and browser/API acceptance. No developer, staging or production database was used.
- Real Nest API and Vite user-web served on dedicated local ports 55692 and 55673. Test-only Firebase authentication and fixture users. No real provider authorization or external integration writes.
- Headless Chromium in the Playwright `v1.66.1-noble` container, using Chrome DevTools Protocol (CDP) with clean browser contexts. Desktop 1440×900 and mobile 390×844 viewports. No personal browser profile. The mobile measurement is a responsive browser viewport, not a physical-device test.
- Browser fixture: 11 active projects, two inactive projects, one active project with no tasks. Timing and failure controls intercepted only the intended local API read. Browser mutation tests used the isolated fixture and did not submit real timer or time-entry writes.

## AC1 — one task-list request

Network evidence: [sanitized browser results](batch-user-project-tasks/browser-results.jsonl). Counts exclude preflight, authentication and unrelated routes. The expected initial task request is a single authenticated POST covering exactly the active IDs; discovery stays separate.

| Scenario | Expected | Actual, desktop and mobile | Result |
| --- | --- | --- | --- |
| Populated cold Projects | One discovery and one batch; no individual task GET | 1 GET /projects, 1 POST /tasks/batch-read (11 IDs, 200), 0 GET /projects/:id/tasks. Tasks and empty group rendered in both layouts. | PASS |
| Delayed cold batch | No premature populated rows; same request count after resolution | Held the batch; task row absent while pending, then rendered after release (11 IDs, 200), 1 discovery, 0 individual reads. | PASS |
| First batch fails, explicit retry | Show failure instead of empty success; one batch retry; no individual fallback | Injected 503, task row absent, Retry visible. Retry returned 200 with 11 IDs. 2 discoveries, 2 batch attempts, 0 individual reads. | PASS |
| Focus and task edit during pending read | Recheck visibility, use batch transport; replace only affected stale data | Cold batch 11 IDs, focus batch 11 IDs and affected-project replacement batch 1 ID, all 200; 2 discoveries, 0 individual GETs. See AC2. | PASS |
| Fresh return, stale return, focus subset, empty or inactive-only discovery, local filters | Reuse fresh lists; request only required keys; skip unnecessary reads | Composable and ProjectView tests assert exact ID sets, call counts, returned ordering, empty and failed states. | PASS (automated) |

The artificial failure's network record has no CDP response status because the failure was synthesized at the Fetch layer; the actual injected status was 503. All successful batch responses came from the running API.

API E2E compares batch results by project/task ID with existing default individual results across roles, assignments and own-time access, including empty and unavailable groups, invalid input, authorization changes, database failure and unchanged individual-route behavior. Snapshot SQL statement-count assertions for 1, 11 and 50 project IDs passed. An actual HTTP batch with 11 IDs returned 11 result groups, including an empty group. A 1,170,016-byte valid-shaped JSON body exceeded the current API limit and returned HTTP 413 with the safe message `Request body is too large`, rather than truncation or a generic 500. This prompted the narrow body-parser exception mapping and its regression tests. The ordinary one-ID authenticated HTTP request matching the new Bruno example returned 200. Bruno CLI was not available, so the equivalent request was sent directly.

## AC2 — cache reconciliation and existing consumers

| Scenario | Actual | Result |
| --- | --- | --- |
| Existing edit during stale batch, desktop and mobile | Hold an already-read focus batch response; edit a real task (PATCH 200); release the old payload. The edited title remains and is visible after navigating to Time Entries and back to Projects. The replacement reads only the affected project. | PASS |
| Timer and Time Entries pickers, desktop and mobile | Both existing task selectors display and select the renamed task by label. One cold Projects batch in each trace; the two individual GETs subsequently recorded belong to explicit picker use/navigation, outside the cold Projects request budget. | PASS |
| Timer and Time Entries empty, delayed and failed states, desktop and mobile | 12/12 cold-route scenarios passed. Empty timer shows no existing active tasks; empty manual-entry task dropdown offers only New task. Delayed read disables the task input until the response, then the renamed task can be selected. Injected HTTP 503 surfaces the error. | PASS |
| All four mutation types and both completion orders | Focused tests cover create, edit, close, delete, stale success/error, single-project replacement, unaffected sibling, 409 and remount. | PASS (automated) |
| Scope and access changes, picker and timer ownership | Regression tests cover same-session relogin, scope narrowing, unavailable/disappearing projects, corrective visibility discovery, access grants, warm and cold pending reads, failed refresh, unchanged sibling and lookup reconciliation. | PASS (automated) |

The browser mutation evidence asserts the real PATCH success, old response held, and updated title after returning. The additional cold Time Entries route picker scenarios verify independent individual-read behavior: no batch request, one discovery and two individual task reads per scenario (including the initial idle context read). Batch-slice waiting and cache-sharing races are covered by the automated consumer tests. Initial browser harness attempts hit the normal login throttle (429), included an incorrect expected task title after the edit, or selected an unrelated overlay. The final controlled reruns used paced logins, the actual edited title and the correct task overlay; all required scenarios passed without changing application limits. No timer start/stop or time-entry changes were submitted by the picker acceptance checks. Existing tests additionally cover the affected workflows.

## Automated verification

| Check | Result |
| --- | --- |
| `pnpm typecheck` | PASS — 11/11 Turbo tasks |
| `pnpm lint` | PASS — 11/11 Turbo tasks; existing warnings |
| `pnpm test` | PASS — 11/11 Turbo tasks. Shared 1,096, API 1,034 (6 skipped), user-web 1,075, admin-web 1,731, web-shared 518, web-config 27, chrome-ext 268 tests passed; the root command also completed its other configured tasks. |
| `pnpm api:e2e:docker` | BLOCKED — Docker buildx could not write its activity file under the host user's Docker directory (sandbox permission). |
| Equivalent isolated API E2E run | PASS — final candidate: 49 files / 668 tests using the repository E2E database guard, migration, seed and test command against the dedicated PostgreSQL 16 container. |
| Final API E2E after body-parser correction | PASS — projects/tasks E2E 50 tests; exception-filter unit tests 8 passed. The actual oversize HTTP request returned 413. |
| OpenAPI export | PASS — package's Nest build and export workflow with explicit isolated test environment; verified generated batch operation and preserved individual routes. The root Turbo export lacked the test environment; the package workflow succeeded. |
| `openspec validate batch-user-project-tasks --strict` | PASS |

The full isolated suite was rerun after the narrow 413 correction and passed on the final candidate. The earlier complete run passed 667 tests before that correction. No dependency or data migration is required. Historical cross-app browser acceptance is recorded in [issue #651 QA](reduce-redundant-api-requests.md). Admin-web and Chrome extension regression suites pass in this run; their independent browser workflows were not repeated because #652 does not modify those apps. Deploy the additive API before user-web as described in the design.

