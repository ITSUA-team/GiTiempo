# Tasks

## 1. Shared contracts

- [ ] 1.1 Add and export the strict batch input in `packages/shared/src/contracts/tasks.ts`. Cover valid selections, duplicate UUIDs, missing or empty arrays, invalid IDs and extra fields in `tasks.spec.ts`.
- [ ] 1.2 Define the two result variants using the existing task schema. Test empty collections, unknown fields, mismatched scopes, duplicate tasks and forbidden own-time management capabilities. Run the shared package tests and build.

## 2. API and endpoint documentation

- [ ] 2.1 Implement set-based membership, active project and task selection. Compare results against individual default reads for admin, public, assigned, own-time and mixed access in service tests. Include running entries, repeated entries, active closed tasks, hidden siblings and GitHub metadata.
- [ ] 2.2 Expose the authenticated read-only DTO and controller route. Extend `projects-tasks.e2e-spec.ts` to verify 200 and 400 responses, invalid credentials, inactive membership, empty lists and indistinguishable unavailable outcomes for missing, inactive, cross-workspace and revoked IDs. Keep existing single-project tests green.
- [ ] 2.3 Instrument the data access test with 1, 11 and 50 requested projects under identical membership conditions. Assert equal SQL statement counts and complete results. Confirm a database failure returns an error without partial results.
- [ ] 2.4 Run `pnpm openapi:export` using the API build workflow. Inspect the new operation, its response variants and the unchanged existing task routes in `packages/shared/openapi.json`. Update `docs/API-ENDPOINTS.md` and verify a Bruno example against the local API.

## 3. User-web reads

- [ ] 3.1 Add the batch method to the Projects client surface. In `time-entries-client.spec.ts`, verify the path, method, body and response validation against requested IDs and workspace. Reject incomplete, duplicate or mismatched results before any cache write. Preserve existing single-project client tests.
- [ ] 3.2 Coordinate page reads in `useProjectsData` after visibility resolution. Assert exactly one batch with all active IDs and zero page-owned single-project GETs for cold loads of 1 and 11 projects. Assert zero requests for no active projects or local filters in the composable and ProjectView tests.
- [ ] 3.3 Populate existing scoped task keys, preserve list freshness and clear temporary batch data. Test fresh and stale navigation, newly visible and invalidated groups, focus on unchanged own-time scopes, overlapping retry and focus superseding manual refresh. Preserve the existing regression assertions when updating transport mocks.
- [ ] 3.4 Reconcile visibility loss and scope changes. Simulate a mid-request downgrade, disappearance, last own-entry removal, project reordering and session or workspace switch. Verify stale rows and selections clear, obsolete responses have no effects and repeated disagreement cannot loop.
- [ ] 3.5 Preserve initial loading, retained content and retry handling. Test delayed, failed and malformed batches, failed visibility checks and a successful retry. Assert no individual request fallback and no false empty state.

## 4. User-web mutations and shared consumers

- [ ] 4.1 Guard writes per project. Exercise create, edit, close, delete and 409 outcomes in existing mutation and ProjectView tests. Delay a batch across an edit and a deletion, then verify canonical values, ordering, counts and search after remount without reloading unrelated projects.
- [ ] 4.2 Verify the same scoped entries serve Time Entries, top-bar task options and timer context. Run their regression suites with timer start/stop and time-entry changes. Assert valid same-wave reads are shared, labels update and revoked options disappear.

## 5. Integration acceptance

- [ ] 5.1 Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm api:e2e:docker` against isolated E2E data. Record results for the shared contracts, API and both SPAs, including existing cache reconciliation coverage.
- [ ] 5.2 Record revision, environment and desktop/mobile evidence under `docs/qa/`. For #652 AC1, capture the separate project discovery and the single task request with 11 projects. Check focus, retry, filters and payload size on a larger dataset. For AC2, edit a task, revisit Projects and inspect Time Entries and timer labels. Record expected and observed behavior, request counts and any blockers.
- [ ] 5.3 Run `openspec validate batch-user-project-tasks --strict` and confirm both acceptance criteria have passing evidence before marking implementation complete.
