# Tasks

## 1. admin-web — Bordered Clear filters variant

- [x] 1.1 Add an opt-in `outlined` boolean prop to `apps/admin-web/src/components/ClearFiltersButton.vue` that swaps its `pt` to the reference-bordered style (`bg-surface-primary`, `border-divider`, `rounded-[6px]`, 38px desktop height, 44px mobile touch target, `text-text-dark`, hover tint) with the default text-button styling untouched; verify `ClearFiltersButton.spec.ts` passes and extend it to cover both variants.

## 2. admin-web — Two-row filter bar

- [x] 2.1 Restructure the desktop (≥640px) branch of `DashboardRecentActivityFeed.vue` into two rows: top row with the search input (`flex-1 min-w-[150px] max-w-[576px]`) left and the sort `Select` (`w-[150px]`) plus the outlined `ClearFiltersButton` right-aligned; verify the updated desktop scenarios in `DashboardRecentActivityFeed.spec.ts` pass.
- [x] 2.2 Render the bottom row as labeled wrappers (`Type`, `Date`, `Projects`, `Users`, `text-text-muted text-[12px] font-medium`) with flexible widths (Type/Date `grow-[1] basis-[15%] min-w-[150px]`, Projects `grow-[2.25] basis-[30%] min-w-[220px]`, Users `grow-[2] basis-[30%] min-w-[220px]`, `flex-wrap`); verify component specs assert the label order and that Projects/Users wrappers get the wider grow classes.
- [x] 2.3 Add leading Heroicons to the bottom-row selects (`TagIcon`, `CalendarIcon`, `FolderIcon`, `UserIcon`) via `relative` wrappers with `pointer-events-none` icons and `pl-9` on the select/multiselect trigger `pt`; verify the icons render inside each wrapper in the component spec.
- [x] 2.4 Keep the PM variant correct: user filter and its label stay hidden, and the remaining three labeled controls stretch across the full row; verify the PM scenario in the component spec passes with no `Users` control or label rendered.

## 3. Docs

- [x] 3.1 Update the Dashboard section of `docs/ui/pages-admin.md`: replace the single-row desktop filter-bar bullet with the two-row layout (top search/sort/reset row, labeled bottom row with flexible widths and leading icons) and amend the Recent Activity reset bullet to the top-row bordered variant on this surface; verify the bullets describe the implemented behavior exactly.

## 4. Verification

- [x] 4.1 Run `pnpm --filter admin-web lint && pnpm --filter admin-web typecheck && pnpm --filter admin-web test` and confirm all three pass with no new errors.
- [x] 4.2 Visual parity check against the issue #691 attachment at its 1344px width (admin and PM variants) and at 640–1024px card widths for wrapping, plus the unchanged <640px mobile layout; record any remaining deltas, with PrimeVue-only compromises called out.

## 5. Design source

- [x] 5.1 Restructure the Recent Activity `filterBar` in the three desktop Admin Dashboard frames of `GITiempo.pen` per the issue #691 reference (two rows, leading icons, flexible-width labeled selects, bordered reset) with the mobile frame untouched; verify by rendering the updated file (`pen --in GITiempo.pen --export ... --export-node bCRah`) and confirming the frame matches the reference with no other content changed.

## 6. Review follow-ups (round 2)

- [x] 6.1 Reveal the full selected value on hover for the four desktop labeled selectors using the app's `v-tooltip.top` pattern (no tooltip while a control shows its placeholder); verify with component specs.
- [x] 6.2 Align the mobile filter label texts with the desktop bottom row (`Date range`→`Date`, `Project`→`Projects`, `User`→`Users`) so the same control keeps its name across breakpoints; verify mobile specs, `docs/ui/pages-admin.md`, and the delta spec all carry the aligned texts.
- [x] 6.3 Update the Admin Dashboard Mobile frame in `GITiempo.pen` to the aligned label texts; verify by rendering the frame.
- [x] 6.4 Add a leading `XMarkIcon` (`size-4`, `text-brand` on the text variant, `text-text-dark` on the outlined variant) to the shared `ClearFiltersButton` via the PrimeVue `#icon` slot, so both variants show the × before the label on every admin surface and both breakpoints; verify `ClearFiltersButton.spec.ts` asserts the icon per variant and `DashboardRecentActivityFeed.spec.ts` asserts it on the bordered reset.

## Workflow follow-up

- `openspec validate fix-recent-activity-filter-bar-layout --strict` passes; it reports an INFO that archive refuses the RENAMED delta until `admin-dashboard-activity-filters` and `unify-admin-clear-filters` are archived first — archive those two completed changes before archiving this one.
- Reference the issue in the PR body (`ref #691`) per `docs/GITHUB-PROJECT-WORKFLOW.md`.
