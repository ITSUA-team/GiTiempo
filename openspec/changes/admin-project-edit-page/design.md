# Design

## Context

The admin Projects page edits a project through an inline row-expansion form (`apps/admin-web/src/components/forms/ProjectEditForm.vue`, rendered in the row expansion of `ProjectsView.vue`): project name, member assignments, Project manager select, Visibility select, billable default checkbox, time rounding select, and an archive/unarchive footer. Name, description, and color are not all editable there — description and color have no inline editor at all.

Save orchestration lives in `apps/admin-web/src/composables/projects/useProjectEditActions.ts`: `canEdit()` gates on the Admin role, member/PM changes are diffed via `assignMember`/`removeAssignment`, and — a workaround for an API quirk — the unchanged name is omitted from the PATCH body (the API can 409 an archived project whose stored name is sent back unchanged). After a save that changed `defaultBillableForTasks`, `useProjectBillableBackfillFlow` + the shared `BillableDefaultBackfillDialog` (`packages/web-shared/src/components/BillableDefaultBackfillDialog.vue`) offer a follow-up backfill of existing tasks/time entries. Rounding options come from `apps/admin-web/src/lib/rounding-step-options.ts` (sentinel `0` = inherit, label `Inherit from workspace (N min)`) with the workspace value from `apps/admin-web/src/composables/useWorkspaceRoundingSettings.ts`.

On the backend (`apps/api/src/projects/services/projects.service.ts`), `updateProject` (L416-531) goes through `requireProjectForUpdate` (L842-869), which accepts **admin or pm** (PM scope: any *visible active* project; only `isActive` was admin-only). `backfillBillableDefault` (L533-586) uses the same guard. Reactivation (`isActive: true`) auto-renames via `resolveAvailableProjectName` (`apps/api/src/projects/project-name-policy.ts` L57-96) when an active project holds the name — silently appending a `(2)` suffix. Name uniqueness is active-projects-per-workspace, case-insensitive, advisory-lock serialized. An external-reference project's visibility change to public is already rejected with 422.

A GitHub association is derivable server-side from `project_external_refs` (`provider = 'github'`; schemas in `apps/api/src/projects/schemas/projects.schema.ts` and `apps/api/src/projects/schemas/project-external-refs.schema.ts`). `GET /projects/:id` already exists server-side (`projectDetailResponseSchema`) but `apps/admin-web/src/services/admin-projects-client.ts` has no client method for it yet.

Contracts need **no changes**: `packages/shared/src/contracts/projects.ts` — `updateProjectSchema` already accepts `name`, `description`, `color`, `visibility`, `defaultBillableForTasks`, `isActive`, `timeRoundingStepMinutes`; `projectResponseSchema` carries `description` + `color`; the backfill schema already exists.

Routing precedents: full-page form at `projects/new` → `AddProjectView.vue`; params route `invoices/:id` → `InvoiceDetailView.vue`. `AdminAppShell.vue` (L89) carries a TODO to map a second project subpage in `activeName` — this change resolves it via `apps/admin-web/src/router/index.ts` (`adminRouteAllowedRoles`), `apps/admin-web/src/constants/routes.ts` (kebab `admin-<page>` names) and `apps/admin-web/src/constants/admin-shell.ts` (`ADMIN_PAGE_NAMES_BY_ROUTE_NAME`).

`docs/ui/pages-admin.md` §Projects Page currently documents "the project name is the edit entry point" and "no separate row-actions column" — both must be rewritten. Test coverage today: `apps/api/test/projects-tasks.e2e-spec.ts` (PM update matrix, archive/unarchive, backfill, rounding), `apps/api/test/project-name-races.e2e-spec.ts` (concurrent unarchive auto-rename), `apps/api/test/external-github-tracking.e2e-spec.ts`; admin-web unit specs for `ProjectEditForm`, `useProjectEditActions`, `ProjectsTable`.

So this change moves general-info editing (name, description, color, visibility, billable default, rounding step) into a dedicated admin-only page, reduces the inline form to assignments + PM + archive actions, and hardens the backend: admin-only PATCH authorization, GitHub-immutable names, unchanged-name no-op, and a predictable restore conflict instead of a silent rename. Refs GitHub issue #469.

## Goals / Non-Goals

**Goals:**

- Dedicated **Project settings** page at `projects/:id/edit` (admin-only) with name, description (≤2000), color (nullable `#RRGGBB`), visibility, billable default for new tasks, and time rounding step (with "Inherit from workspace" option) — full-page form pattern from `AddProjectView`.
- Backend authorization: `PATCH /projects/:id` and the billable-backfill endpoint become workspace-admin-only. **BREAKING**: PMs lose project metadata update ability.
- GitHub-sourced project names are read-only, enforced server-side (422) and surfaced in the UI (disabled input + explanation).
- Unchanged-name PATCH no-ops the rename/conflict handling (fixes the archived-project 409 quirk; retires the frontend omission workaround).
- Restoring an archived GitHub project whose name conflicts → actionable 409, no auto-rename, no partial restore.
- Reduced inline form: members, Project manager, archive/unarchive footer only.
- Edit entry points on the Projects page (desktop row action; mobile pencil navigation).
- Unarchive toast branches: renamed-to-X explanation only for non-GitHub projects; GitHub restore conflicts surface as actionable error toasts.
- Docs and design parity notes updated; parity frames documented in this file (no `.pen` frame exists yet — same fallback as `admin-projects-organization-workspaces`).

**Non-Goals:**

- No `packages/shared` contract or OpenAPI changes (existing schemas already accept every field; no `pnpm openapi:export` needed).
- No member/PM assignment permission changes (already admin-only; route guards unchanged).
- No PM project-creation changes.
- No GitHub-side writes or rename propagation — the stored association is only read; the remote GitHub project is never modified.
- No external-project management view; external references stay private and cannot convert or go public (existing invariants, now surfaced on the page).
- No redesign of `ProjectsTable` internals beyond the new Edit row action and the mobile pencil behavior.
- No changes to authentication or route-guard mechanics; no batch/bulk editing.

## Decisions

Each grouping follows the corresponding app rules (`apps/api/AGENTS.md`, `apps/admin-web/AGENTS.md`, `packages/web-shared/AGENTS.md`, root `AGENTS.md` monorepo rules; frontend UI work loads the `gitiempo-frontend-rules` skill and reads `docs/ui/INDEX.md` first).

### API

**D1 — General-info PATCH and backfill become workspace-admin-only.**

`updateProject` and `backfillBillableDefault` replace `requireProjectForUpdate`'s admin|pm acceptance with an admin-role requirement. A PM loses all project PATCH ability — today a PM can update metadata of any visible active project, and only `isActive` was admin-only; after this change no project field is PM-patchable. Member/PM assignment permissions are unchanged (already admin-only routes), and PM project creation is unchanged. The guard's PM visibility-scoping path becomes dead for PATCH and is removed or reduced accordingly.

**D2 — GitHub-sourced names are read-only (422).**

For a project that has a GitHub association (`EXISTS project_external_refs WHERE project_id = ... AND provider = 'github'`), a PATCH whose `name` differs from the *stored* name — including casing-only changes — is rejected with 422 `GitHub project names cannot be changed in GiTiempo`, without modifying the project. The association check is always derived from the stored ref row, never from any client-provided source field (the update schema keeps `trackingMode` absent). Unchanged names fall through to D3. Unchanged behavior: the external-reference privacy invariant and the 422 on visibility→public for external-reference projects stay as-is.

**D3 — Unchanged-name no-op (backend hardening).**

Independently of GitHub status, a PATCH carrying the project's current name (case-insensitive equality with the stored name) skips the active-name conflict check only: no `findActiveProjectNameConflict`, no auto-rename — but the provided casing is still written, so re-casing a non-GitHub project's own name keeps working exactly as today. This enables saving an archived project with its unchanged name — today that can 409 when an active project's derived name collides — and is backwards compatible with today's frontend, which already omits the field. Precedence: the skip applies only to non-reactivating updates; a reactivating PATCH (`isActive: true` on an archived project) always runs the restore name handling regardless of whether the request includes the name — GitHub + conflict → D4 409, non-GitHub + conflict → existing auto-rename. Together D2+D3 compose an explicit branch order for a GitHub project: name present and `!== stored` (case-sensitive) → 422; else case-insensitively equal → conflict check skipped (non-reactivating only), requested casing written for non-GitHub projects.

**D4 — Restore conflict for GitHub projects (409).**

In the reactivation branch (archived → active), if the project has a GitHub association **and** `findActiveProjectNameConflict` finds a conflict, `updateProject` throws 409 with an actionable message naming the conflicting project ("rename the conflicting active project first"). No auto-rename, no partial restore — the existing single transaction already guarantees atomicity. This check keys off the project's *stored* name and runs regardless of whether the request includes a `name` field — the D3 unchanged-name skip never applies to reactivation (see precedence there). Non-GitHub restores keep `resolveAvailableProjectName` auto-rename (with its `(2)`-suffix derivation), so `project-name-races.e2e-spec.ts` keeps covering that path for non-GitHub projects.

### Admin-web

**D5 — Route and shell wiring.**

- `apps/admin-web/src/constants/routes.ts`: `routeNames.projectEdit = 'admin-project-edit'` (kebab `admin-<page>` convention), path `projects/:id/edit`.
- `apps/admin-web/src/router/index.ts`: route record with `allowedRoles = adminRouteAllowedRoles[routeNames.projectEdit] = [Admin]`.
- `apps/admin-web/src/constants/admin-shell.ts`: `ADMIN_PAGE_NAMES_BY_ROUTE_NAME[routeNames.projectEdit] = 'Project settings'`.
- `apps/admin-web/src/components/layout/AdminAppShell.vue`: extend the `activeName` mapping (L89-90 TODO) with `projectEdit → routeNames.projects`, same as `invoiceDetail → invoices`, so the Projects nav item stays highlighted for the subpage; the obsolete TODO comment is removed as part of the change.

**D6 — New `ProjectEditView.vue` full-page form.**

Pattern from `AddProjectView.vue`: back link to the Projects page, page header ("Project settings" + project name context), a `<Form>` with `zodResolver` over the new `projectGeneralInfoFormSchema`, and per-field inline errors. Fields in order:

- **Project name** — `InputText`; disabled with the explanation `GitHub project names cannot be changed in GiTiempo.` when the loaded project is GitHub-sourced (source flag read from the server-derived project data, same derived source the projects list/detail responses carry — never a client guess).
- **Description** — `Textarea`, max 2000, nullable (empty = null).
- **Color** — PrimeVue `ColorPicker`, mapped to a nullable `#RRGGBB`; a cleared/removed color resolves to `null` (an explicit clear affordance is needed because the picker always produces a hex).
- **Visibility** — `Select` Public/Private; disabled with explanation for external-reference projects (existing locked-private pattern from `ProjectEditForm`).
- **New task billable default** — labeled checkbox (existing pattern).
- **Time rounding step** — `Select` from `rounding-step-options.ts` (first option `Inherit from workspace (N min)`, `N` from `useWorkspaceRoundingSettings`); the sentinel `0` maps to `null` at PATCH time.

Save → PATCH `updateProject`, backfill trigger per D8. Cancel → back to the Projects page. A 409 name conflict surfaces as an inline error on the name field (the `isApiErrorStatus` status-match pattern used by `AddProjectView`, the shared helper in `packages/web-shared/src/http.ts`); the unchanged name is always sent (D3 removes the need to omit it).

**D7 — Data loading.**

`apps/admin-web/src/services/admin-projects-client.ts` gains `getProject` calling `GET /projects/:id` and parsing with the existing `projectDetailResponseSchema` (endpoint already exists server-side). The workspace rounding value comes from the existing `useWorkspaceRoundingSettings` composable. Page load states follow the management-page precedent (loading skeleton / retryable request-error surface).

**D8 — Backfill follow-up on the edit page.**

The shared `BillableDefaultBackfillDialog` is mounted on the edit page and the existing `useProjectBillableBackfillFlow` composable is reused. The trigger logic is identical to today's inline form: after the PATCH, when `savedProject.defaultBillableForTasks !== project.defaultBillableForTasks` and downstream records exist, open the popup on both the success path and the error/fallback path of the save, offering backfill of existing tasks and/or existing time entries.

**D9 — Reduced inline form and composable split.**

`ProjectEditForm.vue` keeps only: the member assignments editor (`AutoComplete multiple dropdown forceSelection`, chips, shown while the project's *stored* visibility is Private — the existing documented gate, now reading the stored value since the form no longer edits visibility), the Project manager select (both visibilities), the `Cancel`/`Save` actions, and the status-specific footer (`Archive project` / `Unarchive project`). Name, Visibility, billable default, and rounding inputs are removed from the inline form.

The composable split mirrors the responsibilities: `useProjectEditActions` keeps assignment diffs (`assignMember`/`removeAssignment`, admin-only as today) and the inline save path (assignments + `isActive` via the archive actions). A new `apps/admin-web/src/composables/projects/useProjectGeneralInfoActions.ts` owns the edit-page save: data prep, the `updateProject` PATCH (name included, no longer omitted), and the D8 backfill trigger, reusing the same client methods with the existing generation-guard pattern.

**D10 — Edit entry points on the Projects page.**

- **Desktop**: `ProjectsTable.vue` adds an `Edit` icon/text button to each project row as a trailing action beside the name cell. The name text keeps toggling row expansion. This is a single inline action — no dedicated actions column is introduced, superseding the documented "no separate row-actions column" rule for this one control. It emits an intent; `ProjectsView.vue` navigates to `projectEdit` with the project id.
- **Mobile**: the existing Edit pencil icon in `MobileRecordCard`'s actions (in `ProjectsTable.vue`) navigates to the edit page instead of toggling expansion; the name chevron keeps toggling expansion. The archive icon action is untouched.

**D11 — Unarchive toast branches.**

In `apps/admin-web/src/composables/projects/useProjectArchiveActions.ts`, the unarchive handling branches on the outcome, not on a locally-computed classification: a successful unarchive whose response name differs from the pre-unarchive name keeps the existing "renamed to X" explanation (this can only happen for non-GitHub projects, since GitHub restores either keep their name or fail); a 409 restore conflict renders the server's actionable message as an error toast — no rename happened. Existing confirmations and quiet-refresh behaviors are unchanged.

### Shared (`packages/web-shared`)

**D12 — Form-schema split in `packages/web-shared/src/validation/project-forms.ts`.**

- `projectEditFormSchema` shrinks to the assignments form: `managerUserId` + `memberIds` (name/visibility/billable/rounding fields removed; `ProjectEditFormInput` updates with it).
- New `projectGeneralInfoFormSchema` (`ProjectGeneralInfoFormInput`): `name` (required, max 255), `description` (string, max 2000, nullable), `color` (`^#[0-9A-Fa-f]{6}$`, nullable, empty input → null), `visibility` (`public`/`private`), `defaultBillableForTasks` (boolean), `timeRoundingStepMinutes` (inherit sentinel `0`; maps to `null` in the PATCH, matching the shared `roundingStepMinutesSchema`).

These schemas are consumed only by admin-web today (user-web does not import them — verified); per `packages/web-shared/AGENTS.md` the user app still gets lint/typecheck verification.

### Docs

**D13 — `docs/ui/pages-admin.md`.**

Rewrite the Projects Page section: the "project name is the edit entry point" and "no separate row-actions column" bullets are replaced by the new Edit entry points (desktop trailing Edit action; mobile pencil navigation; name/chevron keeps expansion), and the "Project settings row" bullet is rewritten for the reduced inline form (members, PM, archive footer only). A new "Project settings page" subsection (in the style of the Invoices "Detail page" subsection) documents the full-page form, the GitHub name-immutable state, the external-reference visibility lock, and the error surfaces. The docs note that design parity frames for the page are documented in this `design.md` (see `.pen Design Frames` below) — no `.pen` file exists for this page yet, the same fallback as `admin-projects-organization-workspaces`.

## Backend / Frontend coordination

- **Contract-free coordination**: no `packages/shared` schema changes and no OpenAPI re-export. The edit page sends exactly the fields `updateProjectSchema` already validates; `GET /projects/:id` + `projectDetailResponseSchema` already exist server-side and gain their first frontend consumer (`getProject`).
- **Sequencing**: ship the backend decisions (D1-D4) before/with the frontend so the page is built against final semantics. Backend-first is compatible with today's SPA: PATCH without a name keeps working (the current form omits unchanged names), only Admins use admin-web so D1 breaks nothing there, and the D2 422 can only fire from the current inline form when a changed name is submitted — the reduced inline form removes that path in the same change.
- **Workaround retirement**: the `useProjectEditActions` unchanged-name omission (L111) exists only to dodge the archived-project 409. After D3, the edit page always sends the name; the omission code dies with this change.
- **Toast/error coupling**: D11's unarchive branches depend on the D4 server contract (409 message must be actionable and directly displayable; 200 response carries the final name for the renamed case). The e2e specs pin both message surfaces.
- **Backfill flow unchanged end-to-end**: same `backfillProjectBillableDefault` client method and dialog component; only the mounting location moves with the billable-default field (inline form → edit page).

## Planned file changes

Exact paths, grouped by app/package. No changes to `packages/shared` or `packages/web-config`.

### API (`apps/api`)

- `apps/api/src/projects/services/projects.service.ts` — `updateProject` (L416-531): admin-only guard, unchanged-name no-op (D3), GitHub-name 422 (D2), restore-conflict 409 (D4); `backfillBillableDefault` (L533-586): admin-only guard (D1); `requireProjectForUpdate` (L842-869) reduced to the admin requirement.
- `apps/api/src/projects/project-name-policy.ts` — reused as-is (`resolveAvailableProjectName`, `findActiveProjectNameConflict`); only touched if guard extraction needs it.
- `apps/api/src/projects/schemas/projects.schema.ts` — no changes expected (contracts already cover all fields).
- Unit tests: `apps/api/src/projects/services/projects.service.spec.ts` — authorization and name-handling branches.
- E2E: `apps/api/test/projects-tasks.e2e-spec.ts`, `apps/api/test/project-name-races.e2e-spec.ts`, `apps/api/test/external-github-tracking.e2e-spec.ts` (see Testing strategy).

### Admin-web (`apps/admin-web`)

- `apps/admin-web/src/constants/routes.ts` — `projectEdit` route name.
- `apps/admin-web/src/router/index.ts` — route record + `adminRouteAllowedRoles`.
- `apps/admin-web/src/constants/admin-shell.ts` — page-name entry.
- `apps/admin-web/src/components/layout/AdminAppShell.vue` — `activeName` mapping (resolves the L89 TODO).
- `apps/admin-web/src/views/ProjectEditView.vue` — **new** view (D6).
- `apps/admin-web/src/composables/projects/useProjectGeneralInfoActions.ts` — **new** page save composable (D9).
- `apps/admin-web/src/composables/projects/useProjectEditActions.ts` — reduced to assignments + inline-save responsibilities (D9).
- `apps/admin-web/src/composables/projects/useProjectArchiveActions.ts` — unarchive toast branches (D11).
- `apps/admin-web/src/services/admin-projects-client.ts` — `getProject` (D7).
- `apps/admin-web/src/components/forms/ProjectEditForm.vue` — reduced inline form (D9).
- `apps/admin-web/src/components/ProjectsTable.vue` — desktop row Edit action + mobile pencil navigation (D10).
- `apps/admin-web/src/views/ProjectsView.vue` — wire the Edit intent/navigation and the reduced form props.
- `apps/admin-web/src/lib/rounding-step-options.ts` — reused as-is on the page.
- Specs: `apps/admin-web/src/components/forms/ProjectEditForm.spec.ts`, `apps/admin-web/src/composables/projects/useProjectEditActions.spec.ts`, `apps/admin-web/src/components/ProjectsTable.spec.ts`, plus **new** specs for `ProjectEditView` and `useProjectGeneralInfoActions`, and the `useProjectArchiveActions` error branch (see Testing strategy).

### Shared (`packages/web-shared`)

- `packages/web-shared/src/validation/project-forms.ts` — shrink `projectEditFormSchema`; add `projectGeneralInfoFormSchema` + input type (D12).
- `packages/web-shared/src/http.ts` — reused as-is (`isApiErrorStatus`).

### Docs

- `docs/ui/pages-admin.md` — rewritten Projects Page section, new "Project settings page" subsection, `.pen` fallback note (D13).

## Risks / Trade-offs

- **PM-facing integrations break on 403** (BREAKING, D1). Any direct API consumer with the PM role updating project metadata stops working. Mitigation: the BREAKING change is documented in proposal + specs, and the e2e matrix flips its expectations rather than silently dropping coverage.
- **GitHub admins can no longer rename GitHub projects**, even though the repo could be renamed on GitHub. This is a deliberate product decision (name↔repo association stability); the disabled input + explanation makes it visible instead of mysterious 422s.
- **Restore conflict asks the admin to do manual work** (rename the conflicting active project first) where today they get a silent `My Project (2)`. Trade-off: no divergent surprise names for GitHub-linked projects; the error message names the exact conflicting project to act on.
- **Behavior relaxation, not only tightening**: unchanged-name PATCHes now 200 instead of possible 409 for archived projects; scripts depending on the 409 (if any) are affected — unlikely, documented.
- **Extra navigation for quick metadata edits**: admins lose inline visibility/billable/rounding editing. Deliberate: those fields plus description/color gain a single home on the page; the inline form stays for assignments, the most frequent inline action.

## Migration Plan / Compatibility notes

- No DB migration: every field involved already exists (`project_external_refs` is the only source consulted, read-only).
- No contract/OpenAPI regeneration — `pnpm openapi:export` is not required by this change.
- Deploy order: backend first (D1-D4 are self-consistent and compatible with the current admin-web), then the admin-web change. Both ship under this single OpenSpec change.
- Compatibility deltas (BREAKING in **bold**): **(`PATCH /projects/:id`, PM role) returns 403 for all general-info updates**; (`PATCH /projects/:id`, any admin) with an unchanged name no longer 409s on archived projects; PATCH renaming a GitHub-associated project returns 422; restoring an archived GitHub project with a conflicting active name returns 409 instead of auto-renaming.

## Testing strategy

**API e2e** (`apps/api/test/projects-tasks.e2e-spec.ts`, `project-name-races.e2e-spec.ts`, `external-github-tracking.e2e-spec.ts`):

- PM PATCH matrix flips: existing "PM updates visible active project metadata" expectations become 403; backfill endpoint returns 403 for PM.
- GitHub rename → 422 (different name, and casing-only change); unchanged name (identical spelling) → 200.
- Archived project + unchanged name (even when a derived `(2)` name collision exists) → 200 without rename (D3).
- GitHub restore conflict → 409, no rename, project still archived-resolvable, and restore succeeds after the conflicting active project is renamed; non-GitHub restore keeps the auto-rename behavior (retains the `project-name-races` coverage).
- External-reference invariants stay green: visibility→public 422, trackingMode absent from the update schema.

**API unit** (`projects.service.spec.ts`): guard branch (admin vs non-admin), the D2/D3 name branch order, D4 conflict path, and the backfill guard.

**Admin-web unit** (Vitest): new `ProjectEditView` spec (loading, save payload incl. name-always-present, cancel, 409 → inline name error, GitHub name disabled + explanation, external-ref visibility lock, rounding inherit mapping, backfill dialog trigger incl. error path); reduced `ProjectEditForm.spec.ts`; split `useProjectEditActions.spec.ts` + new `useProjectGeneralInfoActions.spec.ts`; `ProjectsTable.spec.ts` (desktop Edit action emission, mobile pencil navigation, name/chevron expansion intact); `useProjectArchiveActions` unarchive toast branches (renamed-to-X vs 409 error).

**Shared**: `packages/web-shared` schema split → run both web apps' lint + typecheck per `packages/web-shared/AGENTS.md`; no user-web behavioral coverage needed (verified: user-web does not import these schemas).

## .pen Design Frames

No `.pen` frame exists for this page yet. Per root `AGENTS.md` the frames below are the design-parity checklist for implementation; generating an `admin-project-edit.pen` file is attempted separately (the same fallback as `admin-projects-organization-workspaces`). Reference frames from the existing `GiTiempo.pen`: "Admin · Projects" (current table + inline form).

### Frame 1: Desktop — Project settings page (1440×900)

Full admin dashboard layout:

- **Top bar** (64px): breadcrumb "Admin › Project settings", avatar on right
- **Sidebar** (80px, icon-only): Projects icon highlighted (bg-accent-tint + text-brand) via the `activeName` mapping
- **Main content** (bg-app-bg, p-6): centered single-column form page, pattern from Add Project

**Form card** (SurfaceCard):

- Back link "Back to projects" above the card; page header "Project settings" with the loaded project's name as context
- Fields in order: **Project name** (`InputText`; GitHub-sourced → disabled + helper `GitHub project names cannot be changed in GiTiempo.`), **Description** (`Textarea`, 2000-char bound), **Color** (`ColorPicker` swatch + clear → null), **Visibility** (`Select` Public/Private; external-reference → disabled locked to Private + explanation), **New task billable default** (labeled checkbox), **Time rounding step** (`Select`, first option `Inherit from workspace (N min)`)
- Action row: `Save` (primary) + `Cancel` (secondary)
- Loading: form skeleton (header + fields); load error: retryable request-error surface
- 409 state: inline error under the name field ("name already exists" — server message rendered inline per the `isApiErrorStatus` pattern), other fields keep their values

### Frame 2: Mobile — Project settings page (375×812)

Same page, mobile breakpoint (<640px):

- **Bottom nav** replaces the sidebar; main content p-4, single stacked column
- Form fields full-width in the order above; `Save`/`Cancel` as the trailing action pair
- Same disabled/explanation states for GitHub name and locked external-reference visibility

### Frame 3: Desktop — Projects row expansion, reduced inline form (updated)

The existing Projects page (org tag bar, stats row, projects card), with the expanded row form reduced to:

- `Select members` (`AutoComplete multiple dropdown forceSelection`, chips) — present only while the project's stored visibility is Private
- `Project manager` (Select) — both visibilities
- Footer: `Archive project` (active) / `Unarchive project` (archived), plus existing confirmations
- The row's project name cell carries the trailing `Edit` icon/text button beside the name text; the name text itself still toggles the expansion; no dedicated actions column

### Frame 4: Mobile — Projects record card with Edit navigation (updated)

- `MobileRecordCard`: project name (font-medium) with chevron toggling expansion, member tags, hours + source + visibility metadata
- `#actions`: the **Edit pencil navigates to the Project settings page** (tooltip "Edit project") instead of toggling expansion; archive icon action unchanged

## Open Questions

- Exact server-side wording/field of the D4 409 message (it must name the conflicting active project and be directly displayable in the toast) — settled at implementation, pinned by the e2e spec.
- Whether the reduced inline form needs additional guarding for assignments on archived projects beyond whatever `ProjectEditForm` enforces today — carry over current behavior unchanged.
