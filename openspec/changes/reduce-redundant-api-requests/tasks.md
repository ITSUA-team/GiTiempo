# Tasks

## 1. API

- [x] 1.1 Reuse the production CORS configuration in bootstrap and an HTTP test app. Set maxAge to 7200 and verify OPTIONS returns the exact lifetime, matching origin, credentials, method and Authorization permission for web and extension origins.
- [x] 1.2 Cover rejected origins, an empty allowlist and an unauthenticated protected GET after a valid preflight. Verify no origin grant for the first two and a 401 for the GET. Update the CORS paragraph in docs/TECHNICAL-REQUIREMENTS.md to match the tested policy.
- [x] 1.3 Run the API suite and isolated E2E workflow via `pnpm api:e2e:docker`. Confirm the new HTTP checks exercise the same options as src/main.ts against the isolated gitiempo_e2e environment.

## 2. Admin-web

- [x] 2.1 Update the app and isolated test query clients and omit unset member query overrides. Test the 30,000 ms default, disabled retries and focus refetch, independent caches and explicit overrides in query-client and composable tests.
- [x] 2.2 Test Settings, GitHub connection status and Members with the same client across remounts. Assert one initial read, zero extra reads at 29,999 ms and one new read on remount at 30,000 ms. Verify mutation invalidation, explicit retry and distinct scopes bypass reuse.
- [x] 2.3 Gate focus checks in the auth store by successful completion and context. Replace the same-session competing-read test with deferred requests and fake time. Verify one pair for overlapping events, none at 59,999 ms and one pair at 60,000 ms without sliding the deadline.
- [x] 2.4 Replace the unchanged-access invalidation expectation in auth.spec.ts. With an active page query, assert no clearing, invalidation or page GET for identical or reordered memberships and display-only changes. Verify updated names, role, invoice flag, membership and current-workspace changes separately.
- [x] 2.5 Preserve renewal and failure handling across the store and shell watcher. Verify one 401 recovery sequence, no duplicate membership read per token, immediate retry after failure, and rejection of late results after logout, login, workspace switch or self-role renewal.
- [x] 2.6 Handle each focus outcome once in App.vue. Exercise repeated events in App.spec.ts and router tests. Verify a single error toast or redirect, login on expiry, forbidden on detected PM revocation for list and detail, and immediate dashboard fallback on workspace switch.
- [x] 2.7 Run `pnpm --filter admin-web test`. Verify invoice creation, saved preset entry refresh and installation verification still work while unrelated fresh queries remain untouched.
- [x] 2.8 Verify the admin shell shows a neutral accessible status when its existing route gate prevents rendering, never mounts the blocked view or implies ongoing activity after failure, and resumes the normal route only when access permits.

## 3. User-web

- [x] 3.1 Align app and isolated test defaults at 30,000 ms. Test disabled retries and automatic focus refetch, independent clients, fresh and stale remounts, changed filters and workspace isolation.
- [x] 3.2 Preserve current timer, idle context and visibility checks on focus. Test an external start or stop within 30 seconds, stop conflicts and project access loss. Assert overlapping consumers share authoritative reads and unrelated fresh tasks stay cached.
- [x] 3.3 Remove the redundant Time Entries project read for successful empty data. Test empty and populated Projects → Time Entries → Projects navigation, asserting no duplicate ordinary read before 30 seconds and a single read on stale remount or explicit retry.
- [x] 3.4 Route ordinary Profile GitHub status loads through a scoped query key. Verify zero additional GETs on fresh return, a forced current result after callback, disconnect or retry, and timer invalidation on status change. Check that another session cannot reuse the previous result.
- [x] 3.5 Run `pnpm --filter user-web test` and verify warm-cache mutation and own-time visibility tests alongside timer and Profile tests.

## Shared web authentication

- [x] Harden the existing shared session and membership helpers against obsolete results and stored credential replacement, preserving newer sessions. Verify both success and failure after login, logout, workspace switch and credential replacement in shared auth/session tests.
- [x] Serialize refresh and workspace-switch rotations, reject request replay after a changed access scope, clear unsafe cache, and reject superseded membership transitions. Cover shared session behavior and the app-specific auth-store/API-client integration.
- [x] Protect the admin bootstrap/focus handoff, including both completion orders, failures and an accepted membership result reused by the shell. Verify the same-scope focus and auth-context transition regressions.
- [x] Verify shared runtime changes in both SPA test suites as well as the shared package tests; include the cross-app root lint and typecheck checks in task 4.3.

## 4. Cross-app acceptance and documentation

- [x] 4.1 Compare desktop and mobile network traces before and after the change on admin Settings, Reports and Invoices and user Projects, Time Entries, timer and Profile. Include populated, empty, slow and failed responses where applicable. Record revision, environment, expected and actual request counts, PASS/FAIL/BLOCKED and evidence under docs/qa. Separate page reads from authorization, required reconciliations and preflights.
- [x] 4.2 Check the running cross-origin API for Access-Control-Max-Age 7200. Confirm repeated admin focus with unchanged access causes zero page reads even when page data is stale, and fresh route return causes zero duplicate ordinary reads in either app. Record scope changes and required timer refreshes alongside those counts.
- [x] 4.3 Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and `openspec validate reduce-redundant-api-requests --strict`. Confirm all checks pass and record integration evidence before marking implementation complete.
