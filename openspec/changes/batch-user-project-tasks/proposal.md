# Proposal

## Why

[GiTiempo #652](https://github.com/ITSUA-team/GiTiempo/issues/652) reports that opening User Projects with 11 active projects requires 11 task requests after the project list loads. The freshness rules from [#651](https://github.com/ITSUA-team/GiTiempo/issues/651) reduce repeat reads, but every collection that needs loading still starts its own request.

## What Changes

- Add a read-only `POST /tasks/batch-read` that returns the default active task lists for requested projects in one response. Enforce current workspace, project and task access in set-based queries.
- Keep `GET /projects` as the visibility check. On a cold load, request tasks for all visible active projects together. On refresh, batch only the collections that need a read. Skip the request when there are none.
- Keep the existing per-project cache entries authoritative for Projects, Time Entries and timer consumers. Preserve targeted reconciliation after edits, including edits that complete during a batch.
- Verify HTTP and database request counts, access changes, cache consistency and recovery from failures.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `contracts` defines the batch input and unambiguous results for populated, empty and unavailable projects.
- `task-management` defines authorization and single-project parity for the batch read.
- `user-projects-list-page` defines the page's task request budget, grouping and retry behavior.
- `frontend-server-state-composables` defines refresh coordination and safe publication to scoped task caches.

## Impact

This additive contract affects `packages/shared`, OpenAPI, `apps/api`, `apps/user-web` and API documentation. Authentication, permission rules and the single-project endpoint stay unchanged. No database migration, new dependency, admin-web change or UI redesign is planned. Pagination, lazy rendering and search navigation remain separate work under [#569](https://github.com/ITSUA-team/GiTiempo/issues/569).
