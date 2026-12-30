# Design

## Context

See [#677](https://github.com/ITSUA-team/GiTiempo/issues/677) and the proposal. Organization archival already deactivates projects and tasks and stops running entries. Project reactivation checks the parent organization. The current summary counts active tasks, so an archive with many inactive tasks can show zero in an archive-style preview.

The organization lifecycle is specified in the pending `admin-projects-organization-workspaces` change. Both deltas here add distinct requirements and leave that change untouched.

## Goals / Non-Goals

- Make a single admin action sufficient to restore the complete organization and keep the existing guard on independent project reactivation.
- Treat all inactive children alike, including records archived before the feature shipped. Do not infer intent from timestamps, add history columns, restore deleted data or run a backfill.
- Keep authentication, GitHub access, archive and permanent delete semantics unchanged.

## Decisions

### Shared contracts and OpenAPI

Extend `packages/shared/src/contracts/organizations.ts` and its public exports. Add a non-negative `inactiveTaskCount` to organization summaries. Compute the project preview as `projectCount - activeProjectCount`. Count inactive tasks across every linked project in the same workspace, independent of project activity. Use the existing aggregate query to avoid a request per project or an extra preview route. Keep the reduced project organization projection unchanged.

In `organizationAggregateQuery`, constrain the projects LEFT JOIN by both organization ID and workspace ID in the join predicate. Preserve empty organizations. Use the same workspace boundary for projectCount, activeProjectCount, task counts, the preview and the mutation, even if a foreign project references this organization's ID.

Define the response for a bodyless `POST /organizations/{id}/unarchive` as the refreshed `organization`, non-negative `affectedProjects` and `affectedTasks`, and `renamedProjects` containing project ID, old name and new name for each change. Return actual transition counts. Regenerate `packages/shared/openapi.json` from the API build.

### API

Follow `apps/api/AGENTS.md`. Extend the organizations controller, DTOs and service under `apps/api/src/organizations`. Use existing UUID validation, workspace resolution, admin authorization and workspace-scoped lookup. Match archive's 200, 403 and 404 conventions.

After authorization, begin each attempt with a single consistent, nonlocking read of the organization summary by workspace and ID. A missing or foreign target returns the same 404. An active target returns 200 with that summary, zero counts and an empty rename list without writes. Both paths bypass name and row locks even during sustained contention.

Only an archived target enters the write path. In the same transaction try the workspace project-name lock with `pg_try_advisory_xact_lock` using the exact existing `hashtext('project-name:' || workspaceId)` key. A false result consumes an attempt without waiting. Acquire the scoped organization row with `FOR UPDATE NOWAIT` and recheck existence and archived state under lock. A concurrent DELETE may hold the organization while waiting for a project PATCH that needs the name lock. If deletion committed, return the ordinary 404. If another restore won, return the current active summary and the zero-change response. Competing restores apply the cascade at most once.

Acquire associated project rows in ID order with the same nonblocking row lock. Use one bounded attempt budget across namespace, organization and child contention. Bound any remaining lock waits, including task writes, with a transaction-local lock timeout. On contention release all locks by rolling back the restore attempt, then retry the entire transaction with bounded backoff and fresh reads. On exhaustion repeat the scoped read once and return a retryable 409 only if the target remains archived. Never retry a committed operation because a subsequent read failed.

For an archived parent, allocate names before applying updates. Activate inactive tasks under all linked projects, including any whose project was already active. Scope every write by workspace and association. Return the updated summary and counts. Leave time entries, invoices, assignments, classification, allow-list policy, GitHub links and installation state, tracking modes and visibility untouched.

#### Allocate project names in two passes

Use the suffix convention and 255-character length limit from `apps/api/src/projects/project-name-policy.ts`. The individual resolver looks up names prefixed by the full preferred name. That lookup misses occupied suffixes on a shortened base. The cascade needs a complete reservation set under the workspace name lock, with the same case-insensitive comparison as the database for every original and candidate.

1. Reserve all active workspace names. Visit inactive projects in ascending project ID order. Reserve each still-free original name for its first owner, preserving its spelling. Queue the remaining projects without allocating suffixes yet.
2. In the same ID order, use numbered suffixes from 2 upwards. With N distinct names reserved at this step, suffixes 2 through N + 2 give N + 1 distinct candidates, guaranteeing a free name even beyond 200. Shorten the original base safely at character boundaries to fit each suffix within 255 characters. Check the complete resulting name against active names, reserved originals and earlier allocations. Reserve the first free candidate immediately and record only actual changes in `renamedProjects`. Track the next suffix per original to avoid rescanning identical occupied candidates. Allocation never changes active names.

Reuse PostgreSQL’s lowercase forms for original names. Normalize distinct shortened bases together in one query before appending the space and numeric suffix. Apply all new names from a parameterized JSONB map keyed by project ID in the same scoped update that activates inactive projects. Leave the name column out when there are no conflicts.

With active `Atlas` and archived `Atlas` and `Atlas (2)`, the latter keeps its original name and the former receives `Atlas (3)`. Keep standalone project behavior outside this change.

### Admin web

Follow `apps/admin-web/AGENTS.md`, `docs/ui/pages-admin.md` and `docs/ui/patterns.md`. Preserve the Manage entry point on the Admin Projects frame in `GITiempo.pen`. The frame defines the trigger. Use the existing organization confirmation pattern for the new dialog.

Extend `admin-organizations-client.ts`, `useAdminOrganizationsData.ts` and `useProjectsOrganizationDialogs.ts`. Keep the menu in `ProjectsView.vue` and the dialog presentational under `components/organizations`. Bind the confirmed organization ID, request scope and current visit generation to the action. Disable duplicate submission and cancel without a write. Clear the confirmation on workspace change. Guard success, failure and pending-state cleanup in both the data and dialog layers by visit and dialog identity, including A → B → A. An earlier request cannot close a new dialog or show an obsolete toast.

#### Refresh affected admin data

Add a restore-specific invalidation set in `apps/admin-web/src/lib/query-keys.ts`. Existing organization mutations cover only organizations and projects. Dashboard also caches project totals and Reports can retain previous project names. For each successful restore, including a no-op response, pass these four distinct prefixes once to `invalidateQueryKeys` using the user ID, role and workspace ID captured at submission.

- `adminOrganizationsKeys.all(requestScope)` for organization summaries
- `adminProjectsKeys.all(requestScope)` for project lists and statistics
- `adminDashboardKeys.all(requestScope)` for all cached dashboard windows
- `reportsKeys.all(requestScope)` for report visibility and filtered rows

After the write succeeds, cancel and await outstanding reads under those same four prefixes before invalidating, including inactive queries. Exclude pre-restore completions from cache writes even when a transport returns late. Supersede pending local reads with the existing request counters. Leave other scopes, unrelated keys and other mutations unchanged. Cancelled and rejected restores trigger no success invalidation.

In `useReportRowsData.ts`, a filtered report can finish before refreshed Projects options. Keep server-supplied names authoritative. For a row lacking project identity, keep the single selected project ID from the producing request as fallback metadata and derive its label reactively from current authorized options at display time. Never store a resolved fallback label in fresh cached rows. Apply the same rule to retained rows under their original visibility scope. A missing or ambiguous option yields no inferred name. Preserve row identity, report grouping and the existing request count.

Projects also maintains local lists outside the query cache. Signal a successful restore to the currently mounted Projects view by the original scope, even if the initiating visit was disposed. Use one refresh path for both normal and late success. If the current user, role and workspace match, the current visit starts fresh organization, project list, statistics and tag count reads for its own selection. Guard each response by the current visit and latest request. This covers A → B → A when the second A already loaded archived data before the first A's write committed. A different scope ignores the signal. If Projects is absent its next mount reads fresh data.

If restoration supersedes an initial Projects read, the replacement must complete initialization. In `useAdminProjectsData.ts`, pass `setInitialLoaded: true` while the current visit is uninitialized, including on a read retry. Commit readiness only with the latest successful rows, stats, members and selection. Superseded reads cannot reset pending state, errors or readiness. Keep the workspace count refresh coordinated with the existing initialization watcher.

Only the originating visit and dialog may reconcile the mutation payload directly, close the confirmation or show rename feedback. Preserve the current selection and filters. Avoid duplicate reads when an active query already refreshes. Inactive Dashboard and Reports views reload on next use. Handle a successful write separately from refresh errors so retrying only reloads data. Keep ordinary success quiet. Use a short conflict toast for up to two changes within 120 characters. For longer messages, show a dismissible count and a reopenable dialog listing every old and new name. Clear that notice on scope change or the next successful restore. Use existing inline error, toast and logging conventions on failure.

## Risks / Trade-offs

- Previously inactive work becomes available again. Show the counts and explicit warning before submission, even for old archives.
- Displayed counts can change while a dialog is open. The server determines membership and reports actual changes at execution time.
- Concurrent requests could double-apply the cascade or collide on names. Cover simultaneous restores and reused names with database-backed tests.

## Migration Plan

Ship the API and shared contract before admin-web. The new server always supplies `inactiveTaskCount` and the restore response requires it. For existing operations make the field optional in the shared summary parser to tolerate old list and mutation responses in open tabs after rollback. Validate it as a non-negative integer when present. Never default an unknown count to zero. Hide Unarchive and guard submission when the field is absent, while preserving existing actions. If the route disappears after a confirmation opens, handle the failed POST without optimistic changes, reload the list and dismiss an obsolete confirmation when support is absent. Never automatically repeat the write.

Roll back admin-web first if needed. Existing records only change on confirmation. Rolling back the release does not undo completed restores. No schema migration is required.
