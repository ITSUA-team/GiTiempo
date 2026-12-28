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
