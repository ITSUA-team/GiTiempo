# Consensus review 8 — fixes and regression confirmation

Date: 2026-12-18. Branch: `spec/651-reduce-redundant-api-requests`. HEAD: `b01e6ab7` plus the existing uncommitted review 6/7 fixes and review 8 fixes. See [manual reproduction](review8-manual.md) and the [sanitized final regression trace](review8-fix-trace.json).

## Browser result

**PASS — all eight confirmed defects were resolved.** Chrome for Testing 161.0.8219.4, desktop 1440×900 and mobile emulation 390×844. 13 scenario variants × 2 viewports: **26/26 executions, 164/164 assertions passed**, no final failures/blocked cases.

| Finding | Corrected behavior observed |
| --- | --- |
| F1 — Admin bootstrap authorization | Trusted focus accepts current profile/membership denying invoice access during held initial bootstrap. Late obsolete profile cannot restore grant; final route /403, no invoice view or menu, 0 subsequent profile/membership GETs during freshness window. Additional store/App tests cover both settlement orders and failures. |
| F2/F6/F8 — materialization independent of timer start | Successful materialization followed by Start 503 preserves error and dialog; warm Projects return contains created task, exactly 1 fresh raw task GET. Successful Start control also 1 GET, task visible. A retry does not materialize twice. |
| F3 — selected own-time filter | 1 visible projects GET + 1 own-time target task GET, invalid filter and URL cleared, valid task shown, revoked task no longer suggested; retained-filter control keeps selection and one required access check. No unrelated task GET. |
| F4 — role changes on normal token refresh | Real disposable member role change and token refresh. Same user/workspace with new role, 1 refresh POST and 1 member-scope Profile GET, warm Projects return 1 projects GET, 0 revoked target task GETs; private project/task absent. Prior-scope requests cannot replay after changed claims; ordinary unchanged-role rotation retains cache. |
| F5/F9 — open entry dialog with no task | 1 visible projects GET + 1 own-time target task GET; revoked option removed, no revoked POST. Retained task can be selected and saved; controlled 201 closes dialog. Filter/dialog share authoritative task read. |
| F7 — explicit Profile Refresh status | After actual 31.6s cache age, stale remount status request held; provider fixture changes, click Refresh status starts 1 new GET. Connected renders and old snapshot cannot restore Disconnected. Concurrent explicit refresh calls share one current read (unit). |
| F10 — idle task wave | Normal, pending-edit, actual UI mutation-observer, and precise read-only diagnostic timings all pass. One current/projects/last-entry/target task GET per focus, closed idle task cleared, legitimate peer edit preserved. Pre-wave network/manual success cannot satisfy requirement, same-wave accepted result shared. Independent next focus reads once. |
| Additional — stale idle Start vs new remote timer | Held materialization; focus observes new running timer. After release: no Start/PATCH/Stop sent to new timer, original remote entry/task remains, dialog shows appropriate Stop state and changed-timer guidance. |

## Evidence and limitations

- Final Vite servers restarted with `--force` after runtime freeze; verification checked served module content rather than trusting on-disk edits. Earlier stale-transform attempts are excluded and retained separately under the temporary QA directory. Nine timer/F10 served sourcemaps exactly match final source hashes. Final trace includes all changed source/test hashes.
- Actual browser interaction and isolated local API/DB. F4 uses actual dedicated-account membership changes and backend refresh/reads; other provider/permission timings and non-auth writes use controlled HTTP fixtures. No live GitHub OAuth or physical mobile device; no real project/time-entry writes.
- F3 removes revoked selection/suggestions and clears invalid URL. Same-scope historical rows from a still-fresh list may remain until normal refresh, consistent with the 30-second cache policy; fresh search for the revoked task returned empty. No stale task can be selected for a new entry.
- No visual design or PrimeVue compromise introduced. Approved Profile, Projects, Time Entries, Timer and Admin Invoices/forbidden frames and UI docs were used as behavioral parity references. Targeted behavior QA, not a new full pixel-parity audit.
- Source-only fixes and regression tests; no commit/push. Browser API/SPAs and their isolated PostgreSQL container stopped. Temporary screenshots/harnesses: `/tmp/gi651-review8-fix/`.

## Automated verification

- `pnpm typecheck`: 11/11 tasks passed.
- `pnpm lint`: 11/11 tasks passed; existing Vue lint warnings, no errors or new warnings from the timer test harness.
- Strict OpenSpec validation passed; all tasks checkboxes are checked. `git diff --check` passed.
- Full API E2E (direct package script against a freshly migrated and seeded isolated PostgreSQL DB with standard localhost SPA URLs): 45/45 files, 634/634 tests, exit 0; disposable DB removed.
- Full monorepo `pnpm test`: 11/11 Turbo tasks, 338/338 files, **5,390/5,390 tests** (User 980, Admin 1,688, Shared frontend 513), and CI target detection 5/5. Initial parallel run had two 5-second timeouts in unchanged InvoiceCreateDialog rounding tests; final root rerun without E2E contention passed all 132/132 tests in that file without code or timeout changes.
