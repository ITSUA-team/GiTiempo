# Design

## Context

See [proposal.md](proposal.md) for #676. The current menu, dialog and API enforce the unconditional archive prerequisite in `docs/ui/pages-admin.md` and the pending `admin-projects-organization-workspaces` change. The organization summary already distinguishes total projects from active projects.

## Goals / Non-Goals

- Keep eligibility consistent across the two UI controls and enforce it against current workspace data on the server.
- Reuse the existing deletion path. No new endpoint, automatic archival, counter, cache policy, schema migration or changes to organization restoration.

## Decisions

### API and shared OpenAPI

Follow `apps/api/AGENTS.md`. In `organizations.service.ts`, keep the workspace admin check and organization row lock. Within the same transaction, read the existing workspace-scoped project IDs before checking the archive prerequisite. Reject an unarchived organization with a nonempty ID list using the existing 409 message before any deletion. Reuse the empty-list path and zero counters for direct deletion. Keep archived cascades, invoice checks and applicable GitHub policy and installation cleanup intact.

This reuses the query needed for cascading deletion and avoids trusting a client count or performing a separate preflight. Update the DELETE summary in `organizations.controller.ts` and its generated entry in `packages/shared/openapi.json`. The shared payload schemas stay unchanged.

Exercise each existing invoice guard independently in deletion E2E tests. Use an archived organization with either a direct invoice project link and no invoiced entries, or an invoiced time entry with a null invoice project ID. Seed a nonempty invoice document for each case so a before/after comparison detects snapshot loss. No invoice behavior changes.

### Admin web

Follow `apps/admin-web/AGENTS.md`. Use one local eligibility helper in `organization-dialog-helpers.ts` for `ProjectsView.vue` and `OrganizationDeleteConfirm.vue`. Require a selected organization and either `isArchived` or `projectCount === 0`. Filtered rows and `activeProjectCount` can both hide archived projects. Keep Archive available for active organizations, preserve the pending restoration read guard and retain busy protection.

Use that decision for the menu command, archive guidance, confirm button and submit handler. Keep the destructive warning and Allowed organization notice.

### DELETE result ownership

In `useAdminOrganizationsData.ts`, apply success and conflict recovery only to the originating request generation. On confirmed success remove the target ID from the local list before reloading, reset selection to All projects only if the target is still selected and supersede prior list reads. Preserve existing scoped invalidation. A failed refresh leaves the ID absent and offers list retry without treating DELETE as failed. When a confirmed cascade deletes projects while a different scoped selection is active, refresh workspace counts from this data owner even if the original dialog has been replaced; an All projects load supplies its own counts.

In `useProjectsOrganizationDialogs.ts`, capture `getVisit()`, `dialogIdentity` and target ID at submission. As in Unarchive, check the same visit, dialog identity, delete kind and target ID after awaiting DELETE on both paths before closing, reloading counts or setting an error. Compare the captured ID with the dialog target ID, since success removes its summary. Ignore obsolete results even on return to the same workspace.

### Recovery from a stale zero count

For HTTP 409 with `message` equal to `The organization must be archived before it can be deleted`, immediately mark the target ID in the current generation and call `loadOrganizations()`. Preserve selection and show the server error inline in the originating dialog. Leave invoice errors and other failures on their current paths.

While marked, block Manage deletion, dialog confirmation and submission even if the dialog closes and reopens. A failed refresh retains the block and offers the existing list retry after closing the dialog. Retry only the read. Only a successful current-scope list read started after the conflict can clear the mark and re-evaluate eligibility from the returned summary. Discard obsolete responses using the existing request and scope checks. Reset the mark on scope change with the list. Keep restoration guards independent.

An unchanged selection does not trigger its watcher. When a fresh list read resolves a pending conflict, including on retry, explicitly invoke the existing `refreshProjects` callback once if the target is still selected in that visit. Reuse `useAdminProjectsData.ts` to refresh the scoped rows and management summary together, preserving filters and ignoring superseded reads. If selection changes, let its watcher handle the new selection. A panel read failure uses the existing inline read retry without repeating DELETE or overriding eligibility from the organization summary.

At that same recovery point, notify `ProjectsView.vue` once per current list response. For a scoped selection call `refreshWorkspaceProjectCounts()` even when counts were previously committed. For All projects use one fresh unfiltered list load and its count watcher, coalescing any selection-triggered load. Keep the existing request guard and last committed counts on failure. Workspace totals never determine deletion eligibility.

## Risks / Trade-offs

- A stale zero count can allow a repeat request after rejection. The temporary block covers the interval until fresh data replaces that count.
- The previous API rejects active empty organizations. Deploy the API first, then admin-web. Rolling back the UI first restores the stricter menu. Rollback cannot recover deleted data.

## Spec integration

The source of **Organization Delete Cascades Permanently** is currently `openspec/changes/admin-projects-organization-workspaces/specs/workspace-organization-management/spec.md`. Apply that baseline before syncing or archiving this MODIFIED delta. Adding a second independent deletion rule would leave the unconditional prohibition in place. Leave the predecessor and the separate unarchive change untouched in #676.
