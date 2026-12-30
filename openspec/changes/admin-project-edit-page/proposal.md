# Proposal

## Why

Admins have no dedicated place to edit a project's general information: the inline row-expansion form exposes visibility, billable default, and rounding, but not name, description, or color. At the same time the API lets any PM mutate project metadata, and restoring an archived GitHub project silently auto-renames it when its name is taken. This change consolidates project editing into a dedicated admin page with consistent, backend-enforced permissions. Refs GitHub issue #469.

## What Changes

- **Dedicated project edit page (admin-web)**: new route `projects/:id/edit` (admin-only) with name, description, color, visibility (Public/Private), billable default for new tasks, and time rounding step (with "inherit from workspace" option). Save and Cancel actions with the existing field validation, inline 409 name-conflict feedback, and the existing billable-default backfill follow-up flow. Save sends only the fields the admin changed — a no-change save sends no request — so concurrent edits saved by another admin are never overwritten, and the backfill follow-up works for active and archived projects alike.
- **Edit button per project**: desktop row and mobile record card gain an Edit action that navigates to the edit page. The project-name chevron remains the entry point for the inline row expansion.
- **Reduced inline form**: the row-expansion form keeps only member assignments, Project manager selection, and the archive/unarchive actions. Visibility, billable default, rounding step, and name move to the edit page instead of being duplicated.
- **Admin-only editing (backend)**: updating name, description, color, visibility, default billable, rounding step, and active state requires the workspace Admin role. **BREAKING** for direct API consumers: a PM can no longer update project metadata (today a PM can update any visible active project via `PATCH /projects/:id`). Member/PM assignment permissions are unchanged (already admin-only). PM project creation is unchanged.
- **GitHub-sourced project names are read-only**: for projects with a stored GitHub association (explicit imports and auto-created external-reference projects), the backend rejects any provided name that differs from the stored name, and the UI shows the name disabled with an explanation. Saving other settings with an unchanged name works; the GitHub association is preserved and the remote GitHub project is never modified. External-reference projects remain private and cannot change tracking mode (existing invariants, now surfaced on the page).
- **Restore without silent rename for GitHub projects**: restoring an archived GitHub project whose name conflicts with an active project is rejected with an actionable error (rename the conflicting project first); no automatic rename and no partial restoration. Non-GitHub projects keep the existing auto-rename-on-restore behavior.
- **Unchanged-name no-op (backend hardening)**: a PATCH carrying the project's current name is treated as unchanged and no-ops the name check instead of failing the active-name uniqueness rule (today it can 409 for archived projects, which the admin frontend works around by omitting the field). The edit page sends only changed fields, so the no-op primarily serves direct API consumers and retires the omit-the-name workaround.
- **Backfill record discovery for archived projects (additive contract)**: the project detail response gains `hasExistingTasks` / `hasExistingTimeEntries`, computed from stored records regardless of the project's active state, and the backfill follow-up flow uses the detail response as its single workspace-authorized record-existence source (the task-listing 404 for inactive projects stays untouched). OpenAPI artifacts are re-exported for the additive response fields.
- Documentation and design are updated for the new page and the reduced inline form: `docs/ui/pages-admin.md`, `docs/API-ENDPOINTS.md` (the breaking authorization change), and the approved `GITiempo.pen` frames — the existing Admin Projects desktop and mobile frames are updated and dedicated Project settings desktop and mobile frames are added.

## Capabilities

### New Capabilities

- `admin-project-edit-page`: dedicated admin page for editing project general information (name, description, color, visibility, billable default, rounding step), its admin-only access, GitHub read-only name handling, validation/conflict feedback, and the backfill follow-up flow on save.

### Modified Capabilities

- `project-management`: project general-info updates become admin-only (PM loses metadata update ability); GitHub-associated project names cannot be changed (casing-only changes included); unchanged-name PATCHes no-op the name check; restoring a GitHub project with a conflicting active name is rejected instead of auto-renamed; the project detail response reports existing downstream records, including for archived projects.
- `admin-projects-page`: the inline row-expansion form is reduced to members, PM selection, and archive/unarchive; the billable-default and rounding-step editing requirements move to the edit page; the projects table gains an Edit action per project; the unarchive auto-rename explanation applies only to non-GitHub projects.
- `admin-routing`: the admin route inventory gains the admin-only `admin-project-edit` route.

## Impact

- **Layers**: backend (`apps/api`), frontend (`apps/admin-web`), shared frontend validation (`packages/web-shared`), one additive response-field change in the shared contracts (`packages/shared`, re-exported through OpenAPI), docs. Request schemas need no changes — `updateProjectSchema`, `projectResponseSchema`, and the backfill schema already cover every edited field.
- **API behavior (BREAKING)**: `PATCH /projects/:id` general-info fields (name, description, color, visibility, defaultBillableForTasks, timeRoundingStepMinutes) and restore-on-conflict behavior change authorization (admin-only) and GitHub-name handling. Existing e2e expectations for PM updates and unarchive auto-rename must be updated. The `GET /projects/:id` response gains the additive `hasExistingTasks` / `hasExistingTimeEntries` fields.
- **admin-web**: new `ProjectEditView` + route + shell mapping, reduced `ProjectEditForm`, Edit actions in `ProjectsTable` (desktop and mobile), new `getProject` client method (endpoint already exists), reuse of the shared `BillableDefaultBackfillDialog` and backfill composable (its record-existence check switches to the detail response), and migration of the existing `ProjectsView` regression scenarios.
- **Auth/authorization**: this change tightens backend authorization; no authentication flow changes.
- **Docs/design**: `docs/ui/pages-admin.md` projects section rewritten for the new page and inline-form responsibilities; `docs/API-ENDPOINTS.md` updated for the breaking authorization and name-handling changes; the approved design frames live in `GITiempo.pen` (existing Admin Projects desktop/mobile frames updated, dedicated Project settings desktop/mobile frames added).
