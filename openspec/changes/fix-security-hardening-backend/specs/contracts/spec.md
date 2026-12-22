# Spec Delta — contracts

## MODIFIED Requirements

### Requirement: Shared Current User Update Validation

The shared contracts SHALL define validation rules for current-user profile updates. Avatar URLs are restricted to the `https:` scheme so member-list consumers cannot be made to load resources over unencrypted or script-bearing schemes.

#### Scenario: Valid mutable profile update

- GIVEN a request updates display name or avatar URL
- WHEN the request payload satisfies the shared validation rules
- THEN the backend can accept the payload using the shared schema

#### Scenario: Empty mutable profile update

- GIVEN a request sends no mutable profile fields
- WHEN the shared schema validates the payload
- THEN the payload is rejected as invalid

#### Scenario: HTTPS avatar URL is accepted

- GIVEN a request updates the avatar URL
- WHEN the payload carries an `https:` URL within the existing length limit
- THEN the payload is accepted

#### Scenario: Non-HTTPS avatar URL scheme is rejected

- GIVEN a request updates the avatar URL
- WHEN the payload carries an `http:` URL or any other non-`https:` scheme, including script-bearing or protocol-relative forms
- THEN the payload is rejected as invalid
- AND the existing stored avatar and its ownership are unchanged

### Requirement: Shared Registration Error Contract

The shared contracts SHALL define stable registration error identifiers for frontend error mapping. The identifier for duplicate email remains defined for frontend compatibility, but the API no longer emits it: duplicate email submissions receive a neutral success-like response instead of a mapped registration error.

#### Scenario: Registration errors use shared identifiers

- **WHEN** registration fails for an expected user-correctable or retryable reason
- **THEN** the frontend can map the failure to one of `weak_password`, `invalid_workspace_name`, `rate_limited`, or `registration_service_unavailable`
- **AND** the API response does not require the frontend to parse provider-specific error messages

#### Scenario: Registration errors use the standard API envelope

- **WHEN** the backend returns a mapped registration failure
- **THEN** the response body includes the standard API error fields `statusCode`, `error`, and `message`
- **AND** the stable frontend-visible registration identifier is carried in `code`
- **AND** `error` remains the HTTP-category label rather than the registration-specific identifier

#### Scenario: Workspace name conflict is retired

- **GIVEN** a valid registration request reuses another workspace's display name
- **WHEN** the registration contract is applied
- **THEN** `workspace_name_unavailable` is not an allowed registration error identifier
- **AND** duplicate names alone cannot fail the request

#### Scenario: The API no longer reports duplicate email as a registration error

- **GIVEN** a registration request names an already-registered email with otherwise valid data
- **WHEN** the API answers
- **THEN** the response is a neutral success-like response rather than a mapped registration error
- **AND** no API registration response carries the `duplicate_email` identifier or a duplicate-email conflict status

#### Scenario: The duplicate email identifier remains defined for compatibility

- **GIVEN** existing frontend error mappings still reference `duplicate_email`
- **WHEN** the shared registration error schema is validated against the full identifier set
- **THEN** `duplicate_email` remains a defined value so frontend mappings typecheck unchanged
- **AND** the identifier is deprecated for API responses and exists only for compatibility
