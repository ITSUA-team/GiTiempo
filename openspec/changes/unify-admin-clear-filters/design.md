# Design

## Context

Follow root and apps/admin-web/AGENTS.md, docs/ui/INDEX.md, components.md, pages-admin.md, patterns.md and accessibility.md. Dashboard shows two actions when results are filtered to zero. Invoices offers two mutually exclusive recovery buttons and lacks a reset for matching results. Time Entries uses a small secondary text action. The other three lists need an independent reset.

### Invoice mounting verified by source inspection

In apps/admin-web/src/views/InvoicesView.vue (277–369), InvoicesTable stays mounted. A project lookup failure adds a sibling error card. List or statistics failure supplies #error (composables/invoices/useInvoicesData.ts, 82–83). In components/invoices/InvoicesTable.vue (139–244), search and the three filters precede the conditional error slot. Only results switch to the error branch. Place the single action after the grid and before bulk actions, preserving the three equal columns at 50rem of container width and stacked labels below it. Remove both the table's empty-result button and the view's error-slot button. Keep Retry because clearing list criteria cannot reliably resolve a statistics failure. Confirm with a real-table integration test and browser error exercise.

## Goals / Non-Goals

Give users one predictable way back to the permitted list. Preserve the difference between clearing a field, clearing all discovery filters, changing navigation scope and starting a new report. Leave form and dialog searches, data contracts, auth, theme, shared table layout and other SPAs untouched.

## Decisions

### Admin SPA

- Extract components/ClearFiltersButton.vue under apps/admin-web/src using PrimeVue Button, type=button, variant=text, a typed clear event and disabled support. Move Dashboard's local brand text, 13px semibold label, rounded-sm, accent-tint hover and visible focus styling here. Keep the 38px desktop treatment and provide at least a 44px mobile target. Use a minimum width of 104px in both layouts. A shared component across SPAs or global preset override would affect unrelated controls without a second app use case.
- Keep visibility, placement, focus destination and state in each feature. Reuse hasActiveFilters or hasFilters where present. Compare normalized search, IDs, array contents and enum defaults locally. Page number, scope and picker drafts alone do not activate reset. Preserve individual clear icons. No generic state manager, URL changes, local storage, automatic saves or reset toast.
- DashboardRecentActivityFeed.vue keeps one button per mutually exclusive branch, beside the desktop controls or opposite the mobile count. Remove only the extra no-match button. Retain useAdminDashboardActivityFilters and the existing preview watcher.
- TimeEntriesView.vue keeps clearFilters and selectMember(null). Check member suggestion state. Use the existing page-one watcher in useManagedTimeEntries. InvoicesView.vue keeps the reset handler and query watcher, including selection invalidation. Align active-search detection with trimmed API semantics. Both lists rely on reactive queries without manual duplicate fetches.
- MembersTable.vue and ProjectsTable.vue receive active state and emit typed reset intents. Their views delegate to useMembersTableState and useProjectsTableState via the respective updateFilters(createDefaultFilters()) paths. Respect whenMemberEditorIdle and pending assignment logic. Keep SectionHeader actions near search on desktop and place reset below mobile controls. Avoid extra fixed-width columns in ManagementTableShell.
- ReportsTable.vue emits an intent to ReportsView.vue. Replace only tableFilters with createDefaultReportTableFilters(). Align active detection with lib/saved-report-config.ts countActiveReportFilters. Keep dateRange, grouping, collapsed groups and preset baseline intact. Clear both multi-selects and their overlay searches. Fetch the restored authorized scope through the existing query and cache when project or organization selections change. Keep search, member and aggregate changes local. startNewReport would detach the preset and reset grouping. Keep the action reachable outside horizontal scrolling and separate from Export and saved-report controls.

### Reconciliation with current and pending specifications

Use distinct ADDED requirements in existing domains. Existing requirements still apply. No replacement of the large overlapping blocks or edits to other changes are needed.

| Source | Decision |
| --- | --- |
| admin-dashboard-activity-filters | Its no-match scenario requires recovery and its tasks describe a second button. One visible filter action satisfies recovery. Update the no-match wording in the UI docs and tests during implementation. Keep the mobile count row, role limits, preview and sort reset. |
| unified-date-range-picker | Preserve immediate application, field-only Clear, Cancel snapshot and dismissal behavior. Test external resets while open. Time Entries and Invoices clear dates. Reports retains its current date window, initially local month-to-date. |
| fix-reports-hours-filters | Preserve all #472 filter, legacy-read, strict-write, total and export behavior. Table reset cannot invoke New report, change grouping, or drop the selected preset. Projects retains Tracked. |
| admin-invoices-page | Zero matches still offer Clear filters through the mounted filter area. Preserve selected-group scope, group-specific empty actions and failure recovery. |
| admin-members-page, admin-member-role-management and admin-projects-page | Preserve local filtering, presentational table boundaries, permissions and inline edit guards. Keep the #618 organization tag selection and scoped stats. Reset only the project filters and return to page one. |

### Documentation and Pencil

Document the common action in docs/ui/components.md and each scope in docs/ui/pages-admin.md. Cross-reference the existing picker behavior in patterns.md. Review the latest GITiempo.pen before editing. Use Dashboard bCRah, WMj3S, D4jWb and CPUTt as references. Show actual active values when reset is visible. Review Time Entries te471_1069 / te471_1569, Invoices mL7wF / mInvM1 and note i527_1335, Members sBfSO and a mobile list example, Projects 6iAjf / DyhvB, Reports Y2cJH / d2TTXS / RTWsH. Preserve recent navigation and save designs. Use the incoming organization tag bar for Projects and the incoming organization and project multi-selects for Reports as the layout baseline.

## Risks / Trade-offs

- Hidden reset can lose keyboard focus. Restore it to a stable nearby control and verify tab order.
- A page-level error can replace the entire surface on Dashboard, Members, Projects or Reports. Keep page recovery intact. Apply the reset rule wherever controls remain mounted, including retained results.
- Separate requests can race a reset. Exercise delayed responses, clearing from later pages and stale picker or autocomplete input.
- Fixed grids can overflow. Verify wrapping and container breakpoints with real controls and loaded data.

## Approved decisions

- The team approved all six integrations and the page-specific reset boundaries above. Use the visible label “Clear filters”. On Reports provide the accessible description “Clears table filters and keeps the date range, grouping and selected report.”
- On keyboard activation transfer focus to the surface search field, falling back to the first enabled filter.
- Keep existing spacing tokens and responsive patterns. Use wrapping desktop actions, right-aligned mobile placement below filters and the Dashboard count row. Keep the invoice grid intact. Add a mobile Members list reference where none exists.
