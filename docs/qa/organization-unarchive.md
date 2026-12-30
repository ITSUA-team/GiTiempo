# Organization unarchive — issue #677

## Browser acceptance (2026-12-28)

Environment: local admin SPA and Nest API, isolated migrated and seeded PostgreSQL 16 database `gitiempo_e2e_677qa`, test authentication. Chrome in a dedicated Playwright container, desktop 1440 × 900 and mobile emulation 390 × 844. No production or developer database writes.

Pre-edit parity checklist (Admin Projects, Admin Projects — Mobile, and Projects · Organization control states in `GITiempo.pen`):

- Preserve the 56px rounded tag bar, 32px pills, 8px spacing, selected accent tint and archived dimming/strikethrough.
- Preserve the 32px ellipsis Manage trigger beside the organization title, classification and applicable status on both viewports; retain accessible Manage label and pressed tag state.
- Preserve existing desktop statistics, mobile project cards and filters; change only archive-dependent actions.
- Reuse the existing organization confirmation shell, responsive width, Cancel-first focus and Escape behavior. Keep ordinary success quiet and explain any conflicting names.

On both viewports, create a Manual organization with two projects and three tasks. Archive one project and one task in the other project independently, and start a timer on the remaining active task. In Projects, archive the organization from its Manage menu. Filter the rows to one project, open Unarchive, cancel, open again and confirm. Reload the page and check the descendants and stopped entry through the API.

| Check | Desktop | Mobile |
| --- | --- | --- |
| Selected archived tag and Manage action | Pass | Pass |
| Dialog names the organization and shows 2 projects, 3 tasks despite the filter | Pass | Pass |
| Warning includes separately archived items and stopped timers | Pass | Pass |
| Cancel closes dialog, no restore request | Pass | Pass |
| Confirm sends exactly one POST; selection and search filter stay applied | Pass | Pass |
| Active tag and Archive action return without a page reload | Pass | Pass |
| After reload: 2 active projects, 3 active tasks, 0 inactive tasks | Pass | Pass |
| Archived timer remains stopped | Pass | Pass |
| Browser page errors | None | None |

Visual parity: the existing selected-pill and Manage trigger patterns, classification badge, desktop statistics/table and mobile project cards are retained. The new confirmation uses the existing organization dialog shell with Cancel and the primary Unarchive action; the desktop and mobile confirmation layouts fit the respective viewports. No separate approved Unarchive dialog frame exists, so the existing confirmation pattern is the visual reference. No new layout deviation was observed in the tested flow.

## Automated verification

- `pnpm typecheck` and `pnpm lint`: pass (lint warnings in unchanged files only).
- Full test workflow: 5,736 tests passed, 6 skipped, including 1,773 admin-web tests and the five CI target-detection tests. The first parallel run encountered timeouts; the same Turbo test tasks passed on a serial rerun with `VITEST_MAX_WORKERS=2 pnpm exec turbo run test --concurrency=1 --env-mode=loose`, followed by `node --test .github/scripts/detect-ci-targets.test.mjs`.
- `pnpm api:e2e:docker`: 50 files, 687 tests passed, including 24 new unarchive scenarios. Used an isolated Compose project and a temporary Docker CLI configuration to avoid writing the user's Docker configuration.
- `pnpm openapi:export` and `openspec validate unarchive-organization --strict`: pass.

## Regression recheck (2026-12-28)

Revision `47d920fe` plus 11 changed or new source and test files. SHA-256 of their sorted paths, each followed by a NUL and the file contents, excluding this note, was `1964cdd36ea666e4460a84f49461dd029ae2304d4d18716d747e36fdad2f3d80`.

- PASS on local Projects in Chrome at 1440 × 900 and 390 × 844 with a fresh isolated PostgreSQL database. Repeated the browser scenario above. Cancel sent no POST, confirm sent one, the selection and filter stayed in place, and reload showed two active projects and three active tasks. The timer remained stopped and neither viewport reported a page error. Screenshots are local only.
- PASS in both browser layouts with controlled API rollback responses. The initial POST received 401 and the retry received 404. The first list GET returned 404 and its automatic recheck returned a legacy summary. The confirmation closed, the archived styling remained, and Manage omitted Unarchive. Restoring normal responses and reloading allowed a successful restore.
- PASS in ProjectsView with the authenticated HTTP client and controlled fetch responses. Before the fix, successful retries after a 401 missed all four invalidations on A → B and the fresh reads on A → B → A. All eight combinations of direct or retried POST, destination and outcome now pass. A ninth test reproduces a second token rotation within the original visit and verifies the rename notification. A delayed 401 body after switching to B or returning to A did not log out the newer session or affect its confirmation. A 404 after token rotation still triggered list reconciliation, including when the first GET also failed. Workspace switches during retries were simulated in tests only.
- PASS in allocator tests. For 201 distinct case variants, candidate normalization calls fell from 20,100 to 200. For 201 distinct long names with the same truncated base, normalization calls fell from 20,301 to at most 204. Tests include Unicode expansion and a suffix width change.
- PASS for typecheck, lint, strict OpenSpec validation and the standalone shared contract build and test commands. All 1,092 shared tests passed, including legacy summaries, invalid restore payloads and reduced project projections.
- PASS in Docker API E2E, 687 tests including 24 organization restore cases. The repeated restore test verifies both independently archived records are inactive before comparing database snapshots.
- PASS for the full Turbo test suite (5,771 passed, 6 skipped), including 1,783 admin-web, 1,021 user-web and 526 web-shared tests. The five CI target-detection tests passed separately.

### Frontend regression evidence

| Test source | Observed outcome |
| --- | --- |
| ProjectsView.spec.ts, archived menu matrix | All six combinations of classification and viewport passed. Archived organizations offered Rename, Unarchive and Delete permanently. Presets had no Manage action. |
| ProjectsView.spec.ts and OrganizationUnarchiveConfirm.spec.ts, confirmation | Counts included filtered projects and separately archived tasks. Cancel and Escape sent no POST. Duplicate submission was suppressed and a 409 allowed one retry for the same ID. |
| ProjectsView.spec.ts, workspace changes and superseded loads | A → B and A → B → A preserved the new dialog, filters and feedback. A late success refreshed only the original scope. Both read orders and stale and replacement failures passed. |
| useReportsData.spec.ts, cache reuse and delayed responses | Warm Dashboard and Reports keys were reused before restore, then refetched after it. Older filtered reads could not replace current data in either completion order. |
| ReportsView.spec.ts and report-view-model.spec.ts, delayed options | The restored label appeared without another report request. Explicit server labels won, retained rows used their original selection, and ambiguous or absent options supplied no fallback name. |

## Final regression checks (2026-12-28)

Revision `47d920fe` plus 13 source and test changes, fingerprint `009dd7722bac743ebbfc5b28b5692188841e130b0a059e51dfac5891a3e66123` using the method above. Browser evidence is from the earlier desktop and mobile run. Additional HTTP timing, report grouping and rollback cases use controlled test data.

### Admin projects page

- `http.spec.ts` reproduced a stale return value when the session or token changed inside a successful body read. Direct and retried writes now reject with the payload-free success signal after validation.
- `report-view-model.spec.ts` reproduced the stale project option. Search now finds both rows by the server name with stale or pending options. Both row orders yield 14,400 seconds in the summary while waiting for options. The cached fallback row stays unnamed. With multiple projects selected the ambiguous 7,200 seconds stay in All projects, separate from Orion's 7,200 seconds.
- Refresh fails after a successful restore. In `useAdminProjectsData.ts`, a rejected listProjects sets loadError. ProjectsView renders RequestErrorCard and routes retry to fetchAll. ProjectsView.spec.ts independently rejected listProjects and getManagementSummary for the selected organization. Both cases passed with the confirmation closed, rename feedback retained, the read error cleared after retry, two selected reads and one mutation.
- Task 3.9. The rollback test reproduced an empty confirmation followed by a blank panel. After a rejected restore and two 404 list responses the dialog closes. Clicking the tag bar retry now triggers exactly one All projects read after list recovery, with the correct heading, row and summary statistics and no second mutation. A transient 503 retains the valid target.
- All four superseded Projects load orders checked the Active Projects card directly, in addition to the fresh member options, rows and tag counts.

### Workspace organization management

- Concurrent PATCH creates a collision between two archived siblings. The lower ID keeps the committed rename and the other receives suffix (2). Both tasks activate. The retry and exhaustion cases each enforce a five-second bound. The 409 leaves the snapshot unchanged before releasing the lock.
- Competing restores hold the winner before commit. The competing transaction must encounter contention and roll back before the winner can commit. Its retry then returns the same summary, zero counts and no renames with the entire database snapshot unchanged.
- Task 4.3. Compared the confirmation, failure, visit isolation and cache scenarios of the admin-projects-page delta with ProjectsView, its composables, scoped invalidations and Reports tests. Compared the workspace-organization-management delta with the admin route, transaction, allocator, counts and E2E cases for all classifications, isolation, no-op repeats, history, contention, rollback and collisions. Both deltas match the implemented behavior.

### Execution results

- PASS for typecheck, lint, strict OpenSpec validation and `git diff --check staging`. pnpm warned that installed modules differ from the admin-web lockfile. No dependency changes were made.
- PASS for the full serial Turbo workflow on this revision, 5,779 passed and 6 skipped. Admin-web ran 1,787 tests including 108 ProjectsView and 53 report model tests. User-web (1,021) and web-shared (530) used cached results from the full run with the same shared HTTP client. Five CI checks passed separately.
- PASS for `pnpm api:e2e:docker` on isolated PostgreSQL, 687 tests across 50 files including all 24 organization restore cases with the controlled PATCH and competing-restore interleavings.

## Issue #677 recheck (2026-12-29)

Working tree based on `3217e310`. The following checks cover the four review findings and the SQL changes.

- Task 3.4, `ProjectsView.spec.ts` line 1094 and line 1138. The 200-pair desktop and mobile cases verify the names, dismissal, reopening and workspace cleanup. A single 255-character name also gets persistent feedback. Short messages still explain the conflict in a toast.
- Task 3.5, `ProjectsView.spec.ts` line 1535. The filtered B result includes Workspace B Orion. Check its ID, name, active state and statistics before and after late success and failure from A.
- Tasks 2.1 and 2.5, `organizations-unarchive.e2e-spec.ts` line 644 and line 670. A foreign active ATLAS leaves local Atlas untouched and the foreign snapshot identical. Four cases vary the ID assignment for Atlas and Atlas (2) independently of insertion order. Atlas (2) remains reserved.
- Task 2.7, same suite line 752. One project update restores 201 rows. Verify every stored ID and resulting name against the ordered fixture. The allocator suite checks one batched normalization for shortened bases and no extra normalization of ordinary names.
- Browser recheck on the local admin app, test API and separate seeded PostgreSQL database at 1440 × 900 and 390 × 844. Each Manual organization contained 201 inactive projects and zero tasks. Cancel on desktop left the archived action available. Both confirmations kept the selected tag, made one POST each and displayed 200 changes. End reached suffix (201), Escape returned focus to View changes, and reopening showed all 200 pairs. The list had zero horizontal overflow on both screens, including mobile with 255-character names. The selected tag and Manage control matched the Admin Projects checklist. The details view follows the shared dialog pattern. No dedicated rename list frame was available.
- Passed `pnpm typecheck`, `pnpm lint`, API build and `pnpm test` (5,784 workspace tests plus five CI tests, six skipped, Turbo cache enabled). This includes 111 ProjectsView tests. pnpm warned of an existing admin-web module and lockfile mismatch. No workspace dependencies changed.
- Passed 690 API E2E tests in 50 files against an isolated PostgreSQL 17.12 database using the API prepare and test:e2e scripts. Docker was unavailable. The 27 organization restore tests passed again after strengthening the single-update and stored-name assertions.

### Restore performance

Local Nest test server with Supertest and PostgreSQL 17.12. Compare the original service and allocator at `3217e310` with the working tree in the same process. For each case, seed a Manual organization with inactive projects, no tasks and no other active names. Reset the same IDs and originals between requests, alternate order and discard one warm-up pair. Time the full POST, excluding setup and verification. Verify status, counts, all stored names and all reported renames. Count SQL statements between BEGIN and COMMIT on the restore connection, excluding transaction boundaries.

| Fixture | Pairs | SQL before → after | Project updates | Median POST before → after |
| --- | ---: | ---: | ---: | ---: |
| 201 distinct names | 12 | 10 → 10 | 1 → 1 | 10.80 → 10.21 ms |
| 201 identical Atlas | 12 | 410 → 10 | 201 → 1 | 64.45 → 8.87 ms |
| 201 identical names of 255 characters | 12 | 413 → 11 | 201 → 1 | 72.91 → 13.11 ms |
| 1,001 identical Atlas | 9 | 2,010 → 10 | 1,001 → 1 | 437.64 → 21.43 ms |

For the largest fixture, three pairs captured a background transaction without a project update. Both sides of each such pair were excluded from the table. These local measurements illustrate query scaling. Production latency depends on data, load and network conditions.

### Cross-checks for the same revision

- Workspace switch path. In `packages/web-shared/src/auth/session-core.ts` line 358, a successful switch invokes `onSessionContextChanged` before applying the new tokens. In `apps/admin-web/src/stores/auth.ts` line 95 this calls `clearAuthenticatedQueryCache`, incrementing `authenticatedDataVersion` at line 58. `AdminAppShell.vue` line 274 keys the router view by that version. The new visit therefore owns a separate dialog instance. The same-instance tests in ProjectsView also simulate direct token changes for a pending restore.
- Task 2.8. Ran the built API exporter in a scratch directory. The result matched `packages/shared/openapi.json` byte for byte. Line 2174 defines POST /organizations/{id}/unarchive with responses 200, 403, 404 and 409. The DTO at line 8042 requires organization, affectedProjects, affectedTasks and renamedProjects. The summary requires inactiveTaskCount on this response. Archive POST and organization DELETE still expose 200, 403 and 404 and passed E2E.
- Tasks 3.1, 3.8 and 3.9. Passing cases include `query-keys.spec.ts` line 332 (cancel all four prefixes before invalidation, keeping other users, workspaces, roles, settings and invoices untouched) and line 380 (late active and inactive reads ignoring abort). `useAdminOrganizationsData.spec.ts` line 190 covers zero and two transitions and line 226 verifies no invalidation after rejection. `admin-organizations-client.spec.ts` line 248 checks authenticated bodyless restore and line 281 accepts legacy list, rename and archive responses.
- Task 3.6. Verified the Unarchive organization entry in `docs/ui/pages-admin.md` line 198 covers the three archived classifications, confirmation counts, full cascade, stopped timers, selection, filters, quiet success, rename details and retry behavior.
- Task 4.4. `useReportsData.spec.ts` line 362 fixes the clock. The passing test at line 470 shares one QueryClient, injects Dashboard now and keeps filtered report keys stable. The control revisit at line 592 caused no extra reads inside the freshness window. After one restore it checked the same keys, Active Projects increasing from one to two, Project Orion (2) in the refreshed dashboard and report, 10,800 seconds and updated summaries, with unrelated keys untouched.

### Follow-up regression cases

- Task 3.3. `OrganizationUnarchiveConfirm.spec.ts` line 55 checks both visible counts for (2, 3), (0, 0) and (2, 0) with the archive warning, timer explanation and enabled confirmation.
- Task 3.9. `ProjectsView.spec.ts` line 1170 delays the list after successful Rename and Archive responses missing a previously known count. Rename and Delete permanently remain, Unarchive disappears before the read resolves and returns with a known zero. Neither test submits a restore.
- Task 3.4. `ProjectsView.spec.ts` line 1207 reproduced loss of selection after a committed restore and two list 404s. All three recovery cases passed after the change. The error clears visible organization data. A successful retry reselects the restored ID only when still authorized and no replacement selection intervened. A missing ID or explicit All projects selection keeps the preset. Every case preserves the filter and checks one recovery project read and one POST in total.
- The focused ProjectsView, confirmation and organizations data suites passed all 147 tests. These additional cases use controlled responses. The earlier browser and PostgreSQL results cover the same restore endpoint and rename feedback.
- The explicit All projects case initially failed when checked before the retry (four list calls instead of five). It now verifies one immediate All projects read when the selection has already been reset to null, followed by no duplicate read on recovery.

### Additional contract and cache evidence

- Task 1.1. `packages/shared/src/contracts/organizations.spec.ts` line 113 accepts absent legacy counts. Line 315 checks the complete Atlas to Atlas (2) record and zero changes. The restore schema rejects missing counts, negative or fractional numbers, strings, null, invalid project IDs, absent new names and non-string old names.
- Tasks 3.10 and 4.5. `report-view-model.spec.ts` line 305 checks a stable group ID, leaves the cached name null and rejects missing, ambiguous and unauthorized options. Line 345 preserves the server name. `ReportsView.spec.ts` line 1779 checks unchanged row IDs and three report reads when the delayed label appears. After a date change causes read four, returning to the original filtered key still shows Project Orion (2) with identical IDs and four total reads.

### Final local verification after the selection fix

On 2026-12-29 the working tree based on `3217e310` passed `pnpm typecheck`, `pnpm lint`, `pnpm test` (5,789 workspace tests plus 5 CI checks, 6 skipped, including 116 ProjectsView tests), `git diff --check staging` and `openspec validate unarchive-organization --strict`. The API source and tests were unchanged after the PostgreSQL run and 27-case follow-up above. The Docker-specific command in task 4.1 was pending until Docker Desktop became available.

### Docker verification of task 4.1 (2026-12-29)

- Two initial full `pnpm api:e2e:docker` runs each passed 689 of 690 tests, including all 27 organization unarchive tests. The failure was the shared-database registration email worker race assertion at `registration-email-worker.e2e-spec.ts:132`. The unchanged staging merge base `3b7ed1bd` passed 663/663. A scratch diagnostic of the branch with an eight-second delay before the race observed one delivery to the target address and four deliveries to other addresses. The worker scans the shared queue and the assertion had counted every delivery. This reproduced the failure without a duplicate target delivery.
- The registration worker E2E assertions now select deliveries by their unique fixture addresses. The race test queues an additional unrelated address and asserts exactly one delivery to each, while preserving the target token-hash and both processed-job checks. No production registration logic was changed.
- On the final working tree, two clean Compose runs of the full `pnpm api:e2e:docker` command **passed 690/690 tests in 50/50 files** (exit 0, 63.12s and 61.30s Vitest durations), including 27/27 organization unarchive, 31/31 organization lifecycle, 21/21 organization RBAC, 45/45 projects/tasks and 3/3 registration-worker cases. Each run built the API image, migrated and seeded a separate PostgreSQL 16 database, and tore down its own containers and network. A temporary Docker CLI config avoided writes to the home configuration.
- Root `pnpm typecheck`, `pnpm lint` and `pnpm test` passed again following the test isolation fix (5,794 total passed including CI, six skipped; unchanged workspace tasks eligible for Turbo cache). Strict OpenSpec validation and `git diff --check staging` passed. Task 4.1 is verified in full, including the Docker invocation and archive, permanent-delete and individual project safeguards.

### Late restore selection recovery and scenario evidence (2026-12-29)

- Task 3.4/3.5/3.9. The receiving view now preserves its current selection before a matching-scope refresh, including on A → B → A. `ProjectsView.spec.ts:1250` reproduces a late successful POST followed by two list 404s and an explicit retry. Its five cases exercise the restored organization, another authorized organization, a now-missing organization, explicit All projects and Ungrouped. Three cases failed before the fix. All five now pass, verifying the current selection, preserved `orion` filter, one recovery projects read, one POST and no stale success toast. The focused suites passed 152/152 tests.
- Empty organization: `organizations-unarchive.e2e-spec.ts:372` asserts 200 after create, rename and archive, followed by `organization: { isArchived: false, inactiveTaskCount: 0 }, affectedProjects: 0, affectedTasks: 0, renamedProjects: []` on restore.
- Validation and authorization: `organizations-unarchive.e2e-spec.ts:412` asserts 400 for invalid UUID, 403 for member, 404 for foreign and missing IDs, identical missing and foreign bodies (excluding requestId), and `expect(await snapshot()).toEqual(before);` after every rejected request.
- Name allocation: `organizations-unarchive.e2e-spec.ts:670` covers four permutations of project ID and insertion order. Active Atlas is unchanged, the original Atlas (2) is retained, Atlas becomes Atlas (3), ATLAS becomes ATLAS (4), the lower-ID Nova retains its original, and NOVA becomes NOVA (2). The test asserts six distinct lowercase names and reports exact project IDs and old/new names. `organization-unarchive-names.ts:46` reserves active names and all available original names before allocating suffixes to colliding projects in ID order. All these cases passed in both full Docker runs above.
- Final local verification passed root typecheck, lint, strict OpenSpec validation, `git diff --check staging` and the full root test command (5,794 workspace tests plus five CI checks passed, six skipped; 1,800 admin-web tests including 121 ProjectsView tests). Only the frontend selection recovery and QA evidence changed after the two successful Docker E2E runs; API and shared contract sources and API tests are unchanged.

### Follow-up confirmation and persisted-name assertions (2026-12-29)

- Task 3.3/3.5/3.7. `OrganizationUnarchiveConfirm.spec.ts:68` failed before the fix because the dialog still said `This will activate Acme Corp` after its target became active. It now asserts `Acme Corp is already active.`, disabled submission, Close, and no mutation. `ProjectsView.spec.ts:1303` opens a second Unarchive dialog for the same ID after A → B → A, resolves the earlier POST and checks that the new dialog remains open with no error, busy state or old toast, the active summary and Archive action, exactly one POST, and explicit closure. The existing PrimeVue confirmation shell, responsive layout and focus pattern are unchanged; only its copy and Cancel/Close label differ for an already active target. No new browser run of this rare race was performed; both new tests passed with controlled data (154/154 focused tests).
- Task 2.7/S24. The shortened-name E2E test now also checks both actual database rows against the exact names reported by the API, `expect(restored).toMatchObject({ id, name, isActive: true });` and `expect(Array.from(restored!.name)).toHaveLength(255);` (`organizations-unarchive.e2e-spec.ts:754`). This covers the occupied case-insensitive ASCII suffix and the reserved emoji suffix, preserving active and reserved originals.
- Task 2.12. `organizations-unarchive.e2e-spec.ts:1199` holds the name lock while restoring an active target (200, current inactiveTaskCount: 1, zero affected counts and empty renames), and requesting missing and foreign targets (404 with identical bodies excluding requestId). It asserts `expect(monitor.attempts).toBe(0);` and `expect(await snapshot()).toEqual(prior);`. The two parameterized tests at lines 1233 and 1267 exercise delete and activate before the final nonlocking read after eight retries and between the initial read and row lock, respectively. Each asserts `expect(res.status).toBe(operation === 'delete' ? 404 : 200);` plus zero counts and no renames on activation.
- Task 3.7. `ProjectsView.spec.ts:1525` covers eight success/failure, destination and retry combinations. It asserts `expect(testMocks.listOrganizations).toHaveBeenCalledTimes(initialOrganizationReads + Number(returnToA && succeeds));`, bounded Projects and stats reads, original-scope invalidation, unchanged B rows and stats, and no stale feedback. The remounted-view test at line 1628 asserts `expect(testMocks.listOrganizations).toHaveBeenCalledTimes(reads + 1);`, current Rename remaining open, Atlas filter and selection preserved, restored active row Atlas (2), refreshed stats and tag counts, and active Manage actions. Line 1681 covers both initial and replacement read orders and stale or replacement failures.

- Final execution after the two review fixes: PASS `pnpm typecheck`, `pnpm lint`, and `pnpm test` (5,796 workspace tests plus five CI checks, six skipped, including 1,802 admin-web tests). A third clean `pnpm api:e2e:docker` run passed all 690 tests in 50 files (including 27 organization restore cases and the extended persisted-name assertions; 81.78s Vitest duration, exit 0). `git diff --check staging` and `openspec validate unarchive-organization --strict` passed.

### Unavailable confirmation regression (2026-12-29)

- `OrganizationUnarchiveConfirm.spec.ts:88` reproduces both null target and archived target without a restoration count. Both failed before the change. They now assert `Organization restoration details are unavailable.`, no activation warning, disabled Unarchive, Close and no emission of a mutation. The same confirmation accurately switches between ready, already active and unavailable states without closing a newer visit's dialog.
- `ProjectsView.spec.ts:1303` now runs the same-ID late success case with and without two list 404 responses. It asserts `expect(current.props('organization')).toBeNull();` during the read error, rejects a second submission, then performs a read-only retry and asserts the dialog remains open with the newly active organization and correct actions. No stale toast or repeated POST. All 171 focused tests passed, including the organization client.
- Task 3.1. In `admin-organizations-client.spec.ts:248`, a valid response is accepted after a bodyless POST with Authorization. At lines 270–273 a response with the legacy organization summary missing inactiveTaskCount and a response with affectedTasks: -1 each cause `await expect(client.unarchiveOrganization(organizationId)).rejects.toThrow();`. The same test verifies a 409 retains message and status. The client test suite passed in the focused and full test runs.
- These additional frontend cases use controlled responses and the unchanged shared confirmation shell. No additional API source or tests changed after the latest 690/690 Docker run; no new browser-only visual layout is introduced.

- Final frontend recheck: root `pnpm typecheck`, `pnpm lint`, `pnpm test` passed (5,799 workspace tests plus five CI checks, six skipped, including 1,805 admin-web tests). Strict OpenSpec validation and `git diff --check staging` passed. The API E2E result remains 690/690 on the unchanged API and shared sources and tests.

### Stale lifecycle state after a committed restore and HTTP 503 (2026-12-29)

- The latest review confirmed that a late successful restore could leave the second visit's same-ID confirmation enabled if the scoped list refresh returned 503. `ProjectsView.spec.ts:1303` now covers no error, two 404s and 503. The 503 case failed before the fix because the archived summary retained inactiveTaskCount: 3. The new signal carries the original organization ID with its scope. The matching-scope receiver masks the archived summary's restoration count before starting the list fetch; only the most recent authorized list clears the pending read. The dialog remains open with unavailable details, excludes Unarchive from Manage, disables Delete permanently, and rejects a duplicate submit. A successful read-only retry shows the active summary and Archive action, with exactly one POST and no stale success toast.
- `useAdminOrganizationsData.spec.ts:227` verifies a different-scope success does not modify the selected organization, same-scope 503 masks only the restored target, a neighboring archived organization is unchanged, a concurrent rename response cannot restore stale eligibility, and a successful authorized list clears the marker (including an organization subsequently archived again). `useProjectsOrganizationDialogs.spec.ts:287` verifies a previously opened permanent-delete confirmation issues no DELETE while its target awaits the restore read, stays open and explains the required refresh. The seven affected suites passed 287 tests, and the two updated composable suites passed all 52 tests after the two additional cases.
- The cache-specific signal tests still assert all four scoped prefixes, cancellation before invalidation, warm Dashboard and Reports data, and obsolete read suppression. The scope guard checks workspace, user and role as before. Only frontend runtime and tests changed since the successful API Docker run; no server-side logic or shared contracts changed.

- Final root checks after the 503 fix: `pnpm typecheck`, `pnpm lint`, `pnpm test` passed (5,802 workspace tests plus five CI checks, six skipped, including 1,808 admin-web tests). Strict OpenSpec validation and `git diff --check staging` passed.

### Mutation responses superseded by successful restore (2026-12-29)

- `useAdminOrganizationsData.spec.ts:256` reproduces a delayed Rename or Archive response started before a restore signal, after a fresh list has already confirmed the organization active. The next list request returns 503. Both tests failed before the version guard (archived state and old inactiveTaskCount: 3 overwrote the active state and count 0). Each matching-scope restore now increments the affected organization's version. Rename, Archive and Unarchive capture that version before sending a request; summary replacement ignores responses superseded by a restore, while the normal authoritative list refresh still runs. Successful list reads clear the pending-read marker but do not reset the version. Changes of workspace visit clear versions alongside the generation guard. Both cases pass and retain the active summary and recoverable read error. All 186 focused tests passed.
- The last consensus review had three unverified evidence references for unchanged API tasks, even though the earlier review verified all 30 tasks. Task 2.5: `organizations-unarchive.e2e-spec.ts:664` parameterizes four real permutations of IDs and insert order, asserting exact rename records, reserved Atlas (2), lower-ID Nova and untouched active Atlas. Task 2.7: lines 715–758 assert both shortened names persisted and active, lines 760–805 assert `expect(projectUpdates).toBe(1);`, exact 200 rename records and the complete 201 active project rows, and line 808 asserts `expect(await snapshot()).toEqual(before);` after the injected last-statement failure. `projects-tasks.e2e-spec.ts:946` tests individual project archive and unarchive; it passed in all three successful full Docker runs. Task 2.10: `organizations-unarchive.e2e-spec.ts:1040` uses three contending HTTP operations, `expect(outcomes.map((result) => result.status)).toEqual([200, 200, 404]);`, and empty organization/project/task snapshots after deletion. Line 1081 tests sustained organization, name and task locks, bounded 409, unchanged snapshots and release within budget. All those API assertions passed in the latest 690/690 Docker run and the API files have not changed since then.

- Final verification after the mutation-version fix: PASS `pnpm typecheck`, `pnpm lint`, `pnpm test` (5,804 workspace tests plus five CI checks, six skipped; 1,810 admin-web tests), strict OpenSpec validation and `git diff --check staging`. API and shared contracts remain unchanged after the successful 690/690 Docker run. The last consensus review was performed before the version fix, and its duplicated P1 findings are covered by the two red-to-green regression tests above.
