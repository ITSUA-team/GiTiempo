# Verification for issue #634

Base revision `9ad8190e` on `fix/634-admin-clear-filters`, with the #634 worktree changes. Browser environment is isolated local Chrome at localhost:5174, using the Firebase Auth Emulator and local API. Existing seeded Admin and PM identities were used.

## Automated checks

| Check | Result and evidence |
| --- | --- |
| Focused Dashboard and button | PASS, 81 tests in `634-dashboard` |
| Focused Time Entries | PASS, 43 tests in `634-time2` |
| Focused Invoices | PASS, 72 tests in `/tmp/634invtest4` |
| Shared saved-report contract | PASS, 17 tests in `634-shared` |
| Typecheck and workspace lint | PASS in `634-results`. The initial lint log includes one new attribute-order warning. The fixed Time Entries template was checked again with scoped ESLint. The ReportsTable test has a pre-existing multi-component warning. |
| Sequential workspace tests and root test | PASS in `634-results` and `634-root`, including 1,330 admin-web and 808 user-web tests |
| Isolated API E2E | PASS, 39 files and 527 tests in `634-e2e`, including all 18 saved-report tests for compatibility and strict writes |
| Strict validation and whitespace | PASS on final artifacts |

## Browser checks

Evidence names without absolute paths refer to the local `~/task-artifacts/634/` directory.

| Scenario | Expected | Result |
| --- | --- | --- |
| Admin on six pages and PM on four permitted pages at 1440, 640 and 375px | Reset hidden at defaults and for whitespace, one for no matches, Enter clears and restores search focus | PASS, 30 observations in `634-admin-browser` and `634-pm-browser`. Desktop action height 38px and mobile 44px. Desktop and mobile screenshots use `gi634-*` names. |
| Dashboard sort and combined search/date | Newest first restored with no extra fetch | PASS in `634-deep-results`. The preview toggle was verified in the follow-up below. |
| Members role/search and Projects Hours/search | Clear locally without extra requests, keep open eligible member editor and retain Projects Tracked | PASS in `634-deep-results`. In-flight member save guard covered by integration tests. |
| Reports design parity | One reset, aligned Billable % and approved label | PASS for browser geometry and local design preview. Native Pencil render remains BLOCKED by unavailable editor connection. Approximate layout evidence is `g634preview.png`. |
| Time Entries and Invoices date-only clear, combined clear, failure, Retry and delayed response | Keep the selected project or Ungrouped view, retain one reset through an error and discard stale results | PASS in `634-deep-results` and the `gi634-*-error.png` screenshots. The invoice grid stacked at 772px and showed equal columns at 832px. |
| Pending picker draft and reload | Clear a partial date, verify Cancel does not restore it, and start a fresh list after reload | PASS in `634-pending-results` for both lists. |
| Reports Hours and Billable % | Any, 8h+ and 40h+ only. Below 50% fits open and selected. | PASS in `634-report-results` and `634-mobilefit-results`. Desktop 150px column and selected value 100px wide with no overflow. Mobile option 124px and control 132px with no overflow. |
| Saved Reports and CSV/PDF | Preserve selected preset, dates, grouping and collapse. Update totals and retain expanded descendants in exports. | PASS in `634-report-results`, `gi634-preset-before.png`, `gi634-preset-after.png` and `gi634-download-before/` and `gi634-download-after/`. Total changed from 10h tracked and 7h 45m billable (78%) to 16h 15m and 12h 30m (77%). Summary cards remained at 16h 15m and 77%. Reopening restored 8h+ and the 78% total. The temporary preset was removed. |

The browser action matches the design's brand text, placement and responsive sizing. Existing navigation and date control differences between the app and Pencil remain outside the filter reset. No PrimeVue-specific styling exception was needed for the reset. Native rendering is still unavailable.


## Task 6.3 follow-up on 2026-12-17

Authenticated local Admin in an isolated Chrome session on base revision `9ad8190e` with the #634 worktree changes. Verified the API at `localhost:3000`, both Firebase clients at `127.0.0.1:9099`, and `gi_tiempo` in `gitiempo-local-postgres`, published only on `127.0.0.1:5432`. PostgreSQL reported `172.17.0.2`, which matched the container's local bridge address.

| Scenario | Expected and observed result | Evidence |
| --- | --- | --- |
| Time Entries page-two reset | PASS. Task search returned 21 matches. From page two, Enter on Clear filters cleared search, restored search focus, and issued one unfiltered page-one request for Internal Platform. | `634-63-pages`, `gi634-63-time-entries-page-two.png`, `gi634-63-time-entries-reset.png` |
| Invoices page-two reset | PASS. Draft returned 21 Ungrouped invoices. Selected one invoice on page two. Reset restored default filters and search focus, retained Ungrouped, cleared selection, and issued one page-one request. | `634-63-pages`, `gi634-63-invoices-page-two.png`, `gi634-63-invoices-reset.png` |
| Dashboard preview | PASS. Five of six rows initially displayed, View all showed six, and Show less restored five. Filtering while expanded reduced the feed to two and hid the toggle. Reset restored the five-row preview without a new API call. | `634-63-dashboard`, `gi634-63-dashboard-expanded.png`, `gi634-63-dashboard-reset.png` |
| Member save in flight | PASS. With a five-second browser request delay, saving Alice's assignment to a temporary project disabled Clear filters, search, and Bob's editor. The existing search and Alice's open editor stayed intact. The controls became available when the response settled. | `634-63-member`, `gi634-63-member-pending.png`, `gi634-63-member-settled.png` |

Created 14 time entries, 20 invoices, and two projects to supplement existing fixtures. The browser save added one temporary project assignment. Deleted all temporary rows by their tracked IDs and verified zero remained. Alice's original Demo Client and Internal Platform assignments were confirmed. Evidence includes `634-63-created`, `634-63-ledger.json` and `634-63-cleanup`. The UI and automated test code were unchanged during this follow-up.

## Final review corrections on 2026-12-17

Verified the corrected #634 worktree on base revision `9ad8190e` in isolated local Chrome at `localhost:5174` as Admin. Browser measurements below supersede the earlier 98 px button width. Native Pencil rendering remains unavailable.

| Correction | Result and evidence |
| --- | --- |
| Time Entries member and Reports project/member autocomplete | PASS. Reset replaces the affected autocomplete instances and clears their suggestion state. PrimeVue 4.5.5 queues completion for 300 ms and does not clear that timer when the field blurs or unmounts. In six desktop and mobile browser cases, Enter activated reset 26–66 ms after typing. The old popup stayed closed, focus returned to search, and fresh typing produced suggestions. Evidence is `634-review-browser.json` and `gi634-review-{time-entries,reports}-*.png`. |
| Members retry draft | PASS. Reset restores only filter values and leaves the pending assignment draft available until the editor closes. In Chrome, one simulated removal succeeded and the second failed. After reset and resize from 1440 px to 375 px, the remounted editor retained both draft removals. Save retried only the failed removal and closed the editor. Chrome intercepted all three assignment writes before they reached the API. Evidence is `634-review-browser.json` and `gi634-review-member-retry-draft.png`. |
| Clear filters width | PASS. Chrome measured 104 × 38 px at 1440 px and 104 × 44 px at 375 px. Evidence is `634-review-browser.json` and `gi634-review-width-{1440,375}.png`. |

The focused admin-web run passed all 175 tests across eight files, including the new fake-timer autocomplete regressions and the partial-save responsive remount regression. Admin-web typecheck passed. Admin-web lint passed with only the pre-existing `ReportsTable.spec.ts` warning. Strict OpenSpec validation and `git diff --check` passed. The prior API E2E results above are unchanged. This frontend follow-up did not require a new API E2E run.

## Integration with main on 2026-12-17

The merge combines `369236d0` with `cb2e7aac`. The earlier browser results apply to #634 before this merge.

- Projects reset keeps the selected organization context and restores page one of its locally filtered list.
- Reports reset clears both scope multi-selects and their searches, and cancels pending member autocomplete and preset identity reconciliation. A scope reset uses the existing report query and cache. Search, member and aggregate criteria clear locally. Dates, grouping, collapsed groups and preset selection stay in place, with the baseline used to compute Unsaved.
- At initial integration, Pencil returned an empty Page 1 for each of the three Git revisions and could not find the approved frame IDs. See the structural resolution below.
- The integration run passed 1,643 admin-web tests. Its single failing test used Vue wrapper identity in an assertion. The corrected ReportsView suite passed all 36 tests, and the focused merge regressions passed all 7 tests. User-web passed 808 tests, shared passed 972, web-shared passed 451, and the focused Projects, Organizations and Reports API suites passed 105.
- Admin-web, user-web, shared and web-shared typecheck and lint passed with warnings only. Strict validation passed for this change. The unchanged incoming Projects and Reports OpenSpec changes reported four and two requirement-length warnings, respectively, under strict validation.

## Post-migration integration acceptance on 2026-12-17

Revision `369236d0` with `cb2e7aac` in the merge index and `GITiempo.pen` unresolved. Real Chrome sessions used the Admin SPA at `http://localhost:5174`, the API at `http://localhost:3000`, and seeded Admin and PM identities in the local Firebase Auth Emulator. The user had already applied migrations 0037 and 0038 and restarted the API and SPA. The API reported zero compilation errors, successful Nest startup and readiness with PostgreSQL connected. Vite reported ready on port 5174. The current startup sections showed no unhandled exceptions. [Startup evidence](/tmp/gitiempo-634-accept/startup.txt).

| Scenario | Expected and observed result | Evidence |
| --- | --- | --- |
| Projects as Admin at 1440px and 375px | PASS. Alpha organization scope excludes Beta and ungrouped rows. Whitespace leaves the reset hidden. From page two of 21 matching projects, Enter restores page one and search focus, keeps Alpha selected and makes zero project or organization reads. A zero-match search keeps one reset available. Ungrouped shows the original ungrouped projects. | [Project checks](/tmp/gitiempo-634-accept/projects.ndjson) |
| Projects scope failure as Admin at 375px | PASS. A browser-injected 503 loading Beta preserves its selection. Retry restores the same Beta project list after the failure clears. | [Projects retry](/tmp/gitiempo-634-accept/projects-admin-retry-375.png) |
| Projects as PM at 1440px and 375px | PASS. Both visits redirect to the 403 page, consistent with the Admin-only route. | [PM mobile access](/tmp/gitiempo-634-accept/projects-pm-forbidden-375.png) |
| Reports preset as Admin and PM at 1440px and 375px | PASS. The saved preset applies two organization and two project IDs. Reset restores the wider authorized results and updates tracked time from 18h to 34h 15m for Admin and 33h 15m for PM. It preserves the date range, Project → Member grouping, collapsed group and the selected preset. Unsaved appears without a preset write. Search-only reset issues no report request. Enter restores search focus and the button measures 104 × 38px on desktop and 104 × 44px on mobile. | [Reports checks](/tmp/gitiempo-634-accept/reports.ndjson) |
| Reports scope failure as Admin at 375px and PM at 1440px | PASS. Browser-injected 503s leave Retry and Clear filters available and disable export. Keyboard Retry restores the original narrow scope. Clear filters after a separate injected failure recovers the wider scope. | [Admin error state](/tmp/gitiempo-634-accept/reports-admin-retry-375.png), [PM error state](/tmp/gitiempo-634-accept/reports-pm-retry-1440.png) |
| Reports pointer Retry as Admin at 375px | FAIL while the error toast is visible. The toast overlays the inline Retry button and still receives pointer hits after six seconds. Keyboard Retry passes, and dismissing the toast restores pointer Retry. | [Pointer hit test](/tmp/gitiempo-634-accept/reports.ndjson), [Diagnostic screenshot](/tmp/gitiempo-634-accept/reports-admin-retry-pointer-diagnostic.png) |
| Focused API E2E | PASS, 127 tests across seven suites covering organization CRUD, RBAC, conversion, migration backfill, project association, Reports and saved reports. A disposable PostgreSQL container listened on `127.0.0.1:32768`. The guard queried and confirmed `current_database() = gitiempo_e2e_merge634` before preparation and again before tests. The isolated test directory had no development `.env`. The disposable container was removed after the run. | [API E2E log](/tmp/gitiempo-634-merge-e2e/run.log) |

Fixture cleanup removed one saved preset, two time entries, two tasks, 22 projects and two organizations by their tracked IDs. Queries confirmed zero rows for the fixture IDs and the original counts of one workspace, zero organizations, three projects, four tasks, 12 time entries, four project assignments and zero saved reports. [Cleanup record](/tmp/gitiempo-634-accept/cleanup.json).

## Pencil conflict resolution

- PASS for structural validation. Incoming main was the foundation. The merge preserved the updated Projects organization avatars, tag bar and context controls and reapplied the #634 Hours examples and reset actions. Main's removal of the GitHub Workspace Access card from Settings was preserved. The three affected Reports examples now depict the documented organization and project multi-selects alongside the approved reset. The other #634 frame edits were carried over as approved.
- The candidate retained Pencil format 2.28, all 30 top-level frame IDs in their original order, 9,954 unique node IDs, 26 variables, and all 26 component references and overrides. The archived originals match their three pre-resolution Git blobs. The repository file matches the approved candidate byte for byte at blob `30ff21354654103297541222463bd327b2b9d1d9`. [Archived revisions and candidate](/home/oleh/task-artifacts/634/design-merge), [Structural validation](/home/oleh/task-artifacts/634/design-merge/validation.txt).
- Native Pencil visual verification remains blocked. The editor opened the candidate as an empty Page 1 and could not find the target frame IDs. The user approved the structurally validated candidate with that limitation. Desktop and mobile parity still need visual review in a compatible Pencil editor.
- The mobile Reports pointer Retry issue remains open. At 375 px, the error toast overlays inline Retry until dismissed. Keyboard Retry and pointer Retry after dismissal passed in local browser acceptance.
