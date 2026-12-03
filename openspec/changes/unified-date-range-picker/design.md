# Design

## Context

Today every date-range surface in the monorepo composes PrimeVue `DatePicker` with `selection-mode="range"` directly, with no shared wrapper. Three divergent commit models exist: instant-apply with URL sync (user Time Entries), draft-then-confirm (Admin Reports, Admin Time Entries), and partial-gated immediate (Admin Invoices list). Keyboard input is disabled everywhere (`manual-input="false"`). No quick-period presets exist on any surface. Shared primitives already in place: `DatePickerButtonBar` + `useDatePickerConfirmCancel` composable in `packages/web-shared`, and `giTiempoDatePickerPt` PT exports in `packages/web-config`.

The backend API contracts (`dateFrom`/`dateTo` query params, exclusive `dateTo` semantics for reports, browser-local boundaries for user time entries) are unchanged — this is a frontend-only change.

See proposal.md for motivation and scope.

## Goals / Non-Goals

**Goals:**
- Create a single shared date-range picker component in `packages/web-shared` that all four surfaces adopt.
- Implement six quick-period presets with correct local-calendar week/month boundaries.
- Enable single-session custom range selection (one click = single-day range, two clicks = custom range, no confirm button).
- Enable keyboard text input (`manual-input="true"`) with validation.
- Ensure range changes trigger only component-level TanStack Query refetches, never full-page reloads, with debounce coalescing and stale-response guards.
- Standardize date format across all range pickers.

**Non-Goals:**
- Changing backend API contracts or query parameter shapes.
- Modifying the individual start/end datetime fields used to create or edit a single time entry (those use `showTime` pickers and are out of scope per the issue).
- Adding "Last 7 days" or "Last 30 days" presets.
- Introducing rolling or relative date ranges in saved report presets.
- Changing the invoice document date pickers (issue date / due date — those are single-date pickers, not range pickers).

## Decisions

### 1. Shared component in `packages/web-shared`

**Decision:** Create a new `DateRangePicker.vue` component in `packages/web-shared/src/components/` that wraps PrimeVue `DatePicker` with `selection-mode="range"` and adds the quick-period bar, keyboard input, and automatic application behavior.

**Rationale:** The project already extracts shared date-picker primitives (`DatePickerButtonBar`, `useDatePickerConfirmCancel`) to `web-shared`. A composite component here follows the established pattern and avoids duplicating preset logic across four surfaces. The `components` spec mandates PrimeVue for date pickers, so the wrapper stays PrimeVue-based.

**Alternatives considered:**
- *Per-surface preset bars*: rejected — duplicates period-calculation logic in 4+ places and guarantees drift.
- *New package*: rejected — `web-shared` is the designated home for shared browser/runtime Vue components.

### 2. Quick-period presets as a sidebar or header bar inside the picker overlay

**Decision:** Render the six preset buttons as a compact row or column inside the DatePicker overlay panel, above or beside the calendar, using PrimeVue's `#header` or a custom panel slot.

**Rationale:** Keeps presets visible only when the picker is open, matches the issue screenshot's implied layout, and avoids adding a separate UI region outside the picker. Presets apply on click without closing the overlay.

**Alternatives considered:**
- *External preset chips above the input*: rejected — takes more layout space, especially on mobile, and disconnects presets from the calendar interaction.
- *PrimeVue `template` slot*: viable but the `#header` slot is more predictable for positioning.

### 3. Remove the Confirm button for range pickers; make Cancel close-only

**Decision:** The shared component drops the Confirm button from `DatePickerButtonBar`. Range application is automatic: one click applies a single-day range, two clicks complete the range, presets apply instantly. Cancel only closes the overlay — it never reverts, because every selection already applied live while the picker was open. A pending debounced selection is flushed on close, exactly like a plain dismissal. Clear resets to empty.

**Rationale:** The issue explicitly requires no confirmation for range or preset application. The current draft-then-confirm model is the root cause of the interrupted multi-session UX. Cancel was first implemented as revert-and-close, but browser testing showed the revert model is a live-apply UX trap: users watch results refresh with each selection, then Cancel silently undoes all of it and causes double refetch churn. With live application there is nothing left to cancel.

**Alternatives considered:**
- *Keep Confirm but make it optional*: rejected — adds complexity and the issue wants no confirmation at all.
- *Remove both buttons*: rejected — Cancel still provides an explicit way to dismiss the overlay, and Clear is needed for resetting.
- *Revert-and-close Cancel*: rejected after browser testing (see rationale above).

### 4. Coalescing via debounce + TanStack Query stale guards

**Decision:** Use a debounce (matching the existing `INPUT_DEBOUNCE_MS = 500` or a date-specific value) on range changes before triggering query refetch. Rely on TanStack Query's query-key invalidation and `placeholderData: keepPreviousData` to retain previous results during refresh and discard stale responses automatically.

**Rationale:** Reports already uses `useReportRefreshDebounce` with this pattern. The user Time Entries filter lacks date debounce — adding it fixes the rapid-selection coalescing requirement. TanStack Query's built-in stale-response handling satisfies the "stale responses cannot replace latest results" criterion.

**Alternatives considered:**
- *AbortController-based cancellation*: TanStack Query already handles this; adding manual aborts is redundant.
- *No debounce*: rejected — rapid preset switching would flood the API.

### 5. Period calculation utility in `packages/web-shared`

**Decision:** Create a `computeDateRangePeriod(period: QuickPeriod): [Date, Date]` utility in `packages/web-shared/src/date-range-periods.ts` that computes the six preset ranges using local calendar dates. Weeks are Monday–Sunday; months are first–last day.

**Rationale:** Centralizes the boundary logic so all surfaces get identical results. The user-pages spec requires browser-local timezone semantics, so the utility must use `Date` objects constructed from local components (not UTC).

**Alternatives considered:**
- *Per-surface computation*: rejected — duplication risk.
- *Backend-computed periods*: rejected — the issue specifies local calendar dates and no backend changes.

### 6. Enable `manual-input="true"` with parse validation

**Decision:** Set `manual-input` to `true` on the shared component. Parse typed input using PrimeVue's built-in date parsing with the configured `date-format`. On invalid input, show inline validation feedback and do not emit a range change.

**Rationale:** The issue comment from CallaWolf reports that keyboard input is impossible. PrimeVue `DatePicker` supports `manual-input` natively; enabling it with the existing date format is low-risk.

### 7. Standardize date format to `M d, yy`

**Decision:** All range pickers use `date-format="M d, yy"` (the format already used by Reports, both Time Entries lists, and the Invoices list). Invoice dialogs currently use `dd M yy` — update them to match.

**Rationale:** Consistency across surfaces. `M d, yy` is more compact and already the majority format.

## Risks / Trade-offs

- **PrimeVue overlay slot limitations** → The `#header` slot may not render presets ideally on all viewport sizes. Mitigation: test on mobile early; fall back to a custom panel template if needed, documenting the PrimeVue exception per the `components` spec.
- **Removing Confirm changes user expectations** → Users accustomed to the draft-then-confirm flow may accidentally apply ranges. Mitigation: Clear resets; Cancel dismisses the overlay explicitly. The single-click-applies-single-day behavior is explicitly requested by the issue.
- **`manual-input` parse edge cases** → PrimeVue's parser may behave unexpectedly with partial or ambiguous input. Mitigation: validate before emitting; show inline error feedback.
- **Invoice create dialog date format change** → Changing from `dd M yy` to `M d, yy` is a visual change in the create/edit dialog. Mitigation: verify with the approved `.pen` design; document any deviation.
- **Admin Time Entries `@hide` re-sync** → The current admin TE picker re-syncs the draft on `@hide`. Removing the draft model changes this behavior. Mitigation: the shared component's close handler normalizes the field back to the applied range on hide.

## Migration Plan

1. Create the shared `DateRangePicker` component and `computeDateRangePeriod` utility in `packages/web-shared`.
2. Update `packages/web-config` PT exports if the preset bar requires new styling tokens.
3. Adopt the component in Admin Reports (replace draft-then-confirm).
4. Adopt in User Time Entries filters (replace instant-apply, add debounce).
5. Adopt in Admin Invoices list filter and invoice create dialog.
6. Adopt in Admin Time Entries filters.
7. Update `docs/ui/patterns.md`, `docs/ui/pages-admin.md`, and `docs/ui/pages-user.md`.
8. Run `pnpm typecheck`, `pnpm lint`, `pnpm test` for both frontend apps.
9. Run `pnpm test:e2e` for affected integration paths (reports filtering, time entries filtering, invoice creation).

**Rollback:** Each surface adoption is independent. If the shared component causes issues on one surface, revert that surface to the previous direct `DatePicker` usage while keeping the shared component for others.

## Open Questions

- Should the preset bar be a horizontal row (compact, desktop-friendly) or a vertical list (more touch-friendly on mobile)? The approved `.pen` design should be checked before implementation. If no `.pen` exists for this, a horizontal row with wrapping is the default.
- Should the debounce for date-range changes be the existing `INPUT_DEBOUNCE_MS = 500` or a shorter value (e.g. 300ms) since preset clicks are more deliberate than text typing? Resolve during implementation by testing rapid preset switching.
