# Spec Delta — auth

## ADDED Requirements

### Requirement: Registration Does Not Reveal Account Existence

The manual first-owner registration endpoint MUST NOT disclose whether an emailed account already exists. Registration throttling and real input validation behavior remain unchanged, and a duplicate submission is answered with a neutral response that carries no usable credentials.

#### Scenario: Duplicate email registration is answered neutrally

- **GIVEN** an account already exists for the submitted email
- **WHEN** a registration request is submitted with that email and otherwise valid data
- **THEN** the backend responds with success status and a body whose shape is indistinguishable from the successful registration response
- **AND** the returned token values are not valid credentials for any account
- **AND** the response does not include the `duplicate_email` error identifier, a conflict status, or any other signal that would reveal the email is registered

#### Scenario: Duplicate and new registrations are indistinguishable to an attacker

- **GIVEN** otherwise identical registration requests, one naming a new email and one naming an already-registered email
- **WHEN** both requests are answered within the same rate-limit window
- **THEN** an observer comparing status codes, response body shape, and response headers cannot determine whether the submitted email was registered

#### Scenario: Registration validation and throttling behavior are unchanged

- **GIVEN** a registration request with weak password data or invalid workspace name data, or repeated requests beyond the registration rate limit
- **WHEN** the backend evaluates the request
- **THEN** the documented validation and throttling error responses still apply exactly as before
- **AND** validation errors disclose only the submitted payload's own problems, not pre-existing account state

## MODIFIED Requirements

### Requirement: Sensitive Auth Data Redaction

The backend MUST avoid writing raw bearer tokens, Firebase identity tokens, or refresh tokens to logs, traces, or error payloads. This extends to sensitive query parameters carried in request URLs, so OAuth authorization codes, OAuth state values, and invite tokens never appear in log output.

#### Scenario: Auth request is logged

- **WHEN** the backend logs a request that carries authorization headers or auth request bodies
- **THEN** the `Authorization` header value is masked in the log output
- **AND** request-body fields that carry Firebase identity tokens or refresh tokens are masked in the log output

#### Scenario: Auth error is reported

- **WHEN** the backend reports an authentication or refresh error
- **THEN** the error payload does not contain the raw bearer token, Firebase identity token, or refresh token

#### Scenario: Request logs omit sensitive URL query parameters

- **WHEN** the backend logs a request whose URL contains a `code`, `state`, or `token` query parameter, for example an OAuth callback route or an invite acceptance link
- **THEN** the logged URL preserves the request path and non-sensitive query parameters but omits, masks, or redacts the values of `code`, `state`, and `token`
- **AND** no OAuth authorization code, OAuth state value, or invite token is recoverable from the log line
