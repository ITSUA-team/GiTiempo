# Design

## Context

See [the proposal](proposal.md) for the request patterns reported in #651. The admin store already rejects obsolete responses, but starts another pair of reads for each focus and invalidates all queries on unchanged access. Its membership comparison includes names and array order. Both production and isolated test clients specify zero freshness. Existing feature policies already give some lists 30 seconds. API tests typically build their own Nest application and bypass the CORS setup in main.ts.

## Goals / Non-Goals

Measure reductions per resource and authorized scope. Distinguish a routine remount from an explicit reload or an access check. Preserve current server enforcement, timer correctness and user feedback. Keep all new state in memory in the owning SPA. Include the shared auth/session hardening needed to isolate concurrent requests. Exclude polling, proactive cross-tab synchronization, a wholesale authentication redesign and caching HTTP response bodies. Check ownership against the existing persisted refresh credential; do not add a new persistence or synchronization mechanism.

## Decisions

### Admin-web — focus and route access

Follow `apps/admin-web/AGENTS.md`. Keep window focus in `src/App.vue`. Adding visibilitychange alongside it would create another trigger without a separate acceptance need.

- In `src/stores/auth.ts`, keep the last successful complete check and pending operation per current session and workspace. A missing or partial context is stale. The first focus can check both endpoints because bootstrap and the shell load profile and memberships separately. Stamp only a completed, accepted pair. Do not slide the deadline on skipped focus or start a timer.
- Reuse one pending operation through its existing 401 renewal and single retry. Coalesce route and toast handling as well, so multiple listeners awaiting a shared result cannot navigate or notify twice. Keep explicit recovery and self-role reconciliation independent of the focus gate.
- Use the existing session/version guards. Detach obsolete work on session replacement, workspace switch, logout and role renewal. An older completion must never release a newer operation or commit state. Check the token again before committing, allowing the operation's own renewal. Check the access-token watcher in `components/layout/AdminAppShell.vue` for duplicate membership loads during rotation. Share the current read where necessary and keep its workspace-name load intact.
- Compare profile ID, role and invoice permission plus memberships keyed by workspace ID with role and current flag. Apply display updates separately from access changes. Remove the unchanged branch's unconditional invalidation. Retain cache clearing and existing route decisions on access loss. A failed current check still clears unsafe data, never stamps success and permits recovery. A debounce alone would leave long-running checks and failures unprotected.
- Keep the existing fail-closed route gate in `AdminAppShell.vue`. During a blocked render, show a neutral accessible status instead of a blank content pane. It must not mount the protected view, imply that a failed reconciliation is still in progress, or affect freshness, request budgets, retry handling or route decisions. Preserve the approved shell layout and normal route rendering.
- When focus reconciliation supersedes an in-progress bootstrap profile read, the authorization check owns the profile result and bootstrap waits for its outcome. The shell can reuse the accepted complete profile/membership context instead of immediately repeating the membership GET.

The admin store has distinct versions for distinct ownership boundaries:

| State | Owner and invariant |
| --- | --- |
| `authorizationContextVersion` | `resetAuthorizationCheck()` advances it on context resets, detaches the focus operation and invalidates its freshness. Starting a workspace switch resets old authorization; the accepted switch advances it exactly once more through the shared session context-change callback. The `version + 1` checks distinguish that transition (or a single terminal invalidation during renewal) from unrelated superseding transitions. A successful same-context focus check does not increment it. |
| `authenticatedSessionVersion` | Shared session clear/context-change callbacks advance it; detached member mutations use it to distinguish sessions, even when user, workspace and role are unchanged. A routine focus check or same-scope token rotation does not advance it. |
| `authenticatedDataVersion` | `clearAuthenticatedQueryCache()` advances it and clears cache when existing protected route content must be discarded. It is the route remount key, not a count of every token change or low-level query-cache clear. |
| `membershipReadVersion` | Authorization reset, unsafe authorization clear and focus-owned role renewal advance it to reject old membership reads, independently of session replacement. A pending membership request is shared per token; compare both version and token before accepting it. |
| `focusCheck` / `roleRenewal` | Operation identities, not counters. The current operation owns result application and cleanup; only that operation may release its slot. A focus-owned role renewal retains the enclosing focus operation/version while invalidating old membership work. An explicit role renewal invalidates the earlier focus operation. |

Do not add a context reset to a cache-only clear or add one to the accepted workspace transition beyond the session callback. Otherwise, an extra version increment can misclassify an accepted switch or terminal renewal as superseded. Do not collapse the session version, route-data version or membership-read version into the focus generation: these lifetimes differ.

### Shared web auth — session and credential ownership

Follow `packages/web-shared/AGENTS.md` and the user/admin auth-store boundaries. Keep focus freshness, route decisions, feedback and query ownership app-local. Extend the existing `src/auth/session-core.ts` and `src/auth/workspace-membership-session.ts` helpers rather than creating another session architecture.

- Keep login, bootstrap, token rotation, workspace switch, profile read/update and logout scoped to the current session generation and stored credential. Verify ownership before applying either a successful response or a failure; reject obsolete completions with `SessionContextChangedError`. If another session has replaced or removed the stored refresh credential, invalidate only the obsolete local session and its authenticated data; do not refresh, revoke or erase the replacement. The error's `localSessionInvalidated` flag distinguishes this fail-closed transition from an obsolete operation superseded within the current SPA. Persist the rotated refresh credential before exposing the new access token to synchronous consumers.
- Keep refresh single-flight. A workspace switch waits for a pending rotation, uses the resulting credential, rejects overlapping switches and blocks new request-driven refreshes while its transition is pending. The switch accepts one new generation and clears old authenticated data before loading destination profile and memberships. A current switch request failure preserves the original session; a failed destination reload after a successful switch does not restore the source credentials or stale membership list.
- Compare the known access scope (user, workspace and role) on refresh. Call `onRefreshScopeChanged` to clear unsafe app cache before exposing a changed-scope token. Both authenticated API clients use `refreshAccessTokenForRequest` so an old-scope read or mutation cannot retry with the new scope. Same-scope refresh and profile completion remain possible. Membership reads capture their version and access token and use the session ownership check before applying results; switch cleanup is operation-owned.
- Allow admin authorization to supply a replacement bootstrap-profile promise via `supersedeBootstrapProfileWith`. This prevents an older successful or failed initial profile read from overwriting the complete authorization check, and keeps the bootstrap guard waiting until the replacement settles. `onLoginStarted` detaches admin authorization work immediately; the existing session-clear/context-change callbacks own cache and membership cleanup for both SPAs. No backend token or response contract changes are needed.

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
