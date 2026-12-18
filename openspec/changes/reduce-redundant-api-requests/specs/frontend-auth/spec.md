# Spec Delta

## ADDED Requirements

### Requirement: Web Session Transitions Preserve Credential And Request Ownership

The user-web and admin-web shared authentication session layer MUST reject obsolete asynchronous results and protect the current session's credential and scope during login, bootstrap, refresh, workspace switch, membership loading, profile updates and logout. The existing backend token rotation and authorization contracts remain unchanged.

#### Scenario: Obsolete operation completes after a session transition

- **GIVEN** an authentication, profile, membership or workspace operation belongs to an earlier local session
- **WHEN** it succeeds or fails after logout, replacement login or a superseding workspace transition
- **THEN** the result cannot overwrite or clear the new session's credential, profile, memberships, or authenticated data
- **AND** it cannot release an operation owned by the newer session

#### Scenario: Persisted credential is replaced or removed

- **GIVEN** a web SPA is restoring or using a session whose stored refresh credential another session has replaced or removed
- **WHEN** the old local session attempts to use the credential or receives a pending operation's successful or failed result
- **THEN** the old session invalidates its own unsafe local authenticated state and does not adopt the replacement credential
- **AND** it does not overwrite, revoke or clear the replacement credential or sign out a newer identity on the old session's behalf
- **AND** the app requires explicit recovery to establish a new session

#### Scenario: Workspace switch overlaps access token rotation

- **GIVEN** a web SPA has started a refresh of its current session
- **WHEN** the user requests a workspace switch before the refresh completes
- **THEN** the switch waits for the refresh and uses the resulting token pair if the session still owns it
- **AND** it does not send the switch if the refresh fails or the session is superseded
- **AND** further overlapping switches and new request-driven refreshes do not compete for the pending switch's credential

#### Scenario: Accepted workspace switch has a failed destination reload

- **GIVEN** the backend accepts a workspace switch and returns the destination token pair
- **WHEN** the profile or membership reload for the destination fails in the still-current session
- **THEN** the app keeps the destination credential and does not restore the source profile or memberships
- **AND** it reports the incomplete reload without presenting the old workspace data as authorized

#### Scenario: Renewed access scope differs from the failed request

- **GIVEN** a protected request encounters an expired access token
- **WHEN** refreshing the session returns a token whose user, workspace or role differs from the previous access scope
- **THEN** the app clears unsafe authenticated query data before exposing the new access token
- **AND** it does not replay the old request with the new scope
- **AND** a late profile update from the old scope cannot replace the new context

#### Scenario: Same-scope token rotation

- **GIVEN** a protected request needs session renewal for its current access scope
- **WHEN** the rotation succeeds without changing that scope and the session still owns its credential
- **THEN** overlapping refresh requests share the rotation and the normal request retry remains available
- **AND** successful ordinary token rotation alone does not invalidate otherwise reusable same-scope query data
