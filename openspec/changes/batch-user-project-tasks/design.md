# Design

## Context

See [proposal.md](proposal.md) for the problem and scope. On the #652 baseline (`a250e96a`), `useProjectsData.ts` observes one task query per active project. Only the project query always refetches on focus. The page then checks stale collections and revalidates own-time tasks even if project metadata is unchanged. The issue's original description predates this distinction.

Time Entries, top-bar task options and last-timer context read the same scoped task keys. The existing list policy allows 30 seconds of freshness and five minutes of inactive retention. A second durable cache for the combined response would leave two copies to update after every mutation.

## Goals / Non-Goals

**Goals**

- Keep one task transport request per nonempty page read, with independent freshness, authorization and mutation handling for each project.
- Keep database round trips independent of project count. Test parity with the single-project read against the same fixtures.

**Non-Goals**

- Combining project discovery with task loading, changing single-project consumers' public API, fetching inactive tasks, changing cache lifetimes or changing the UI.
- Reducing the number of task rows rendered or implementing the pagination and search work in #569.

## Decisions

### 1. Send exactly the IDs that need reading

Use authenticated, read-only `POST /tasks/batch-read` under the existing API prefix with a strict body `{ projectIds: UUID[] }`. A GET with IDs in the URL risks exceeding request-line limits. Embedding tasks in every project response would couple discovery to task freshness and overfetch for other screens. The POST has no mutation side effects and explicitly returns 200. Invalid selection returns 400.

Return `{ results: (Available | Unavailable)[] }` keyed logically by project ID. The two shapes are:

| Outcome | Fields | Meaning |
| --- | --- | --- |
| Available | `projectId`, `accessScope`, `tasks: TaskResponse[]` | A complete default collection, possibly empty |
| Unavailable | `projectId`, `unavailable: true` | Echo only an ID the caller already supplied |

Use shared strict envelope schemas and reuse the existing task schema. Compare distinct UUIDs by normalized value. Validate request/result ID equality, variant, group and task uniqueness, active flag, workspace and scope before publishing anything. A malformed or incomplete response is a failed read. An explicit denial is a valid result. This preserves access to unaffected projects when visibility changes in flight.

### 2. Resolve access and tasks as sets

Require active membership once. Use the same rules as `ProjectsService.resolveProjectAccess` in a set-based selection restricted to the authenticated workspace and requested active projects. Prefer one statement with a scoped project relation and left-joined eligible tasks so access and rows share a snapshot. A loop over `listProjectTasks` would simply move the N+1 cost into the API.

- Admin, public visibility or current assignment grants project access. Otherwise only an external-reference project with the caller's own entry qualifies. Use existence checks to avoid multiplying rows.
- Restrict the task join to active tasks in that project and workspace. For own-time access, require a matching entry by this caller on that exact task, including running entries. Keep eligibility in the join so authorized empty projects survive.
- Preserve the existing GitHub issue join, task projection, capability derivation and response mapping. Build outcomes for absent IDs without looking up why each was excluded. Return a standard error for a failed query, never a partial success.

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

Use one scheduler for visibility completion and refresh triggers. Observe explicit invalidations even when page observers have automatic fetching disabled. Share current in-flight work with timer and Time Entries readers for overlapping IDs through per-key promises. A child read that started before a required access check cannot satisfy it. A superseding focus must let a waiting manual refresh settle against the current result. Do not launch requests from both a project watcher and the retry handler.

### 4. Guard each write and eviction

Capture the session and visibility generation, scoped key and per-project revision at dispatch. Advance the relevant revision on mutations, invalidation, replacement reads and eviction. On completion, ignore obsolete successes and errors. Check each project's revision independently so an edit in A does not discard a valid result for B. Never match by array index.

- Apply successful creates, edits and deletes through existing mutation callbacks and timer reconciliation. Keep sorting, filters, counts and selected labels derived from live keys. A partial update cannot create a complete collection from a missing cache. If needed, queue only that project's current read. Preserve existing 409 behavior.
- Remove obsolete task keys and unauthorized dependent state on confirmed access loss. On an unavailable outcome or unexpected scope, hide the affected group and reconcile visibility once. Only publish data under a matching current scope. If disagreement persists, keep the group hidden and expose retry instead of looping.
- Keep usable authorized groups mounted on transient errors. Preserve loading, error and retry feedback for affected groups. Apply existing session handling for authentication failures. No automatic per-project fallback.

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
