# Design

## Context

The desktop (≥640px) branch of `apps/admin-web/src/components/dashboard/DashboardRecentActivityFeed.vue` renders all filter controls in one `flex flex-wrap items-center gap-2` row with fixed wrappers: type `w-[150px]`, date `w-[150px]`, project `w-[190px]`, user `w-[190px]` (admin only), search `flex-1 min-w-[150px] max-w-[360px]`, sort `w-[170px]`, plus the shared `ClearFiltersButton`. Fixed widths cause the ellipsis truncation reported in #691.

The reference is the issue #691 attachment (no `.pen` frame exists for this layout yet). Its measured structure: a white card containing a top row (search ≈47% of card width left-aligned, sort ≈142px and a bordered `Clear filters` button ≈110px right-aligned) and a bottom row of four labeled selects with leading icons and widths ≈15% / 13% / 33% / 29% of the card, sized so a long project name (`Archived Initiative: Mobile App Refactoring`) and a long user string fit without ellipsis. Controls are 38px tall; labels sit ≈8px above their controls; in-row gaps ≈20px; rows separated ≈27px.

Nearest agent instructions: `apps/admin-web/AGENTS.md` (PrimeVue controls, pixel-perfect desktop parity, `pt` overrides over deep selectors) and `docs/ui/INDEX.md` (token utilities, no raw hex).

Spec note: the requirements this change renames/modifies currently live only in the completed-but-unarchived changes `admin-dashboard-activity-filters` and `unify-admin-clear-filters`. `openspec validate --strict` passes, but archive will refuse this delta until both are archived first. Archive order: those two changes, then this one.

## Goals / Non-Goals

**Goals:**

- Desktop filter bar matches the #691 reference structure: two rows, top-row search + sort + reset, bottom-row labeled selects.
- Long project/user values (and practical date presets like `Last 30 days`) fit without ellipsis truncation at the approved card width.
- PM role: three labeled bottom-row controls stretch across the full row.

**Non-Goals:**

- Mobile (<640px) layout — keeps the approved mobile `.pen` frame's stacked, full-width layout; only the label texts change to match the desktop bottom row (see Decisions).
- No-match message, empty state, result count placement, feed rows — unchanged.
- Other admin surfaces' filter bars — unchanged; they keep the shared text-button reset, which the Recent Activity surface now uses too.
- No backend, contract, API, or shared-package changes.

## Decisions

### Two-row structure inside the existing desktop branch

Keep the component's mobile/desktop split. The desktop `<template v-else>` branch renders two blocks:

- Top row: `flex items-center gap-5` — search wrapper `flex-1 max-w-[576px] min-w-[150px]` (150px keeps the whole row inside the card content area at the 640px breakpoint floor), then a right-aligned `flex shrink-0 gap-3` group with the sort `Select` and `ClearFiltersButton`. Reproduces the reference's flexible whitespace between search and the right group; `max-w-[576px]` caps search on very wide cards (reference: 572px at a 1208px card).
- Bottom row: `flex flex-wrap gap-5` of per-control wrappers `flex flex-col gap-2` (visible label `text-text-muted text-[12px] font-medium` + control), mirroring the existing mobile label pattern.

Alternative considered: CSS grid with `minmax` columns; rejected because the admin/PM control count varies (4 vs 3) and `flex-wrap` degrades more gracefully on narrow desktops.

### Flexible widths via flex-grow and basis

Bottom-row wrappers: Type and Date `grow-[1] basis-[15%] min-w-[150px]`; Projects `grow-[2.25] basis-[30%] min-w-[220px]`; Users `grow-[2] basis-[30%] min-w-[220px]`. This reproduces the reference proportions (≈15/15/35/31% of remaining space; the reference's 13% Date vs 15% Type delta is within mock tolerance) and Projects/Users keep ≈2.2× the width of the compact pair. With the user filter hidden, Type/Date/Projects stretch across the full row automatically (≈23/23/53%). `flex-wrap` keeps label+control pairs intact when a narrow desktop cannot fit all minimums.

### Leading icons via absolutely-positioned Heroicons

PrimeVue `pt` overrides apply classes but cannot inject DOM nodes, and `Select`/`MultiSelect` have no leading-icon slot for the closed trigger. Each labeled control gets a `relative` wrapper with an absolutely positioned Heroicons 16px icon (`TagIcon`, `CalendarIcon`, `FolderIcon`, `UserIcon` from `@heroicons/vue`) at the left padding edge, `pointer-events-none`, colored `text-text-muted`; the existing select `pt` objects gain `pl-9` on the trigger so values clear the icon. The search input keeps its existing `IconField` + `InputIcon` search icon; the sort select stays icon-free per the reference. The icon carries `z-10`: PrimeVue select roots are `position: relative` and render after the icon in DOM order, so a `z-auto` icon is painted underneath the select's opaque surface — `z-10` is required for the icon to show at all.

### Hover tooltip reveals the full selected value

The four desktop labeled selectors (`Type`, `Date`, `Projects`, `Users`) get `v-tooltip.top` (the app's PrimeVue tooltip directive pattern) showing the full currently selected value on hover, so a value truncated by the trigger width stays readable. A selector still showing its placeholder gets no tooltip.

### Clear filters keeps the shared text button

The first implementation of this change scoped the issue #691 reference's bordered button to the Recent Activity surface: `ClearFiltersButton` (app-local) gained an opt-in boolean prop (e.g. `outlined`); when set, its `pt` swapped to the reference style — `bg-surface-primary` background, `border-divider` hairline border, `rounded-[6px]`, `h-[38px]` desktop with the existing 44px mobile touch target, `text-text-dark`, hover tint — while the default remained the brand text button for every other surface, and the dashboard passed the prop. At the time, changing the shared component globally was rejected because no references existed for other surfaces and the unified reset spec only changed for this surface via the delta.

The follow-up review then asked to unify the reset with every other admin surface, superseding this decision: the `outlined` prop and its `pt` fork were removed again, the surface-scoped fork no longer exists, and the Recent Activity surface now renders the default shared text button (brand label, `accent-tint` hover, no border or background) exactly like the other admin surfaces, with the `admin-dashboard-page` delta requirement reworded to the shared reset. Any future change to the reset styling would apply to every surface at once, as a separate change with its own references.

### Clear filters gains a leading × icon

The shared `ClearFiltersButton` renders a leading `XMarkIcon` (Heroicons 16px via `size-4`, imported from `@heroicons/vue/24/outline`) before its label through the PrimeVue `#icon` slot, colored `text-brand` to match the shared text button's brand label. The button is shared by six admin surfaces, so the icon appears uniformly on every surface and at both breakpoints on the Recent Activity surface; this keeps one unified reset pattern instead of forking the button, per the user request. Alternative considered: gating the icon behind a surface-specific variant with only the Recent Activity surface showing it; rejected because the × consistently marks the reset affordance wherever the shared button appears.

### Label texts and reference artifacts

Desktop bottom-row labels read `Type`, `Date`, `Projects`, `Users` per the issue text and reference. The reference's `Top` label and `Alexanddr Kovalenko` value are mock artifacts (typos) and are not reproduced as literals. The reference's × on the default `Any time` value is also treated as a mock artifact: PrimeVue `show-clear` keeps its current behavior (clear affordance only on non-default values). Mobile label texts align with the desktop bottom-row texts (see below).

### Mobile label texts align with the desktop bottom row

The mobile (<640px) labels change from `Date range`/`Project`/`User` to the desktop texts `Date`/`Projects`/`Users` (`Search`, `Type`, and `Sort` are unchanged), so each control keeps its name across breakpoints. The approved mobile `.pen` frame keeps its stacked layout; only its label texts are updated to match.

### Sort control width

Sort `Select` narrows from `w-[170px]` to ≈`w-[150px]` per the reference (142px measured), keeping `Newest first` + chevron untruncated.

### Docs update

`docs/ui/pages-admin.md` Dashboard section: replace the single-row desktop bullet (the 150/190/170px fixed-width description) with the two-row layout, document the Recent Activity reset bullet as the shared text-button reset (brand semibold label, `accent-tint` hover, leading × icon), and update the mobile bullet's label list to the desktop bottom-row texts. Keeps docs the source of truth alongside the specs.

## Risks / Trade-offs

- [Archive refused if base changes are not synced first] → `admin-dashboard-activity-filters` and `unify-admin-clear-filters` must be archived before this change; `openspec validate` already reports this as an INFO-level archive warning.
- [The unified text reset drops the reference's bordered button on this surface] → the review requested unification with every other admin surface, so the reference's bordered reset is intentionally not reproduced; the reference stays the parity source for the two-row structure, labels, icons and widths. If the design team wants a different reset style everywhere, that is a separate change with its own references.
- [Absolutely positioned icons can drift if PrimeVue trigger DOM changes] → pinned via `pt` classes with `pl-9` values; component specs assert the wrapper structure; parity check at the reference width (1344px screenshot) catches drift.
- [Grow-based widths at 640–800px cards wrap the bottom row] → wrap keeps label+control pairs intact; verify 640/768/1024/1344 widths during acceptance so wrapping looks intentional, not broken.
- [No `.pen` frame for the new layout] → the issue attachment is the parity reference; pixel values derived from it are approximate and were captured by image analysis, so a final visual pass against the attachment is required. A designer may add a `.pen` frame later; the layout should then be re-checked against it.

## Migration Plan

Frontend-only; ships in the admin-web bundle. Rollback is a branch revert; no data or API impact.

## Open Questions

None. The mobile-label question is resolved within this change: the mobile labels now align with the desktop bottom-row texts (see Decisions).
