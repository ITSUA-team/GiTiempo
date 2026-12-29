# Tasks

## 1. API and shared OpenAPI

- [x] 1.1 Check all associated projects inside the existing delete transaction before enforcing archival. Update the service tests to prove active empty deletion returns zero counters and active nonempty deletion returns a conflict without writes.
- [x] 1.2 Test direct empty deletion in API E2E (200, zero counters and absent on reread). For active organizations with an active project or only an archived project, assert HTTP 409, exact `body.message` of `The organization must be archived before it can be deleted` and unchanged records. Retain admin and archived cascade tests.
- [x] 1.3 Update the DELETE operation description and regenerate OpenAPI following `apps/api/AGENTS.md`. Check that the generated diff is limited to organization deletion documentation and payload schemas are unchanged.
- [x] 1.4 In `organizations.e2e-spec.ts`, isolate both invoice guards on archived organizations. Test `invoices.projectId` alone and `timeEntries.invoiceId` alone with `invoices.projectId = null`. For each, assert 409 and compare the organization, projects, tasks, time entries, invoice and its nonempty document snapshot before and after DELETE. Run `pnpm api:e2e:docker` and verify both cases and the existing deletion suite pass.

## 2. Admin web and UI documentation

- [x] 2.1 Check the approved Projects screen and update `docs/ui/pages-admin.md` to match #676. Verify the guidance distinguishes zero total projects from zero active or visible projects.
- [x] 2.2 Use one eligibility rule for Manage, confirmation guidance, button and submit guard. Cover empty, populated, archived-only projects and archived organizations in `OrganizationDeleteConfirm.spec.ts`, retaining busy protection.
- [x] 2.3 Remove the confirmed ID locally before list refresh. In `ProjectsView.spec.ts` on desktop and mobile verify cancellation sends no mutation and confirmation sends one DELETE without archiving. Test 200 followed by successful refresh or 503. Both close the dialog, remove the target and select All projects. Verify read-only retry, filters and post-restore protection.
- [x] 2.4 Implement conflict recovery using the status and exact message from 1.2. Test the matching API error shape, immediate block and fresh read. Verify stale reads cannot release the block and invoice conflicts retain their existing handling.
- [x] 2.5 Test the conflict in `ProjectsView.spec.ts` on desktop and mobile with the real delete dialog. Assert inline error and preserved selection, disabled confirmation and Manage action during refresh, after a positive count and after a failed read, including dialog dismissal. Verify retry reads only, a fresh zero count restores eligibility and no second DELETE or archive request occurs.
- [x] 2.6 Guard DELETE results by generation, visit, dialog identity, kind and target. Test delayed 200 and 409 after A → B, A → B → A and dialog replacement. Verify the new dialog and error stay intact and obsolete visits cannot mutate the current list, selection, counts or conflict state or trigger a recovery read. Verify a populated archived DELETE updates workspace counts after same-visit dialog replacement without disturbing the replacement dialog.
- [x] 2.7 Refresh the still-selected organization's projects and summary once after 409 list recovery. Test immediate and retried recovery on desktop and mobile with one new active project. Verify the tag count, row/card and active statistic update together, filters persist, a panel failure allows read-only retry and switching selection prevents stale results.
- [x] 2.8 Refresh workspace counts on the same recovery. In both 2.7 paths start with one unrelated project and a committed total of 1. Assert All projects becomes 2 while the organization shows 1, Ungrouped is unchanged and filters do not alter totals. Verify one unfiltered read, no duplicate on switching to All projects, and no overwrite by late responses or failed reads. If switching back to an organization supersedes a pending All projects read, verify one replacement read updates totals even when an earlier count request is still pending.

## 3. Integration verification

- [x] 3.1 Exercise the Projects flow with disposable local data on desktop and mobile. Verify menu states, confirmation, cancellation, the request sequence and the resulting selection against the scenarios and approved screen.
- [x] 3.2 Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and `openspec validate allow-empty-organization-deletion --strict`. Verify the checks pass and review the diff against #676.
- [x] 3.3 Check whether `openspec/specs/workspace-organization-management/spec.md` contains **Organization Delete Cascades Permanently**. Record archive readiness separately from strict validation. If missing, report archive blocked pending sync of `admin-projects-organization-workspaces`. This does not block implementation.

## Workflow follow-up

- Before syncing or archiving #676, repeat 3.3 and proceed only when the baseline requirement exists and strict validation no longer reports an archive refusal. Keep predecessor synchronization separate from #676.

## Verification record — 2026-12-29

See [#676 QA evidence](../../../docs/qa/allow-empty-organization-deletion.md) for the browser checks, automated results and conflict recovery regression on the working tree at `9afb8a61`.

Strict validation passed. Archive remains blocked because `openspec/specs/workspace-organization-management/spec.md` is missing. The baseline requirement is in the pending `admin-projects-organization-workspaces` change.
