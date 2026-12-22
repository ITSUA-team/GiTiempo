# Spec Delta

## ADDED Requirements

### Requirement: SPA Security Response Headers

The frontend deployment system MUST ship a security response-header configuration with the `apps/user-web` and `apps/admin-web` static assets so that every response served by these Workers — including entry documents, hashed assets, and SPA fallback responses for unknown paths — carries in staging and production a `Content-Security-Policy` that allowlists only the origins the applications need and includes the enforcement-only directive `frame-ancestors` with value `'none'`.

#### Scenario: User web staging responses carry CSP with frame-ancestors none

- **WHEN** an HTML document is fetched from `https://gitiempo.itsua.dev`, including a direct navigation to an unknown SPA route
- **THEN** the response includes a `Content-Security-Policy` header
- **AND** the policy contains `frame-ancestors 'none'`
- **AND** the policy allows the app origin, the deployment's configured API origin, the deployment's configured Firebase Auth origin, and the image origins the app uses

#### Scenario: Admin web staging responses carry CSP with frame-ancestors none

- **WHEN** an HTML document is fetched from `https://gitiempo-admin.itsua.dev`, including a direct navigation to an unknown SPA route
- **THEN** the response includes a `Content-Security-Policy` header
- **AND** the policy contains `frame-ancestors 'none'`
- **AND** the policy allows the app origin, the deployment's configured API origin, the deployment's configured Firebase Auth origin, and the image origins the app uses

#### Scenario: Production hostnames carry the same protection

- **WHEN** an HTML document is fetched from `https://app.gitiempo.com` or `https://admin.gitiempo.com`
- **THEN** the response includes a `Content-Security-Policy` header with `frame-ancestors 'none'`
- **AND** the policy allows only the production origins for the app itself, the API, Firebase Auth, and image hosting

#### Scenario: Embedding either SPA in a third-party frame is blocked

- **WHEN** a third-party page embeds either deployed SPA inside an iframe on a different origin
- **THEN** the browser refuses to render the SPA inside that frame because the policy enforces `frame-ancestors 'none'`

### Requirement: SPA Flows Are Unaffected By The Deployed CSP

The deployed security policy MUST allow every origin and resource type the SPAs depend on for their specified behaviors — API requests, Firebase Auth sign-in and bootstrap flows with refresh-token rotation, identity avatar images served by identity or GitHub providers, base64 invoice logo images, and navigation to the counterpart web app — so that no specified user-facing flow is broken by a policy violation.

#### Scenario: Authentication flows complete without CSP violations

- **WHEN** a user on a deployed SPA signs in with email and password, signs in with Google, restores a session at bootstrap with refresh-token rotation, and logs out
- **THEN** every flow completes as specified outside this change
- **AND** the browser console reports no Content-Security-Policy violations during these flows

#### Scenario: API requests to the configured origin are permitted

- **WHEN** a deployed SPA issues cross-origin requests to its configured API origin
- **THEN** the requests are not blocked by the Content-Security-Policy

#### Scenario: Avatar and invoice logo images are permitted

- **WHEN** a deployed SPA renders identity-provider avatar images, GitHub-related avatar images, or base64-encoded invoice logo images
- **THEN** the images are not blocked by the Content-Security-Policy

#### Scenario: Cross-app navigation is unaffected

- **WHEN** a user follows a link from the deployed admin SPA to the user SPA or the reverse
- **THEN** the navigation succeeds because top-level navigation is not restricted by the policy
