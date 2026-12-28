# Proposal

## Why

Three mobile picker defects block basic filtering and time tracking on phones ([GitHub issue #625](https://github.com/ITSUA-team/GiTiempo/issues/625)). Tapping a Period/date-range filter raises the OS keyboard over the picker panel and hides Confirm/Cancel. In the time-entry edit dialogs the Start/End datetime panel is cut off at the top on mobile (month selector unreachable) and manual time entry is impossible. The inline clear (x) icon inside the range filter input overflows the 38px field on every range-filter surface.

## What Changes

All three fixes are mobile-visible but implemented in the shared frontend layer:

- **Shared range picker opens without the OS keyboard on mobile.** `DateRangePicker` (`@gitiempo/web-shared`) becomes viewport-aware: on mobile viewports (<640px) the input is readonly with the PrimeVue `inputmode: "none"` passthrough, so tapping the filter opens the picker panel with no software keyboard and Confirm/Cancel stay reachable; on desktop the input stays editable with the `inputmode: "text"` override, so typed manual ranges keep working.
- **Time-entry dialog picker panels fit the viewport.** The panel-fitting logic (`PANEL_OVERFLOW_STYLE` cap + per-open fit/clamp) is extracted from `DateRangePicker.vue` into a shared helper in `@gitiempo/web-shared`, the range picker consumes it unchanged, and the admin `ManagedEntryDialog` and user `TimeEntryDialog` Start/End pickers apply it so the full panel — month header, calendar, time section, button bar — always fits any viewport (mobile and short desktop windows) without clipping.
- **Mobile manual time entry is the native tap controls.** Once the panel fits, the PrimeVue increment/decrement tap controls (press-and-hold to repeat) around hour/minute/second values are fully visible and reachable. Desktop spinbutton keyboard entry (`useTimePickerKeyboard`) is unchanged. No OS keyboard is raised over the picker, matching the range-filter expectation.
- **The inline clear (x) control stays inside the field bounds.** The range picker's slot-rendered clear button becomes a self-contained absolutely positioned circle (`h-7 w-7`, border-box, vertically centered on the clear-icon anchor, `bg-surface-primary`, rounded, existing aria-label) that fits within the 38px input with no top/bottom/right overflow; if 28px crowds the field the implementation verifies visually and drops to `h-6 w-6`. The shared theme PT `clearIcon` class is not touched, so the default-rendered clear icon path (invoice single-date pickers) is unaffected.
- **Docs and approved design follow the behavior.** `docs/ui/patterns.md` "Date And Time Pickers" gains the mobile rules; the picker paragraphs in `docs/ui/pages-admin.md` (Reports, Invoices, Time Entries) and `docs/ui/pages-user.md` (Time Entries) are updated; the relevant `GITiempo.pen` frame context annotations codify the mobile picker behavior, and any `.pen` clear-icon geometry that draws oversized is corrected.

**Scope boundaries.** This change touches only the *inline* clear (x) icon rendered inside the `DateRangePicker` input. The page-level `Clear filters` buttons on admin list surfaces are owned by the active `unify-admin-clear-filters` change and stay untouched, as does any behavior defined by that change. The shared `packages/web-config` theme PT `clearIcon` class is shared with the default-rendered clear icon path in `InvoiceDocumentDates`, which is not part of this bug, and is deliberately not modified. The behavior of the shared `DateRangePicker` was introduced by the active `unified-date-range-picker` change (quick-period presets, live-apply, desktop manual typed ranges, cancel/confirm semantics); this change narrows typed range input to desktop viewports and adds mobile panel behavior on top of it — no preset, live-apply, or cancel/confirm semantics change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `frontend-shared-leaves`: the shared date-range picker input is viewport-adaptive (mobile readonly/no OS keyboard, desktop editable with typed ranges), the inline clear control stays within the field bounds, and the date-picker panel viewport-fitting behavior becomes shared leaves consumed by the range picker and both time-entry dialogs.
- `admin-invoices-page`: the invoice list date-range filter, the create dialog billing period, and the create-from (copy) new billing period open their picker panels without the OS keyboard on mobile and with fully fitting panels.
- `admin-pages`: the Reports page date range filter follows the same mobile behavior; its controlled-validation date-range input scenarios reflect the shared date-range picker's viewport-adaptive input and viewport-fitting panel.
- `admin-time-entries-page`: the entry date-range filter and the managed entry dialog's Start/End datetime pickers open without the OS keyboard on mobile, fit any viewport panel, and allow mobile manual time adjustment via the picker's tap controls.
- `user-pages`: the Time Entries date-range filter and the time-entry dialog's started-at/ended-at pickers follow the same mobile and panel-fitting behavior.

## Impact

- **Layer affected**: shared + frontend. No backend, API, contract, authentication, or `packages/shared` changes. No `packages/web-config` changes.
- **Shared**: `packages/web-shared` — `DateRangePicker.vue` (mobile input mode, clear icon classes, consume panel-fit helper), new `date-picker-panel-fit.ts` module plus spec, `index.ts` export.
- **Apps**: `apps/admin-web` (`components/time-entries/ManagedEntryDialog.vue` Start/End pickers, Reports/Invoices/Time Entries pages consume the shared component without page-local changes), `apps/user-web` (`components/time-entries/TimeEntryDialog.vue` started-at/ended-at pickers).
- **Docs**: `docs/ui/patterns.md`, `docs/ui/pages-admin.md`, `docs/ui/pages-user.md`, and `GITiempo.pen` frame annotations.
- **Tests**: `packages/web-shared` DateRangePicker and panel-fit specs; admin `ManagedEntryDialog` and user `TimeEntryDialog` specs for the panel-fit wiring; real-page QA at 375/639/640px.
- **Coordination with active changes**: the still-active `unified-date-range-picker` change introduced the shared picker (its proposed `frontend-date-range` capability is not yet in `openspec/specs/`, so this change's deltas target the existing capabilities above); `fix-reports-hours-filters` and `reports-multi-project-organization-filters` also modify the Reports requirements. Archive ordering should reconcile those requirement texts; this change's deltas are written against the current `openspec/specs/` baselines and stay additive where possible.
