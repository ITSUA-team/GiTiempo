# Design

## Context

The Admin Dashboard "Recent Activity" card (`DashboardRecentActivityFeed.vue`) renders a flat list of activity rows derived client-side from four existing endpoints (members, invites, projects, reports/time). The derivation lives in `admin-dashboard-view-model.ts` and produces `AdminDashboardActivityRow` objects with `activity` (prebuilt text), `type`, `timestamp`, `timeLabel`, `typeLabel`, and `id`. A binary "View all activity" toggle expands from 5 rows to all rows. No filters or sort controls exist today.

The codebase already has an established client-side filter pattern in `useMembersTableState.ts` and `useProjectsTableState.ts`: a `reactive()` filters object, `updateFilters()` patch method, prebuilt option arrays from fetched data, computed `rows` via matcher functions, and PrimeVue `Select`/`MultiSelect`/`InputText` controls with shared `pt` presets from `@gitiempo/web-config/theme`.

See `proposal.md` for motivation. The existing spec (`openspec/specs/admin-dashboard-page/spec.md`) constrains the dashboard to existing endpoints only — this design respects that constraint.

## Goals / Non-Goals

**Goals:**
- Add filter controls (type, date range, project, user, text search) and sort control (newest, oldest, by type) to the recent activity card
- Enrich the activity row view model with structured project/user fields to enable project and user filtering without parsing free-text
- Follow the established `useXxxTableState` composable pattern for filter state management
- Keep all filtering/sorting client-side — no new API endpoints, no shared contract changes
- Preserve the compact feed rendering (no DataTable, no tags) per existing spec constraints
- Support both admin and PM roles (user filter hidden for PM)

**Non-Goals:**
- Server-side pagination, filtering, or sorting of activity data
- A dedicated activity/audit-log API endpoint or database table
- Redesigning the feed as a DataTable — the flat feed with circular indicators stays
- Adding activity types beyond the existing four (invite, member, project, time)
- Persisting filter state across page navigations or sessions
- Adding date-picker (calendar) controls — date filtering uses preset ranges only, matching the existing Reports filter vocabulary

## Decisions

### 1. Enrich `AdminDashboardActivityRow` with structured fields

**Decision:** Add optional `projectId`, `projectName`, `userId`, `userDisplayName`, `userEmail` fields to `AdminDashboardActivityRow`.

**Why:** The project and user filters need to match rows by structured identity, not by parsing the prebuilt `activity` text string. Each derivation source already has this data:
- Project rows: `project.id`, `project.name` from `ProjectResponse`
- Time rows: `row.project?.id`, `row.project?.name`, `row.user?.email`, `row.user?.displayName` from `TimeReportRow`
- Member rows: `member.userId`, `member.displayName`, `member.email` from `WorkspaceMemberResponse`
- Invite rows: `invite.email` (no userId until accepted)

**Alternative considered:** Parse the `activity` text with regex to extract project/user names — fragile, locale-dependent, and would break if text templates change. Rejected.

### 2. New `useAdminDashboardActivityFilters` composable

**Decision:** Create a dedicated composable that manages filter state and produces filtered+sorted rows, following the `useMembersTableState` pattern.

**Why:** Keeps filter logic out of the component template, makes it testable in isolation, and matches the established codebase pattern. The wiring is data → filters → activity preview: the composable receives the full `AdminDashboardActivityRow[]` plus the project and member option sources from `useAdminDashboardData`, and returns `filteredRows`, `filters`, `updateFilters()`, `clearFilters()`, `hasActiveFilters`, `matchingCount`, `totalCount`, and filter option arrays (`typeOptions`, `dateRangeOptions`, `sortOptions`, `projectOptions`, `userOptions`). Its `filteredRows` output feeds `useAdminDashboardActivity`, which manages the preview/expand toggle over the filtered set (see Decision 5).

**Alternative considered:** Inline filter logic in `DashboardRecentActivityFeed.vue` — would bloat the component and diverge from the established pattern. Rejected.

### 3. Filter controls layout — compact bar above the feed

**Decision:** Render a compact filter bar between the card header and the feed list, using a responsive flex-wrap layout. Controls:
- Type: PrimeVue `MultiSelect` with clear, placeholder "All types" (default comma display with `maxSelectedLabels=1` and `selectedItemsLabel="{0} types selected"`; a single clear button clears all selected types — no per-chip remove buttons)
- Date range: PrimeVue `Select` with clear, placeholder "Any time"
- Project: PrimeVue `Select` with clear, placeholder "All projects"
- User: PrimeVue `Select` with clear, placeholder "All users" (admin only)
- Text search: PrimeVue `InputText` with search icon, placeholder "Search activity..."
- Sort: PrimeVue `Select`, default "Newest first"
- Clear filters: PrimeVue text `Button`, only visible when filters active

**Why:** A dashboard card needs to stay compact. A flex-wrap filter bar that wraps when the combined control widths exceed the card keeps the card usable across tablet and desktop widths without converting to a full-page table. The Types MultiSelect uses the default comma display with a summary label and a single clear button instead of removable chips (issue #621): chips added a duplicate clear affordance alongside the dropdown's own clear, and wrapping chip labels grew the control past the fixed 38px height shared by the sibling filters. This matches the PrimeVue + Tailwind token approach used elsewhere in admin-web.

**Alternative considered:** Convert to a DataTable with filter columns — the existing spec test explicitly asserts no DataTable/Column/Tag in the feed component, and the approved design uses a feed layout. Rejected.

### 4. Date range presets computed from `timestamp` (epoch ms)

**Decision:** Date filtering uses the same preset vocabulary as the Reports page: Any time, Today, Last 7 days, Last 30 days, This month. Each preset computes a `startTimestamp` boundary; a row matches if `row.timestamp >= startTimestamp`.

**Why:** Consistent with the existing filter vocabulary in `docs/ui/pages-admin.md` (Reports section). Presets are simpler than a calendar picker and sufficient for "what happened recently" use cases.

### 5. Expand/collapse interacts with filtered results

**Decision:** The existing `useAdminDashboardActivity` composable's `showAllActivity` toggle and `previewLimit` (5 rows) now operate on the filtered+sorted array, not the raw array. `hasMoreActivity` is computed as `filteredRows.length > previewLimit`. When filters reduce results to ≤5, the "View all activity" button is hidden.

**Why:** The expand toggle's purpose is "show more rows than the preview." If filters already reduce to a preview-sized set, the toggle is meaningless and should disappear.

### 6. No-match state vs empty state

**Decision:** Distinguish two states:
- **Empty state** (existing): no activity rows derivable at all → shared `EmptyStateBlock`
- **No-match state** (new): rows exist but filters exclude all → inline message + "Clear filters" button

**Why:** These are different situations. "No activity in this workspace" vs "your filters are too narrow" require different user actions.

### 7. Project/user option lists from already-fetched data

**Decision:**
- `projectOptions`: derived from the project list already fetched by `useAdminDashboardData` (`projectsClient.listProjects()`)
- `userOptions`: derived from members list (`membersClient.listMembers()`) for admin role; not available for PM role, so the user filter control is hidden

**Why:** No additional API calls needed. The project list and members list are already part of the dashboard data fetch. For PM role, member data is not loaded (per existing spec), so the user filter cannot be populated and is hidden rather than shown empty.

### 8. Responsive layout — JS branch swap at 640px

**Decision:** Use `useIsMobileViewport()` (from `packages/web-shared/src/viewport.ts`, matches at `max-width: 639px`) to branch between two filter bar layouts in `DashboardRecentActivityFeed.vue`:

**Desktop (≥640px):** Horizontal `flex-wrap` row — all controls inline, no per-control labels. Fixed widths are rebalanced so project and user names truncate less often: type and date dropdowns 150px, project and user 190px, sort 170px (all `shrink-0`); the search input uses `min-w-[150px] max-w-[360px] flex-1` so it fills its line and stays usable when wrapped without starving the dropdown filters. When the combined control widths exceed the card (roughly 640–1100px viewports), controls wrap onto additional even-height 38px rows instead of squeezing the search input. This is the layout already in the .pen desktop frame at full width.

**Mobile (<640px):** Vertical stack of labeled controls following the `MembersTable.vue` mobile pattern:
1. Search — full-width, label "Search" above
2. Type (MultiSelect) — full-width, label "Type" above
3. Date range | Sort — `grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3` with labels above; two columns on wider phones, collapsing to a single column on narrow phones (below ~430px) so placeholder text is not truncated
4. Project | User — same adaptive grid pattern with labels above (when user filter is hidden for PM, Project takes full width)
5. Result count + Clear filters — `flex justify-between items-center` row below the filter stack

Labels use `text-text-muted text-[12px] font-medium` matching `MembersTable.vue` mobile labels. All controls use `w-full` so they fill their grid cell. The type MultiSelect keeps the existing `managementTableFilterMultiSelectPt` pass-through but uses the default comma display with `maxSelectedLabels=1` and `selectedItemsLabel="{0} types selected"`, a fixed 38px height, and a single clear button instead of removable chips.

**Why:** This is the established admin-web pattern — `MembersTable.vue`, `ProjectsTable.vue`, and `ReportsTable.vue` all use `useIsMobileViewport()` + labeled stacked `grid gap-3` controls. No drawers, no accordions, no collapse — filters are always visible on mobile. This avoids introducing a new responsive pattern and keeps the dashboard consistent with the rest of admin-web.

**Alternative considered:** Rigid single desktop row without wrapping — rejected after implementation review because it squeezes the search input toward unusable widths at tablet viewports. `flex-wrap` was adopted on the desktop bar to keep the search input usable at tablet widths; it is safe there because all desktop controls share the same 38px height and each dropdown keeps a fixed width (150px for type/date, 190px for project/user, 170px for sort), so wrapped rows stay visually even. The branch-swap mobile layout remains necessary regardless: labels for scannability and full-width dropdown handling are mobile concerns that desktop wrapping does not address.

**Alternative considered:** Container queries (Invoices pattern) — rejected because the Recent Activity card width is not the right anchor (it depends on the dashboard grid column which is always full-width on mobile and half-width on desktop). Viewport width is the correct signal.

### 9. Mobile touch targets

**Decision:** Mobile filter controls use the standard 38px height (`h-[38px]`) matching `giTiempoSelectPt`. Dropdown option panels use `min-h-[44px]` rows for touch accessibility, matching `giTiempoAddLevelSelectMobilePt`. The Clear filters text button gets `h-[38px]` with adequate horizontal padding.

**Why:** Consistent with existing PrimeVue `pt` overrides in `packages/web-config/src/theme/primevue.ts`. No new touch-target sizing needed.

## Risks / Trade-offs

- **[Time rows lack per-user identity in grouped report]** → The current `POST /reports/time` call uses `groupBy: ['project']`, so `TimeReportRow` returns `user: null`. Time-type rows will have `userId`/`userEmail` unset, meaning the user filter will exclude all time rows. This is acceptable — if the user filter is active, the admin is looking for person-specific activity, and grouped time entries don't carry person identity. Documented in the spec scenario. If per-user time activity is needed later, a separate `groupBy: ['project', 'user']` report query could be added, but that's out of scope.

- **[Filter bar height on mobile]** → The mobile stacked filter layout adds vertical height to the card. With 5 filter rows + result count, the filter stack is approximately 250–280px on mobile. The activity feed below may show only 1–2 rows without scrolling. This is acceptable — the admin dashboard on mobile is a scrollable page, and the stat cards above already take significant vertical space. The SurfaceCard wrapping the feed does not constrain height, so the page scrolls naturally.

- **[Large activity sets with many projects/users]** → The project and user `Select` controls render all options from the fetched lists. For workspaces with hundreds of projects or members, a `FilterAutoComplete` (already used in Members page) could be used instead. For now, `Select` with filtering enabled is sufficient; the option count typically stays under 100.

- **[Report page limit caps time rows at 100]** → The existing `ADMIN_DASHBOARD_REPORT_PAGE_LIMIT = 100` means time activity rows are already capped. Filtering does not change this — we filter what's already loaded. This is a pre-existing limitation, not introduced by this change.

## Migration Plan

No backend migration. All changes are in `apps/admin-web` client code and docs:

1. Enrich `AdminDashboardActivityRow` type and derivation logic
2. Create `useAdminDashboardActivityFilters` composable
3. Update `DashboardRecentActivityFeed.vue` with filter bar + sort + no-match state (desktop layout)
4. Add mobile filter layout branch in `DashboardRecentActivityFeed.vue` using `useIsMobileViewport()`
5. Update `useAdminDashboardActivity.ts` to operate on filtered results
6. Update `DashboardView.vue` wiring if needed
7. Update component tests covering both desktop and mobile layouts
8. Add filter composable tests
9. Update `docs/ui/pages-admin.md` dashboard section including mobile responsive behavior
10. Add mobile Admin Dashboard frame to `GITiempo.pen`

**Rollback:** Revert the admin-web changes. No data or contract changes to undo.

## Resolved Questions

- Should the "By type" sort option also render visual type-group separators (sub-headers) in the feed, or just reorder rows silently? **Resolved:** reorder-only, no separators. The implementation reorders rows silently and keeps the existing per-row layout (indicator, activity text, relative time) without group sub-headers or divider lines between type groups; "grouped by activity type" is satisfied by the ordering itself.
