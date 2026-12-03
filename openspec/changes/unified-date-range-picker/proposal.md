# Proposal

## Why

Date range selection across Admin Reports, User Time entries, and Admin Invoices lacks predefined periods and forces users into multiple interrupted picker sessions. Selecting a range should be one uninterrupted interaction with quick-period shortcuts, not a sequence of open-pick-confirm-reload-reopen cycles. Additionally, keyboard input is disabled on every date picker in the app (`manual-input="false"`), making manual date entry impossible without a mouse.

GitHub issue: [#470 — Date pickers could be more user friendly](https://github.com/ITSUA-team/GiTiempo/issues/470)

## What Changes

- **New shared date-range picker component** in `packages/web-shared` that wraps PrimeVue `DatePicker` with:
  - Six predefined quick-period shortcuts: Today, Yesterday, This week, Last week, This month, Last month. No "Last 7 days" or "Last 30 days".
  - Full calendar-week (Monday–Sunday) and full calendar-month (first–last day) semantics for period shortcuts, computed in the user's local timezone.
  - Custom range selection in a single picker session: one click applies a single-day range and leaves the picker open; a second click completes the custom range. No Confirm button required for range or quick-period selection.
  - Keyboard text input enabled (`manual-input="true"`) so users can type dates directly.
  - Clear button to reset the range.
- **Non-disruptive refresh**: range changes refresh only dependent result/summary/preview components via existing TanStack Query mechanisms, without full-page reloads or picker interruption. Rapid successive selections are coalesced with debounce; stale query responses cannot replace results for the latest range.
- **Consistent commit model across all surfaces**: move away from the three divergent commit models (instant-apply, draft-confirm, partial-gated) toward a single unified behavior — the picker applies a complete range automatically and refreshes results in the background while staying open.
- **Admin Reports**: replace the current draft-then-confirm picker with the shared component; quick-period selection resolves to absolute dates immediately; Saved Reports continue to persist concrete absolute dates (no rolling/dynamic ranges introduced).
- **User Time Entries filters**: replace the current instant-apply picker with the shared component; URL deep-linking and browser-local timezone boundaries are preserved.
- **Admin Invoices list filters and invoice creation date range**: replace the current partial-gated picker with the shared component; the invoice create dialog's live eligible-entries preview continues to refetch on range change without disrupting the picker.
- **Admin Time Entries filters**: adopt the shared component for consistency with the same commit model.
- **Date format standardisation**: unify on a single date format across all range pickers (`M d, yy`).
- **Invalid range guard**: inverted or incomplete custom ranges do not trigger requests; unchanged effective ranges do not trigger duplicate refreshes.

## Capabilities

### New Capabilities
- `frontend-date-range`: Shared date-range picker behavior — quick-period presets, single-session custom range selection, keyboard input, automatic application, and non-disruptive dependent refresh. Owns the component-level contract used by all range-picker surfaces.

### Modified Capabilities
- `admin-time-entries-page`: Admin time-entries date range filter now uses the shared date-range picker with quick periods and automatic application instead of draft-then-confirm.
- `admin-invoices-page`: Invoice list date-range filter and invoice creation billing-period picker now use the shared date-range picker with quick periods and automatic application.
- `user-pages`: User time-entries date-range filter now uses the shared date-range picker with quick periods; URL deep-linking and browser-local boundaries preserved.
- `saved-reports`: Quick-period selection in Reports resolves to absolute dates before persistence; no rolling or dynamically shifting saved-report date ranges are introduced.

## Impact

- **Layer affected**: frontend + shared (no backend or contract changes).
- **Apps**: `apps/admin-web` (Reports, Invoices list, Invoice create dialog, Admin Time Entries), `apps/user-web` (Time Entries filters).
- **Shared packages**: `packages/web-shared` (new shared component + composable), `packages/web-config` (PT/theme updates if needed).
- **No backend API changes**: all date-range parameters (`dateFrom`/`dateTo`) remain the same; quick periods resolve to absolute dates client-side before API calls.
- **No contract changes**: shared Zod contracts for reports, invoices, and saved reports are unaffected. Saved-report presets continue to store `kind: "absolute"` date ranges.
- **No authentication changes**.
- **Documentation**: `docs/ui/patterns.md` §"Date And Time Pickers" and `docs/ui/pages-admin.md` / `docs/ui/pages-user.md` need updates to reflect the new shared component and quick-period behavior.
