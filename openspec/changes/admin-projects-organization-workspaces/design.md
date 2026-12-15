# Design

## Context

The admin Projects page is a flat table (`apps/admin-web/src/views/ProjectsView.vue` + `ProjectsTable`): three workspace-level `StatCard`s and one `SurfaceCard` listing every project in the workspace, filtered client-side, edited inline. There is no organization concept in the UI.

On the backend, organizations exist only as policy rows:

- `workspace_github_organizations` (allow-list, `apps/api/drizzle/0012_gigantic_gressill.sql`) — the policy that gates OAuth membership (`WorkspaceGitHubOrganizationsService` in `apps/api/src/github/services/workspace-github-organizations.service.ts`) and that `workspace_github_installations` are keyed on.
- External organizations have no representation at all. They are only *derivable*: `project_external_refs` rows carry `external_key = 'owner/repo'`, and `GithubTaskMaterializationService.materializeExternalReference` → `createExternalProjectForRepo` creates a project + ref (provenance `user-supplied`), resolving owner casing via `resolveCanonicalOrganizationLogin`. Nobody can list, rename, archive, or delete an "external org" because it is not an entity.
- `projects` has no organization association; `GET /projects` (`ProjectsController` @Controller('projects'), `ProjectsService.listProjects(AuthUser)`) takes no query params — the list is role-scoped only (admin sees all; non-admin sees public + assigned + own-time-external). Archiving a project (`PATCH isActive:false`) affects nothing else; only `stopRunningEntriesForProject` closes running timers.

So this change introduces, for the first time, a persisted workspace organization entity with lifecycle, a project→organization link, cascade operations, and a single-column Projects page UI organized around a horizontal organization tag bar. The Projects-page layout was migrated from the initial master-detail design to the tag bar during this change (`docs/ui/pages-admin.md` → Projects Page is the approved final layout). UI parity reference: a new `admin-projects-organizations.pen` file (desktop and mobile frames) will be created for this change and treated as the parity checklist per root `AGENTS.md`.

## Goals / Non-Goals

**Goals:**

- Persisted workspace organization entity (`workspace_organizations`) covering three observable kinds: allowed (GitHub, linked to a allow-list policy row), external (GitHub, not linked), and manual (not GitHub-tied).
- Single-column Projects page: horizontal organization tag bar above the stats row and the org-scoped `ProjectsTable`, with "All projects" and "Ungrouped" presets (InvoiceGroups selection semantics), one pill per organization with its project count, the "New organization" create trigger on the bar, classification badges on the projects context heading, and no search/sort/filter controls on the bar.
- Organization CRUD: list (with project counts), manual creation, rename (display-name override; canonical login immutable), cascade archive, cascade delete (archived-first guard).
- Bidirectional conversion: External → Allowed (reuses allow-list validation + GitHub App setup) and Allowed → External (unlink policy row + installation, org survives as external).
- Server-side project filtering: `GET /projects` accepts an organization filter honored for all roles, AND-ed with existing visibility rules.
- New shared Zod contracts for organizations and extended project list responses, OpenAPI-exported.
- Full mobile parity (< 640px): the same horizontal organization tag bar (horizontally scrollable like desktop), `MobileRecordCard` project list, hidden stat cards, chrome suppression via `@media` as in `TimeEntriesView.vue`.

**Non-Goals:**

- No changes to authentication, tokens, or admin guard mechanics.
- No per-organization permission model — organization management stays admin-only; member-facing surfaces are unchanged.
- No GitHub org metadata sync (avatar, description, member counts) beyond what listing already derives.
- No moving existing projects between organizations (only create-time assignment; see Open Questions).
- No changes to the Chrome extension: external-tracking behavior changes only inside `GithubTaskMaterializationService`.
- No billing/quota/invoice-grouping at the organization level.
- No redesign of `ProjectsTable` internals beyond feeding it org-scoped data and adding its mobile `MobileRecordCard` rendering.

## Decisions

Each grouping follows the corresponding app rules (`apps/api/AGENTS.md`, `apps/admin-web/AGENTS.md`, root `AGENTS.md` monorepo rules; frontend work loads the `gitiempo-frontend-rules` skill).

### API

New feature module at `apps/api/src/organizations/` (controller + service + DTOs), registered in `app.module.ts`, mirroring the `projects/` / `invoices/` layout.

**D1 — New `workspace_organizations` entity table; allow-list stays policy-only.**

Rather than overloading `workspace_github_organizations`, a new table holds the organization *entity* (identity, classification, lifecycle state). The policy table keeps its current responsibility (OAuth allow-list validation, provenance) and gains a hard link to the entity it classifies. This keeps `WorkspaceGitHubOrganizationsService` semantics reviewable in isolation and lets external/manual orgs exist without touching allow-list code paths.

```sql
CREATE TABLE "workspace_organizations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE restrict,
  "classification" varchar(16) NOT NULL CHECK ("classification" IN ('allowed','external')),
  "normalized_login" varchar(255),  -- GitHub org login (canonical spelling); NULL for manual orgs
  "display_name_override" varchar(255),
  "is_archived" boolean NOT NULL DEFAULT false,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CHECK ("classification" <> 'allowed' OR "normalized_login" IS NOT NULL)
);
CREATE UNIQUE INDEX "workspace_organizations_workspace_login_unique"
  ON "workspace_organizations" ("workspace_id", lower("normalized_login"))
  WHERE "normalized_login" IS NOT NULL;
CREATE INDEX "workspace_organizations_workspace_id_idx" ON "workspace_organizations" ("workspace_id");
ALTER TABLE "workspace_github_organizations"
  ADD COLUMN "organization_id" uuid REFERENCES "workspace_organizations"("id") ON DELETE restrict;
```

- One entity per GitHub login per workspace, enforced by the case-insensitive partial unique index — regardless of whether it first appeared via allow-list, external tracking, or backfill. `normalized_login` stores the canonical spelling (allow-list rows are already normalized; external rows keep the `external_key` owner casing as written by materialization).
- Display-name resolution order (service-level): `display_name_override` → `normalized_login` → `Organization {id}`. Rename writes only `display_name_override`; manual orgs set `display_name_override` at creation (required, since they have no login to fall back on).
- `classification='allowed'` is derivable from the policy FK but is stored (plus a NOT NULL login CHECK) so list queries and lifecycle guards don't join the policy table. The CHECK constraint plus service flow keep it in sync: every policy row always references an entity, so an unlinked org can never claim `allowed`.
- `workspace_id` FK is `restrict` to match the durable-data convention (`projects.workspaceId`); the allow-list's own `cascade` FK predates this and is unchanged.
- `workspace_github_organizations.organization_id` is `NOT NULL` after backfill — every allow-list row must classify exactly one entity. `ON DELETE restrict` means deleting an entity requires removing its policy row first (handled inside the delete transaction, D5).

**D2 — Project→organization association.**

```sql
ALTER TABLE "projects"
  ADD COLUMN "organization_id" uuid REFERENCES "workspace_organizations"("id") ON DELETE restrict;
CREATE INDEX "projects_organization_id_idx" ON "projects" ("organization_id");
```

- Nullable: projects created before this change (or without a resolvable org) stay "ungrouped"; this preserves the "All projects"/"Ungrouped" presets.
- `ON DELETE restrict`, not cascade: org deletion must remove projects *deliberately, in order, inside one service transaction* (D5) so we can stop running timers and satisfy intermediate FKs — a DB-level cascade would race the `stopRunningEntriesFor*` step and skip guards.

**D3 — Endpoints (all admin-only, workspace-scoped from `AuthUser`, same guard pattern as `ProjectsController`).**

| Method | Path | Purpose | Notable errors |
|---|---|---|---|
| GET | `/organizations` | Org list incl. `projectCount` + `activeProjectCount` (single aggregate join; no N+1). Optional `includeArchived` (default true; UI filters client-side). | — |
| POST | `/organizations` | Manual org creation `{ displayName }` (no login). | 400 invalid name |
| PATCH | `/organizations/:id` | Rename `{ displayName }` (writes `display_name_override`). | 404 |
| POST | `/organizations/:id/archive` | Cascade archive (D4). Idempotent on already-archived orgs. | 404 |
| DELETE | `/organizations/:id` | Cascade delete (D5). | 404, 409 not archived, 409 time entries invoiced |
| POST | `/organizations/:id/convert-to-allowed` | External → Allowed (D6). | 404, 409 already allowed, 409 manual org, 422 GitHub validation failed |
| POST | `/organizations/:id/unlink-allow-list` | Allowed → External (D6). | 404, 409 not allowed |
| GET | `/projects` | Extended with `organizationId` filter (D7). | 400 invalid param |

`WorkspaceOrganizationsService` orchestrates; cross-cutting steps delegate to existing services (`WorkspaceGitHubOrganizationsService`, `GithubInstallationsService`, `ProjectsService`, time-entries helper) rather than duplicating their logic.

**D4 — Cascade archive (single transaction).**

Mirrors the existing soft-archival + `stopRunningEntriesFor*` pattern, lifted to organization scope:

1. `SELECT ... FOR UPDATE` on the org row (serializes against concurrent archive/delete/convert).
2. Set `is_archived = true` on the org.
3. Set `isActive = false` on all of the org's projects (only currently-active ones).
4. Set the archival flag on those projects' tasks (same task column semantics used elsewhere; set-based `UPDATE ... WHERE project_id IN (...)`, not per-project service calls).
5. Stop running time entries for those projects via the transaction-aware `stopRunningEntriesForProjectIds(tx, projectIds)` helper (close open-ended entries with ≥ 1s duration, exactly as today's `stopRunningEntriesForProject`).

The `stopRunningEntriesForProject` logic is refactored so the same helper can run inside an external `EntityManager`/transaction — the organizations service must not nest its own implicit transaction over it. Response returns the archived org + affected counts (projects/tasks/running entries closed) so the UI can state the impact of what it just did in the confirmation toast.

**D5 — Cascade delete (single transaction).**

Hard delete of everything under the org. Required guard: org must already be archived (`409` otherwise) — this guarantees running timers are already closed and gives the UI a deliberate two-step flow.

Delete order (bottom-up to satisfy `restrict` FKs; `time_entries.taskId`, `tasks.projectId`, and `projects.workspaceId` are restricting):

1. Guard, inside the txn: refuse (`409`) if any of the org's time entries are referenced by invoice data (see Risks — invoiced history must not silently vanish).
2. Lock org row `FOR UPDATE`; collect project ids (and task ids) under the org.
3. Delete time entries of those tasks.
4. Delete those tasks.
5. Delete `project_external_refs` rows of those projects (project FK is `cascade`, but the explicit delete keeps the step order legible and audit-able).
6. Delete those projects.
7. If the entity is classified `allowed`: delete its `workspace_github_installations` rows, then the `workspace_github_organizations` policy row (both needed before the entity — `organization_id` is `restrict`).
8. Delete the `workspace_organizations` row; commit.

**D6 — Derivation + conversion.**

- *Backfill (migration, see Migration Plan):* allowed entities from policy rows; external entities from distinct `project_external_refs` owners (GitHub repo refs whose `external_key` splits to a non-empty owner) that don't already match an allow-list login; then `projects.organization_id` from each project's ref owner.
- *New external tracking:* `GithubTaskMaterializationService.createExternalProjectForRepo` find-or-creates the entity (`classification='external'`, login from the ref owner, canonical casing already resolved by `resolveCanonicalOrganizationLogin`) in the **same transaction** as project + ref creation, and sets `project.organizationId`. First tracking makes the org visible in the management list immediately — no polling or later reconciliation.
- *Allow-list add/remove stay entity-aware:* `WorkspaceGitHubOrganizationsService.add()` resolves-or-creates the entity by case-insensitive login, links it, and flips `classification` to `'allowed'`; `remove()` (still non-cascading) flips the entity's classification to `'external'`. This is what makes unlink (Allowed → External) work: unlink-allow-list deletes the policy row and its installations, the entity survives as external with its projects intact. Convert-to-allowed (`external` → `allowed`) runs the existing `add()` validation path (GitHub visibility + membership/OAuth checks → `422` surface) then flips classification; the response carries the installation setup payload from `GithubInstallationsService` so the UI can walk the existing setup flow.

**D7 — `GET /projects` organization filter.**

`listProjects` gains a validated optional query param: `organizationId` accepts a UUID, or the reserved value `none` (projects with `organization_id IS NULL`); absent means no filter. The filter is a plain additional `WHERE` on `projects.organization_id` and is applied for **every** role — non-admin visibility rules (public + assigned + own-time-external) remain AND-ed on top, never bypassed. Request validation goes in a Zod DTO per `apps/api/AGENTS.md`; OpenAPI is re-exported.

### Admin-web

Follows `apps/admin-web/AGENTS.md` and the `gitiempo-frontend-rules` skill: management tables are dumb/presentational (emit intents, parent owns mutations), desktop table + mobile `MobileRecordCard` below 640px, no PrimeVue responsiveLayout, parity against the `.pen` frames.

**D8 — `ProjectsView.vue` rewritten to the single-column tag-bar layout.**

The page stacks vertically: `OrganizationTagBar`, then the stats row, then the `ProjectsTable` card (see `docs/ui/pages-admin.md` → Projects Page). The initial master-detail proposal (the `TimeEntriesView.vue` two-column grid with an org-list search/sort/type-filter and a mobile `Select` org picker) was replaced by this tag bar design during the change; `useIsMobileViewport` and the mobile `MobileRecordCard` rendering remain.

- **Organization tag bar:** new `OrganizationTagBar` presentational component renders the 56px bar — an icon-only `New organization` create trigger (plus icon) on its left, opening a create menu with `Manual organization` and `GitHub organization`, followed by a horizontally scrollable pill row. Selection model copied from `InvoiceGroups.vue`: computed options `[{ id: null, name: 'All projects' }, { id: UNGROUPED_ORGANIZATION_ID, name: 'Ungrouped' }, ...orgs]`; `null` = All, the sentinel maps to `organizationId=none`, otherwise the org UUID. Pills show display name + project count (GitHub-linked pills show an avatar); the selected pill uses the accent-tint highlight and `aria-pressed`; archived orgs render dimmed with strikethrough names. While loading with no data yet the bar shows skeleton pills (sr-only `Loading organizations…`); a failed load renders an inline error + `Try again` inside the bar while the create trigger and preset pills stay visible; an empty org list is not a distinct empty state. The bar intentionally has no search/sort/filter controls — org counts per workspace are tens, not thousands, so the full list is always rendered; the selected pill scrolls into view on selection change.
- **Projects card:** existing `ProjectsTable` reused as-is, fed org-scoped rows. Its card header is the organization context heading: the selected org's display name with its classification badge, the App installation status indicator (allowed orgs only), and an icon-only Manage menu (ellipsis) carrying Rename, Archive/Delete, Convert to Allowed / Unlink; preset selections render plain "All projects" / "Ungrouped" titles without badge, indicator, or menu; the primary icon-only `New project` action sits next to the search control. Below 640px the table is replaced by a `MobileRecordCard` list. Empty/loading/error states use `EmptyStateBlock` / `RequestErrorCard` / `ManagementPageSkeleton`.
- The stats row (three `StatCard`s) sits below the tag bar and above the projects table and follows the selected organization context — superseding the original workspace-scoped note in this decision (the MODIFIED stats requirement drives this).
- All mutations live in `ProjectsView.vue`; `OrganizationTagBar` and the table emit intents only.
- Create/rename/convert/delete flows use PrimeVue Dialogs (create + rename forms, confirmation dialogs that restate cascade impact before firing).

**D9 — Data layer: new client + composable.**

- `services/admin-organizations-client.ts` (pattern of `admin-projects-client.ts`): typed fetchers over the new contracts, plus the `organizationId` param added to the projects list fetcher.
- New `composables/organizations/useAdminOrganizationsData.ts`, modeled on `useManagedTimeEntries` / `InvoiceGroups` mutation pattern: shallowRef collections, per-resource generation counters (no stale-write races), flush-sync watchers on the query object, reselect-first on load, and `handleReadFailure` 401/403/404 escalation. Writes invalidate both the organizations query and the projects query (and management summary), and re-run through the generation guards.
- Selection resilience mirrors InvoiceGroups: if the selected org is deleted or converted, selection falls back sanely (deleted → All; converted keeps selection with updated classification); archiving keeps selection so the admin sees the archived state they just created. If the selected org is an exact re-fetch miss, fall back to All rather than a stuck empty projects list.

### Shared

New `packages/shared/src/contracts/organizations.ts` (contracts stay backend-safe per root rules):

- `organizationSummarySchema`: `id`, `displayName` (resolved), `canonicalLogin: string | null`, `classification: 'allowed' | 'external'`, `isArchived`, `projectCount`, `activeProjectCount`, `createdAt`, `updatedAt`.
- `organizationsListResponseSchema` (`{ data: OrganizationSummary[] }`).
- `createOrganizationRequestSchema` (`{ displayName }`), `renameOrganizationRequestSchema` (`{ displayName }`).
- `convertToAllowedResponseSchema`: extends the summary with the installation-setup payload expected by the existing setup flow (exact shape aligned with `GithubInstallationsService` at implementation time).
- Extended project list item: optional `organization: { id, displayName, classification } | null` and the list endpoint's `organizationId` query param schema (`uuid | 'none'`).

Contracts are the single source for both DTO validation and OpenAPI export (`pnpm openapi:export` after changes).

## Risks / Trade-offs

- **Cascade delete destroys history.** Time entries under a deleted org can be referenced by invoice lines; silently deleting invoiced time would corrupt historical invoices. Mitigation: hard guard (409) when any org time entry is referenced by invoice data, documented in the UI copy. Resolution of "block vs. keep invoiced entries with detached tasks" tracked in Open Questions.
- **Backfill correctness.** Migration backfill matches owners case-insensitively across `project_external_refs` and the allow-list; a project with refs under multiple owners is ambiguous (backfilled to the most recently synced ref, flagged for spot-check). Post-migration verification queries (below) are part of shipping, and the migration is applied before any new-code deploy that depends on the columns.
- **Race conditions on lifecycle ops.** Concurrent archive/delete/convert on the same org could interleave destructively. Mitigation: `SELECT ... FOR UPDATE` on the org row first, all guards re-checked inside the transaction, generation guards on the client.
- **Allowed-org delete affects live auth paths.** Deleting an entity classified `allowed` removes its allow-list row and installations — OAuth membership checks (`assertOrganizationAllowed`) and installation webhooks stop working for that org. This is intended (the admin chose to delete it), but the confirmation dialog must state it explicitly; the archived-first guard guarantees it never happens as a single-click surprise.
- **Classification drift.** `classification` is derivable-but-stored; a bug in add/unlink paths could desync it from the policy FK. Mitigation: single choke points (`add()`, `remove()`, `convert`/`unlink` endpoints) mutate classification; the CHECK constraint pins the invariant that allowed ⇒ login present; a reconciliation assertion can be added to the service tests.
- **Single-param `none` sentinel.** Reusing `organizationId=none` keeps the API surface to one optional param, at the cost of an overloaded value space; a wrong `none`-handling on the client yields "ungrouped" results that are clearly distinguishable from empty, so the failure mode is visible, not silent.
- **Full-list tag bar without filtering.** The tag bar always renders the full organization list with no search/sort/filter controls (small cardinality: tens per workspace); if org counts ever grow, the list endpoint's existing search/sort/filter params and `includeArchived` handling are the escape hatch — noted, not built.
- **Monolithic ProjectsView setup (deferred refactor, PR #618 review P1 #21).** `ProjectsView.vue`'s setup script (~945 lines) still coordinates five responsibilities — project state, organization dialogs, GitHub setup, and installation-callback cleanup — so its lifecycle logic is only verifiable through view-level integration specs. Follow-up (task 5.7): extract app-local composables (`useProjectsOrganizationDialogs`, `useProjectsInstallationCallback`) so each lifecycle can be verified independently.

## Migration Plan

One Drizzle migration, `apps/api/drizzle/0037_workspace_organizations.sql` (journal updated in `meta/_journal.json`):

1. Create `workspace_organizations` (D1 columns, CHECK, indexes).
2. Backfill allowed entities from `workspace_github_organizations` (`classification='allowed'`, login = `normalized_login`, `created_by_user_id` copied), then set `organization_id` by matching `(workspace_id, normalized_login)`.
3. Backfill external entities: distinct owners from GitHub-repo `project_external_refs` rows, `INSERT ... SELECT DISTINCT` with `NOT EXISTS` on a case-insensitive login match, classification `'external'`.
4. Add `workspace_github_organizations.organization_id`, backfill (step 2 already), then `ALTER ... SET NOT NULL`.
5. Add `projects.organization_id` + index; backfill from each project's GitHub-repo ref owner matching the entity login (case-insensitive), choosing the most recently synced ref when ambiguous.
6. Everything above stays `NULL`-safe and additive — no existing column is rewritten, nothing is dropped, so rollback is simply "new code doesn't read the new columns".

Backward compatibility:

- `GET /projects` works identically without the new param; the added `organization` field is additive to the response.
- All new endpoints are new; no existing endpoint changes behavior.
- The extension materialization path changes *internally* (entity + `organizationId` in the same transaction); external refs and project payloads it produces are unchanged.

Verification after applying (run in a staging copy): every `workspace_github_organizations` row has `organization_id`; entity count per workspace ≥ 1; `projects.organization_id` matches ref owners for all ref-bearing projects; no project has `organization_id` pointing at another workspace's entity.

## .pen Design Frames

The following frames should be created in `admin-projects-organizations.pen` at the project root. Reference frames from the existing `GiTiempo.pen`: "Admin · Projects" (current flat table), "Admin · Time Entries" (master-detail pattern), "Admin · Invoices" (InvoiceGroups left panel pattern).

### Frame 1: Desktop — Projects with Organization Workspaces (1440×900)

Full admin dashboard layout:
- **Top bar** (64px): breadcrumb "Admin › Projects", user avatar on right
- **Sidebar** (80px, icon-only): active Projects icon highlighted with bg-accent-tint + text-brand
- **Main content** (bg-app-bg, p-6): single-column layout — organization tag bar, stats row, projects card

**Organization tag bar** (56px SurfaceCard below the top bar):
- Icon-only "New organization" create button (plus icon, rounded-full secondary text button) on the left
- Horizontally scrollable pill row takes the remaining width:
  - Pills in order: "All projects" with total project count, "Ungrouped" with its count, then one pill per workspace organization (name + project count; GitHub-linked pills show a 24px avatar)
  - Selected pill: bg-accent-tint + border-accent-tint, severity=undefined (brand text)
  - Unselected: severity=secondary
  - aria-pressed on each pill
  - Archived organizations: dimmed with strikethrough names
- No search, sort, or filter controls — the full organization list is always rendered
- Loading state: skeleton pills (3 × 2rem rounded pills) with sr-only "Loading organizations…" status; New organization button remains
- Error state: inline text-destructive message + "Try again" text button inside the bar; preset pills and create button remain
- Empty state: not a distinct empty state — preset pills and the create button remain

**Stats row** (3 StatCards, h-108px, hidden on mobile, between the tag bar and the projects card): Active / Private / Public counts scoped to the selected context

**Projects card** (full width, SurfaceCard, padding-class p-0 sm:p-4):
- Header row (organization context heading):
  - Left: selected org name as title (text-lg font-semibold) + classification Tag ("Allowed" in brand color / "External" in muted / "Manual" in secondary) + App installation status icon + icon-only Manage menu (ellipsis) for organization actions; presets render "All Projects" / "Ungrouped" titles without badge, status icon, or menu
  - Right: "New Project" icon-only primary action next to the search control
- Filter row: global search InputText ("Search Projects Table", right-aligned), Select for source (GitHub Repo / Manual), MultiSelect for members, Select for hours (Any / Tracked / 40h+ / No hours), Select for visibility (All / Public /Private)
- Table (ManagementTableShell, PrimeVue DataTable):
  - Columns: project name (with expand toggle), members (Tag chips), total hours, source, visibility/status Tags
  - Expandable rows: inline ProjectEditForm (existing, unchanged)
  - Selected row: bg-accent-tint
  - Row height: h-12, text-[13px]
  - Header: bg-app-bg, text-[13px] font-semibold
- Below table: ListPagination (shared, always-show on desktop)
- Loading: ManagementPageSkeleton
- Error: RequestErrorCard with retry
- Empty: EmptyStateBlock with context-aware copy ("No projects in this organization yet" vs "No matching projects" when filtered)

### Frame 2: Mobile — Projects with Organization Workspaces (375×812)

Same page, mobile breakpoint (<640px):
- **Top bar** (64px): same breadcrumb, avatar
- **Bottom nav** (replaces sidebar): icon row with active Projects tab
- **Main content** (bg-app-bg, p-4): single column, stacked

**Organization tag bar** (same as desktop):
- Same horizontal organization tag bar as desktop with the "New organization" create button and the preset/organization pills, horizontally scrollable like the desktop bar
- No separate organization Select — selection, create, and error retry all live on the bar

**Projects panel** (SurfaceCard with transparent background on mobile via @media):
- Card chrome suppressed (bg-transparent, shadow-none) via scoped @media (max-width: 639px)
- Header: organization context heading with the selected org name, classification badge, and icon-only Manage menu; "New Project" icon-only button
- No stats cards on mobile (hidden below sm)
- Filter row: wraps to 2 rows, selects go full-width
- Record body: MobileRecordCard grid (grid min-w-0 gap-3) instead of DataTable
  - Each card: project name (font-medium), members as small tags, hours + source + visibility in MobileRecordMetadataList
  - #actions slot: icon-only actions (edit, archive) with tooltips
- ListPagination: 5-page truncation (mobile mode), always-show=false

### Frame 3: Organization Actions — Archive Confirmation Dialog (480×auto)

Dialog (min(480px, calc(100vw - 2rem))):
- Title: "Archive organization"
- Warning text: "This will archive {org name} and all its projects, tasks, and time entries. Running timers will be stopped."
- List of impacted items: "N projects, M tasks, K time entries"
- Actions: "Cancel" (secondary, text) + "Archive" (destructive severity)
- Use useConfirmation pattern

### Frame 4: Organization Actions — Delete Confirmation Dialog (480×auto)

Dialog:
- Title: "Delete organization permanently"
- Warning text: "This will permanently delete {org name} and all its projects, tasks, and time entries. This action cannot be undone."
- Requires org to be archived first (if not archived, show "Archive this organization first before deleting." with disabled delete button)
- Check for invoiced time entries (if found, show 409 error inline: "N time entries are linked to invoices. Remove invoice links before deleting.")
- Actions: "Cancel" + "Delete permanently" (destructive)

### Frame 5: Organization Actions — Rename Dialog (480×auto)

Dialog (AppDialog with form):
- Title: "Rename organization"
- InputText: current display name (or GitHub login if no override set)
- Helper text: "This changes the display name only. The GitHub login stays {login}."
- Actions: "Cancel" + "Save" (primary, disabled if empty or unchanged)

### Frame 6: Organization Actions — Convert to Allowed Flow (480×auto)

Dialog:
- Title: "Promote to allowed organization"
- Description: "This will add {org name} to your workspace's allowed organizations and start GitHub App installation setup."
- Prerequisite: admin's personal GitHub connection must be active
- If GitHub not connected: show "Connect your GitHub account in Settings first." with link
- Actions: "Cancel" + "Promote & Install" (primary)
- On success: redirects to GitHub App installation setup flow (same as Settings → add allowed org)

## Open Questions

- Invoiced time entries under cascade delete: hard 409 guard only, or offer a "preserve invoiced entries with tombstoned tasks" variant? (Leaning: guard only for v1.)
- Move/reassign an existing project between organizations (e.g., ungrouped → manual org): create-time assignment ships now; relocation UI/endpoint deliberately deferred.
- Org list pagination: ship unpaginated with `includeArchived` only, or add a cursor now? (Leaning: unpaginated; revisit if a workspace exceeds ~200 orgs.)
- Task archival column semantics for the cascade (the exact field set by project archive today) — confirm against `tasks` schema when implementing D4 so set-based updates mirror existing behavior exactly.
- Whether an org *detail* endpoint (`GET /organizations/:id`) is needed beyond the list payload, or the list response suffices for the detail drawer.
- Uninstall-vs-delete semantics for installation rows when unlinking: delete (chosen) vs. deactivate-and-keep for audit history.
