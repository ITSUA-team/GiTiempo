# Proposal

## Why

GitHub issue #602 asks for the ability to see all time tracked for a client that spans multiple projects. The reports API currently accepts only a single `projectId` per request, and the admin-web frontend works around this by looping visible projects and issuing one API call per project — risking throttling on large workspaces. Additionally, GitHub issue #617 (PR #618) introduces a `workspace_organizations` entity that groups projects under an organization — this is the natural "client" concept. Once #617 lands, users should be able to filter reports by organization (one or several) to instantly see all time across that client's projects, while still being able to select individual projects for fine-grained control. No separate "Client" entity is needed — Organization fills that role.

## What Changes

### Phase 1 — Multi-project filter (independent of #617)

- **BREAKING**: Replace `projectId: z.uuid().optional()` with `projectIds: z.array(z.uuid()).max(100).optional()` in the `POST /reports/time` request contract (`packages/shared/src/contracts/reports.ts`)
- **BREAKING**: Replace `projectId: z.uuid().nullable()` with `projectIds: z.array(z.uuid()).nullable()` in `savedReportConfigSchema` and `storedSavedReportConfigSchema` (`packages/shared/src/contracts/saved-reports.ts`)
- Update the reports service (`apps/api/src/reports/services/reports.service.ts`) to use `inArray(projects.id, query.projectIds)` instead of `eq(projects.id, query.projectId)`
- Update the admin-web reports page to send a single `POST /reports/time` with `projectIds` instead of looping visible projects with N requests
- Replace the single-select `FilterAutoComplete` for projects with a multi-select control (PrimeVue MultiSelect or AutoComplete with `multiple`)
- Update saved-report config builder and applier to handle `projectIds[]` with availability checks
- Regenerate OpenAPI export

### Phase 2 — Organization filter (blocked on #617 landing)

- Add `organizationIds: z.array(z.uuid()).max(100).optional()` to the `POST /reports/time` request contract
- Add `organizationIds: z.array(z.uuid()).nullable()` to saved report config schemas
- Update the reports service to filter by `inArray(projects.organizationId, query.organizationIds)` when provided — both `projectIds` and `organizationIds` can be combined (AND logic: entries must match at least one selected project AND at least one selected organization)
- Add an organization multi-select filter to the admin-web reports page UI
- Update saved-report config to persist and restore `organizationIds[]`

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `reports-api`: The "Time Reports Support Shared Filters Search Sorting And Pagination" requirement gains multi-project filtering (`projectIds[]`) replacing single `projectId`, and a new `organizationIds[]` filter (Phase 2, blocked on #617). PM scope enforcement is updated to validate each project ID against the PM's report scope.
- `saved-reports`: The "Report Presets Capture The Report Configuration" requirement is updated to store `projectIds[]` instead of a single `projectId`, and `organizationIds[]` (Phase 2). Availability-check logic is extended to handle arrays.

## Impact

- **Layer affected**: multiple — shared contracts, backend API, admin-web frontend
- **Contracts**: **BREAKING** — `projectId` → `projectIds[]` in `timeReportRequestSchema` and saved report config schemas. This is an internal API (the admin-web SPA is the only consumer), so the contract and frontend are updated in the same release.
- **Authentication**: no changes
- **Dependencies**: Phase 2 depends on GitHub issue #617 (PR #618) landing the `workspace_organizations` table and `projects.organizationId` FK. Phase 1 has no external dependencies.
- **Affected code**:
  - `packages/shared/src/contracts/reports.ts` — request schema
  - `packages/shared/src/contracts/saved-reports.ts` — saved config schemas
  - `apps/api/src/reports/services/reports.service.ts` — query context builder
  - `apps/api/src/reports/dto/` — DTO classes (auto-derived from shared schemas)
  - `apps/admin-web/src/composables/reports/useReportRowsData.ts` — fetch loop elimination
  - `apps/admin-web/src/composables/reports/useReportFilters.ts` — filter state
  - `apps/admin-web/src/composables/reports/report-data-helpers.ts` — scope helpers
  - `apps/admin-web/src/lib/report-view-model.ts` — filter model and query builder
  - `apps/admin-web/src/lib/saved-report-config.ts` — config builder and applier
  - `apps/admin-web/src/validation/report-view-model.ts` — Zod schemas for UI filters
  - `apps/admin-web/src/components/reports/ReportsTable.vue` — project filter control
  - `packages/web-shared/src/components/` — potential new multi-select filter component
  - `openspec/specs/reports-api/spec.md` — spec delta
  - `openspec/specs/saved-reports/spec.md` — spec delta
