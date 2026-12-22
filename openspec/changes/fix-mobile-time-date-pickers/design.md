# Design

## Context

The shared `DateRangePicker` in `packages/web-shared/src/components/DateRangePicker.vue` already carries the mobile pieces this change generalizes:

- `PANEL_OVERFLOW_STYLE` (`maxHeight: calc(100dvh - 2rem)`, `overflowY: auto`) applied through the panel PT plus a per-open `fitPanelToViewport()` that caps the panel to the space around the anchor input and clamps it back into the viewport.
- A `pickerPt` computed that spreads `giTiempoDatePickerPt` and forces `pcInputText.root.inputmode: "text"` (PrimeVue v4 hardcodes `inputmode="none"`; only the app's PT override can re-enable typing), with `manual-input` always on.
- `clearIconClasses`, which concatenates `giTiempoDatePickerPt.clearIcon.class` (`box-content bg-surface-primary end-[38px]`) with `mt-0 h-7 w-7 top-1/2 -translate-y-1/2` — `box-content` makes the 28px height measure the content box on top of the small-button padding, so the circle exceeds the 38px field.
- `useIsMobileViewport()` in `packages/web-shared/src/viewport.ts` already answers <640px.

PrimeVue v4.5.5 facts verified in the installed `node_modules` and driving the decisions below: no `touchUI` prop exists in v4; the DatePicker input always hardcodes `inputmode="none"`; `manual-input: false` renders the input readonly while the panel still opens on input tap (`showOnFocus` gates only the overlay and stays `true`); the panel is a flat absolutely positioned overlay with no built-in max-height or scrolling; the time section is native increment/decrement `<Button>` tap controls around the hour/minute/second spans; `useTimePickerKeyboard` makes those spans focusable spinbuttons — a desktop hardware-keyboard affordance only.

The admin time-entry dialog (`apps/admin-web/src/components/time-entries/ManagedEntryDialog.vue`) and the user dialog (`apps/user-web/src/components/time-entries/TimeEntryDialog.vue`) render Start/End `DatePicker showTime` controls through `useDatePickerConfirmCancel` + `useTimePickerKeyboard` + `giTiempoDatePickerPt`, with no panel height cap or clamp today. Nearby `apps/admin-web/AGENTS.md`, `apps/user-web/AGENTS.md`, and `packages/web-shared/AGENTS.md` govern those files; `docs/ui/INDEX.md` is the entry point for UI doc updates.

See proposal.md for motivation and the issue reference.

## Goals / Non-Goals

**Goals:**

- One viewport-aware input contract for the shared range picker (mobile: panel-only interaction, no OS keyboard; desktop: typed manual ranges unchanged).
- One shared panel-fitting leaf consumed by the range picker and both time-entry dialogs, so every picker panel stays inside its viewport.
- Keep the shared panel-fitting extraction behavior-neutral for `DateRangePicker` (its spec suite stays green).
- An inline clear control whose rendered circle stays inside the 38px field on all four range-filter surfaces.
- Docs and approved `.pen` frames record the new mobile behavior.

**Non-Goals:**

- No changes to quick-period presets, live-apply, cancel/confirm/dismissal semantics, debounce, or stale-response guards of the shared picker (owned by the `unified-date-range-picker` change).
- No changes to the desktop keyboard time entry composable, the invoice single-date pickers, `packages/web-config` theme PT (including the shared `clearIcon` class used by the default-rendered path), or any page-level `Clear filters` button (owned by `unify-admin-clear-filters`).
- No backend, contract, or auth changes.

## Decisions

### 1. Mobile no-keyboard input via viewport-aware manual-input and inputmode, not PrimeVue touch options

**Decision:** On mobile (<640px, via the existing `useIsMobileViewport`) set `manual-input` off so PrimeVue renders the input readonly while the panel still opens on tap, and keep PrimeVue's hardcoded `inputmode="none"`; on desktop keep `manual-input` on with the existing PT `inputmode: "text"` override. Make `pickerPt` (or the input passthrough fragment) a reactive computed driven by the mobile flag so the `inputmode` value flips with the viewport.

**Rationale:** PrimeVue v4 offers no `touchUI`, and tapping the readonly-but-overlay-shown input is exactly the panel-open interaction the bug wants; the only OS-keyboard source is the focusable text input, which the readonly + `inputmode: none` combination removes. Desktop keeps today's typed-range behavior byte-for-byte.

**Alternatives considered:**

- *Keep `manual-input` on and rely on `inputmode="none"` alone* — rejected: the input would still be editable/readonly-inconsistent, and some mobile keyboards ignore `inputmode` heuristics once typing is enabled.
- *CSS-only keyboard suppression* — rejected: not a real interaction model.

### 2. Extract the panel-fitting leaf into `packages/web-shared/src/date-picker-panel-fit.ts`

**Decision:** Move `PANEL_OVERFLOW_STYLE` and `fitPanelToViewport()` (exported as `fitDatePickerPanelToViewport`) into a new sibling module `date-picker-panel-fit.ts` (naming follows the existing flat `src/` leaves: `close-date-picker-overlay.ts`, `date-picker-button-bar.ts`, `use-time-picker-keyboard.ts`), export it from `packages/web-shared/src/index.ts`, and have `DateRangePicker.vue` consume it without behavior change. The leaf also exports `datePickerPanelFitPt(themePt)`, which rebuilds the panel and buttonbar pt sections (theme classes plus the viewport cap and the sticky pin) so the shallow-spread merge contract lives in one place for the range picker and both dialogs. The helper accepts the Picker's instance/overlay access so both apps can wire it through their existing `useDatePickerConfirmCancel` refs.

**Rationale:** Two stable call surfaces (range picker + four dialog picker instances across two apps) already exist, which satisfies the shared-leaves extraction rule; duplicating the fit logic into dialog PTs would drift immediately.

**Alternatives considered:**

- *Copy the logic into each dialog* — rejected: duplication and drift.
- *Put the fit logic into `packages/web-config` PT* — rejected: it needs DOM measurement at show time, not static classes.

### 3. Wire the dialog pickers through PT style plus an `@show` fit call

**Decision:** In both dialogs, add the panel PT `style` (max-height + overflow cap) and call the shared fit helper on each Start/End picker's `@show`, merging with the existing `giTiempoDatePickerPt` / `useTimePickerKeyboard` PT layers; the panel and buttonbar sections come from the leaf's `datePickerPanelFitPt` helper. `DatePickerButtonBar`, cancel/confirm semantics, and the composable stack stay untouched.

**Rationale:** The panel is rendered in document coordinates and PrimeVue has no built-in panel height cap, so the app layer must cap and clamp — the same mechanism that already works in the range picker. `@show` is the earliest reliable hook after the overlay exists (it is also where the range picker fits today).

**Alternatives considered:**

- *Global CSS cap on panel class only* — rejected: without the per-open fit/clamp the panel can still start above the viewport on scrolled pages, which is the actual bug.
- *Rely on dialog scrolling* — rejected: the panel is appended outside the dialog body flow.

### 4. Mobile manual time entry is the native tap controls; desktop spinbuttons unchanged

**Decision:** Document and ship tap-driven time adjustment on mobile (the native PrimeVue increment/decrement buttons, press-and-hold repeats) as the intended behavior, with `useTimePickerKeyboard` spinbutton entry unchanged on desktop. No mobile-specific software keyboard for the time section.

**Rationale:** The issue text allows "manual time entry as intended"; once the panel fits, the tap controls are visible and reachable in one gesture chain, and keeping the picker panel keyboard-free is consistent with the range-filter fix. Rebuilding a mobile numeric entry UI would fight PrimeVue's time section structure.

**Alternatives considered:**

- *Force a text/numeric inputmode on the dialog inputs* — rejected: contradicts the no-OS-keyboard-over-picker goal and would occlude the panel again.
- *Custom stepper component* — rejected: replaces PrimeVue controls against the components spec.

### 5. Self-contained clear-icon class string inside the component

**Decision:** Replace the `clearIconClasses` concatenation with a self-contained string that owns positioning (a relative shift inside the button's padding box, resolving through PrimeVue's `position: relative` on `.p-button`) and centering (`end-[38px]`, `top-1/2`, `-translate-y-1/2`, `mt-0`), sizes the button border-box (`h-7 w-7`, no `box-content`), and keeps `bg-surface-primary`, `rounded`, and the existing `aria-label`. Stop reading `giTiempoDatePickerPt.clearIcon.class` so the shared 28px-plus-padding behavior cannot re-emerge. Verify visually in the browser during implementation and drop to `h-6 w-6` if 28px crowds the field; `packages/web-config` stays untouched so the theme-level default-rendered clear icon path is unaffected.

**Rationale:** The overflow has a single root cause — `box-content` makes the size utilities measure the content box beneath the small-button padding. A border-box, fully self-specified circle cannot overflow the 38px field, and decoupling from the theme PT prevents the two render paths from regressing each other.

**Alternatives considered:**

- *Fix the shared theme PT `clearIcon` class* — rejected: it is shared with the default-rendered clear icon in `InvoiceDocumentDates`, which is not part of this bug; changing it there would silently alter the invoice dates fields.
- *Keep concatenating but strip `box-content`* — rejected: still couples slot rendering to theme internals with no behavioral need.

### 6. Docs and `.pen` frames record the mobile contract

**Decision:** Extend `docs/ui/patterns.md` "Date And Time Pickers" with the mobile rules (mobile range filter opens without the OS keyboard; time-picker panels fit the viewport everywhere; mobile manual time entry via tap controls; clear icon stays within field bounds), update the picker paragraphs in `docs/ui/pages-admin.md` (Reports, Invoices list + dialog, Time Entries) and `docs/ui/pages-user.md` (Time Entries filter bar and dialog fields), and update the `GITiempo.pen` frame context annotations for the Admin Time Entries frames (`te471_1069`, `te471_1569`), the Admin Reports frames (e.g. `Y2cJH` "Admin Reports V2", `RTWsH` "Admin Reports Mobile" — several frames hold no annotation yet and gain one), the Admin Invoices list frame (`mL7wF`), the invoice create/edit/copy modals (`i527_0633`, `i527_0457`, the "Create from INV-2026-042" copy dialog), and the User Time Entries frames (`R2FI0`, `hjdYE` "Time Entry Dialog", `nIU7i`). If any of those frames draw the inline clear `x` circle oversized (the current User Time Entries drawings use a plain 14×14 `x` glyph), correct the geometry to match the implemented border-box circle.

**Rationale:** The repo treats `docs/ui/*` and approved `.pen` frames as the parity checklist for UI behavior; the archived `fix-invoice-payment-section-title` change set the precedent of updating frame annotations to codify an approved fix.

### 7. Sticky button bar keeps the primary actions above the panel scroll fold

**Decision:** The shared panel-fitting leaf also exports a sticky button-bar class (`sticky bottom-0 z-10 bg-surface-primary`) that consumers merge into their panel `pt.buttonbar.class`. When a fitted panel must scroll (content taller than the available space), the bar — Confirm/Cancel in the range picker, the native bar in dialog pickers — stays pinned at the bottom of the panel scrollport instead of hiding below the fold.

**Rationale:** QA reproduction (2026-12-22, 375px) measured the range panel capped at 403px against 470px of content on first open at Admin Invoices: the entire buttonbar sat below the scroll fold even without any keyboard. The "Confirm/Cancel clearly visible and accessible" expectation of bug 1 therefore requires the primary actions to remain visible whenever the panel scrolls. The range picker already pins its preset header with the same sticky technique at the top of the same scrollport.

**Alternatives considered:**

- *Shrink panel content instead of scrolling* — rejected: the calendar markup is fixed PrimeVue structure and cannot compress.
- *Scroll only the calendar container* — rejected: the v4 panel DOM is flat with no inner scroll container (verified); the panel root is the only scrollport.

### 8. The leaf re-applies the fit after the overlay settles

**Decision:** `fitDatePickerPanelToViewport` runs the cap/clamp synchronously on `@show` and then re-applies it after the overlay settles — once on each of the next two animation frames, again after 150 ms once short timers settle, and once more after 350 ms, past the 300 ms `p-anchored-overlay` enter transition that scales the panel and shrinks every rect measured during it. Each pass is guarded by `panel.isConnected`. The re-fit recomputes everything from live geometry (input rect, viewport, scroll) and is idempotent. While the panel stays connected, the leaf also binds one guarded `resize`/`orientationchange` listener pair per open panel that re-fits from live geometry, self-removes the listeners and cancels the remaining deferred passes once the panel disconnects, and skips passes whose geometry signature and applied style strings are unchanged to avoid redundant layout reads.

**Rationale:** Acceptance QA (375×375 stress viewport) measured a residual 15 px bottom overflow: the initial fit ran while the overlay was still settling (the focused input can queue a scroll-into-view, and the freshly written `max-height` can lag the first forced layout read), and because the panel is positioned in document coordinates, any late shift displaces it past the clamp computed a frame earlier. The code-review pass additionally found that the enter transition animates a 300 ms scale (0.93→1), so passes during it measure a shrunken panel — the post-animation pass closes that window. A deferred re-fit follows each shift and re-clamps; the connectivity guard leaves closed overlays untouched and keeps jsdom specs (detached panels) unaffected.

**Alternatives considered:**

- *Bind a scroll listener while the overlay is open* — rejected: adds listener lifecycle to every consumer for a one-shot settle that two frames and a short timer already cover.
- *Position the panel in fixed coordinates* — rejected: fights PrimeVue's `absolutePosition` document-coordinate model.

## Risks / Trade-offs

- [Mobile input becomes readonly, so a hardware keyboard attached to a phone cannot type into range filters on mobile widths] → Accepted trade-off of Fix 1; the same surface on a desktop viewport keeps typing, and a mobile width with a physical keyboard is a niche path. Record the trade-off in the patterns doc.
- [The fit helper reads live DOM geometry, so jsdom tests see zeroed rects] → The extraction preserves the existing zeroed-rect guard; unit tests cover the style contract and clamping math in isolation, and real-page QA at 375/639/640px covers the visual result.
- [PrimeVue may reposition the panel after our clamp when content or viewport changes while open] → The leaf binds one guarded `resize`/`orientationchange` re-fit pair per open panel (self-removing once the panel disconnects, with the remaining deferred passes cancelled on the same detection), so rotation and viewport changes clamp against live geometry; the fallback `PANEL_OVERFLOW_STYLE` cap keeps the panel scrollable regardless.
- [PrimeVue internally re-aligns the overlay when month/year/view changes inside an open panel (a `currentView` watcher queues `alignOverlay`)] → No public event or hook exposes that realignment to the fit leaf; the `maxHeight` cap survives it, while `top` may temporarily return to PrimeVue's flip position until the next fit trigger (resize/orientationchange re-fit or a reopen). Accepted as a limitation.
- [Clear-icon geometry change could misalign the icon across the four surfaces if any surface has different input chrome] → Verify all four surfaces in the browser; the class string is surface-independent (anchored to the same slot position the theme uses).
- [Sticky bar relies on the panel root being the scrollport] → The leaf sets `overflowY: auto` on the panel root via `PANEL_OVERFLOW_STYLE`; sticky positioning resolves against that scrollport in every consumer. If a future PrimeVue version introduces an inner scroll container, the sticky bar falls back to normal flow at the panel bottom (graceful degradation).
- [Three active changes touch the Reports requirement texts] (`unified-date-range-picker`'s capability deltas, `fix-reports-hours-filters`, `reports-multi-project-organization-filters`, plus this change's `admin-pages` delta) → Deltas are written against the current `openspec/specs/` baseline and are additive where possible; reconcile requirement texts at archive time in archive order.
- [Viewport flip mid-session changing manual-input while a panel is open] → Reactivity is derived from `useIsMobileViewport`, which only flips at the 640px breakpoint; the panel re-derives input behavior on the next show, which is acceptable.

## Migration Plan

1. Shared: extract the panel-fit leaf, add the mobile input mode and clear-icon class changes to `DateRangePicker.vue`, export the leaf, keep the shared spec suite green.
2. Admin-web: wire Start/End dialog pickers to the fit leaf; run admin dialog and page specs.
3. User-web: same wiring for `TimeEntryDialog.vue`; run user dialog and page specs.
4. Docs and `.pen` annotations.
5. Verification: `pnpm typecheck`, `pnpm lint`, `pnpm test` (root), both frontend suites, `openspec validate fix-mobile-time-date-pickers --strict`, real-page QA at 375/639/640px, and a real-device check that no OS keyboard occludes the panels.

**Rollback:** The shared helper and each app wiring are independent; reverting `DateRangePicker.vue` or either dialog regains the previous behavior locally without cross-surface breakage.

## Open Questions

- None blocking. The `h-7 w-7` vs `h-6 w-6` clear-icon decision is explicitly delegated to implementation-time visual verification per the locked fix design and recorded in the tasks.
