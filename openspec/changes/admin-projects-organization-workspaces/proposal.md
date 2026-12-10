# Proposal

## Why

The admin Projects page currently renders a flat list of workspace projects with no organization context. Projects originate from two distinct sources — manually approved GitHub organizations (allowed orgs with OAuth + App installation) and external organizations auto-created when users track time on issues outside their allowed scope via the Chrome extension. Admins have no way to see which organizations own which projects, manage external organizations, or act on an organization as a unit (archive, rename, convert). GitHub issue #617 requests this.

## What Changes

- **Master-detail Projects page**: replace the flat projects table with a master-detail layout (left card lists organizations, right card shows projects of the selected organization), following the Time Entries page pattern.
- **Organization list with presets**: "All projects" and "Ungrouped" preset entries (like Invoices' InvoiceGroups), plus real organization entries, each badged as Allowed or External with project counts. List supports search, sort, and filter by type.
- **Persisted external organizations**: external orgs (currently derived only from `project_external_refs.external_key` prefixes) become first-class persisted workspace entities so they can be renamed, archived, and managed independently.
- **Organization CRUD**:
  - Cascade archive: archiving an org archives its projects, their tasks, and stops running time entries on those tasks.
  - Cascade delete: deleting an org permanently removes its projects, tasks, and time entries.
  - Rename: update an organization's display name (stored as an override; GitHub login stays canonical).
  - Manual creation: create an organization not tied to GitHub and add projects to it.
- **Bidirectional organization conversion**:
  - External → Allowed: promote an external org to allowed status and trigger GitHub App installation setup.
  - Allowed → External (unlink): remove the allowed-org policy row and installation; the org remains visible as external.
- **Project filtering by organization**: the `GET /projects` endpoint accepts an organization filter so the right panel loads only the selected org's projects server-side.
- **Contracts**: new shared contracts for organization list/detail responses and CRUD request payloads in `packages/shared`.

## Capabilities

### New Capabilities

- `workspace-organization-management`: Organization lifecycle for workspace-scoped GitHub and manual organizations — listing (allowed + external), classification, cascade archive, cascade delete, rename, manual creation, and bidirectional allowed↔external conversion.

### Modified Capabilities

- `admin-projects-page`: Page changes from flat table to master-detail layout with organization list on the left and org-scoped projects table on the right; adds preset entries ("All projects", "Ungrouped"), org-type badges, and list search/sort/filter.
- `project-management`: Projects list endpoint supports filtering by organization; project creation and import flows may resolve or assign an organization record.
- `workspace-github-organization-policy`: External organizations become persisted workspace entities with their own lifecycle; the allow-list policy is one classification of organization, not the only org surface.
- `data-model`: Organization entity gains classification (allowed/external), archived state, display-name override, and workspace-owned lifecycle beyond a bare policy row; project→organization association is stored, not only derived from external refs.
- `external-github-tracking`: External-reference materialization creates or links a persisted external organization record so the org appears in the management list immediately after first tracking.

## Impact

- **Layers affected**: multiple (backend, frontend, shared).
- **Backend** (`apps/api`): new organizations module/controller/service; Drizzle migration for organization entity table; cascade archive/delete logic following existing transaction + `stopRunningEntriesFor*` patterns; extended `GET /projects` query params.
- **Frontend** (`apps/admin-web`): `ProjectsView.vue` rewritten to master-detail; new organization list component (pattern from `InvoiceGroups` + `TimeEntriesView`); new composable for organization state; existing `ProjectsTable` reused for the right panel with org-scoped data.
- **Shared** (`packages/shared`): new Zod contracts for organization list, detail, create, rename, archive, delete, and conversion request/response shapes; contract additions to existing project list response if org association is included.
- **Contracts**: yes — new API contracts for organization CRUD and modified project list response.
- **Auth behavior**: no changes to authentication; admin-only guards extend to new organization endpoints. External→allowed conversion reuses the existing OAuth membership validation flow.
- **Deployment**: Drizzle migration required; no breaking changes to existing endpoints (new query param is optional).
