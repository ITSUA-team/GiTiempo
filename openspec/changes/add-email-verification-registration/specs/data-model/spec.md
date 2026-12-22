# Spec Delta — data-model

## ADDED Requirements

### Requirement: Pending Registration Verification Is Stored

The backend SHALL persist pending email-registration verification records keyed by the normalized email, storing only the verification token hash and lifecycle timestamps. Records MUST NOT reference users, workspaces, or memberships through foreign keys, MUST NOT store passwords, names, or other profile fields, and MUST hold at most one outstanding verification state per normalized email. Consumed and expired records SHALL be removed after a bounded retention period.

#### Scenario: Pending record stores minimal data

- **GIVEN** a registration verification email was issued for an address
- **WHEN** its pending record is inspected at rest
- **THEN** it contains the normalized email, the token hash, and only issuance, expiry, consumption, and last-issuance timestamps
- **AND** it contains no password, full name, workspace name, or acknowledgement value

#### Scenario: Pending records exist without account rows

- **GIVEN** a registration verification email was issued before any account exists for the address
- **WHEN** the pending record is committed
- **THEN** the record references no user, workspace, or membership row
- **AND** no foreign key makes its validity depend on account data

#### Scenario: A new issuance replaces the previous state

- **GIVEN** an outstanding verification record for a normalized email
- **WHEN** a superseding verification is issued for the same address after its cooldown
- **THEN** the stored token hash, expiry, and issuance timestamps describe the newest token only
- **AND** the earlier token remains unverifiable from the record

#### Scenario: Consumed and expired records are purged

- **GIVEN** verification records whose tokens were consumed, or that expired unclaimed
- **WHEN** the retention purge runs after the configured retention period
- **THEN** those records are removed
- **AND** a bounded verification-history window remains available for operational review

### Requirement: Registration Email Requests Are Durable

The backend SHALL durably record every accepted step-1 registration email request as a processing record with lifecycle state, attempt count, and availability timestamp, so that processing resumes after restarts, retry counts are bounded, and retention is bounded. Processing records MUST NOT reference account rows.

#### Scenario: Accepted requests survive a restart

- **GIVEN** a step-1 request was accepted and its processing record committed
- **WHEN** the backend process restarts before processing completes
- **THEN** the worker resumes that record from its lifecycle state
- **AND** no accepted request is lost or silently duplicated

#### Scenario: Failed processing retries are bounded

- **GIVEN** a processing record whose delivery or account-state lookup failed
- **WHEN** the worker reprocesses the record
- **THEN** retries follow a bounded attempt count with spacing between attempts
- **AND** an exhausted record is marked operationally failed without changing any client-visible response

#### Scenario: Processing records do not reference accounts

- **GIVEN** a processing record for any accepted registration email request
- **WHEN** the record is stored
- **THEN** it references the normalized email and processing metadata only
- **AND** no foreign key binds it to user, workspace, or membership rows
