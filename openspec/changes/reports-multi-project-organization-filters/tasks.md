# Tasks

## Phase 1 — Multi-Project Filter

### 1. Shared Contracts

- [x] 1.1 In `packages/shared/src/contracts/reports.ts`, replace `projectId: z.uuid().optional()` with `projectIds: z.array(z.uuid()).min(1).optional()` in `timeReportFilterShape`. Verify `pnpm --filter @gitiempo/shared typecheck` passes.
- [x] 1.2 In `packages/shared/src/contracts/saved-reports.ts`, replace `projectId: z.uuid().nullable().default(null)` with `projectIds: z.array(z.uuid()).nullable().default(null)` in both `savedReportConfigSchema` and `storedSavedReportConfigSchema`. Add a `.transform()` on `storedSavedReportConfigSchema` that migrates legacy `{ projectId: "<uuid>" }` to `{ projectIds: ["<uuid>"] }` on read. Verify `pnpm --filter @gitiempo/shared typecheck` passes.
- [x] 1.3 Add unit tests for the legacy `projectId` → `projectIds` transform in the stored schema: single UUID becomes a one-element array; null stays null; missing field defaults to null. Verify `pnpm --filter @gitiempo/shared test` passes.
- [x] 1.4 Run `pnpm openapi:export` and verify the exported OpenAPI spec reflects `projectIds` as an array. Commit the regenerated spec.

### 2. Backend API

- [x] 2.1 In `apps/api/src/reports/services/reports.service.ts`, replace the `projectId` filter block (L179–181) with: when `query.projectIds` is a non-empty array, push `inArray(projects.id, query.projectIds)` to conditions; when omitted or empty, push nothing. Import `inArray` from `drizzle-orm`. Verify `pnpm --filter @gitiempo/api typecheck` passes.
- [x] 2.2 Update the DTO in `apps/api/src/reports/dto/time-report-request.dto.ts` (auto-derived from shared schema) — verify it picks up the new `projectIds` field from `timeReportRequestSchema`. If the DTO is manually defined, update it to match.
- [x] 2.3 Update or add unit tests in `reports.service.spec.ts` covering: multi-project filter returns entries for all specified projects; empty `projectIds` returns all in-scope projects; PM scope with out-of-scope project IDs in the array silently excludes them. Verify `pnpm --filter @gitiempo/api test` passes.
- [x] 2.4 Add or update e2e tests for `POST /reports/time` with `projectIds` containing multiple project IDs — verify aggregated rows and summary totals cover only the specified projects. Verify `pnpm --filter @gitiempo/api test:e2e` passes (or the relevant e2e suite).

### 3. Frontend — Filter Model and Fetch Logic

- [x] 3.1 In `apps/admin-web/src/validation/report-view-model.ts`, update `reportSetupFiltersSchema` to use `projectId: z.array(z.string()).nullable()` → rename to `projectIds`. Update `reportTableFiltersSchema` similarly. Update the `ReportSetupFilters` and `ReportTableFilters` types. Verify `pnpm --filter admin-web typecheck` passes.
- [x] 3.2 In `apps/admin-web/src/lib/report-view-model.ts`, update `createDefaultReportTableFilters()` to use `projectIds: null` instead of `projectId: null`. Update `toTimeReportQuery()` to map `projectIds` to the request body instead of `projectId`. Update `ReportRowContext.selectedProjectId` → `selectedProjectIds` (array) and adjust `getReportTableRowId` / `getReportTableRowLabels` to handle the array case. Verify `pnpm --filter admin-web typecheck` passes.
- [x] 3.3 In `apps/admin-web/src/composables/reports/useReportFilters.ts`, update `getCurrentFetchFilters()` to return `projectIds` (from the table filter selection or null) instead of `projectId: null`. Verify `pnpm --filter admin-web typecheck` passes.
- [x] 3.4 In `apps/admin-web/src/composables/reports/report-data-helpers.ts`, simplify or remove `getVisibleReportProjectsForScope` — it is no longer needed for the fetch loop. If it is still used for UI option filtering, update it to work with `projectIds` (array). Verify `pnpm --filter admin-web typecheck` passes.
- [x] 3.5 In `apps/admin-web/src/composables/reports/useReportRowsData.ts`, replace `fetchReportRowsForScope`'s per-project loop with a single paginated `POST /reports/time` call using `projectIds` from the applied filters. Remove the `targetProjects` loop and the `getVisibleReportProjectsForScope` call from the fetch path. Update query keys to reflect `projectIds` instead of `projectId`. Verify `pnpm --filter admin-web typecheck` passes.
- [x] 3.6 Update composable unit tests for `useReportFilters`, `useReportRowsData`, and `report-data-helpers` to cover the `projectIds` array flow: null/empty = all projects, array of IDs = filtered fetch in one request. Verify `pnpm --filter admin-web test` passes.

### 4. Frontend — UI Multi-Select Control

- [x] 4.1 In `apps/admin-web/src/components/reports/ReportsTable.vue`, replace the project `FilterAutoComplete` (single-select) with a PrimeVue `MultiSelect` component: `display="chip"`, checkbox mode, `show-clear`, placeholder "All projects", option-label "label", option-value "value". Bind to `filters.projectIds` (array of string IDs). Use the same width and `pt` presets as the existing filter controls. Verify `pnpm --filter admin-web typecheck` passes.
- [x] 4.2 Update the mobile filter layout in `ReportsTable.vue` — the MultiSelect should be full-width on mobile with the same label styling as other mobile filters. Verify the component renders correctly at 390px viewport.
- [x] 4.3 Update `ReportsTable.spec.ts` to cover: multi-select renders, selecting multiple projects updates `filters.projectIds`, clearing the control resets to null/empty, mobile layout renders the multi-select full-width. Verify `pnpm --filter admin-web test` passes.

### 5. Frontend — Saved Report Config

- [x] 5.1 In `apps/admin-web/src/lib/saved-report-config.ts`, update `buildConfigFromState` to write `projectIds: state.filters.projectIds` instead of `projectId: state.filters.projectId`. Update `applyConfigToState` to use an array-aware availability check: filter `config.projectIds` to only IDs present in `options.availableProjectIds`, drop unavailable IDs silently. Update `normaliseConfig` and `countActiveFilters` to handle the array. Verify `pnpm --filter admin-web typecheck` passes.
- [x] 5.2 Update saved-report-config unit tests: building config from multi-project state, applying config with available and unavailable project IDs (unavailable dropped), counting active filters with array, normalising config with `projectIds` array vs null. Verify `pnpm --filter admin-web test` passes.
- [x] 5.3 Update `SaveReportSheet.vue` and `SavedReportsListSheet.vue` if they display the project filter summary — change from single project name to a comma-separated list or chip display. Verify `pnpm --filter admin-web typecheck` passes.

### 6. Docs

- [x] 6.1 Update `docs/ui/pages-admin.md` Reports section to document the multi-select project filter (multiple projects can be selected, "All projects" when empty). Note that organization filtering will be added in Phase 2 after issue #617 lands.

### 7. Integration Verification — Phase 1

- [x] 7.1 Run `pnpm typecheck` and verify no new errors across the monorepo.
- [x] 7.2 Run `pnpm lint` and verify no new errors across the monorepo.
- [x] 7.3 Run `pnpm --filter @gitiempo/shared test` and verify all shared contract tests pass.
- [x] 7.4 Run `pnpm --filter @gitiempo/api test` and verify all API tests pass including new multi-project filter tests.
- [x] 7.5 Run `pnpm --filter admin-web test` and verify all admin-web tests pass including updated reports tests.
- [x] 7.6 Run `openspec validate --strict` for this change and verify it passes.

## Phase 2 — Organization Filter (BLOCKED on issue #617 / PR #618)

> Phase 2 tasks are defined here for planning completeness. They MUST NOT be started until the `workspace_organizations` table and `projects.organizationId` FK from PR #618 are merged into main.

### 8. Shared Contracts — Organization Filter

- [ ] 8.1 In `packages/shared/src/contracts/reports.ts`, add `organizationIds: z.array(z.uuid()).min(1).optional()` to `timeReportFilterShape`. Verify `pnpm --filter @gitiempo/shared typecheck` passes.
- [ ] 8.2 In `packages/shared/src/contracts/saved-reports.ts`, add `organizationIds: z.array(z.uuid()).nullable().default(null)` to both `savedReportConfigSchema` and `storedSavedReportConfigSchema`. Verify `pnpm --filter @gitiempo/shared typecheck` passes.
- [ ] 8.3 Run `pnpm openapi:export` and verify the exported spec includes `organizationIds`.

### 9. Backend API — Organization Filter

- [ ] 9.1 In `apps/api/src/reports/services/reports.service.ts`, add: when `query.organizationIds` is a non-empty array, push `inArray(projects.organizationId, query.organizationIds)` to conditions. Verify `pnpm --filter @gitiempo/api typecheck` passes.
- [ ] 9.2 Add unit tests: single organization filter, multiple organizations, combined `projectIds` + `organizationIds` AND logic, PM scope with organization filter. Verify `pnpm --filter @gitiempo/api test` passes.
- [ ] 9.3 Add e2e tests for `POST /reports/time` with `organizationIds`. Verify e2e suite passes.

### 10. Frontend — Organization Filter UI

- [ ] 10.1 Add an organization multi-select filter control to `ReportsTable.vue` next to the project multi-select. Populate options from the organizations API (from #617). When organizations are selected, the project multi-select can optionally narrow to projects in those organizations (UX decision — see Open Questions in design.md). Verify `pnpm --filter admin-web typecheck` passes.
- [ ] 10.2 Update `useReportFilters.ts`, `report-view-model.ts`, and `report-data-helpers.ts` to carry `organizationIds` through the filter and fetch pipeline. Verify typecheck passes.
- [ ] 10.3 Update saved-report config to persist and restore `organizationIds[]` with array-aware availability checking. Verify tests pass.
- [ ] 10.4 Add component and composable tests for the organization filter. Verify `pnpm --filter admin-web test` passes.

### 11. Docs — Phase 2

- [ ] 11.1 Update `docs/ui/pages-admin.md` Reports section to document the organization filter and the combination of project + organization filters.

### 12. Integration Verification — Phase 2

- [ ] 12.1 Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `openspec validate --strict`. Verify all pass.
