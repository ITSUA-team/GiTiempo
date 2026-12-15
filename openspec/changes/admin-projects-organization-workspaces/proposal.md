# Proposal

## Why

The admin Projects page currently renders a flat list of workspace projects with no organization context. Projects originate from two distinct sources — manually approved GitHub organizations (allowed orgs with OAuth + App installation) and external organizations auto-created when users track time on issues outside their allowed scope via the Chrome extension. Admins have no way to see which organizations own which projects, manage external organizations, or act on an organization as a unit (archive, rename, convert). GitHub issue #617 requests this.

## What Changes

- **Projects page with organization tag bar**: add a horizontal organization tag bar above the stats row and the projects list, keeping the page's single-column layout; an icon-only "New organization" create trigger sits on the left of the bar.
- **Organization tag bar entries**: "All projects" and "Ungrouped" preset pills (like Invoices' InvoiceGroups), plus one pill per organization showing its display name and project count. The tag bar intentionally has no search, sort, or filter controls — the organization list is small and always rendered in full. On mobile the same horizontal tag bar stays in place, horizontally scrollable.
- **Persisted external organizations**: external orgs (currently derived only from `project_external_refs.external_key` prefixes) become first-class persisted workspace entities so they can be renamed, archived, and managed independently.
- **Organization CRUD**:
  - Cascade archive: archiving an org archives its projects, their tasks, and stops running time entries on those tasks.
  - Cascade delete: deleting an org permanently removes its projects, tasks, and time entries.
  - Rename: update an organization's display name (stored as an override; GitHub login stays canonical).
  - Manual creation: create an organization not tied to GitHub and add projects to it.
- **Bidirectional organization conversion**:
  - External → Allowed: promote an external org to allowed status and trigger GitHub App installation setup.
  - Allowed → External (unlink): remove the allowed-org policy row and installation; the org remains visible as external.
- **GitHub Workspace Access moves from Settings to Projects**: adding allowed GitHub organizations — with OAuth membership validation, GitHub App installation setup, and access recovery flows — moves from the Settings page's `GitHub Workspace Access` card into the Projects page's organization create flow; the Settings `GitHub Workspace Access` card is retired.
- **Project filtering by organization**: the `GET /projects` endpoint accepts an organization filter so the projects list loads only the selected context's projects server-side.
- **Contracts**: new shared contracts for organization list/detail responses and CRUD request payloads in `packages/shared`.

## Capabilities

### New Capabilities

- `workspace-organization-management`: Organization lifecycle for workspace-scoped GitHub and manual organizations — listing (allowed + external), classification, cascade archive, cascade delete, rename, manual creation, and bidirectional allowed↔external conversion.

### Modified Capabilities

- `admin-projects-page`: Page keeps a single-column layout and adds a horizontal organization tag bar above the stats row and the projects list; adds preset entries ("All projects", "Ungrouped"), classification badges in the projects context heading, and the `New organization` create trigger. The tag bar provides no search, sort, or filter controls, and mobile keeps the same horizontal tag bar, scrollable. GitHub Workspace Access organization management moves in from Settings.
- `project-management`: Projects list endpoint supports filtering by organization; project creation and import flows may resolve or assign an organization record.
- `workspace-github-organization-policy`: External organizations become persisted workspace entities with their own lifecycle; the allow-list policy is one classification of organization, not the only org surface.
- `data-model`: Organization entity gains classification (allowed/external), archived state, display-name override, and workspace-owned lifecycle beyond a bare policy row; project→organization association is stored, not only derived from external refs.
- `external-github-tracking`: External-reference materialization creates or links a persisted external organization record so the org appears in the management list immediately after first tracking.

## Impact

- **Layers affected**: multiple (backend, frontend, shared).
- **Backend** (`apps/api`): new organizations module/controller/service; Drizzle migration for organization entity table; cascade archive/delete logic following existing transaction + `stopRunningEntriesFor*` patterns; extended `GET /projects` query params.
- **Frontend** (`apps/admin-web`): `ProjectsView.vue` keeps its single-column layout and gains the organization tag bar above the stats row; new `OrganizationTagBar` presentational component (selection semantics from `InvoiceGroups`); new composable for organization state; existing `ProjectsTable` reused for the projects card with org-scoped data; mobile keeps the same horizontal tag bar instead of a `Select` dropdown. The Settings page drops the `GitHub Workspace Access` card.
- **Shared** (`packages/shared`): new Zod contracts for organization list, detail, create, rename, archive, delete, and conversion request/response shapes; contract additions to existing project list response if org association is included.
- **Contracts**: yes — new API contracts for organization CRUD and modified project list response.
- **Auth behavior**: no changes to authentication; admin-only guards extend to new organization endpoints. External→allowed conversion reuses the existing OAuth membership validation flow.
- **Deployment**: Drizzle migration required; no breaking changes to existing endpoints (new query param is optional).
