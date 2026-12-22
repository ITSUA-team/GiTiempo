# Spec Delta — auth

## MODIFIED Requirements

### Requirement: Registration Session Issuance

The backend SHALL issue the normal API token pair only after a registration request completes email-ownership verification through the completion endpoint. The initial registration acceptance MUST NOT issue application credentials, so no throwaway or synthetic credential is ever minted in place of a real registration outcome, and every issued registration session is bound to a provisioned user and workspace.

#### Scenario: Successful registration returns owner session

- **GIVEN** a valid, unclaimed registration verification token
- **WHEN** the completion endpoint provisions the account and workspace successfully
- **THEN** the response includes an access token for authenticated API calls
- **AND** the response includes a refresh token for session renewal
- **AND** the access token carries the registered user's subject, email, Firebase UID, workspace ID, and owner role claims

#### Scenario: Initial acceptance never returns credentials

- **GIVEN** a step-1 registration request, regardless of the submitted email's account state
- **WHEN** the initial registration response is produced
- **THEN** the response contains no access token, no refresh token, and no session identity
- **AND** an observer cannot establish or use an application session from it

#### Scenario: Protected resources reject unproven registration states

- **GIVEN** a client that has only completed a step-1 registration submission
- **WHEN** the client calls a protected API endpoint or attempts a refresh with no real token
- **THEN** the backend rejects the request as unauthorized
- **AND** rejection is not distinguishable from any other unauthenticated caller
