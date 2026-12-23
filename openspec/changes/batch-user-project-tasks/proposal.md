# Proposal

## Why

[GiTiempo #652](https://github.com/ITSUA-team/GiTiempo/issues/652) reports eleven parallel task requests when User Projects opens with eleven active projects. Refreshing multiple lists repeats this cost.

## What Changes

- Keep project discovery via `GET /projects`. Fetch all required visible active projects' default task lists with one read-only `POST /tasks/batch-read`. Skip the call when none need loading.
- Populate the existing per-project cache entries by ID. Preserve each list's access checks, freshness, error handling and reconciliation after task edits.

## Acceptance criteria

1. **AC1 — One task request.** With eleven visible active projects, a cold visit makes one task request for those eleven IDs and no individual task-list requests. The separate visibility check is unchanged.
2. **AC2 — Cache reconciliation.** Existing edit and shared-cache regression tests stay green. A batch started before a successful edit cannot undo it when the response arrives or the page reopens.

## Scope

Only the Projects task-list transport and regressions it can introduce are in scope. Timer and Time Entries are existing consumers of these lists. Their independent workflows, authentication and token refresh, provider integration, entry history, general mutation ordering, UI redesign and pagination remain unchanged.

## Capabilities

### Modified Capabilities

- `contracts` defines the batch request and results.
- `task-management` applies existing task visibility to the new endpoint.
- `user-projects-list-page` defines request counts and failure handling.
- `frontend-server-state-composables` preserves per-project freshness and cache reconciliation.

## Impact

The change affects `packages/shared`, OpenAPI, `apps/api`, `apps/user-web` and API documentation. The individual endpoint, server permissions and existing consumers' public contracts stay compatible. No schema migration, new dependency or change to admin-web or shared authentication is required.
