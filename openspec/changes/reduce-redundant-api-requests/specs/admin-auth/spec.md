# Spec Delta

## ADDED Requirements

### Requirement: Admin focus checks reuse current authorization

Admin-web SHALL check authorization on window focus only when the current session lacks a complete successful check or its last such check is at least 60 seconds old. Concurrent focus checks for the same context MUST share one outcome. Only a successful check for the still-current context starts a new freshness window.

#### Scenario: Focus during the freshness window

- **GIVEN** a signed-in user whose profile and memberships were successfully checked together less than 60 seconds ago
- **WHEN** the admin window regains focus with that context intact
- **THEN** no profile, membership or page request starts because of focus
- **AND** the time of the last successful check remains unchanged

#### Scenario: First or stale focus coincides with another focus

- **GIVEN** an authenticated session without a complete check or with a check at least 60 seconds old
- **WHEN** the window regains focus twice before the first check completes successfully with a valid token
- **THEN** the app sends one GET /users/me and one GET /users/me/workspaces in total
- **AND** it handles the result once, including any redirect or error feedback

#### Scenario: Unchanged access leaves page queries intact

- **GIVEN** a successful check returns the same user, role, invoice permission, workspace memberships, membership roles and current workspace
- **WHEN** only display fields or membership order differ, or the response is identical
- **THEN** the app reflects any updated names without clearing, invalidating or refetching page data
- **AND** this holds even if the page data has become stale

#### Scenario: Access changes

- **GIVEN** a signed-in user has cached authenticated data
- **WHEN** a check detects a different user, role, invoice permission, membership set, membership role or current workspace
- **THEN** the app discards unsafe cached data and re-evaluates access to the active route before allowing continued use

#### Scenario: Recovery after a failed check

- **GIVEN** an eligible focus check encounters an expired access token
- **WHEN** the session can be renewed
- **THEN** the same check retries the authorization reads once with the renewed token
- **AND** concurrent focus events do not initiate another renewal

#### Scenario: Failed checks cannot grant freshness

- **GIVEN** the current authorization check fails without a usable result
- **WHEN** the app handles the failure
- **THEN** it clears unsafe profile, membership and page data
- **AND** it permits immediate retry for a recoverable session or returns to login if the session expired

#### Scenario: A newer session supersedes a check

- **GIVEN** authorization is fresh or a focus check is pending
- **WHEN** logout, a new login, workspace switch or explicit role renewal replaces the context
- **THEN** the transition proceeds without waiting for the freshness window
- **AND** an obsolete check cannot replace the new context, extend its freshness, clear its data or navigate on its behalf

#### Scenario: Focus supersedes the initial profile read

- **GIVEN** the initial profile read is pending after restoring the session credential
- **WHEN** an eligible focus starts a complete authorization check for that session
- **THEN** the initial profile response cannot replace the authorization check's accepted context or failure handling, regardless of completion order
- **AND** bootstrap does not release protected-route navigation before the replacing check settles
- **AND** the shell can reuse an accepted complete authorization result for its initial membership load without another read
