# Issue #652 — review remediation QA

Date: 2026-12-23. Branch: `spec/652-batch-user-project-tasks`. Scope: [the original two acceptance criteria](../../../openspec/changes/batch-user-project-tasks/proposal.md). Baseline commit: `55115aae1e2a2e348b0579c6902ba826a3a7d115`. Candidate: that commit plus the uncommitted code/test/Bruno diff, whose SHA-256 is `30a86bd527fca6e0966047cfcfb80b7de56fd51ed8b514c70a04bec6833a095f`. Reproduce the fingerprint with `git diff --binary HEAD -- . ':!docs/qa/**' | shasum -a 256` before committing. The QA files are deliberately excluded from this fingerprint.

## Confirmed review findings

The preceding consensus review classified 22 findings as confirmed (including duplicates) and three as unconfirmed. Findings below are grouped by underlying defect rather than counted as separate implementations.

| Findings | Remediation and regression |
| --- | --- |
| F1/F4/F10 | Cancel obsolete task and visibility reads at the new focus/manual boundary; suppress stale writes, including when discovery fails or returns late. |
| F2/F5/F7/F12 | Retain ownership of the per-key replacement and join its authoritative success/failure once; do not restart it when an unrelated slice settles. |
| F3/F9/F11 | Store denied project gates in the scoped lookup cache, preserve through focus/remount and other visibility readers, release only during bounded correction or explicit Retry; cover denial settling after route disposal. |
| F6 | Ignore manual visibility patches as authoritative discovery while the network refresh is pending. |
| F8 | Evict a denied group as soon as its accepted current slice fails, independently of outstanding sibling reads. |
| F13–F16 | Cover malformed response matrix before any publication, overlapping manual waiters, same-wave failure/new independent group, warm lookup/picker/history/search/dialog access revocation. |
| F21/F25, F22 | Add independent full-access precedence with personal time and an untracked sibling task; HTTP includeInactive/default/404 compatibility. |
| F24 | Race create/edit/close/delete with stale batch reads; check actual row counts, filters and labels. Reconcile search suggestions by stable ID, including a selected task beyond the default ten suggestions. |
| F20/F23 | Bind this evidence to the exact candidate diff, run the standard Docker E2E wrapper and the actual Bruno collection. |

An independent read-only reviewer confirmed the unmount edge and checked the final guard and consumers; no additional confirmed blocking defects remained in that review. This is not a new full consensus-panel run. The three unconfirmed entries F17–F19 were not treated as new requirements: existing ProjectView tests exercise the loaded-group/unknown-count behavior, checked-in OpenAPI and endpoint documentation remain present and unchanged by this patch, and the complete frontend suites pass.

## Code-use review

Removed obsolete scheduler branches that re-queued already-settled replacement reads and aggregated per-project denials until all siblings completed. Replaced the truncated search-selection reconciliation. Cross-checked changed exports and callers with direct source and `rg`, lint, and typecheck; no additional newly orphaned production functions were identified. Retained the existing individual task-list endpoint and client: explicit Timer/Time Entries pickers and independent reads still use it. No unrelated API or UI redesign, schema migration, or dependency change.

## Automated checks

| Command | Result |
| --- | --- |
| `pnpm typecheck` | PASS — 11/11 Turbo tasks. |
| `pnpm lint` | PASS — 11/11 tasks, no errors; four existing Vue warnings in unchanged files. |
| `pnpm test` | PASS — 11/11 tasks plus 5 CI target detection tests. Shared 1,096; API 1,034 (6 previously skipped); user-web 1,105; admin-web 1,731; web-shared 518; web-config 27; chrome-ext 268. |
| Focused scheduler and ProjectView tests | PASS — 106 tests; search/helper tests — 11. |
| `pnpm api:e2e:docker` | PASS — 49 files, 672 tests, normal wrapper with isolated Docker config/compose project. Focused projects/tasks API E2E — 54. |
| Actual Bruno CLI | PASS — auth/login and projects/read-task-batch, 2/2 requests and 4/4 tests. The example now resolves the environment project ID with `bru.interpolate`. |
| `pnpm exec openspec validate batch-user-project-tasks --strict` | PASS — all 16 tasks remain checked. |
| `git diff --check` | PASS. |

## Browser acceptance

Real Nest API and Vite user-web on dedicated local ports 55692/55673, Docker PostgreSQL 16 fixture database `gitiempo_e2e_652fixbrowser`, test-only login. Eleven active projects, two inactive, an empty active group, and twelve extra search tasks. No developer, staging, or production database or real provider account. Headless Chromium via CDP, in clean contexts at 1440×900 and 390×844; responsive viewport rather than physical mobile. The approved Projects List, Mobile Timer States, Time Entries and Timer Task Picker frames were inspected; this patch changes no layout or styling. No PrimeVue deviations.

See [sanitized traces](review-fixes-browser.jsonl). Exclude auth, preflight and unrelated endpoints from task-read counts.

| Scenario | Expected and observed |
| --- | --- |
| Cold populated Projects, desktop/mobile | PASS — 1 discovery, 1 batch with 11 project IDs (200), 0 individual task GETs, empty group and rows visible. |
| Cold delayed batch, desktop/mobile | PASS — no task row before release; one discovery and one batch after release, no GET fallback. |
| Initial failure, explicit Retry, desktop/mobile | PASS — injected 503 at Fetch layer, no false populated result, Retry visible; two discoveries and two batches (retry 200), no individual fallback. The synthesized failure may have no CDP response status. |
| Persistent per-project mismatch, desktop/mobile | PASS — selected search task cleared, affected group hidden after the initial focus and one corrective batch; following automatic focus does not retry the denied project, and explicit Retry restores it. A separate individual read for a different project was observed during automatic focus; no GET fallback for the denied project. |
| Real edit while focus response held, desktop/mobile | PASS — PATCH 200, cold 11 + focus 11 + replacement 1 (all 200), 0 individual GETs. New title survives late old response and route return. |
| Existing Timer and Time Entries pickers, desktop/mobile | PASS — renamed title selectable in both; one Projects batch and two separate individual reads in these explicit picker/navigation flows. No actual timer or time-entry write. |
| Independent cold Timer and Time Entries pickers: empty, delayed, failed; desktop/mobile | PASS — 12/12 controlled scenarios after rerun. Zero batches, one discovery and two individual task reads (including initial idle context); empty options, disabled input while loading, error when the injected 503 settles. |

Initial browser harness attempts hit Vite's Docker-host allowlist and a synthetic focus event that did not invoke the window visibility listener. Those were harness/environment issues, not application behavior; the final reruns set the local Vite host option and dispatch the visibility lifecycle. Three initial standalone picker runs did not reach the Time Entries action; paced reruns all passed. No server limits or application settings were modified to bypass throttling.

API setup and browser mutation data were isolated and disposable. Root tests cover both SPAs and shared packages; admin-web and Chrome extension browser workflows were not rerun because they are outside the #652 changes. In contrast to the original [implementation QA](../batch-user-project-tasks.md), the actual standard Docker wrapper and Bruno example now passed.
