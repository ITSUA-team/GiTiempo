# Spec Delta — email-verification

## ADDED Requirements

### Requirement: Registration Verification Requests Get A Uniform Response

The system MUST give every valid, rate-limit-eligible registration email request the same HTTP acceptance regardless of account state. The endpoint MUST durably enqueue the same processing job for new, existing, and already-pending addresses before responding, and account-state checks, verification-record creation, and email delivery MUST happen after the response. Responses MUST NOT disclose or imply which of the three states applies.

#### Scenario: New email is accepted identically

- **GIVEN** a valid work email that does not belong to any account or pending verification
- **WHEN** a client submits it through the initial registration endpoint
- **THEN** the backend accepts the request with a success status after enqueuing a durable processing job
- **AND** the response carries no credentials, session, or account-state signal

#### Scenario: Existing and already-pending addresses are accepted identically

- **GIVEN** valid registration email requests, one for a registered address, one for an address that already has a pending verification
- **WHEN** both requests are submitted within the same rate-limit window
- **THEN** both receive the same status code, response body shape, and headers as a request for a brand-new address
- **AND** an observer of the responses cannot determine which address was registered, pending, or new

#### Scenario: Delivery time never delays the acceptance

- **GIVEN** the verification email transport is slow or the account-state lookup is slow
- **WHEN** a client submits a valid registration email request
- **THEN** the response is produced before that work completes
- **AND** the response latency does not track email delivery or account lookup latency

#### Scenario: Queue failures are answered uniformly

- **GIVEN** the durable job store cannot accept the processing job
- **WHEN** any registration email request is submitted, regardless of the address's account state
- **THEN** the backend rejects it with the same generic service-unavailable response
- **AND** no account state can be inferred from that failure

### Requirement: Verification Tokens Are Single-Use And Expiring

The system MUST deliver proof of email ownership as a random, unpredictable, single-use token sent only to the submitted address, and MUST store only a cryptographic hash of that token. Tokens start with a 24-hour expiry. Invalid, expired, and already-used tokens MUST be rejected with one generic error that does not distinguish among those causes. A token claim MUST consume exactly one token.

#### Scenario: Token is stored only as a hash

- **GIVEN** a verification token is issued for a pending email
- **WHEN** its record is inspected at rest
- **THEN** only the token's hash is persisted
- **AND** the raw token value is recoverable only from the delivered email

#### Scenario: Expired token is rejected

- **GIVEN** a pending verification whose token expired without being claimed
- **WHEN** a client submits that token for completion
- **THEN** the backend rejects it with a single generic verification error

#### Scenario: Used and unknown tokens are rejected the same way

- **GIVEN** a client submits an already-claimed token, a fabricated token, and a malformed token
- **WHEN** the backend evaluates these submissions
- **THEN** all three receive the same generic verification error
- **AND** none of the responses distinguishes expired, used, unknown, or malformed causes

#### Scenario: Token is consumed exactly once

- **GIVEN** a valid, unexpired token
- **WHEN** two claim attempts for that token race
- **THEN** at most one attempt consumes the token
- **AND** the other observes the generic verification error

#### Scenario: Tokens are not recoverable from logs

- **WHEN** the backend logs any request or delivery event that carries a verification token or a verification link
- **THEN** the raw token value is omitted, masked, or redacted from the log output
- **AND** no verification link is reconstructable from log data

### Requirement: Resend Follows A Cooldown And Supersedes Old Links

The system MUST allow repeating the initial registration endpoint for the same address as the resend mechanism. A per-address cooldown MUST be enforced during off-response processing without changing the HTTP response, and issuing a superseding verification MUST invalidate all earlier outstanding tokens for that address. Per-address resend volume MUST be bounded in the worker and per-IP volume at the endpoint.

#### Scenario: Resend reuses the initial endpoint

- **GIVEN** a pending verification for an address
- **WHEN** the client re-submits that address through the initial registration endpoint
- **THEN** the response is the same generic acceptance as any other submission
- **AND** a new verification link is issued by the processing worker

#### Scenario: Cooldown skip is invisible in the response

- **GIVEN** a verification email was issued for an address within the cooldown window
- **WHEN** the client re-submits that address through the initial registration endpoint
- **THEN** the response is the same generic acceptance
- **AND** the worker skips that delivery without any signal in the HTTP response

#### Scenario: Issuing a new link invalidates superseded ones

- **GIVEN** an outstanding verification link for an address
- **WHEN** the worker issues a new link for the same address
- **THEN** every earlier token for that address fails completion with the generic verification error
- **AND** at most one outstanding token remains claimable for the address

### Requirement: Existing Accounts Skip Verification Delivery

The processing worker MUST check the current account state of the normalized address before issuing a verification email, and MUST NOT deliver registration verification emails for addresses that already belong to an account, including accounts created after the request was enqueued. Verification emails deliver no account information beyond the completion mechanism itself.

#### Scenario: Registered address triggers no email

- **GIVEN** a step-1 request was enqueued for an address that belongs to an existing account
- **WHEN** the worker processes that record
- **THEN** no verification email is sent for that address

#### Scenario: Account created between enqueue and processing triggers no email

- **GIVEN** a step-1 request was enqueued while the address had no account
- **AND** an account for that address exists by the time the worker processes the record
- **WHEN** processing the record completes
- **THEN** no verification email is sent for that address
