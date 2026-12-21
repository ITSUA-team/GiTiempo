# Regression QA after committed-revision manual findings

Date: 2026-12-18. Branch: `spec/651-reduce-redundant-api-requests`. Base revision: `67498b64`; changes verified in the working tree, not yet committed. See the [original failing run](commit-67498b64-manual.md) and [sanitized regression evidence](post-manual-fix-trace.json). The latter identifies final changed source files by SHA-256; browser runs took place during the fixes rather than against a single committed revision.

**Result: all seven reproduced P1 defects repaired; all targeted browser replays passed.** Chrome for Testing 161.0.8219.4, in Playwright Docker, desktop 1440×900 and mobile emulation 390×844; isolated migrated and seeded PostgreSQL, fake Firebase and controlled responses where needed.

| Finding | Regression evidence |
| --- | --- |
| 1. Admin shell/focus shared membership request | 4/4: one 503 toast; 401 recovers with one refresh and one membership retry and no stale error toast. |
| 2. Time Entries workspace switching | 2/2: no duplicate destination own-entry GET on fresh route return. |
| 3. Forbidden task reappears through history | 2/2: authoritative 403 removes selection and suggestion; lawful historical row remains. A successful lookup can restore access. Additional 2/2 replay after the cache-write regression fix. |
| 4. Empty project list has no explicit refresh | 2/2: page and dialog each make exactly one project GET on explicit refresh, zero additional own-entry GETs; fresh empty list is reused on search/open. |
| 5. Timer task list stale after 30 seconds | 2/2: actual 32-second wait produces one selected project task GET and removes obsolete option. |
| 6. Timer options not reconciled after successful omission | 2/2: one authoritative focus task GET, reopening uses refreshed options without another GET; unrelated task retained. |
| 7. Late login failure deletes newer session | 4/4 across User and Admin for late success and failure: newer credential survives and protected view reloads; stale tab performs no profile read. |
| Additional controls | 2/2 warm timer reuse, 4/4 old-tab logout with no logout POST and replacement credential preserved. |

24 targeted cases passed, plus two additional repetitions of finding 3. Admin general checks: 6 surface/viewport cases, 66 passed steps (Settings, Reports, Invoices). User general checks: 26 passed scenarios (13 per viewport, including controlled external timer changes, empty lists, stale/fresh routes and retries). The first desktop general rerun hit an instrumented upstream route-fetch timeout; the complete desktop rerun using direct controlled responses passed all 13. Earlier dialog refresh replay was blocked when Escape closed the dialog; the completed replay used a heading click before the actual refresh action. These harness interruptions are not counted as completed passes.

Additional independent review found local cache patches could undo authoritative task denial and client/server clock skew could reoffer a task omitted by a successful lookup. Both repaired with regression tests. The final focused independent recheck reported no confirmed blocking issue. Final code was covered by the full suite.

## Final automated verification

- `pnpm typecheck`: pass.
- `pnpm lint`: pass; existing warnings, zero errors.
- `pnpm test`: pass, 5,271 tests (including 5 CI-target detection tests).
- API E2E: 45 files, 634 tests passed using the package E2E prepare/test commands against a dedicated PostgreSQL E2E database.
- Both SPA production builds: pass. Vite reports existing large-chunk warnings.
- `pnpm exec openspec validate reduce-redundant-api-requests --strict`: pass; no unchecked tasks.
- pnpm reports the existing installed-dependencies/lockfile synchronization warning; lockfile unchanged.

## Scope and UI decision

The approved populated Time Entries screen and dialog were consulted; existing layout retained. The new small PrimeVue `Refresh projects` action appears only for a successful empty or failed project list, not for the ordinary populated layout; this supporting state is not pictured in the approved populated frame. No PrimeVue styling exception. No live third-party OAuth, physical mobile device, staging/production or native OS focus switching was exercised. Focus, alternate workspace, OAuth completion, injected HTTP failures and list omissions were controlled where described. This is a regression recheck, not a new complete consensus spec review or another full historical baseline comparison.
