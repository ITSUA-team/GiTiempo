# Tasks

## 1. Shared contracts

- [ ] 1.1 Export a strict batch input from `packages/shared/src/contracts/tasks.ts`. In `tasks.spec.ts` accept one or several UUIDs in any order. Reject absent or empty arrays, malformed IDs, case-insensitive duplicates and extra fields.
- [ ] 1.2 Define the strict result envelope using the existing task schema. Test reordered populated, empty and unavailable groups together. Reject hybrid items, extra fields, duplicate or inactive tasks, inconsistent project or scope and own-time management grants. Run shared tests and build.

## 2. API and documentation

- [ ] 2.1 Implement the set-based selection in design §2. Compare batch results by ID with default individual reads for admin, public, assigned and own-time grants. Include full-access precedence, running and repeated entries, peer-only siblings, inactive and active closed tasks, capabilities and GitHub metadata.
- [ ] 2.2 Expose the read-only route. In `projects-tasks.e2e-spec.ts` verify 200 with mixed and empty groups, 400 for invalid inputs, 401 for invalid credentials or membership, and identical unavailable outcomes for missing, inactive, cross-workspace and inaccessible IDs. Keep individual array, includeInactive and 404 regressions green.
- [ ] 2.3 Test assignment removal on regular and external projects, peer-only access before and after a first personal entry, and membership removal or demotion before the data snapshot. Assert current access, no partial success on DB failure and constant SQL statement count for 1, 11 and 50 projects.
- [ ] 2.4 Run `pnpm openapi:export` through the build workflow in `apps/api/package.json` (Nest build followed by `dist/src/openapi/export.js`). Verify the freshly generated operation, mixed results and unchanged individual routes in `packages/shared/openapi.json`. Update `docs/API-ENDPOINTS.md` and exercise a Bruno example against the local API.

## 3. User-web batch loading (AC1)

- [ ] 3.1 Extend the Projects client in `time-entries-client.ts`. Test HTTP method, path, auth, body, error propagation and full response validation against the request and workspace. In a cache integration test reject missing, repeated, extra or mismatched results, including a malformed last group, before any cache or lookup write.
- [ ] 3.2 Coordinate page reads in `useProjectsData.ts`. In composable and ProjectView tests load one project, then eleven active plus one inactive, with reversed results, an empty group and tied timestamps. Assert one batch with exact IDs, no individual task GETs, discovery order, task sorting and counts. Assert zero calls for inactive-only or empty discovery and local search, status and date filters.
- [ ] 3.3 Preserve per-key freshness and refresh ownership. Test fresh return (zero), stale/missing/invalidated return (one subset), focus with fresh full A, fresh own-time B, stale C and new D (B/C/D only), overlapping manual refreshes and focus replacing manual work. Verify waiters settle once and obsolete or manually patched data cannot satisfy focus.
- [ ] 3.4 Reconcile access by ID. Test disappearance, downgrade, own-time omissions and reordered groups. Reject late success and error after scope changes and relogin with identical keys. Check cached rows, lookup grants and the new refresh. Verify revoked rows, suggestions, selections and actions disappear. Test one corrective discovery with changed A/B, unchanged C and new D, one A/B/D batch and no loop on persistent disagreement. Fail corrective discovery for B alone. A stays usable and B hidden everywhere until retry confirms access.
- [ ] 3.5 Preserve loading and retry behavior. Test failed discovery with no task request, malformed or failed first batch, retained authorized content during transient refresh failure and one successful retry. In ProjectView keep loaded A visible. Show no false zero for new B during delay or failure, then zero on successful empty retry. With warm grants verify batch 403/404 cannot revoke individual keys or cause fallback. Contrast an actual individual denial.

## 4. Existing task-cache consumers (AC2)

- [ ] 4.1 In the query mutation hooks guard affected list writes before invalidation. In existing mutation and ProjectView tests race an A/B batch with create, edit, close and delete in A. Check both completion orders, old errors, A-only replacement when incomplete, unchanged B, 409 preservation, counts, labels, filtering and remount. Repeat with direct invalidation of A alone during the batch, in both completion orders. Require one A replacement, no stale overwrite and no second B read.
- [ ] 4.2 Publish through existing per-project keys. Test real Time Entries `loadProjectTaskOptions` with a fresh cached B during a delayed batch. Wait for its result before using options. Verify omitted tasks disappear and failure surfaces without an extra GET. For a B read started during focus, test pending, settled and failed outcomes before visibility resolves. Batch only the remaining keys. With real loadIdleTimerContexts on cold load, finish the task batch before and after the timer lookup starts. Expect the correct last task and no extra task GET. Run existing shared-consumer regressions unchanged except for transport mocks.

## 5. Acceptance

- [ ] 5.1 Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and isolated `pnpm api:e2e:docker`. Keep existing task reconciliation and access assertions intact.
- [ ] 5.2 Record revision, environment, expected and actual outcomes, network evidence or blockers under `docs/qa/`. Check real Projects and affected pickers on desktop and mobile with populated, empty, delayed and failed responses. Record continuity and reference existing cross-app acceptance evidence or gaps. For AC1 verify separate discovery and one task call for eleven active projects, then focus and retry. Check large payloads fail explicitly if oversized. For AC2 edit during a pending batch and check Projects on return plus existing picker labels.
- [ ] 5.3 Run `openspec validate batch-user-project-tasks --strict` and verify the evidence for both #652 criteria before marking implementation complete.
