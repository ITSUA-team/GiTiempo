# Design

## Context

The reports API (`POST /reports/time`) currently accepts a single `projectId: z.uuid().optional()` and the admin-web frontend emulates multi-project aggregation by looping visible projects and issuing one request per project. This loop risks throttling on workspaces with many active projects (the code even special-cases a throttling error message). The saved-report config stores a single `projectId: z.uuid().nullable()`.

Issue #617 / PR #618 introduces a `workspace_organizations` table with `projects.organizationId → workspace_organizations.id`. This is the "client" entity — no separate Client entity is needed.

See proposal.md for motivation and the two-phase split.

## Goals / Non-Goals

**Goals:**

- Phase 1: Replace single `projectId` with `projectIds[]` across the entire stack (contract, API, admin-web UI, saved reports). Eliminate the N-requests-per-project frontend loop.
- Phase 2 (blocked on #617): Add `organizationIds[]` filter so users can select one or more organizations (clients) and instantly see all time across their projects. Both `projectIds` and `organizationIds` can be combined with AND logic.
- Give users flexible filtering variations: all projects of one client, specific projects within a client, projects across different clients, or individual projects without organization context.

**Non-Goals:**

- Creating a separate "Client" entity — Organization from #617 fills that role.
- Redesigning the reports page layout — only the project filter control changes from single-select to multi-select.
- Adding organization CRUD UI to the reports page — organization management lives on the Projects page (#617).
- Changing the PDF export flow (WYSIWYG — the client sends the document, server styles it).
- Changing the `groupBy`, `sortBy`, `search`, or `userId` filter behavior.

## Decisions

### 1. Contract change: `projectId` → `projectIds[]` (clean break, no deprecation period)

**Decision:** Replace `projectId: z.uuid().optional()` with `projectIds: z.array(z.uuid()).max(100).optional()` in `timeReportRequestSchema`. Replace `projectId: z.uuid().nullable()` with `projectIds: z.array(z.uuid()).nullable()` in saved report config schemas. No backward-compatible alias.

**Why:** The `POST /reports/time` body uses `.strict()`, which rejects unknown properties. The admin-web SPA is the only consumer of this endpoint. A deprecation period would add complexity (accept both fields, resolve precedence) for no benefit when there is one client and one deploy cycle.

**Alternative considered:** Keep `projectId` as a deprecated alias alongside `projectIds`. Rejected — adds service-layer branching and contract surface for a single-consumer internal API.

### 2. Service layer: `inArray` replaces `eq` for project filtering

**Decision:** In `buildQueryContext` (L179–181), replace `eq(projects.id, query.projectId)` with `inArray(projects.id, query.projectIds)` when `projectIds` is a non-empty array. When `projectIds` is omitted or empty, no project-id condition is pushed — the existing workspace and PM-scope conditions already limit the result set.

For Phase 2, when `organizationIds` is provided, push `inArray(projects.organizationId, query.organizationIds)`. When both `projectIds` and `organizationIds` are provided, both conditions are pushed (AND logic — a row must match at least one project in `projectIds` AND at least one organization in `organizationIds`).

**Why:** `inArray` is the natural Drizzle operator for multi-value filtering on a single column. Both conditions are independent `WHERE` clauses, so combining them with AND is automatic.

**Alternative considered:** Resolve `organizationIds` to `projectIds` on the backend before querying. Rejected — adds a join/lookup step and loses the ability to distinguish "project explicitly selected" from "project implied by organization" in future debugging.

### 3. Frontend: eliminate the visible-project fetch loop

**Decision:** Replace `fetchReportRowsForScope`'s per-project loop with a single `POST /reports/time` call. When no specific projects are selected, send `projectIds` as omitted (or empty) so the server returns all in-scope projects in one paginated response. When specific projects are selected, send their IDs in `projectIds`.

**Why:** The loop exists because the server only accepted one `projectId`. With `projectIds[]`, one request replaces N requests, eliminating throttling risk and reducing latency.

**What changes in the fetch composable:**
- `useReportFilters.getCurrentFetchFilters()` — add `projectIds` to the returned `ReportSetupFilters` (populated from the table's project filter selection, or null/empty for all projects).
- `useReportRowsData.fetchReportRowsForScope()` — replace the per-project loop with a single paginated fetch using `projectIds`.
- `report-data-helpers.getVisibleReportProjectsForScope()` — either removed or simplified (no longer needed for the fetch loop; may remain for UI option filtering).
- `toTimeReportQuery()` — map `projectIds` to the request body instead of `projectId`.

### 4. Frontend: multi-select project filter control

**Decision:** Replace the `FilterAutoComplete` (single-select AutoComplete wrapper) for projects with a PrimeVue `MultiSelect` component configured with checkbox mode, a clear button, and a "All projects" placeholder when empty.

**Why:** `FilterAutoComplete` is a single-value wrapper with no `multiple` prop. PrimeVue `MultiSelect` is the standard multi-value selector in the existing PrimeVue v4 stack and supports chips, checkboxes, and clear — matching the established design token system.

**Alternative considered:** Extend `FilterAutoComplete` with a `multiple` prop. Rejected — AutoComplete with multiple is a search-as-you-type pattern, not a checkbox list; MultiSelect is more appropriate for selecting from a known list of projects.

### 5. Saved-report config: array availability checking

**Decision:** Replace the single-value `keepAvailable(id, available)` helper with an array-aware `keepAvailableIds(ids, available)` that filters the array to only IDs present in the available set. When all IDs are dropped, the result is `null` (not an empty array), matching the model's "no filter" state everywhere else.

**Why:** The current `keepAvailable` returns `{ id, dropped }` for a single value. For arrays, we need to filter and report which IDs were dropped, while preserving the remaining valid selections. When all IDs are dropped, the result is `null` (not an empty array) — `null` is the model's "no filter" state everywhere else, and the UI has no "no selection vs all projects" distinction.

### 6. Phase 2 isolation: `organizationIds` in contracts and service, no UI until #617

**Decision:** Phase 2 contract and service changes (`organizationIds` in `timeReportRequestSchema`, saved report configs, and `buildQueryContext`) can be implemented in the same codebase as Phase 1 but must be guarded: the `projects.organizationId` column does not exist until migration 0037 from PR #618 is applied. The service code must conditionally apply the organization filter only when the column exists or when #617 has landed.

**Preferred approach:** Implement Phase 2 as a separate follow-up change after #617 is merged. This avoids dead code and conditional schema checks. The Phase 1 contract can be designed to make adding `organizationIds` later a non-breaking addition (new optional field).

## Risks / Trade-offs

- **[Breaking contract change]** → The `projectId` → `projectIds[]` rename breaks any existing saved presets that stored `projectId`. The tolerant read schema (`storedSavedReportConfigSchema`) must handle legacy configs by migrating `projectId` (single UUID) to `projectIds: [projectId]` on read. This is a one-line `.transform()` on the stored schema.
- **[PM scope validation with arrays]** → The PM scope currently validates a single `projectId` against assigned projects. With `projectIds[]`, the service must filter the array to only in-scope project IDs. The existing PM scope conditions (`isActive` + `public-or-assigned`) already apply as `WHERE` clauses, so out-of-scope projects in `projectIds` simply return no rows — no explicit pre-validation is needed.
- **[UI parity]** → The multi-select control must match the visual density of the current single-select `FilterAutoComplete`. Use the same `pt` presets from `@gitiempo/web-config/theme` and the same width constraints.

## Migration Plan

1. **Contract + API + Frontend in one release** — since the admin-web SPA is the only API consumer, deploy the updated contract, API service, and frontend together.
2. **Saved-preset migration** — the `storedSavedReportConfigSchema` (tolerant read boundary) transforms legacy `{ projectId: "<uuid>" }` to `{ projectIds: ["<uuid>"] }` on load. No database migration is needed — the `config` column is `jsonb` and is parsed at read time.
3. **Rollback** — if needed, revert the contract, API, and frontend together. Any saved presets created with `projectIds[]` after the deploy would fail the legacy `projectId` schema on rollback; the tolerant read schema would drop the unknown field and treat the preset as "all projects".

## Open Questions

- **Phase 2 UI design:** How should the organization filter appear alongside the project filter in the reports UI? Options: (a) two independent multi-selects, (b) hierarchical cascader where selecting an organization narrows the project list. This is a design question for the UI designer and does not affect the API contract or backend — both UI patterns work with the same `projectIds[]` + `organizationIds[]` API.
