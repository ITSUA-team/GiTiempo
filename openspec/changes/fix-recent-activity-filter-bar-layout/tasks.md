# Tasks

## 1. admin-web — Shared Clear filters button

- [x] 1.1 Keep `apps/admin-web/src/components/ClearFiltersButton.vue` on its single shared text-button contract for every admin surface (`variant="text"`, `text-brand` label, `accent-tint` hover, no border or background fill), with no surface-scoped variant props — the opt-in `outlined` variant explored for the issue #691 reference was removed again in task 7.1; verify `ClearFiltersButton.spec.ts` asserts the shared text styling with no bordered variant.

## 2. admin-web — Two-row filter bar

- [x] 2.1 Restructure the desktop (≥640px) branch of `DashboardRecentActivityFeed.vue` into two rows: top row with the search input (`flex-1 min-w-[150px] max-w-[576px]`) left and the sort `Select` (`w-[150px]`) plus the shared text-button `ClearFiltersButton` right-aligned, keeping the single `Clear filters` action that renders only while filters are active; verify the updated desktop scenarios in `DashboardRecentActivityFeed.spec.ts` pass.
- [x] 2.2 Render the bottom row as labeled wrappers (`Type`, `Date`, `Projects`, `Users`, `text-text-muted text-[12px] font-medium`) with flexible widths (Type/Date `grow-[1] basis-[15%] min-w-[150px]`, Projects `grow-[2.25] basis-[30%] min-w-[220px]`, Users `grow-[2] basis-[30%] min-w-[220px]`, `flex-wrap`); verify component specs assert the label order and that Projects/Users wrappers get the wider grow classes.
- [x] 2.3 Add leading Heroicons to the bottom-row selects (`TagIcon`, `CalendarIcon`, `FolderIcon`, `UserIcon`) via `relative` wrappers with `pointer-events-none` icons and `pl-9` on the select/multiselect trigger `pt`; verify the icons render inside each wrapper in the component spec.
- [x] 2.4 Keep the PM variant correct: user filter and its label stay hidden, and the remaining three labeled controls stretch across the full row; verify the PM scenario in the component spec passes with no `Users` control or label rendered.

## 3. Docs

- [x] 3.1 Update the Dashboard section of `docs/ui/pages-admin.md`: replace the single-row desktop filter-bar bullet with the two-row layout (top search/sort/reset row, labeled bottom row with flexible widths and leading icons) and document the Recent Activity reset bullet as the shared text-button reset (brand semibold label, accent-tint hover, leading × icon); verify the bullets describe the implemented behavior exactly.

## 4. Verification

- [x] 4.1 Run `pnpm --filter admin-web lint && pnpm --filter admin-web typecheck && pnpm --filter admin-web test` and confirm all three pass with no new errors.
- [x] 4.2 Visual parity check against the issue #691 attachment at its 1344px width (admin and PM variants) and at 640–1024px card widths for wrapping, plus the unchanged <640px mobile layout; record any remaining deltas, with PrimeVue-only compromises called out.

## 5. Design source

- [x] 5.1 Restructure the Recent Activity `filterBar` in the three desktop Admin Dashboard frames of `GITiempo.pen` per the issue #691 reference (two rows, leading icons, flexible-width labeled selects, the shared link-style `Clear filters` reset) with the mobile frame untouched; verify by rendering the updated file (`pen --in GITiempo.pen --export ... --export-node bCRah`) and confirming the frame shows the unified reset with no other content changed.

## 6. Review follow-ups (round 2)

- [x] 6.1 Reveal the full selected value on hover for the four desktop labeled selectors using the app's `v-tooltip.top` pattern (no tooltip while a control shows its placeholder); verify with component specs.
- [x] 6.2 Align the mobile filter label texts with the desktop bottom row (`Date range`→`Date`, `Project`→`Projects`, `User`→`Users`) so the same control keeps its name across breakpoints; verify mobile specs, `docs/ui/pages-admin.md`, and the delta spec all carry the aligned texts.
- [x] 6.3 Update the Admin Dashboard Mobile frame in `GITiempo.pen` to the aligned label texts; verify by rendering the frame.
- [x] 6.4 Add a leading `XMarkIcon` (`size-4`, `text-brand`) before the label on the shared `ClearFiltersButton` via the PrimeVue `#icon` slot, so the shared text-button reset shows the × on every admin surface and both breakpoints; verify `ClearFiltersButton.spec.ts` asserts the icon (`aria-hidden`, `size-4`, `text-brand`) and `DashboardRecentActivityFeed.spec.ts` asserts it on the desktop Recent Activity reset.

## 7. Review follow-ups (round 3)

- [x] 7.1 Remove the opt-in `outlined` variant from `apps/admin-web/src/components/ClearFiltersButton.vue` and render the Recent Activity desktop surface with the shared text-button reset used by every other admin surface; sync `docs/ui/pages-admin.md` (brand semibold label, accent-tint hover, leading × icon) and the `admin-dashboard-page` delta requirement (shared text-button reset with a leading × icon on all viewports, sorting alone activates it); update the desktop Admin Dashboard clear button (`cf634_0` in frame `bCRah`) in `GITiempo.pen` to the same link-style with no border or surface fill, leaving the no-active-filters and mobile frames untouched.
- [x] 7.2 Extend the regression coverage in `apps/admin-web/src/components/dashboard/DashboardRecentActivityFeed.spec.ts`: the leading-icon test asserts the per-field icon mapping (tag for `Type`, calendar for `Date`, folder for `Projects`, person for `Users`) including the PM variant without the `Users` selector, and a focused test covers the PM sort-only reset — with default filters, changing only the sort shows `Clear filters`, activating it restores `Newest first`, hides the reset, keeps the user selector hidden, and emits `clearFilters` exactly once with no data operations.
- [x] 7.3 Verify this revision across the shared packages and both web apps: `lint`, `typecheck` and `test` pass for `@gitiempo/web-config`, `@gitiempo/web-shared`, `user-web` and `admin-web` (the shared theme and the shared `DateRangePicker` changed on this branch), and `openspec validate fix-recent-activity-filter-bar-layout --strict` passes.

## Workflow follow-up

- `openspec validate fix-recent-activity-filter-bar-layout --strict` passes; it reports an INFO that archive refuses the RENAMED delta until `admin-dashboard-activity-filters` and `unify-admin-clear-filters` are archived first — archive those two completed changes before archiving this one.
- Reference the issue in the PR body (`ref #691`) per `docs/GITHUB-PROJECT-WORKFLOW.md`.
