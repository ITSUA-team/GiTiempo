# Proposal

## Why

[Issue #651](https://github.com/ITSUA-team/GiTiempo/issues/651) reports duplicate admin authorization requests and page reloads on window focus. Both SPAs also repeat successful reads on remount, and the API gives browsers no explicit lifetime for CORS preflight results.

## What Changes

- On admin focus, reuse a complete authorization check for 60 seconds. Combine overlapping checks and refresh page data only when the effective access context changes. Keep explicit session recovery and workspace changes immediate.
- While the admin shell must hide protected route content because its authorization context cannot be verified, show a neutral accessibility status without retaining or revealing the protected view.
- Harden the existing shared web authentication session and membership helpers so concurrent refresh, login, logout, workspace switch and authorization reads cannot overwrite a newer session or retry a request under a different access scope.
- Give ordinary queries in both SPAs a 30-second freshness window for identical requests in the same authorized scope. Preserve required timer, access, mutation and explicit refresh checks.
- Advertise a 7,200-second CORS preflight lifetime for allowed origins while preserving the existing policy.
- Verify request counts on repeated focus and route return, permission revocation, and actual OPTIONS response headers.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `admin-auth` defines focus freshness, concurrent checks, and when to clear authenticated data.
- `admin-routing` clarifies when a focus check redirects a PM after invoice access is revoked.
- `frontend-auth` defines session ownership, credential rotation and request replay guarantees for both web SPAs.
- `frontend-server-state-composables` replaces the immediately stale default and extends bounded reuse beyond the previously selected pages.
- `api-conventions` defines the preflight response lifetime and preserves origin restrictions.

## Impact

The frontend changes affect admin-web session checks, both apps' query clients, auth stores, API client integration, consumers and tests, and the existing session and workspace-membership helpers in `packages/web-shared`. An external permission change may first become visible on the next eligible focus. Backend authorization still applies to every protected request. The API changes one CORS response header. Token exchange endpoints and payloads, server permission rules, shared API contracts, database schema and dependencies stay unchanged.
