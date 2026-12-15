# Tasks

## 1. Shared and API

- [x] 1.1 Narrow the shared saved-report Hours enum. Test supported values, omitted default, strict gt0 rejection and stored gt0 fallback preserving all other valid fields in saved-reports.spec.ts.
- [x] 1.2 Exercise legacy storage through the API and assert create and configuration update reject gt0 without mutation. Verify rename and supported writes still work.
- [x] 1.3 Regenerate packages/shared/openapi.json following apps/api/AGENTS.md build guidance. Inspect request and response enums for removal of gt0 and unrelated drift.

## 2. Admin web

- [x] 2.1 Inspect Admin Reports V2 and reproduce label and footer behavior on the Reports page. Capture baseline layout, filters, raw durations and expected weighted totals.
- [x] 2.2 Remove gt0 from ReportsTable options, frontend validation and group predicate. Replace obsolete component fixtures. Assert exact options and selection/reset in each viewport branch, inclusive 8h and 40h boundaries, retained children and empty results.
- [x] 2.3 Test opening a normalized legacy preset in ReportsView, clean saved state, preserved grouping and scope, and saving supported changes.
- [x] 2.4 Size the Billable % column consistently across metadata, filter, body and footer. Trial 150px locally and verify the PrimeVue selection and overlay.
- [x] 2.5 Add view-model and component tests for unequal groups, rounding, zero duration, filtered subtotals, collapse and unchanged summary cards. Investigate any mismatch before changing arithmetic.
- [x] 2.6 Correct the inconsistent PDF test fixture and exercise CSV and PDF generation from the same filtered groups. Compare expanded descendants, subtotals and formatted totals with the table before and after collapse.

## 3. Documentation and verification

- [x] 3.1 Update the Reports section in docs/ui/pages-admin.md for the Hours choices and filtered footer scope. Leave Projects unchanged.
- [x] 3.2 Check the real Reports page on desktop, tablet and mobile. Record evidence for Below 50% open and selected, alignment, scrolling, keyboard selection, preset reload, filters, collapse and both downloaded exports. Review design parity and document any deviations.
- [x] 3.3 Run pnpm typecheck, pnpm lint, pnpm test and pnpm test:e2e including shared contracts, both SPAs and saved-report API coverage. Confirm no global theme, Projects, migration or aggregation changes.
- [x] 3.4 Run openspec validate fix-reports-hours-filters --strict and record verification outcomes.

## Verification record

Local Chrome at `localhost:5174/reports` on 2026-12-15, Firebase Auth Emulator and local API. Base revision `d09421aa` with the uncommitted #472 changes. Screenshots and downloads were captured under `/tmp/gi472-*` and are temporary. The measurements below retain the results without adding workspace data to the repository.

- PASS, baseline at 1440px. The 110px column left 88px for a 104px option. Loaded durations were 58,500 tracked seconds and 45,000 billable seconds, yielding the displayed 77%.
- PASS, 1440px and 820px. Hours offered Any, 8h+ and 40h+. Below 50% fit the 128px option and 100px selected text area with no horizontal overflow. Keyboard selection produced the single 0% group. The 150px header, body and footer shared the filter's left edge at x=1111 on desktop and x=476 after tablet scrolling.
- PASS, 375px. The same Hours choices and keyboard selection worked on mobile. Below 50% fit the 124px option and 96px selected text area. The matching card showed 0%.
- PASS, desktop preset and exports. Reopening a temporary 8h+ Project / Member preset restored the filter and hierarchy. The filtered total was 7h 45m / 10h = 78% before and after collapse. Cards stayed at 77%. CSV and PDF downloads matched the unfiltered 77% and retained all three member rows and 78% when filtered and collapsed. The temporary preset was removed.
- PASS, design synchronization in `GITiempo.pen`. Updated four Reports frames (Admin Reports V2, Admin Reports — Billable grouping, Report grouped by Billable, Report Filter Menus Spec) and the Column filter options design note. Resized 28 Billable % cells from 110px to 150px across the three tables. Removed Tracked from the Hours menu and note, retaining Any, 8h+ and 40h+.
- PASS, structural comparison confirmed only the intended design changes. Inter font measurements confirmed Below 50% fits the selection and menu option. A rendered Pencil preview was not performed.
- PASS, compared `packages/shared/openapi.json` with HEAD. The only changes were four removals of `gt0` from saved-report Hours enums.
- Focused checks passed for 17 shared contract tests, 18 saved-report API e2e tests and 90 admin tests. ReportsTable passed again after matching the loading placeholder to the column.
- PASS, root typecheck, lint (existing warnings), test and Docker e2e (527 tests). Initial sandbox and parallel runs encountered Astro configuration access, empty subprocess output and timeouts. Running packages sequentially outside the sandbox passed with the original limits, including 1,308 admin-web and 808 user-web tests. The subsequent root test command passed. The first Docker build was terminated and the retry succeeded.
- PASS, strict validation for fix-reports-hours-filters and git diff whitespace checks.
