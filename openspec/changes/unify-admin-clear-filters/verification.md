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
