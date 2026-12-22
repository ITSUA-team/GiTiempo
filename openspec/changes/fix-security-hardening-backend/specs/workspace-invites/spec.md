# Spec Delta — workspace-invites

## ADDED Requirements

### Requirement: Invite Tokens Are Stored Hashed

The system MUST store invite tokens only as one-way hashes at rest. The raw token exists only where it is needed to deliver the invite link and never in persisted invite records, API responses, or logs. Acceptance resolves invites by hashing the presented token, so a database read alone cannot mint an acceptable invite.

#### Scenario: Created invite persists a hash, not the raw token

- **GIVEN** an admin creates an invite
- **WHEN** the invite is persisted
- **THEN** the stored token column contains a one-way digest of the delivered token rather than the raw token
- **AND** the delivered invite link still carries the raw token
- **AND** accept, resend, and later reads of that row cannot recover the raw token from the digest

#### Scenario: Acceptance resolves the invite by hashing the presented token

- **GIVEN** a pending invite stored as a digest
- **WHEN** the invitee submits the raw token from the invite link
- **THEN** the system hashes the presented token and resolves the invite by digest match
- **AND** acceptance behavior for validity, expiry, and Firebase identity binding is unchanged

#### Scenario: Invite responses and logs never carry stored token material

- **GIVEN** an admin lists, creates, resends, or cancels invites
- **WHEN** API responses and logs are produced
- **THEN** no row-stored token digest is exposed in them
- **AND** the raw token appears only in the invite link that is delivered to the invitee

#### Scenario: Existing invites survive the storage change

- **GIVEN** pending invites stored before the hashing change with their raw tokens
- **WHEN** the storage migration runs
- **THEN** each previously stored raw token is replaced by its digest in place
- **AND** invitees can still accept using the token from an already-delivered invitation link

## MODIFIED Requirements

### Requirement: Admin Can Manage Workspace Invites

The system MUST allow admins to list, create, resend, and cancel workspace invites. Resending a pending invite delivers a freshly generated token (replacing the stored digest), because the original raw token is no longer recoverable from storage.

#### Scenario: Admin lists invites

- **GIVEN** the requester is an admin member of the current workspace
- **WHEN** the requester asks for workspace invites
- **THEN** the system returns the invites for that workspace

#### Scenario: Admin creates an invite

- **GIVEN** the requester is an admin member of the current workspace
- **WHEN** the requester submits a valid invite request with email and role
- **THEN** the system creates a pending invite for that workspace

#### Scenario: Duplicate pending invite is rejected

- **GIVEN** the requester is an admin member of the current workspace
- **AND** a pending invite already exists for the requested email in this workspace
- **WHEN** the requester submits an invite request for that same email
- **THEN** the system rejects the request as conflicting (409)

#### Scenario: Admin resends a pending invite

- **GIVEN** the requester is an admin member of the current workspace
- **AND** a pending invite exists in that workspace
- **AND** the invite has not expired by time
- **WHEN** the requester resends the invite
- **THEN** the system redelivers invite content for the same invite with a freshly generated token
- **AND** returns the invite response for the same invite row
- **AND** the stored token digest is replaced with the digest of the fresh token while role, workspace, and expiration are preserved
- **AND** a previously delivered token no longer matches the stored digest after a successful resend
- **AND** does not create workspace membership

#### Scenario: Admin cancels a pending invite

- **GIVEN** the requester is an admin member of the current workspace
- **WHEN** the requester cancels a pending invite
- **THEN** the system prevents that invite from being accepted afterward

#### Scenario: Non-admin attempts invite management

- **GIVEN** the requester is authenticated but is not an admin member of the current workspace
- **WHEN** the requester attempts to list, create, resend, or cancel invites
- **THEN** the system rejects the request as forbidden

### Requirement: Invite Resend Redelivers Firebase Onboarding

The system SHALL regenerate app-targeted Firebase password setup/reset link content when resending a pending invite. The redelivered link carries a fresh token, and the stored digest is replaced only when the delivery succeeds so a failed resend leaves the previously delivered token valid.

#### Scenario: Resend generates fresh setup content

- **GIVEN** a pending unexpired invite exists for an email in the current workspace
- **WHEN** an admin resends the invite
- **THEN** the system provisions or reuses the Firebase identity for the invited email
- **AND** generates fresh password setup/reset link content for that email
- **AND** redelivers invite acceptance and password setup guidance through the configured invite delivery channel with the fresh token

#### Scenario: Resend delivery failure keeps invite pending

- **GIVEN** a pending unexpired invite exists
- **WHEN** resend delivery or Firebase setup link generation fails
- **THEN** the system returns the delivery error to the admin
- **AND** preserves the invite as pending with the previously stored token digest and expiration
- **AND** a token delivered by an earlier send remains acceptable until a later resend succeeds
