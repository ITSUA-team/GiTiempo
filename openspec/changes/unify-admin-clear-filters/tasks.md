# Tasks

## 1. Documentation and design

- [x] 1.1 Review the design's open questions with product and design. Record decisions on Reports accessible copy, focus return, wrapping and Members mobile representation. Recheck active deltas for overlapping requirements without editing other changes.
- [x] 1.2 Document active-only visibility, single-action recovery, typography, focus and touch targets in docs/ui/components.md. Update all six sections of docs/ui/pages-admin.md and check against patterns.md for field-only clearing and accessibility.md for keyboard behavior.
- [x] 1.3 Inspect the latest GITiempo.pen and update the relevant Dashboard, Time Entries and Invoices frames listed in design.md. Show default, active, zero-match and error examples. Verify one action with active controls and distinct Retry and empty-group recovery.
- [x] 1.4 Update Members, Projects and Reports desktop and mobile examples. Verify action placement with active filters and a saved report. Render affected frames and check the structural diff for unrelated changes, especially navigation, save actions and #472 widths.

## 2. Admin web component and Dashboard

- [x] 2.1 Add admin-local ClearFiltersButton.vue and ClearFiltersButton.spec.ts. Verify the label, type, text variant, disabled guard, single emitted intent, focus treatment and keyboard activation using the real button.
- [x] 2.2 Adopt it in DashboardRecentActivityFeed.vue and remove the duplicate no-match action. Update DashboardRecentActivityFeed.spec.ts and its mobile suite to count buttons in each branch and check true empty, filtered empty, PM and sort-only states.
- [x] 2.3 Run DashboardView, useAdminDashboardActivityFilters and activity preview tests. Verify reset restores every default, counts and the five-row preview rules without extra requests.

## 3. Admin web server-filtered lists

- [x] 3.1 Replace the TimeEntriesView button using the existing handler. Extend TimeEntriesView.spec.ts for both branches, historical member fallback, cleared autocomplete, date bounds, project retention, page one and ignored late responses.
- [x] 3.2 Move the single InvoicesTable reset between the three-field grid and bulk actions. Remove the empty-state and InvoicesView error-slot copies. Update InvoicesTable.spec.ts for active, default, populated, loading, filtered empty and empty-group states.
- [x] 3.3 Update InvoicesView.spec.ts stubs and error assertions. Mount the real table with list, statistics and project failures. Verify the controls remain mounted, reset works once and Retry remains available for unresolved failures.
- [x] 3.4 Exercise InvoicesView and useInvoicesData tests with whitespace search, later pages, named groups, Ungrouped, selection and move state. Verify normalized defaults, preserved group, cleared selection and no duplicate requests.
- [x] 3.5 Exercise real DateRangePicker bindings in both list suites. Verify date-only Clear leaves other criteria intact, global reset clears both bounds, and a pending selection or Cancel cannot reapply stale dates after an external reset.

## 4. Admin web local tables

- [x] 4.1 Add active detection and reset to useMembersTableState and useProjectsTableState using existing defaults. Extend their specs for each field, trimmed text, arrays, combined criteria, expansion pruning and no refetch.
- [x] 4.2 Wire MembersTable and MembersView through the editor guard. Test desktop and mobile reset intents, pending edits, assignments and invitations in both suites.
- [x] 4.3 Wire ProjectsTable and ProjectsView. Test both branches, permissions, unchanged project assignments and the retained Tracked option. Verify reset returns to page one within the selected organization without a request.

## 5. Admin web Reports

- [x] 5.1 Wire ReportsTable and ReportsView to reset only table criteria. Extend their specs for both viewports, search, project and member selections, aggregate filters, date-only and grouping-only cases, both organization and project multi-selects, and one query promotion for a changed scope. Verify local-only criteria do not request report rows.
- [x] 5.2 Verify clean and dirty presets, reverting to a default baseline, no automatic writes, preserved grouping, collapse and date range, and separate New report behavior in ReportsView and useSavedReports suites.
- [x] 5.3 Run #472 regressions for exact Hours options, legacy gt0 fallback, strict rejection on writes, full Below 50% label, weighted filtered totals, summary cards, expanded export descendants and CSV/PDF parity. Include existing shared saved-report contract tests.

## 6. Real-page acceptance and integration

- [x] 6.1 Record revision, dirty state, environment, role, expected and actual results, PASS/FAIL/BLOCKED and evidence links or gaps for each scenario. Use real authenticated pages with authorized local data. Leave blocked acceptance tasks open.
- [x] 6.2 Exercise all six pages as Admin and permitted pages as PM. Check default, individual and combined filters, whitespace, matching and zero results, single-field clearing, keyboard focus and reset disappearance. Compare desktop, tablet and narrow mobile with approved frames, including 640px and the invoice 50rem container boundary. Record any PrimeVue compromises.
- [x] 6.3 Check Dashboard preview and sort, Members editing locks, Projects scope, and Time Entries and Invoices pagination, pending dates, slow responses, refresh, errors, Retry and navigation retention. Inspect requests and reload to check for unintended URL or persistence changes.
- [x] 6.4 Open a Reports preset, filter, collapse, reset and reopen it. Compare header alignment, summary cards, totals and downloaded CSV/PDF data before and after reset. Verify the saved configuration remains intact.
- [x] 6.5 Run focused tests first, then pnpm typecheck, pnpm lint and pnpm test. Run pnpm test:e2e for the saved-report integration regression. Record outcomes, run git diff --check and openspec validate unify-admin-clear-filters --strict, and confirm the diff excludes unrelated changes.

## 7. PR #675 review follow-up

- [x] 7.1 Verify the reset guard preserves the page-two Projects draft during a save and after a rejection in both layouts. Verify idle reset returns to page one without a read. Follow-up to 4.3.
- [x] 7.2 Verify delayed Members and Projects autocomplete cannot reopen after reset on desktop or mobile. Keep member edit guards in place. Follow-up to 4.2 and 4.3.
- [x] 7.3 Verify Reports distinguishes unavailable results from a successful empty response in both table layouts. Exercise the real report query for a scope reset, a local reset, cache reuse and a late response. Follow-up to 5.1 and 5.2.
- [x] 7.4 Verify selection and move state reset on the actual second page of a 21-invoice Ungrouped result. Follow-up to 3.4.
- [x] 7.5 Verify pointer and touch Retry with the Reports error toast present. Repeat the reviewed Reports, Projects, Members and Invoices scenarios at desktop and mobile sizes and record results, including any interaction limitations. Follow-up to 6.1–6.4.
- [x] 7.6 Record focused tests, the full admin suite, admin typecheck and lint, strict validation, and the whitespace check for the follow-up. Follow-up to 6.5.
- [x] 7.7 Review the approved desktop and mobile frames in native Pencil against the reset surfaces and record visual differences in verification.md. Follow-up to 1.3, 1.4 and 6.2.

## 8. Independent review follow-up

- [x] 8.1 Distinguish failed refreshes with retained empty or populated results and verify populated cache restoration with the real Reports view and data composable.
- [x] 8.2 Guard Retry dependency reconciliation against a newer date or scope and verify both races using deferred reads.
- [x] 8.3 Verify Reports toast hit targets, recovery, saved-report controls and mobile navigation at 375px and 1440px. Compare the desktop date field with the reset visible and hidden.
- [x] 8.4 Verify invoice reset with a fixture that applies grouping, filters and pagination before returning results.
- [x] 8.5 Record focused checks, full admin verification and latest acceptance separately from historical results.
