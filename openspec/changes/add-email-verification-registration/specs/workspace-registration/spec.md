# Spec Delta — workspace-registration

## MODIFIED Requirements

### Requirement: Public First Workspace Owner Registration

Public first-workspace-owner registration SHALL be a two-step flow. The public registration endpoint accepts only the work email, gives every rate-limit-eligible submission a uniform success acceptance without credentials, a session, or account provisioning, and defers provisioning to a completion endpoint that runs only after the registration email has proven ownership of that address, without using invite acceptance.

#### Scenario: Registration starts with an email-only acceptance

- **GIVEN** a client submits a registration request that carries only a valid work email
- **WHEN** the public registration endpoint processes the request
- **THEN** it enqueues the email for off-response verification processing
- **AND** it answers with a success status and no credentials, no session, and no local account, workspace, or membership creation

#### Scenario: First owner registration succeeds

- **GIVEN** the mailbox owner holds a valid, unclaimed, unexpired registration verification token
- **WHEN** a valid completion request is submitted to the completion endpoint
- **THEN** the system creates a Firebase email/password identity for the verified email of the pending verification
- **AND** creates a local user for that identity
- **AND** creates a new workspace with the submitted valid workspace name even when another workspace has the same name
- **AND** creates an active owner membership for the local user in that workspace
- **AND** issues the normal API token pair with owner workspace context

#### Scenario: Registration does not replace invite acceptance

- **GIVEN** a user needs access to an existing workspace
- **WHEN** the user is not the first owner creating a new workspace
- **THEN** the system requires the existing invite acceptance flow for membership creation
- **AND** registration does not create membership in an existing workspace

### Requirement: Registration Request Validation

Registration requests MUST validate all contract-facing input before creating Firebase or application records. Step-1 requests validate the work email alone, and completion requests validate the verification token and the full registration payload.

#### Scenario: Required registration fields

- **GIVEN** step-1 and completion registration requests are validated
- **WHEN** the endpoints validate the payloads
- **THEN** a step-1 payload requires a valid `email` field and rejects unknown additional fields such as names, passwords, or acknowledgements
- **AND** a completion payload requires `token`, `fullName`, `workspaceName`, `password`, and `ownerAcknowledgement`
- **AND** `ownerAcknowledgement` on the completion payload must be `true` and unknown additional fields, including any email field, are rejected

#### Scenario: Invalid registration input is rejected

- **GIVEN** a step-1 request contains an invalid email, or a completion request contains a malformed verification token, blank full name, blank workspace name, weak password, or missing owner acknowledgement
- **WHEN** the corresponding endpoint validates the payload
- **THEN** the system rejects the request as invalid without creating Firebase or application records

## REMOVED Requirements

### Requirement: Registration Error Mapping

**Reason**: The single-shot registration contract it described (immediate provisioning, `duplicate_email` rejection, single-endpoint validation) is replaced by the two-step verified flow, whose uniform acceptance and generic verification failures are a different error surface that cannot be preserved requirement-for-requirement.

**Migration**: Replaced by the `Registration Failure Signals` requirement added in this delta, which specifies uniform acceptance without account-state signals, generic verification-token failures, stable completion error identifiers, and rate limiting for both registration endpoints.

## ADDED Requirements

### Requirement: Registration Failure Signals

The registration endpoints MUST expose stable frontend-visible error cases for expected failures, and MUST NOT expose statuses, identifiers, or response shapes that reveal whether a submitted address already has an account. Valid duplicate workspace names SHALL be accepted and MUST NOT produce a name-conflict error.

#### Scenario: Account state never changes the step-1 acceptance

- **GIVEN** otherwise identical step-1 requests, one naming a new email and one naming a registered email
- **WHEN** both requests are answered within the same rate-limit window
- **THEN** neither response includes a `duplicate_email` identifier, a conflict status, or any other signal that the submitted email is registered

#### Scenario: Unusable verification tokens fail generically

- **GIVEN** a completion request carries an invalid, fabricated, expired, already-claimed, or superseded token
- **WHEN** the completion endpoint evaluates the token
- **THEN** the system rejects the request with one generic verification error
- **AND** the response does not distinguish among expired, used, unknown, superseded, or malformed causes

#### Scenario: Completion fails safely when the address was claimed meanwhile

- **GIVEN** a valid, unexpired registration verification token
- **AND** an account for the verified address was created after the verification email was issued
- **WHEN** a completion request is submitted
- **THEN** the system fails the registration without creating a second account, workspace, or owner membership
- **AND** the stable failure identifier is returned only to the holder of a valid verification token

#### Scenario: Completion input errors keep stable identifiers

- **GIVEN** a completion request with a weak password, an invalid workspace name, or a request that exceeds the completion rate limit
- **WHEN** the completion endpoint evaluates the request
- **THEN** the system returns the stable `weak_password`, `invalid_workspace_name`, or `rate_limited` identifier respectively

#### Scenario: Registration endpoints are rate limited

- **GIVEN** registration email requests or completion attempts exceed the per-IP public endpoint throttle for a client
- **WHEN** another request is submitted
- **THEN** the system rejects it as rate limited before creating Firebase or application records

#### Scenario: Registration infrastructure failures are generic

- **GIVEN** durable request-record persistence cannot complete, or Firebase identity provisioning or application persistence cannot complete safely
- **WHEN** the corresponding registration endpoint is called
- **THEN** the system rejects the request with the stable `registration_service_unavailable` identifier
- **AND** the response does not expose raw provider errors or secrets

#### Scenario: Duplicate workspace names are accepted

- **GIVEN** the submitted valid workspace name equals or normalizes to an existing workspace name
- **AND** all other completion conditions are satisfied
- **WHEN** completion is attempted
- **THEN** the system creates a separate workspace and owner membership successfully
- **AND** it does not return a name-conflict error

### Requirement: Registration Completion Requires Proven Email Ownership

The completion endpoint MUST derive the registered email from the pending verification record and never from the completion request body. Opening a registration email link MUST NOT consume its token, so a preview of the pending verification MUST reveal the verified email without side effects, and the token MUST be claimed atomically with account provisioning.

#### Scenario: Opening the email link does not consume the token

- **GIVEN** a valid, unclaimed registration verification link
- **WHEN** the link is opened any number of times without submitting the completion form
- **THEN** each open reveals the verified email and expiry without consuming the token
- **AND** the token can still complete registration afterwards

#### Scenario: The email comes from the pending record

- **GIVEN** a valid, unclaimed registration verification token
- **WHEN** the mailbox owner submits a completion request
- **THEN** the system registers the email stored in the pending record
- **AND** no request field can substitute a different email for provisioning

#### Scenario: Token claim is atomic with provisioning

- **GIVEN** a valid, unclaimed registration verification token
- **AND** registration provisioning fails after the claim began, for example on a Firebase timeout
- **WHEN** provisioning fails
- **THEN** the token claim rolls back or leaves the token reusable
- **AND** the mailbox owner can retry completion with the same token

#### Scenario: The registration password is used for identity creation only

- **GIVEN** a successful completion request
- **WHEN** its records are stored
- **THEN** the submitted password is not persisted in any application record
- **AND** only the registered identity's password hash held by the identity provider results from it
