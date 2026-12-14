# Tasks

## 1. Shared component and utilities

- [x] 1.1 Create `packages/web-shared/src/date-range-periods.ts` with `computeDateRangePeriod(period)` utility computing the six preset ranges (Today, Yesterday, This week, Last week, This month, Last month) using local calendar dates. Weeks are Monday–Sunday; months are first–last day. Verify with unit tests covering mid-week, month-end, and year-boundary cases.
- [x] 1.2 Create `packages/web-shared/src/components/DateRangePicker.vue` wrapping PrimeVue `DatePicker` with `selection-mode="range"`, `manual-input="true"`, `show-icon`, `show-clear`, and a preset bar in the `#header` slot. Single click applies single-day range; two clicks complete custom range; presets apply immediately. No Confirm button. Cancel closes the overlay without reverting (selections apply live). Verify component renders presets and responds to clicks without closing the overlay.
- [x] 1.3 Create a composable or extend `useDatePickerConfirmCancel` to support the new automatic-application model (close-only cancel, no confirm). Verify the composable closes the overlay on cancel without restoring any previous value.
- [x] 1.4 Add debounced range-emission to the shared component so rapid successive selections coalesce before triggering dependent refresh. Verify that quick successive changes emit only the final range.
- [x] 1.5 Add invalid-range guard: inverted ranges (end before start) are rejected with inline feedback and do not emit. Verify no emit fires for inverted selections.
- [x] 1.6 Export the new component and utility from `packages/web-shared/src/index.ts`. Verify `pnpm typecheck` passes for `@gitiempo/web-shared`.

## 2. Admin Reports adoption

- [x] 2.1 Replace the draft-then-confirm DatePicker in `apps/admin-web/src/components/reports/ReportsTable.vue` with the shared `DateRangePicker`. Remove `pendingDateRange` draft model and Confirm button. Verify the picker applies ranges automatically and the picker stays open during selection.
- [x] 2.2 Update `apps/admin-web/src/composables/reports/useReportFilters.ts` and `useReportRefreshDebounce.ts` to work with the shared component's automatic application and debounce. Verify that range changes trigger a component-level TanStack Query refetch with no full-page reload.
- [x] 2.3 Verify Saved Reports still persist absolute dates: selecting a quick period, then saving a report preset, stores the resolved absolute start/end dates (not a relative token). Verify applying a saved report loads the original absolute dates. Run the existing saved-reports test suite.
- [x] 2.4 Verify the Reports table retains previous results with loading feedback during refresh and that new rows and totals commit together. Run `pnpm test --filter @gitiempo/api` is not needed (no backend changes); run admin-web component tests for Reports.

## 3. User Time Entries adoption

- [x] 3.1 Replace the instant-apply DatePicker in `apps/user-web/src/components/time-entries/TimeEntriesFilters.vue` with the shared `DateRangePicker`. Verify the picker renders quick-period presets and custom range selection.
- [x] 3.2 Update `apps/user-web/src/composables/time-entries/useTimeEntryFilters.ts` to accept the shared component's debounced range emissions while preserving URL deep-linking (`router.replace`) and browser-local timezone boundary conversion. Verify URL params update correctly and `dateFrom`/`dateTo` use browser-local day-start/next-day-start ISO boundaries.
- [x] 3.3 Run user-web Time Entries component tests. Verify filtering by quick period and custom range works, URL is updated, and Back/Forward navigation restores the correct range.

## 4. Admin Invoices adoption

- [x] 4.1 Replace the partial-gated DatePicker in `apps/admin-web/src/components/invoices/InvoicesTable.vue` with the shared `DateRangePicker`. Remove the `localDateRange` partial-gating logic. Verify the invoice list filters by date range correctly and resets to page 1 on filter change.
- [x] 4.2 Replace the range DatePicker in the invoice create/edit dialog (`InvoiceCreateDialog.vue`) with the shared `DateRangePicker`. Standardize `date-format` to `M d, yy`. Verify the live eligible-entries preview refetches on range change without disrupting the picker.
- [x] 4.3 Update the copy-period dialog in `apps/admin-web/src/views/InvoiceDetailView.vue` to use the shared component. Verify the range picker works in the copy-period flow.
- [x] 4.4 Run admin-web Invoices component tests. Verify list filtering, create dialog preview, and copy-period flows work with the shared picker.

## 5. Admin Time Entries adoption

- [x] 5.1 Replace the draft-then-confirm DatePicker in `apps/admin-web/src/views/TimeEntriesView.vue` with the shared `DateRangePicker`. Remove the `dateDraft` model and `@hide` re-sync logic. Verify the picker applies ranges automatically and filters the entry list without a full-page reload.
- [x] 5.2 Run admin-web Time Entries component tests. Verify filtering by quick period and custom range works correctly.

## 6. Theme and documentation

- [x] 6.1 Update `packages/web-config/src/theme/primevue.ts` PT exports if the preset bar requires additional styling tokens. Verify both web apps render the preset bar with correct token-based styling.
- [x] 6.2 Update `docs/ui/patterns.md` §"Date And Time Pickers" to document the shared `DateRangePicker` component, quick-period presets, single-session selection, and keyboard input. Verify the documented snippet matches the implemented component API.
- [x] 6.3 Update `docs/ui/pages-admin.md` Reports and Invoices sections to reflect the new picker behavior (no Confirm, quick periods, no page reload). Verify documentation matches implemented behavior.
- [x] 6.4 Update `docs/ui/pages-user.md` Time Entries section to reflect the shared picker and quick periods. Verify documentation matches implemented behavior.

## 7. Integration verification

- [x] 7.1 Run `pnpm typecheck` and verify zero new errors across the monorepo.
- [x] 7.2 Run `pnpm lint` and verify zero new errors across the monorepo.
- [x] 7.3 Run `pnpm test` and verify all frontend test suites pass for both `user-web` and `admin-web`.
- [x] 7.4 Run `pnpm test:e2e` for affected integration paths (Reports filtering, Time Entries filtering, Invoices list filtering, invoice creation). Verify no regressions.
- [x] 7.5 Run `openspec validate --strict` for this change and verify it passes.
