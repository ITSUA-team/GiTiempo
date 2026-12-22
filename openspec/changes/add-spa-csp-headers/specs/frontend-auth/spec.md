# Spec Delta

## ADDED Requirements

### Requirement: Refresh Token Persistence Model And XSS Mitigation Decision

The web frontends MUST keep refresh-token persistence in browser storage through the existing shared session-storage helper, and this change MUST NOT migrate refresh tokens to cookies. Long-term session-theft mitigation for a persisted token SHALL rely on the enforced Content-Security-Policy of the deployed SPAs rather than on changing the token transport, and any cookie-based refresh-token migration MUST be delivered by a separate future change that treats token transport end to end.

#### Scenario: Session bootstrap and rotation behavior stay unchanged

- **WHEN** application bootstrap begins with a valid persisted refresh token on a deployed SPA
- **THEN** the session is restored and the token is rotated exactly as specified by the existing session-bootstrap requirements
- **AND** the token is read from and written to the existing browser-storage key, not to a cookie

#### Scenario: Persisted token's XSS exposure is mitigated by the deployed CSP

- **WHEN** the SPAs are served with the security response headers added by this change
- **THEN** scripts that are not allowlisted by the deployed Content-Security-Policy cannot execute in the page context
- **AND** this policy is the documented mitigation relied upon while the refresh token remains in browser storage

#### Scenario: Cookie migration stays out of scope

- **WHEN** this change is implemented
- **THEN** no authentication flow writes, sends, or depends on a new refresh-token cookie
- **AND** the decision to migrate the refresh token to an HttpOnly cookie as a follow-up change is recorded instead of implemented
