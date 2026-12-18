# Design

## Context

See [the proposal](proposal.md) for the request patterns reported in #651. The admin store already rejects obsolete responses, but starts another pair of reads for each focus and invalidates all queries on unchanged access. Its membership comparison includes names and array order. Both production and isolated test clients specify zero freshness. Existing feature policies already give some lists 30 seconds. API tests typically build their own Nest application and bypass the CORS setup in main.ts.

## Goals / Non-Goals

Measure reductions per resource and authorized scope. Distinguish a routine remount from an explicit reload or an access check. Preserve current server enforcement, timer correctness and user feedback. Keep all new state in memory in the owning SPA. Exclude polling, cross-tab coordination, UI changes, a shared auth refactor and caching HTTP response bodies.

## Decisions

### Admin-web — focus and route access

Follow `apps/admin-web/AGENTS.md`. Keep window focus in `src/App.vue`. Adding visibilitychange alongside it would create another trigger without a separate acceptance need.

- In `src/stores/auth.ts`, keep the last successful complete check and pending operation per current session and workspace. A missing or partial context is stale. The first focus can check both endpoints because bootstrap and the shell load profile and memberships separately. Stamp only a completed, accepted pair. Do not slide the deadline on skipped focus or start a timer.
- Reuse one pending operation through its existing 401 renewal and single retry. Coalesce route and toast handling as well, so multiple listeners awaiting a shared result cannot navigate or notify twice. Keep explicit recovery and self-role reconciliation independent of the focus gate.
- Use the existing session/version guards. Detach obsolete work on session replacement, workspace switch, logout and role renewal. An older completion must never release a newer operation or commit state. Check the token again before committing, allowing the operation's own renewal. Check the access-token watcher in `components/layout/AdminAppShell.vue` for duplicate membership loads during rotation. Share the current read where necessary and keep its workspace-name load intact.
- Compare profile ID, role and invoice permission plus memberships keyed by workspace ID with role and current flag. Apply display updates separately from access changes. Remove the unchanged branch's unconditional invalidation. Retain cache clearing and existing route decisions on access loss. A failed current check still clears unsafe data, never stamps success and permits recovery. A debounce alone would leave long-running checks and failures unprotected.

### Both SPAs — query defaults

Follow `apps/user-web/AGENTS.md` and `apps/admin-web/AGENTS.md`. Set 30,000 ms in both `src/query-client.ts` factories. Align each `src/test/query-client.ts` with its application factory while preserving a new client per test. Keep disabled retries and default focus refetch, existing retention, key factories and scoped invalidation. Thirty seconds matches the user list policy and Reports member lookup and limits the delay compared with 60 seconds. Avoid a new shared package dependency for a single option.

- **Admin-web.** In `src/composables/query/index.ts`, omit unset optional freshness values in the members wrapper so ordinary callers inherit the default. Preserve explicit Reports policies and the invoice creation check. Exercise Settings and GitHub status on return. Keep installation verification and saved-report preset reconciliation distinct from ordinary reads. The latter runs directly in `ReportsView.vue` to reconcile other users' changes.
- **User-web.** In `src/composables/query/index.ts` and `src/composables/timer/useTopBarTimerSummary.ts`, explicitly preserve immediate freshness checks for the current timer and eligible idle context. Preserve authoritative visibility checks on focus in both visible-project consumers, including `src/composables/projects/useProjectsData.ts`, using an explicit always-on-focus policy with normal mount reuse. Retain the scope and request checks in `src/lib/top-bar-timer-last-context.ts` so required dependency reads cannot silently return an earlier cached result.
- **User-web ordinary reads.** In `src/composables/time-entries/useTimeEntriesData.ts`, distinguish successful empty data from missing data on mount. Let the enabled query own ordinary loads and preserve forced retries. For the direct Profile read in `src/composables/profile/useProfileGithubConnection.ts`, use the app query client with a scoped key in `src/lib/query-keys.ts` and the existing client for transport. Capture callback intent before the URL is cleaned. Force a current read on callback, retry or disconnect and preserve timer invalidation when status changes. Keep provider actions and toasts local. A default-only edit misses both imperative paths.

### API — preflight policy

Follow `apps/api/AGENTS.md`. Move the existing `src/main.ts` CORS options into a small API-local configuration function used by bootstrap and the HTTP test app. Add only `maxAge: 7200` in seconds. Test actual OPTIONS responses with a configured origin and Authorization header. For denied origins check the absence of an allowing origin, independent of response status. A test that redefines its own options could pass while production omits the header.

## Risks / Trade-offs

- Delayed detection of remote revocation → A fresh focus skips the check. Detection waits for the next eligible focus, potentially later than 60 seconds. Preserve immediate known access failures, server checks and workspace transitions.
- Stale results after writes → Verify targeted invalidation and explicit refresh with warm caches. Test a timer change in another client and a provider callback inside 30 seconds.
- Misleading network totals → Count authorization, page GETs, required reconciliations and OPTIONS separately. Browser cache limits and distinct URLs can still cause preflights.

## Migration Plan

The API and both SPA builds can ship independently. No schema or environment changes are required. Compare the same focus and navigation sequence before and after each build. Roll back the affected build independently if access, data freshness or CORS regresses. A previously cached preflight can remain in effect until the browser expires it.
