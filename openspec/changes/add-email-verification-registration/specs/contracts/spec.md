# Spec Delta — contracts

## MODIFIED Requirements

### Requirement: Shared Auth Request Contracts

The shared contracts MUST define request payload schemas for authentication and registration flows so that backend validation and frontend clients use the same shapes.

#### Scenario: Login request schema

- **GIVEN** a client constructs a login request
- **WHEN** the request payload is validated against the shared login schema
- **THEN** the payload requires a non-empty Firebase identity token field
- **AND** the payload rejects unknown additional fields

#### Scenario: Refresh request schema

- **GIVEN** a client constructs a refresh request
- **WHEN** the request payload is validated against the shared refresh schema
- **THEN** the payload requires a non-empty refresh token field
- **AND** the payload rejects unknown additional fields

#### Scenario: Logout request schema

- **GIVEN** a client constructs a logout request
- **WHEN** the shared schema validates the payload
- **THEN** the payload requires a non-empty refresh token field
- **AND** the payload rejects unknown additional fields

#### Scenario: Registration request schema

- **GIVEN** a client constructs the step-1 registration email request or the completion request
- **WHEN** the request payload is validated against the shared registration schemas
- **THEN** the step-1 payload requires a valid `email` field and rejects unknown additional fields such as names, passwords, or acknowledgements
- **AND** the completion payload requires `token`, `fullName`, `workspaceName`, `password`, and `ownerAcknowledgement`
- **AND** `ownerAcknowledgement` on the completion payload must be `true` and unknown additional fields, including any email field, are rejected

### Requirement: Shared Token Pair Response Contract

The shared contracts MUST define a single response shape for endpoints that issue API session credentials, so that backend responses and frontend consumers agree on the payload.

#### Scenario: Successful login response

- **GIVEN** the backend has issued a new API session after login
- **WHEN** the response is produced
- **THEN** the response matches the shared token pair response contract
- **AND** the contract exposes an access token, a refresh token, and the access-token expiry information

#### Scenario: Successful refresh response

- **GIVEN** the backend has rotated an API session via refresh
- **WHEN** the response is produced
- **THEN** the response matches the shared token pair response contract

#### Scenario: Successful registration response

- **GIVEN** the backend has issued a new API session after a verified registration completion
- **WHEN** the response is produced
- **THEN** the response matches the shared token pair response contract
- **AND** frontend consumers can use the same token storage path as login

## ADDED Requirements

### Requirement: Shared Registration Email Verification Contracts

The shared contracts MUST define the response and error shapes of the registration email verification flow: the uniform step-1 acceptance, the pending verification preview, and the stable verification error identifiers shared by step-1 and completion endpoints.

#### Scenario: Step-1 acceptance response shape

- **GIVEN** the backend has accepted a registration email request for any address state
- **WHEN** the response is produced
- **THEN** the contract expresses a fixed accepted response with no credential, session, or account-state field
- **AND** the same shape applies to new, existing, and already-pending addresses

#### Scenario: Verification preview response shape

- **GIVEN** a client inspects a registration verification token that is valid and unclaimed
- **WHEN** the preview response is produced
- **THEN** the contract exposes the verified email and the verification expiry
- **AND** the contract exposes no token value, password, or session identity

#### Scenario: Stable verification error identifiers

- **GIVEN** the registration error identifier enumeration used by frontend error mapping
- **WHEN** a completion request fails on an invalid, expired, used, or superseded token
- **THEN** the enumeration exposes one generic verification failure identifier
- **AND** a completion failure for an address claimed by another account exposes a distinct stable identifier
- **AND** step-1 and completion failures continue to express `rate_limited` and `registration_service_unavailable` through the same enumeration
