# Spec Delta

## MODIFIED Requirements

### Requirement: Web SPAs Use TanStack Query For Migrated Server State

The `user-web` and `admin-web` applications MUST use TanStack Vue Query as the ownership layer for frontend server-state reads and mutations migrated by this change while keeping existing API clients responsible for request transport, auth headers, payload shape, response parsing, and API error propagation. Server-state owners not listed in the proposal, design, or tasks are not implicitly migrated by this capability.

#### Scenario: Query plugin is available in both SPAs

- **WHEN** either web SPA bootstraps its Vue app
- **THEN** it installs the TanStack Vue Query plugin with an app-owned QueryClient configuration
- **AND** the default QueryClient behavior disables retries, keeps successful data fresh for 30 seconds, and disables automatic window-focus refetching unless a feature explicitly opts into different behavior with tests
- **AND** route, component, and composable tests that exercise Query-backed behavior provide an isolated QueryClient for the test case

#### Scenario: Query functions reuse existing client boundaries

- **WHEN** a Query-backed composable loads server data
- **THEN** its query function calls an existing app-local or shared domain client boundary
- **AND** it does not duplicate request URL construction, auth header behavior, JSON parsing, or repository error-message handling in the query composable

#### Scenario: Query cache is scoped to the authenticated session

- **WHEN** Query-backed data is cached for an authenticated request
- **THEN** the query key includes a non-secret user, workspace, or session-scope value when that value is available and affects the response
- **AND** query keys never include raw access tokens, refresh tokens, Firebase identity tokens, or other bearer credentials
- **AND** the owning SPA clears or removes affected Query cache entries from its auth/session integration when logout, failed session bootstrap, access-token refresh failure, or login to a different session makes cached authenticated data unsafe to reuse

#### Scenario: Mutations reconcile server state through query cache

- **WHEN** a Query-backed state-changing mutation succeeds
- **THEN** it invalidates or updates the affected query keys through the QueryClient
- **AND** it does not rely on a separate imperative full-page reload function as the primary cache reconciliation path

#### Scenario: Non-state-changing export actions do not force invalidation

- **WHEN** a Query-backed export action such as CSV download succeeds
- **THEN** it may use a mutation/action owner for pending, error, and download handling
- **AND** it does not invalidate unrelated cached server state unless the export endpoint also changes server state

#### Scenario: Shared Query code remains leaf-only

- **WHEN** Query-related code moves to `packages/web-shared`
- **THEN** the shared code is limited to generic QueryClient/test helpers or narrow domain leaves whose behavior is proven identical across both SPAs
- **AND** app-specific route orchestration and product-specific domain query composition remain app-local or feature-local

### Requirement: Existing Page Behavior Is Preserved During Query Migration

Migrating server state to TanStack Query and splitting composables MUST preserve documented user-visible behavior for the existing user and admin pages. The default freshness window applies across both SPAs. The additional content-preserving refresh rules remain specific to Time Entries, Projects, Reports and their changed query and mutation paths.

#### Scenario: Async states remain distinct

- **GIVEN** a migrated page has either no successful response or previously loaded data for its current authorized scope
- **WHEN** it loads initial data, refreshes in the background, receives a successful empty result, or encounters a request failure
- **THEN** initial loading, background refresh, empty, and retryable failure remain distinguishable
- **AND** on the selected Time Entries, Projects, and Reports surfaces, a background refresh does not replace previously loaded same-scope content with a full-page loading skeleton
- **AND** failed requests are not collapsed into empty/default data because query data is missing

#### Scenario: User feedback remains scoped

- **WHEN** a migrated read or write operation succeeds or fails
- **THEN** ordinary visible success and background refresh remain quiet under the frontend notification policy while actionable failures and meaningful exception feedback remain available
- **AND** one failed action does not create duplicate page-level and local inline errors for unrelated surfaces
- **AND** notification selection does not add replacement reads or change existing cache, reconciliation, loading, retry, or access-scope behavior

#### Scenario: Design and accessibility behavior remain unchanged

- **WHEN** a migrated feature renders its existing PrimeVue/Tailwind surface
- **THEN** the refactor does not change field order, action hierarchy, first-load skeleton shape, row/card accessibility labels, confirmation ownership, or approved design parity except for the separately specified refresh transitions
- **AND** on the selected Time Entries, Projects, and Reports surfaces, an in-place refreshing indication does not obscure existing content or remove keyboard focus solely because a request started

## ADDED Requirements

### Requirement: Ordinary query results are reused on route return

Both web SPAs SHALL reuse a retained, successful, non-invalidated query result for the same authorized scope and inputs for 30 seconds from success by default. Feature-specific freshness rules MUST remain explicit and tested. No reuse window SHALL delay mandatory reconciliation.

#### Scenario: Return before the freshness deadline

- **GIVEN** a default query succeeded less than 30 seconds ago for the current scope and parameters
- **WHEN** the user returns to the same page or a second consumer mounts
- **THEN** the cached result is available without issuing another request for that resource
- **AND** reuse does not extend the deadline

#### Scenario: Successful empty results count as loaded

- **GIVEN** the visible projects request succeeded with an empty list less than 30 seconds ago
- **WHEN** Time Entries mounts again in the same scope without invalidation
- **THEN** it shows no project options without sending another projects request
- **AND** the user can still request a fresh read explicitly

#### Scenario: Stale or missing results

- **GIVEN** an enabled default query has no successful cached result or its last success is at least 30 seconds old
- **WHEN** consumers mount together for the same scope and inputs
- **THEN** one load runs for that resource
- **AND** passing the deadline alone does not trigger polling

#### Scenario: Earlier results cannot replace a required read

- **GIVEN** a default result is still fresh
- **WHEN** the user explicitly refreshes, a mutation invalidates it, or the session, workspace, access scope or request inputs change
- **THEN** the app honors the refresh or resolves the correct authorized key independently
- **AND** no data from a previous access scope is exposed

#### Scenario: Time-sensitive checks remain authoritative

- **GIVEN** a timer, project visibility or provider connection can change outside the current page
- **WHEN** a required focus, timer action, conflict or provider callback check occurs inside the freshness window
- **THEN** the app obtains the required current state once for overlapping consumers
- **AND** it does not reload unrelated fresh collections
