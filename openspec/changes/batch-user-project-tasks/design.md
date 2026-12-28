# Design

## Scope and baseline

The two acceptance criteria in [proposal.md](proposal.md) define the boundary of #652. The only new operation is the batch read. Preserve existing behavior wherever the new request replaces individual task-list reads.

`useProjectsData.ts` refreshes visibility on focus and rechecks own-time tasks even with unchanged project metadata. Keep the existing 30-second freshness and five-minute inactive retention policy. Timer and Time Entries share the same per-project keys. Their independent operations stay outside the page request budget.

## Decisions

### 1. Send exactly the IDs that need reading

Use authenticated, read-only `POST /tasks/batch-read` under the API prefix. This avoids URL length limits and keeps discovery independent of task freshness. Validate a strict body with a nonempty array of distinct project UUIDs in `projectIds`. Return 400 on invalid input and 200 on success.

The strict `results` envelope accepts a mix of items with exact fields. Each is either `{ projectId, accessScope, tasks: TaskResponse[] }` (possibly empty) or `{ projectId, unavailable: true }`. Reuse the task schema. Validate normalized UUID set equality, uniqueness, active tasks, workspace, project and task-to-group scope before any write. Fail malformed reads as a whole. Handle valid denials or changed group scopes separately under §4.

### 2. Resolve access and tasks as sets

Use one statement rooted in the authenticated user's current workspace membership with the predicate from `MembersService.resolveActiveMembership`. Evaluate role, assignments, entries and tasks in the same snapshot. Invalid credentials or missing membership return 401. Preserve the membership row even when every ID is unavailable.

- Match `ProjectsService.resolveProjectAccess` for requested active projects in this workspace. Exclude inactive projects even for admins. Admin, public or assignment grants full access first. Otherwise require external-reference tracking and a personal entry, even on an inactive task.
- Left join active tasks by workspace and project. For own-time, require an entry from this user on that exact task, including running entries. Use existence checks to prevent duplicates and preserve empty groups.
- Reuse GitHub joins, capabilities and task mapping. Mark absent IDs unavailable without further queries. Fail the entire request on database error.

### 3. Keep one transport owner and one cache per scoped collection

Coordinate the batch in the Projects data layer through TanStack Query. Keep the existing `userProjectsKeys.projectTasks(scope, projectId, accessScope)` entries as the only durable lists. Observe them without automatic page-owned single-project fetches. Keep the actual single-project query function available to consumers that explicitly need it. A transient in-flight key identifies the session generation, normalized scope, visibility revision and sorted required ID/scope pairs. Discard its payload after distribution. Never render a cached batch snapshot.

| Trigger | Required task reads after resolving visibility |
| --- | --- |
| Cold visit | Every active visible ID in one batch, zero requests for no IDs |
| Return | Missing, stale, invalidated or newly scoped collections only |
| Focus | Return rules plus own-time collections, even when fresh |
| Explicit refresh or retry | One batch for all currently active visible projects, sharing concurrent identical actions |
| Local filtering | None |
| Mutation | Reconcile affected entries, then read only incomplete or invalidated dependencies |

A single Projects scheduler collects demand after visibility resolves. A failed discovery launches no task requests. Register cold page demand before discovery. Let the initial idle timer lookup wait for the relevant batch slice, or reuse its completed network read from the same load through the existing authoritative read tracking. Retain the read identity until the lookup settles, the route exits or the scope changes. Never use an older or patched list as evidence. Resolve each per-key query function from its slice of the single validated response so `task-lookup-access.ts` sees a real server result and records omissions. A manual cache patch cannot establish permission. Keep the common promise alive while any current key needs it.

Use the current visibility cycle to recognize per-key network reads that started during focus, even if they finished before discovery. For unchanged scope, join pending reads, credit successes and expose failures once. Batch only the remainder. Exclude stale, invalidated or superseded results. Preserve the full explicit refresh intent and its waiters if focus replaces manual discovery. Settle them after the replacement reads succeed or fail.

Observe explicit invalidations even when page observers have automatic fetching disabled. Timer and Time Entries join current per-key reads and retain their individual endpoint when no batch covers the key. A child read that started before a required access check cannot satisfy it. In `loadProjectTaskOptions`, consult the same scoped reservation before returning local options or fresh query data. If pending, await it and recheck scope before deriving options.

### 4. Guard each write and eviction

Capture the session and visibility generation, scoped key and per-project revision at dispatch. On mutation success advance the affected list revision before awaiting existing invalidation or invoking page callbacks. Invalidation, replacement reads and eviction also retire that key. Detach its old promise before starting a replacement. Only the current owner may release its reservation. On completion, ignore obsolete successes and errors. Check each project's revision independently so an edit in A does not discard a valid result for B. Never match by array index.

- Apply successful creates, edits and deletes through existing mutation callbacks and timer reconciliation. Keep sorting, filters, counts and selected labels derived from live keys. A partial update cannot create a complete collection from a missing cache. If needed, queue only that project's current read. Preserve existing 409 behavior.
- Remove obsolete task keys and unauthorized dependent state on confirmed access loss. On an unavailable outcome or unexpected scope, hide the affected group and reconcile visibility once. Only publish data under a matching current scope. Batch all newly required keys from this check once, excluding unchanged authorized results. If discovery fails or disagreement persists, keep the affected groups hidden across consumers until a manual retry confirms access. Do not loop.
- Only a validated unavailable outcome or changed access is a per-project denial in a batch. A whole-request 403/404 has no per-ID verdict. Represent it as a batch error, never as individual 403/404 events in the lookup tracker. Preserve grants for retry but withhold affected content on authorization failure. An actual individual GET denial still revokes its key immediately.
- Keep usable authorized groups mounted on transient errors. Preserve loading, error and retry feedback for affected groups. Delegate authentication failures to the existing client. Never treat a denied read as a transient error or serve a denied collection. No automatic per-project fallback.

## Planned changes by package

| Area | Files and responsibility |
| --- | --- |
| Shared | Under root `AGENTS.md`, extend `packages/shared/src/contracts/tasks.ts`, its tests and exports. Regenerate `packages/shared/openapi.json` from the API. |
| API | Follow `apps/api/AGENTS.md`. Extend `src/tasks/{dto,controllers,services}` and reuse project access rules from `src/projects/services`. Cover mixed access in `test/projects-tasks.e2e-spec.ts`. |
| User web | Follow `apps/user-web/AGENTS.md`. Add the client operation in `src/services/time-entries-client.ts`. Coordinate reads in `src/composables/projects/useProjectsData.ts` and a focused helper. Preserve `src/lib/query-keys.ts` identity and `src/composables/query/index.ts` mutation semantics. Keep unrelated client interfaces narrow. |
| Documentation | Update `docs/API-ENDPOINTS.md`, the Bruno collection and request-count evidence under `docs/qa/`. |

## Risks / Trade-offs

- **Large requests and responses.** The body avoids URL limits, but payload size still scales with data. Measure representative large workspaces against real body limits. Reject oversize input explicitly and surface the error. Never truncate or silently split a page read.
- **Shared failure.** An outage can affect all requested groups. Retain valid cached data, show retry and distinguish an unavailable project from transport failure.
- **Authorization drift.** Compare batch results against single-project fixtures for every access path, including scope changes and empty projects. Measure SQL statement counts for 1, 11 and 50 projects with the same membership state.

## Migration Plan

1. Ship shared contracts, API and OpenAPI first. Verify the new route and unchanged individual reads against the same workspace.
2. Deploy user-web after all API instances support the batch. Compare browser requests and returned task IDs on cold load, focus, an edit and a return visit.
3. Roll back user-web first if parity or authorization checks fail. Keep the additive endpoint available until batch clients have drained. No data migration or cache conversion is required.
