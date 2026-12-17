# Spec Delta — github-signin

## ADDED Requirements

### Requirement: OAuth State JWTs Use A Dedicated Secret And Pinned Algorithm

The backend MUST sign and verify OAuth state JWTs for the GitHub sign-in flow with a dedicated server-side secret that is distinct from the application session JWT secrets, and MUST verify state signatures against the single pinned algorithm so tokens signed with a different secret or algorithm are always rejected.

#### Scenario: State tokens are verified with a pinned algorithm

- **GIVEN** a callback or session exchange presents a state token
- **WHEN** the backend verifies the state signature
- **THEN** verification accepts only tokens signed with the dedicated state secret using the pinned `HS256` algorithm
- **AND** a token signed with any other secret, or claiming any other algorithm including none, is rejected as an invalid state

#### Scenario: The state secret is separate from session secrets

- **GIVEN** the runtime environment provides the application session JWT secrets and the dedicated OAuth state secret
- **WHEN** the backend signs or verifies a state token
- **THEN** it uses the dedicated OAuth state secret
- **AND** a state token signed with the application session access or refresh secret is rejected

#### Scenario: Production requires the dedicated state secret

- **GIVEN** the API starts in production mode
- **WHEN** the dedicated OAuth state secret is missing or shorter than the required minimum length
- **THEN** startup fails with an error naming the variable
- **AND** the API does not serve traffic

#### Scenario: Secrets remain outside logs and responses

- **GIVEN** state signing or state verification runs
- **WHEN** requests are logged or responses are produced
- **THEN** neither the dedicated state secret nor any state token value appears in log output or API responses
