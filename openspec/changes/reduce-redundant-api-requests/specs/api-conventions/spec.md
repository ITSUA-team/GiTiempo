# Spec Delta

## ADDED Requirements

### Requirement: CORS preflight responses advertise a bounded lifetime

The API SHALL advertise a 7,200-second preflight lifetime for allowed cross-origin requests. The existing origin allowlist, credentials policy, methods, request headers, exposed headers and authorization checks MUST continue to apply.

#### Scenario: Allowed preflight with authorization

- **GIVEN** a configured web or exact Chrome extension origin
- **WHEN** it sends an OPTIONS preflight for an allowed GET with the Authorization request header
- **THEN** the response includes `Access-Control-Max-Age: 7200` and allows that exact origin, credentials, method and header

#### Scenario: Unlisted origin or empty allowlist

- **GIVEN** the origin is absent from the configured list or that list is empty
- **WHEN** a browser preflights a protected endpoint
- **THEN** no matching or wildcard Access-Control-Allow-Origin grants access

#### Scenario: Cached preflight does not authenticate a request

- **GIVEN** a browser has a valid preflight result for an allowed origin
- **WHEN** it calls a protected endpoint without valid credentials
- **THEN** the API still rejects the unauthorized request
