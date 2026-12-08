# Tasks

## 1. View Model — Enrich Activity Rows

- [x] 1.1 Add optional `projectId`, `projectName`, `userId`, `userDisplayName`, `userEmail` fields to `AdminDashboardActivityRow` in `apps/admin-web/src/lib/admin-dashboard-view-model.ts` and verify `pnpm --filter admin-web typecheck` passes
- [x] 1.2 Update `deriveDashboardActivityRows()` to populate the new structured fields from each source: project rows (project.id/name), time rows (row.project?.id/name, row.user?.email/displayName), member rows (member.userId/displayName/email), invite rows (invite.email as userEmail) and verify the unit tests in `admin-dashboard-view-model.spec.ts` (or equivalent) assert the new fields are populated correctly
- [x] 1.3 Add or update view-model unit tests covering: project fields on project-type rows, user fields on member-type rows, email on invite-type rows, project+user fields on time-type rows, and null/undefined fields when source data lacks them. Verify `pnpm --filter admin-web test` passes

## 2. Filter Composable

- [x] 2.1 Create `apps/admin-web/src/composables/dashboard/useAdminDashboardActivityFilters.ts` following the `useMembersTableState` pattern: `reactive()` filters object (types: string[], dateRange: string, projectId: string|null, userId: string|null, search: string, sort: string), `updateFilters()`, `clearFilters()`, `hasActiveFilters` computed, and verify `pnpm --filter admin-web typecheck` passes
- [x] 2.2 Implement filter matcher functions: `matchesType(row, types)`, `matchesDateRange(row, dateRangePreset)`, `matchesProject(row, projectId)`, `matchesUser(row, userId)`, `matchesSearch(row, searchText)` and a `sortRows(rows, sortMode)` function. Verify each matcher has a unit test covering match and non-match cases
- [x] 2.3 Implement computed `filteredRows` (apply all matchers to input rows), `matchingCount`, `totalCount`, and option arrays (`typeOptions`, `dateRangeOptions`, `projectOptions` from project list, `userOptions` from members list). Verify `pnpm --filter admin-web test` passes for the new composable test file
- [x] 2.4 Add composable unit tests for: combined filters (type + date + project), search case-insensitivity, sort modes (newest, oldest, by-type grouping), clearFilters resetting all state, hasActiveFilters reflecting non-default state. Verify `pnpm --filter admin-web test` passes

## 3. Feed Component — Filter Bar and Sort

- [x] 3.1 Update `DashboardRecentActivityFeed.vue` to accept the filter composable's state and option arrays as props (or use the composable directly), and render a compact filter bar above the feed list with: MultiSelect (type), Select (date range), Select (project), Select (user, admin only), InputText (search), Select (sort), and a Clear filters Button visible only when `hasActiveFilters` is true. Use shared `pt` presets from `@gitiempo/web-config/theme`. Verify `pnpm --filter admin-web typecheck` passes
- [x] 3.2 Update the feed list to render `filteredRows` (sorted) instead of the raw rows. The 5-row preview limit and "View all activity" / "Show less" toggle now operate on the filtered array. Hide the expand button when `filteredRows.length <= previewLimit`. Verify the component renders correctly in the browser on the admin dashboard
- [x] 3.3 Add a result count indicator ("X of Y activities") between the filter bar and the feed list, updating reactively with filter changes. Verify it displays correctly in the browser
- [x] 3.4 Add a no-match state: when `totalCount > 0` but `matchingCount === 0`, render an inline message with a Clear filters button instead of the feed list. Verify the no-match state renders in the browser when filters exclude all rows
- [x] 3.5 Update `DashboardRecentActivityFeed.spec.ts` to cover: filter bar renders all controls, type filter narrows rows, date range filter narrows rows, project filter narrows rows, user filter hidden for PM role, text search narrows rows, sort changes row order, clear filters resets state, expand button hidden when filtered results ≤5, no-match state renders when filters exclude all rows. Verify `pnpm --filter admin-web test` passes

## 4. Mobile Responsive Layout

- [x] 4.1 Add `useIsMobileViewport()` import to `DashboardRecentActivityFeed.vue` and create a mobile filter layout branch (`v-if="isMobileViewport"`) that stacks controls vertically with labels: Search (full-width, label "Search"), Type MultiSelect (full-width, label "Type"), Date range + Sort (`grid grid-cols-2 gap-3`, labels above each), Project + User (`grid grid-cols-2 gap-3`, labels above each; Project full-width when user filter is hidden for PM). Labels use `text-text-muted text-[12px] font-medium`. All controls use `w-full`. Verify `pnpm --filter admin-web typecheck` passes
- [x] 4.2 Add a mobile result count + Clear filters row below the filter stack: `flex justify-between items-center` with result count text on the left and Clear filters button on the right, both with minimum 38px touch target height. Verify the mobile layout renders correctly in the browser at 375px viewport width
- [x] 4.3 Ensure mobile dropdown option panels use `min-h-[44px]` rows for touch accessibility by applying the existing `giTiempoAddLevelSelectMobilePt` or equivalent touch-height pt overrides when `isMobileViewport` is true. Verify in the browser that opened dropdown panels have adequately sized touch targets
- [x] 4.4 Add component tests for the mobile layout branch: mock `useIsMobileViewport: () => ref(true)` and verify filters stack vertically with labels, date+sort render in `grid-cols-2`, project+user render in `grid-cols-2`, user filter hidden for PM on mobile, result count and Clear filters render in a horizontal row, no horizontal overflow at 375px. Verify `pnpm --filter admin-web test` passes

## 5. Dashboard Wiring

- [x] 5.1 Update `useAdminDashboardActivity.ts` to accept filtered rows from the filter composable so `activityRows`, `hasMoreActivity`, and `showAllActivity` operate on the filtered+sorted set. Verify `pnpm --filter admin-web typecheck` passes
- [x] 5.2 Update `DashboardView.vue` to wire the filter composable with the activity composable and pass the project list and members list (for option arrays) to the feed component. Verify the dashboard renders correctly in the browser for both admin and PM roles
- [x] 5.3 Update `apps/admin-web/src/constants/admin-dashboard.ts` with date range preset constants and sort option constants. Verify `pnpm --filter admin-web typecheck` passes

## 6. Pen Design — Mobile Frame

- [x] 6.1 Create a mobile-width (375px) Admin Dashboard frame in `GITiempo.pen` on the Admin · Dashboard canvas, placed to the right of the existing desktop frames. The frame MUST show the Recent Activity card with stacked mobile filter controls (Search full-width, Type full-width, Date+Sort grid-cols-2, Project+User grid-cols-2, result count + Clear filters row) using existing design tokens. Verify the frame exists in the .pen file and exports as a PNG without clipping

## 7. Docs

- [x] 7.1 Update `docs/ui/pages-admin.md` Dashboard section to document the new filter controls (type, date range, project, user, text search), sort options (newest, oldest, by type), result count, clear filters, no-match state, PM role behavior (user filter hidden), and mobile responsive layout (stacked labeled controls with grid-cols-2 pairs below 640px). Verify the documented behavior matches the implementation

## 8. Integration Verification

- [x] 8.1 Run `pnpm typecheck` and verify no new errors across the monorepo
- [x] 8.2 Run `pnpm lint` and verify no new errors across the monorepo
- [x] 8.3 Run `pnpm --filter admin-web test` and verify all admin-web tests pass including new filter composable tests, updated feed component tests, and mobile layout tests
- [x] 8.4 Run `openspec validate --strict` for this change and verify it passes
