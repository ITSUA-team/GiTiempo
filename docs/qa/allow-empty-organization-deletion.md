# Empty organization deletion — #676

2026-12-29, local changes on `9afb8a61`. Chromium at 1440 × 1000 and 390 × 844 with disposable `gitiempo_e2e` fixtures.

## Recovery after HTTP 409

Open Delete for an active empty organization. Add a project concurrently and confirm once. Dismiss the real 409. Delay the organization list, select All projects, release the list and reselect the organization before releasing All projects. Repeat with a simulated 503 and Try again before the selection change.

Both paths passed at both sizes. The row or card appeared, All projects rose from 8 to 9 and Ungrouped stayed at 3. One DELETE, no archive and two unfiltered reads including the replacement. All six cases in `ProjectsView.spec.ts:2789` passed, including pending initial counts and obsolete responses.

For the retry regression, switch to All projects after 503. Wait for 9 projects, remove the new project, then retry. Both sizes returned to 8 with one DELETE. Both retry tests at `ProjectsView.spec.ts:2729` failed before scoping reads to the list request in `useAdminOrganizationsData.ts:270`.

## Recovery with the dialog open

- PASS on the working tree at `9afb8a61`. The local Vite fixture mounted ProjectsView with the real dialog and simulated a 409 followed by a delayed organization list response. At 1280 px and 390 px the alert remained visible and confirmation stayed disabled while waiting. With zero projects the alert disappeared and confirmation was enabled. With one project the alert remained and confirmation stayed disabled. The dialog stayed open with one simulated DELETE in each case.
- `ProjectsView.spec.ts:2374` reproduced the stale error at both sizes before the fix. All four cases passed after the change. The initial browser check used simulated responses.

- Real API rerun: PASS at 1280 px and 390 px in ProjectsView with a locally built Nest API, fake test login and disposable PostgreSQL 17.12 database. A project was added before DELETE; the actual API returned 409. The harness delayed the real list read and either removed the newly created fixture project or kept it. With zero projects the error vanished and Delete enabled; with one project the error remained and Delete stayed disabled. Each of four cases issued exactly one DELETE, confirmed by API logs with statuses [409, 409, 409, 409]. The browser fixture, server and database were removed.

## Successful deletion

- Both sizes passed. Cancel preserved selection without mutation. Confirm sent one DELETE, skipped archive, removed the target and selected All projects. Active populated and archived-only project cases blocked deletion. Archived organizations allowed deletion.
- `ProjectsView.spec.ts:2560` reproduced a stale 2 instead of 1 after switching away during cascade refresh. Both sizes passed with one replacement read. Six navigation tests at line 2464 cover delayed success and conflict after A → B, A → B → A and dialog replacement.
- Reviewed Admin Projects, Admin Projects — Mobile and Projects · Organization control states in `GITiempo.pen`. No PrimeVue deviations. `docs/ui/pages-admin.md:199` specifies total project count.

## Verification

- Earlier Docker API E2E and the final native PostgreSQL 17.12 rerun each passed all 693 tests in 50 files (34 organization tests). Docker socket access was denied, so the same Vitest E2E config ran against a newly created and identity-verified database after migration and two seeds. The database was removed afterward. `organizations.e2e-spec.ts:1187` verifies removal of the archived organization, projects, tasks and entries. Separate invoice guards preserve snapshots.
- `pnpm openapi:export` ran the build and compiled exporter (`apps/api/package.json:32`). Compared to `origin/staging`, only the DELETE summary at `packages/shared/openapi.json:2126` changed. Deep comparison after excluding that field confirmed all schemas and remaining fields are identical. Service tests at `organizations.service.spec.ts:813` verify zero counters and refusal without writes. Dialog tests at `useProjectsOrganizationDialogs.spec.ts:270` cover direct submission and conflict blocking.
- Reviewed the working tree against `origin/staging` for #676. `pnpm typecheck`, `pnpm lint` and strict OpenSpec validation passed. Archive awaits the separate predecessor sync.
- After the retry fix, `pnpm test` passed all 11 Turbo tasks and the CI target detection suite. Admin-web passed all 1,862 tests in 122 files, including the ten new regression cases. Both 409 paths and the changed-data retry were rerun on both viewports with the final modules. No temporary organizations remained.
- After the open-dialog fix, `pnpm test` passed all 11 Turbo tasks, including 1,866 admin-web tests across 122 files and all 166 ProjectsView tests. Typecheck, lint, strict validation and `git diff --check` passed. The predecessor requirement is still at `openspec/changes/admin-projects-organization-workspaces/specs/workspace-organization-management/spec.md:114` and is absent from the target specs.

- Implementation evidence for S2: `useAdminOrganizationsData.ts:468` removes the confirmed organization from the list; line 470 resets selection, line 475 only reloads the list. `ProjectsView.spec.ts:2214-2234` checks that deletion completed before the list response, retry after 503 preserves the removal, and DELETE occurred exactly once.
- Implementation evidence for S8/S9: `organizations.service.ts:646` reads `if (!organization.isArchived && projectIds.length > 0) {` before any deletion. Lines 652-654 initialize all counters to zero, lines 711-715 remove the organization and return the counters. `organizations.e2e-spec.ts:992-1003` asserts 200, zero counters and absence on reread; lines 1118-1148 test both active and archived-only project conflicts without changes.
