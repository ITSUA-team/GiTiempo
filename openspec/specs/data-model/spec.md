# Backend Data Model Specification

## Purpose

Define the observable backend data-model behavior that the API and future changes rely on for users, workspace structure, task tracking, and billing.
## Requirements
### Requirement: Single-Tenant Workspace Ownership

The system SHALL model workspaces as first-class owned containers for operational records while still supporting a seeded default workspace for bootstrap and local development.

#### Scenario: Seeded workspace foundation exists for bootstrap environments

- GIVEN the application is initialized for the first time
- WHEN seed data is applied
- THEN a default workspace is created
- AND a default workspace settings record is created for that workspace
- AND the default workspace settings record includes a non-null time-zone value of `UTC`
- AND an initial admin membership exists in that workspace
- AND operational records attach to that workspace context

#### Scenario: Additional workspaces can be created after bootstrap

- GIVEN a new customer completes first-owner registration
- WHEN the backend persists the registration workflow
- THEN a new workspace can be created in addition to any seeded bootstrap workspace
- AND workspace-owned records attach to the created workspace context

### Requirement: Workspace Settings Persist Calendar Time Zone

The backend data model MUST persist a non-null workspace time-zone setting as an IANA time-zone identifier.

#### Scenario: Workspace settings row stores time zone

- **WHEN** a workspace settings row is stored
- **THEN** the row includes a non-null time-zone value
- **AND** the default value is `UTC`

#### Scenario: Existing workspace settings rows are backfilled

- **WHEN** the time-zone migration is applied to existing workspace settings rows
- **THEN** rows without an explicit time-zone value receive `UTC`

### Requirement: Firebase-Backed User Identity
Each local user record MUST have one unique canonical Firebase identity and MAY own additional proven Firebase subjects. Every subject MUST identify at most one local user across canonical and additional bindings. Compatible Google and GitHub sign-ins with the same normalized verified email SHALL use one local account. Email matching MUST NOT replace a canonical UID or merge contradictory identities.

#### Scenario: Firebase identity maps to local user
- **GIVEN** a verified Firebase identity signs in
- **WHEN** the backend resolves the local user record
- **THEN** the lookup uses the unique Firebase UID across canonical and additional bindings
- **AND** the same Firebase UID cannot belong to more than one user record

#### Scenario: Verified email already has a canonical account
- **GIVEN** a local user already owns a normalized verified email
- **WHEN** another social sign-in proves the same email with compatible identity bindings
- **THEN** it resolves to that user and preserves the canonical UID
- **AND** incompatible bindings are rejected without merging or creating a second account

### Requirement: User Avatar Source Is Stored

Each local user record MUST store which source owns its current avatar, so identity synchronisation and explicit profile updates cannot silently overwrite each other.

#### Scenario: Avatar ownership is persisted alongside the avatar

- **WHEN** the backend stores a user avatar
- **THEN** the user record also records whether the avatar is owned by the identity provider or by the user

#### Scenario: Records default to provider ownership

- **GIVEN** a user record created before avatar ownership was tracked
- **WHEN** the backend reads that record
- **THEN** its avatar is treated as owned by the identity provider

#### Scenario: Ownership is internal to the backend

- **WHEN** the backend serialises a user for any API response
- **THEN** the avatar source is not part of the public user contract

### Requirement: One Running Timer Per User

The system MUST prevent a user from having multiple running timers at the same time, including under concurrent timer-start requests.

#### Scenario: Start a timer when no timer is running

- GIVEN a user has no running time entry
- WHEN the user starts a timer
- THEN the backend creates one running time entry for that user

#### Scenario: Start a second timer while one is active

- GIVEN a user already has a running time entry
- WHEN the user attempts to start another timer
- THEN the backend rejects or prevents creation of a second concurrent running time entry

#### Scenario: Concurrent timer starts are constrained by storage

- GIVEN two requests attempt to start timers for the same user at the same time
- WHEN both requests reach persistence
- THEN at most one running time entry is stored for that user

### Requirement: Project And Task Soft-Disable

Projects and tasks MUST remain representable after deactivation instead of being removed by hard delete.

#### Scenario: Deactivated project remains referenceable

- GIVEN a project is no longer active
- WHEN the project is disabled
- THEN the project remains stored with inactive state
- AND related historical data can still reference it

#### Scenario: Deactivated task remains referenceable

- GIVEN a task is no longer active
- WHEN the task is disabled
- THEN the task remains stored with inactive state
- AND existing time entries continue to reference it

### Requirement: Provider-Neutral Project And Task Records

The backend data model MUST keep core project and task records independent from any specific external provider.

#### Scenario: Project stores core fields only

- **GIVEN** a project is stored by the backend
- **WHEN** the project row is represented in the core data model
- **THEN** the row includes workspace ownership, display fields, editable description, visibility, active state, and timestamps
- **AND** provider-specific identifiers are not stored as project columns

#### Scenario: Task stores core fields only

- **GIVEN** a task is stored by the backend
- **WHEN** the task row is represented in the core data model
- **THEN** the row includes workspace ownership, project ownership, title, status, active state, and timestamps
- **AND** provider-specific identifiers are not stored as task columns

### Requirement: Project Visibility Is Stored

The backend data model MUST store project visibility as part of the core project record.

#### Scenario: New project defaults to private visibility

- **GIVEN** a project is created without an explicit visibility value
- **WHEN** the backend stores the project
- **THEN** the project visibility is `private`

#### Scenario: Existing projects are backfilled as private

- **GIVEN** existing project rows predate the visibility column
- **WHEN** the visibility migration is applied
- **THEN** those project rows have `private` visibility

#### Scenario: Project visibility is constrained

- **GIVEN** a project row is stored
- **WHEN** the backend records project visibility
- **THEN** the value is either `public` or `private`

### Requirement: Project Source Is Derived From External References

The backend MUST derive public project source from provider reference records instead of storing provider identity on the project row.

#### Scenario: Project with GitHub reference has GitHub source

- **GIVEN** a project has a project external reference with provider `github`
- **WHEN** the backend derives the project source
- **THEN** the derived source is `github`

#### Scenario: Project without recognized provider references has manual source

- **GIVEN** a project has no recognized project external reference
- **WHEN** the backend derives the project source
- **THEN** the derived source is `manual`

### Requirement: Project Hour Totals Use Completed Time Entries

The backend MUST derive project response time totals from completed time entries linked through project tasks and expose those totals in seconds. Full-project responses SHALL aggregate all authorized project tasks as before. Own-time responses MUST include only the caller's completed entry durations. A running entry SHALL grant derived visibility but MUST NOT add duration before completion.

#### Scenario: Project total includes completed entries
- **GIVEN** the response uses full-project scope
- **AND** a project has tasks with completed time entries
- **WHEN** the backend derives the project total seconds
- **THEN** the total equals the sum of completed entry durations for those tasks expressed in seconds

#### Scenario: Project total excludes running entries
- **GIVEN** the response uses full-project scope
- **AND** a project has a running time entry without a duration
- **WHEN** the backend derives the project total seconds
- **THEN** that running entry does not increase the total

#### Scenario: Project with no completed entries has zero seconds
- **GIVEN** the response uses full-project scope
- **AND** a project has no completed time entries
- **WHEN** the backend derives the project total seconds
- **THEN** the total is zero

#### Scenario: Own-time totals exclude completed peer entries
- **GIVEN** a task has 600 completed seconds for the caller and 1200 for a colleague
- **AND** the caller has only own-time project access
- **WHEN** project total seconds are calculated
- **THEN** the returned total is 600 seconds

#### Scenario: First running entry grants visibility with zero completed total
- **GIVEN** the caller has only a running entry in the external project and no separate project grant
- **WHEN** they read the project
- **THEN** the project is visible with own-time scope and zero completed seconds

### Requirement: External Provider References Are Stored Separately

The backend data model MUST store provider-specific project and task identity in external reference records.

#### Scenario: Project external reference stores provider identity

- **GIVEN** a core project is linked to an external provider object
- **WHEN** the link is stored
- **THEN** the system stores provider, external type, external id when available, external key, URL, metadata, and sync timestamp outside the project row

#### Scenario: Task external reference stores provider identity

- **GIVEN** a core task is linked to an external provider work item
- **WHEN** the link is stored
- **THEN** the system stores provider, external type, external id when available, external key, URL, metadata, and sync timestamp outside the task row

#### Scenario: Provider lookup remains unique within workspace

- **GIVEN** two external reference records use the same workspace, provider, external type, and external key
- **WHEN** both records would point to different core records
- **THEN** the backend prevents duplicate provider mappings

### Requirement: Project Assignments Model User Visibility

The backend data model MUST model project assignments as workspace-user-to-project visibility records for private project access by `pm` and `member` users.

#### Scenario: Assigned user is linked to project

- **GIVEN** a workspace user with role `pm` or `member` is assigned to a project
- **WHEN** the assignment is stored
- **THEN** the assignment references the workspace, project, assigned user, acting assignor, and assignment time
- **AND** when the assignment is created by an admin, `assigned_by` is set to the admin's user ID
- **AND** when the assignment is created automatically because a PM created the project, `assigned_by` is set to the PM creator's own user ID

#### Scenario: Duplicate project assignment is prevented

- **GIVEN** a user is already assigned to a project
- **WHEN** the same user is assigned to the same project again
- **THEN** the backend prevents a duplicate assignment row

#### Scenario: Admin access does not require assignment

- **GIVEN** a user has workspace role `admin`
- **WHEN** the backend stores project visibility state
- **THEN** the admin does not require a project assignment row for project access

#### Scenario: Public access does not require assignment

- **GIVEN** a user has workspace role `pm` or `member`
- **AND** a project is public and active
- **WHEN** the backend stores project visibility state
- **THEN** the user does not require a project assignment row for project access

### Requirement: Seeded Project And Task Foundation

The backend seed MUST include deterministic project, assignment, and task data for local development and backend tests.

#### Scenario: Seed creates project foundation

- **GIVEN** seed data is applied
- **WHEN** the backend initializes local project/task fixtures
- **THEN** deterministic projects are created in the default workspace
- **AND** deterministic project assignments exist for seeded non-admin users
- **AND** deterministic tasks exist under seeded projects

### Requirement: Invoice Snapshot Totals

Invoices MUST keep snapshot totals that are not automatically recalculated by later time-entry edits.

#### Scenario: Invoice preserves historical totals

- GIVEN an invoice has been created from a set of time entries
- WHEN one of those time entries changes later
- THEN the existing invoice totals remain as originally captured
- AND linked time entries stay associated with the invoice unless explicitly changed

### Requirement: Single Workspace Membership Per Application User

The system MUST model workspace membership separately from user identity so that API access resolves through a membership record for the active workspace context.

#### Scenario: Application user has workspace membership

- **GIVEN** a user has been onboarded into a workspace
- **WHEN** the backend resolves application access for that user
- **THEN** it uses a workspace membership record associated with that user and workspace

#### Scenario: Application user can hold memberships for different workspaces

- **GIVEN** a user has been onboarded into more than one workspace over time
- **WHEN** the backend stores workspace access state
- **THEN** each workspace access relationship is represented by its own membership record

### Requirement: Refresh Token Session Workspace Binding Is Persisted

The backend data model MUST persist a required workspace binding for each refresh-token session so refresh and switch-session rotation preserve the selected workspace context.

#### Scenario: Refresh-token session stores selected workspace context

- **GIVEN** a refresh-token session row is stored
- **WHEN** the row is represented in the backend data model
- **THEN** the row includes a non-null `workspace_id`
- **AND** `workspace_id` references an existing workspace
- **AND** the backend can index refresh-token sessions by `workspace_id`

#### Scenario: Existing refresh-token sessions are backfilled deterministically

- **GIVEN** existing refresh-token rows predate the `workspace_id` column
- **WHEN** the migration is applied
- **THEN** rows for users with a resolvable active membership are backfilled to that user's deterministic default workspace membership
- **AND** deterministic default membership is chosen by ascending `joined_at`, then ascending `workspace_id`

#### Scenario: Unresolvable legacy refresh-token sessions are removed before binding becomes required

- **GIVEN** an existing refresh-token row cannot be resolved to any active workspace membership
- **WHEN** the migration is applied
- **THEN** that refresh-token row is deleted before `workspace_id` becomes required

### Requirement: Invite-Backed Membership Creation

The system SHALL create new membership for existing workspaces through the invite-acceptance flow after the initial owner membership exists.

#### Scenario: Invited user joins workspace

- **GIVEN** a valid pending invite exists for a user email
- **WHEN** that invite is accepted by the matching Firebase identity
- **THEN** the backend creates the local user if needed
- **AND** creates the workspace membership with the invited role

### Requirement: Time Entry Records Are Stored
The backend data model MUST store task-linked time entries as workspace-owned records associated with the user who tracked the time.

#### Scenario: Completed time entry is stored
- **GIVEN** a completed time entry is created
- **WHEN** the backend stores the entry
- **THEN** the row references the workspace, task, and user
- **AND** stores start time, end time, duration seconds, description, billable state, source, and timestamps

#### Scenario: Running time entry is stored
- **GIVEN** a timer is started
- **WHEN** the backend stores the entry
- **THEN** the row references the workspace, task, and user
- **AND** stores the start time
- **AND** leaves end time and duration empty while the timer is running

#### Scenario: Time entry source is constrained
- **GIVEN** a time entry is stored
- **WHEN** the backend records the entry source
- **THEN** the source is one of `web`, `extension`, or `manual`

#### Scenario: Invoice linkage is optional and single
- **GIVEN** a time entry is stored
- **WHEN** the backend records the entry
- **THEN** the row carries an optional invoice link that is null until the entry is billed
- **AND** the link references at most one invoice

### Requirement: Time Entry Duration Invariants
The backend data model MUST keep completed and running time-entry duration state internally consistent.

#### Scenario: Running entry has no duration
- **GIVEN** a time entry is running
- **WHEN** the row is stored
- **THEN** `ended_at` is empty
- **AND** `duration_seconds` is empty

#### Scenario: Completed entry has positive duration
- **GIVEN** a time entry is completed
- **WHEN** the row is stored
- **THEN** `ended_at` is later than `started_at`
- **AND** `duration_seconds` is a positive integer

#### Scenario: Invalid duration state is rejected
- **GIVEN** a write would store inconsistent end time and duration state
- **WHEN** the backend attempts to persist the row
- **THEN** the database prevents the invalid time-entry state

### Requirement: GitHub Connection Persistence

The data model SHALL persist at most one active GitHub identity link per application user and at most one application user per immutable GitHub ID globally. Identity ownership SHALL be independent of credential availability. OAuth and personal App credentials SHALL be encrypted in distinct stores associated with the same link, with actual granted scopes and applicable lifetime metadata.

#### Scenario: Successful authorization persists a typed grant
- **GIVEN** a user proves ownership of an available GitHub ID
- **WHEN** the link and grant are committed
- **THEN** the identity SHALL reference exactly one user and store safe metadata
- **AND** credentials SHALL preserve provider type and applicable refresh/expiry metadata without overwriting the other type

#### Scenario: Global ownership survives workspace changes
- **GIVEN** a GitHub ID is linked in one workspace context
- **WHEN** another user attempts to link it from another workspace
- **THEN** the database SHALL prevent a second owner
- **AND** the existing link and credentials SHALL remain unchanged

#### Scenario: Concurrent identity claims
- **GIVEN** two users authorize the same unlinked GitHub ID concurrently
- **WHEN** both attempt to commit ownership
- **THEN** at most one link SHALL commit
- **AND** the other SHALL receive a safe conflict with no partial credential write

#### Scenario: Same user reconnects
- **GIVEN** a user has an active link
- **WHEN** the same GitHub ID is authorized again
- **THEN** the existing ownership SHALL be reused
- **AND** only the selected grant and safe metadata SHALL be updated

#### Scenario: Full disconnect releases ownership
- **GIVEN** a permitted full Disconnect is executed
- **WHEN** the unlink transaction commits
- **THEN** active ownership and both personal credential stores SHALL be removed
- **AND** retained audit metadata MUST NOT reserve the GitHub ID, retain credentials or support sign-in resolution

#### Scenario: Migration preserves unambiguous App grants
- **GIVEN** a legacy active App connection has unambiguous ownership
- **WHEN** the migration backfills identity links
- **THEN** the existing App credentials SHALL be preserved and associated with that identity
- **AND** no OAuth grant SHALL be fabricated

#### Scenario: Migration unlinks every duplicate legacy owner
- **GIVEN** multiple legacy active users claim one GitHub ID
- **WHEN** migration preflight runs
- **THEN** it SHALL report the duplicate GitHub ID and every affected application user without credentials
- **AND** the preflight SHALL treat the duplicate group as planned cleanup rather than select an owner or merge users
- **WHEN** the migration runs
- **THEN** it SHALL remove every matching legacy personal App connection row for that GitHub ID, including historical rows
- **AND** it SHALL invalidate affected pending legacy OAuth states and persist durable authorization generation/cutoff records for every affected user
- **AND** it MUST NOT fabricate an OAuth grant, revoke provider grants, merge users, choose a winner, or delete GiTiempo sessions, memberships, workspace records, projects, tasks or history
- **AND** each affected user SHALL explicitly relink GitHub and reauthorize personal App data after migration

#### Scenario: Duplicate cleanup is not reversible through rollback
- **GIVEN** migration removed duplicate legacy personal bindings
- **WHEN** the application is rolled back
- **THEN** rollback MUST NOT restore the removed credentials or bindings
- **AND** no restored row MAY reserve the GitHub ID or support sign-in resolution

#### Scenario: Disconnected history cannot grant login
- **GIVEN** a legacy row is disconnected
- **WHEN** identity migration runs
- **THEN** that historical row MUST NOT become an active identity or reserve a GitHub ID

### Requirement: GitHub OAuth State Persistence

The backend data model SHALL persist server-side GitHub OAuth state records for an unguessable opaque state id, PKCE validation, expiry, user/session binding, provider and purpose discrimination, authorization generation, and replay protection for authenticated linking and App authorization.

#### Scenario: OAuth state is created
- **GIVEN** an authenticated user starts GitHub OAuth
- **WHEN** the backend creates OAuth state
- **THEN** the state row SHALL reference the initiating user
- **AND** the state row SHALL store an unguessable opaque state identifier
- **AND** the state row SHALL store a PKCE verifier or equivalent server-side verifier material
- **AND** the state row SHALL store an expiry timestamp
- **AND** the state row SHALL be unconsumed
- **AND** it SHALL bind provider, operation purpose, initiating session and current authorization generation

#### Scenario: OAuth state is consumed atomically
- **GIVEN** a callback uses a valid unconsumed OAuth state
- **WHEN** the backend accepts that state
- **THEN** the state row SHALL be claimed and marked consumed in one atomic persistence operation
- **AND** the backend MUST prevent the same state from being consumed successfully again

#### Scenario: Concurrent state consumption is prevented
- **GIVEN** two callbacks attempt to consume the same valid OAuth state concurrently
- **WHEN** both callbacks reach persistence
- **THEN** at most one callback SHALL receive the consumed state row
- **AND** the other callback MUST treat the state as invalid

#### Scenario: OAuth state expires
- **GIVEN** an OAuth state is past its expiry timestamp
- **WHEN** the backend validates callback state
- **THEN** the state SHALL be treated as invalid
- **AND** the backend MUST NOT create or update a GitHub connection from that state

#### Scenario: Unlink invalidates pending operations
- **GIVEN** a callback, staged login or refresh retains a prior authorization generation
- **WHEN** Disconnect advances the user generation and removes the link
- **THEN** the prior operation MUST NOT commit credentials, identity or a GitHub sign-in session
- **AND** the generation SHALL survive deletion and recreation of the link

### Requirement: Project And Task Billable Defaults Are Stored
The backend data model MUST persist default billable values on project and task records so future child records can inherit billable state without relying on frontend-only defaults.

#### Scenario: Project stores default for new tasks
- **GIVEN** a project row is stored
- **WHEN** the row is represented in the core data model
- **THEN** the row includes a non-null boolean default billable value for new tasks

#### Scenario: Task stores default for new time entries
- **GIVEN** a task row is stored
- **WHEN** the row is represented in the core data model
- **THEN** the row includes a non-null boolean default billable value for new time entries

#### Scenario: Existing rows are backfilled with billable defaults
- **GIVEN** existing project and task rows predate the default billable columns
- **WHEN** the billable-default migration is applied
- **THEN** existing project rows receive a default billable value of `true` for new tasks
- **AND** existing task rows receive a default billable value of `true` for new time entries

#### Scenario: Time entries keep explicit billable state
- **GIVEN** a time entry row is stored
- **WHEN** project or task default billable values exist
- **THEN** the time entry row still stores its own non-null billable value
- **AND** the time entry row does not derive billable state dynamically from the current project or task default

### Requirement: Workspace GitHub Organization Policy Persistence
The backend data model SHALL persist allowed GitHub organization logins as workspace-owned records.

#### Scenario: Allowed organization row stores workspace policy data
- **GIVEN** a GitHub organization login is allowed for a workspace
- **WHEN** the policy record is stored
- **THEN** the row references the workspace
- **AND** the row stores the organization login, a normalized login for comparisons, the creating user, and timestamps

#### Scenario: Organization policy rows are workspace-scoped
- **GIVEN** two workspaces store the same GitHub organization login
- **WHEN** the rows are persisted
- **THEN** each workspace owns an independent policy record

#### Scenario: Duplicate organization policy row is prevented
- **GIVEN** a workspace already stores an allowed GitHub organization login
- **WHEN** the same login is stored again with different casing
- **THEN** the backend prevents a duplicate row for that workspace

### Requirement: Empty Workspace Organization Policy Is Representable
The backend data model MUST represent a workspace with no allowed GitHub organizations without requiring a placeholder row.

#### Scenario: New workspace has no organization policy rows
- **GIVEN** a workspace is created or seeded
- **WHEN** no GitHub organizations have been allowed for that workspace
- **THEN** the data model contains no placeholder organization policy row
- **AND** policy reads return an empty organization list for that workspace

### Requirement: Project Tracking Policy Is Persisted Independently
The system SHALL persist server-owned managed or external-reference tracking policy for each project. Existing projects MUST migrate to managed. New external-reference projects MUST remain private. Caller input, GitHub connection state, successful API verification, and later import MUST NOT implicitly change tracking policy.

#### Scenario: Existing projects retain policy
- **GIVEN** a workspace contains existing public, private, repository and board projects
- **WHEN** the feature migration runs
- **THEN** all existing projects retain their IDs, access, assignments and history under managed policy


#### Scenario: Reference materialization records policy
- **GIVEN** a reference start needs a new project
- **WHEN** it commits successfully
- **THEN** the project is private and explicitly external-reference without auto-assignment

### Requirement: Repository Reference Identity Is Case Insensitive Within Workspace
GitHub repository references MUST be unique by workspace, provider, repository type and case-insensitive owner/repository key. Issue references MUST retain equivalent workspace-wide issue-key uniqueness. Every writer including import and materialization SHALL observe the same constraint. Historical collisions MUST be reported before enforcing the migration rather than silently deleting or merging records.

#### Scenario: Case-only repository variants cannot duplicate
- **GIVEN** two writers use different casing for the same workspace repository
- **WHEN** they attempt to establish repository mappings
- **THEN** only one mapping wins and the other reuses the authoritative identity or receives a safe conflict


#### Scenario: Historical collision blocks destructive migration
- **GIVEN** preflight discovers multiple conflicting repository mappings
- **WHEN** the migration is prepared
- **THEN** it reports the conflicting records and requires explicit operational resolution without losing tasks or time history

### Requirement: Reference Provenance Is Distinct From Synchronization
Provider references SHALL distinguish user-supplied issue context from provider-verified metadata. A user-supplied reference MUST NOT receive a false synchronization timestamp or verified claim. Tracking MUST NOT persist a permanent participation or assignment record as a substitute for current own-time existence.

#### Scenario: Page context is stored as a reference
- **GIVEN** a first external start uses only browser context
- **WHEN** reference records are created
- **THEN** their provenance is user-supplied and synchronization time is not fabricated


#### Scenario: Last own entry removes derived visibility
- **GIVEN** the last own entry is removed under existing entry rules
- **WHEN** authorization is evaluated
- **THEN** no stale participation row preserves derived project/task access

### Requirement: Invoice Records Are Stored

The backend data model MUST persist workspace-owned invoice records with a title, status, billing date range, snapshot hourly rate, snapshot currency, optional discount, snapshot total hours, snapshot total amount, a non-null snapshot rounding step, optional notes, the creating user, and timestamps.

#### Scenario: Invoice row stores snapshot fields

- **GIVEN** an invoice is created from a set of time entries
- **WHEN** the backend persists the invoice row
- **THEN** the row stores `workspace_id`, optional `project_id`, `title`, `status`, `date_from`, `date_to`, `hourly_rate`, `currency`, `discount_percent`, `total_hours`, `total_amount`, `rounding_step_minutes`, `notes`, `created_by`, and timestamps
- **AND** `status` is one of `draft`, `sent`, or `paid`
- **AND** `rounding_step_minutes` is a non-null integer between 1 and 60 inclusive with a column default of 1

#### Scenario: Invoice status is constrained

- **GIVEN** an invoice row is stored
- **WHEN** the backend records the invoice status
- **THEN** the status is one of `draft`, `sent`, or `paid`

#### Scenario: Invoice is workspace-scoped

- **GIVEN** an invoice row is stored
- **WHEN** the backend records the invoice
- **THEN** the row references a non-null `workspace_id`
- **AND** the workspace owns the invoice

#### Scenario: Existing invoices are backfilled with 1

- **GIVEN** existing invoice rows predate the `rounding_step_minutes` column
- **WHEN** the rounding-step migration is applied
- **THEN** existing invoice rows receive `rounding_step_minutes: 1`

#### Scenario: Preserve the saved document

- **GIVEN** two invoices are created concurrently in one workspace
- **WHEN** they are persisted
- **THEN** each has a distinct stable reference and its own saved party, optional logo, services, payment and line-item data sufficient to reproduce its saved charges independently of workspace defaults.

#### Scenario: Migrate older invoices

- **GIVEN** existing invoices predate references and party details
- **WHEN** the migration runs
- **THEN** each receives a unique stable reference while existing status, links, scope, amounts and audit history survive; unknown historical billing details remain unset instead of being fabricated from current defaults.

### Requirement: Time Entry Invoice Linkage Is Single

The backend data model MUST link a time entry to an invoice through a nullable foreign key on the time entry row, and MUST ensure a completed time entry is linked to at most one invoice.

#### Scenario: Time entry carries an optional invoice link

- **GIVEN** a time entry is not yet billed
- **WHEN** the backend stores the entry
- **THEN** the row has a nullable invoice link that is initially null

#### Scenario: Linking an entry sets the foreign key

- **GIVEN** a time entry is selected for an invoice
- **WHEN** the backend associates the entry with the invoice
- **THEN** the row's invoice link references that invoice

#### Scenario: An entry cannot be linked to two invoices

- **GIVEN** a time entry is already linked to one invoice
- **WHEN** another invoice attempts to link the same entry
- **THEN** the data model prevents the second link so the entry is billed at most once

#### Scenario: Deleting an invoice clears the link

- **GIVEN** an invoice is linked to time entries
- **WHEN** the invoice is deleted
- **THEN** the linked time entries have their invoice link cleared (SET NULL) rather than being deleted
- **AND** those entries become eligible for a later invoice

### Requirement: Application Identity Creation Is Recoverable
The backend SHALL durably reserve a unique normalized email and explicit Firebase UID before creating a new GitHub, invitation, or manual-registration identity. It SHALL retain purpose, lifecycle state, and timestamps for reconciliation. A manual-registration reservation also retains its original validated non-secret foundation payload, never a password. A reservation grants neither application access nor email-ownership proof.

#### Scenario: Reservation precedes external creation
- **GIVEN** no safely reusable identity exists for an eligible creation
- **WHEN** the backend creates the Firebase identity
- **THEN** its reservation was committed first and Firebase uses that exact reserved UID
- **AND** no local user, workspace, membership, GitHub ownership, or session is granted by the reservation alone

#### Scenario: Manual registration reservation preserves its original foundation
- **GIVEN** a valid manual registration request with display name, workspace name, and owner acknowledgement
- **WHEN** the backend commits its registration reservation before Firebase creation
- **THEN** it stores the exact reserved UID and original validated non-secret foundation payload
- **AND** it does not store the password or infer email consent

#### Scenario: Reservation binds atomically with the local account
- **GIVEN** Firebase creation succeeded for a reserved UID
- **WHEN** local account provisioning commits
- **THEN** its reservation transitions to bound in the same SQL transaction as local user and identity binding
- **AND** a failed local transaction leaves the creation proof available for a later authorized retry

#### Scenario: Unknown external creation outcome is reconciled
- **GIVEN** Firebase creation timed out or the process crashed before confirming success
- **WHEN** a later authorized attempt resumes
- **THEN** it reconciles the exact reserved UID and matching normalized email without reassigning the UID
- **AND** manual-registration recovery requires authenticated control of that exact UID without treating an unverified email as proof for cross-account adoption
- **AND** it refuses an incompatible identity or existing binding

#### Scenario: Manual recovery requires the exact reserved subject
- **GIVEN** a registration reservation survived a timeout, lost response, or process restart
- **WHEN** a later backend-verified Firebase authentication proves control of its exact reserved UID
- **THEN** the backend revalidates UID, email, disabled state, ownership, and reservation state before atomically completing or reusing the compatible original foundation
- **AND** a different UID with the same email, an unauthenticated retry, or the reservation alone cannot adopt it, mutate credentials, or grant a session

#### Scenario: Temporarily absent reserved UID remains unknown
- **GIVEN** a registration reservation survived a timeout or lost Firebase response
- **WHEN** reconciliation temporarily cannot find its exact reserved UID
- **THEN** the backend retains its immutable UID and registration-intent provenance because late creation may still finish
- **AND** it does not expire, delete, recreate, or hand the attempt to an unauthenticated retry based only on that observation

#### Scenario: Legacy identity does not acquire invented provenance
- **GIVEN** an existing Firebase identity has no local binding or application creation reservation
- **WHEN** its email matches a pending invitation or verified GitHub email
- **THEN** neither match is recorded as proof that GiTiempo created that identity
- **AND** adoption requires verified control through the existing identity authentication path

### Requirement: Additional Firebase Subjects Preserve Account Ownership
The system SHALL persist additional Firebase subjects only after verified provider authentication and safe account resolution. A subject MUST have one owner across canonical and additional bindings. Canonical JWT identity SHALL remain stable. Alternative-login safety MUST inspect live provider availability for proven subjects rather than infer credential linking from email or historical sign-in.

#### Scenario: Subject is bound with successful authentication
- **GIVEN** an unbound verified Google subject safely matches one local account by verified email
- **WHEN** login commits
- **THEN** its durable subject binding and session commit together without replacing the canonical UID
- **AND** failed authentication cannot leave a binding to another account

#### Scenario: Subject profile changes email
- **GIVEN** an additional subject already belongs to a local account
- **WHEN** that provider's profile email changes
- **THEN** subject ownership remains with the same account
- **AND** a conflicting other email owner causes safe rejection without rebinding

#### Scenario: Disconnect checks the actual alternative credential
- **GIVEN** Google authenticated an account through an additional Firebase subject
- **WHEN** GitHub disconnect checks for a usable alternative login
- **THEN** it checks the canonical and proven additional subjects against live Firebase availability
- **AND** a disabled or deleted identity or historical sign-in alone cannot authorize disconnect

### Requirement: Workspace Time Rounding Step Is Stored

The backend data model MUST persist a non-null `time_rounding_step_minutes` column on workspace settings records that defines the workspace-wide per-entry rounding step for invoices. Rounding is always active, so the column MUST NOT be nullable and MUST default to 1.

#### Scenario: Workspace settings row stores the rounding step

- **GIVEN** a workspace settings row is stored
- **WHEN** the row is represented in the core data model
- **THEN** the row includes a non-null integer `time_rounding_step_minutes` column
- **AND** the column defaults to 1
- **AND** the value is constrained to integers between 1 and 60 inclusive

#### Scenario: Existing workspace settings rows are backfilled with 1

- **GIVEN** existing workspace settings rows predate the `time_rounding_step_minutes` column
- **WHEN** the rounding-step migration is applied
- **THEN** existing workspace settings rows receive `time_rounding_step_minutes: 1`

### Requirement: Project Time Rounding Step Is Stored

The backend data model MUST persist an optional `time_rounding_step_minutes` column on project records that overrides the workspace-wide per-entry rounding step for invoices scoped to that project. Null means the project inherits the workspace settings' `time_rounding_step_minutes`.

#### Scenario: Project row stores rounding step

- **GIVEN** a project row is stored
- **WHEN** the row is represented in the core data model
- **THEN** the row includes a nullable integer `time_rounding_step_minutes` column
- **AND** the column accepts integers from 1 to 60 inclusive or null

#### Scenario: Null project rounding step means inherit from workspace

- **GIVEN** a project row has `time_rounding_step_minutes` set to null
- **WHEN** the effective per-entry rounding step for that project is resolved
- **THEN** the workspace settings' `time_rounding_step_minutes` value is used

#### Scenario: New project defaults to null rounding step

- **GIVEN** a project is created without an explicit `timeRoundingStepMinutes`
- **WHEN** the backend stores the project row
- **THEN** `time_rounding_step_minutes` is null

#### Scenario: Existing projects are backfilled with null rounding step

- **GIVEN** existing project rows predate the `time_rounding_step_minutes` column
- **WHEN** the rounding-step migration is applied
- **THEN** existing project rows receive `time_rounding_step_minutes: null`

#### Scenario: Rounding step is constrained to valid range

- **GIVEN** a project row is stored
- **WHEN** the backend records the `time_rounding_step_minutes` value
- **THEN** the value is either null or an integer between 1 and 60 inclusive

### Requirement: Personal Invoice Organization Storage

The data model MUST persist flat groups per workspace and owner and at most one membership per workspace, owner and invoice. Membership MUST reference a group of that owner in that workspace.

#### Scenario: Delete a personal group

- **GIVEN** two users independently organize the same invoice
- **WHEN** one deletes their group
- **THEN** only its membership rows are removed, preserving the invoice, billed entries and the other user’s organization.

### Requirement: Workspace Invoice Billing Profile

The system MUST store the workspace invoice reference prefix, sender identity and contact details, optional legal and logo information, and default payment method, terms, beneficiary, provider, account details and instructions.

#### Scenario: Update workspace defaults

- **GIVEN** an invoice captured a billing profile
- **WHEN** an administrator changes its payment instructions or logo
- **THEN** the new workspace profile persists independently and the earlier invoice retains its saved values.

### Requirement: Invoice document dates

Invoices SHALL persist a date-only issue date and an optional date-only due date separately from creation audit timestamps and billing periods.

#### Scenario: Backfill existing invoices

- **WHEN** the migration runs on pre-existing invoices
- **THEN** the issue date is backfilled deterministically from the creation timestamp and workspace timezone
- **AND** Due date remains null and invoice IDs, status, financial totals and entry associations are preserved

### Requirement: Preserve the display mode and derive task rows from invoice snapshots

Each invoice document SHALL retain its own mode. Saved task rows SHALL group included entry snapshots by task ID, sum their rounded durations and follow the order of each task’s first included entry. The label SHALL use its first nonblank included snapshot name in saved order, falling back to **Unnamed task**.

#### Scenario: Same titles across tasks and people

- **GIVEN** two task IDs have the same saved title and two people logged entries against the first task
- **WHEN** the saved invoice is displayed by task
- **THEN** it contains two task rows in first-included-entry order, with both people's included time combined under the first ID

#### Scenario: Resolve missing or differing historical names

- **GIVEN** the included snapshots for a single task have names null, Original and Revised in that order
- **WHEN** the saved invoice details or PDF are generated after the live task is renamed or removed
- **THEN** the task row is labeled Original and retains its saved duration
- **AND** a different task whose snapshots lack a name appears independently as Unnamed task

#### Scenario: Older invoice in its original layout

- **WHEN** an invoice without a saved display mode is opened or exported
- **THEN** it resolves to `entries` without rewriting the invoice and retains its original entries, billing snapshot and totals

### Requirement: Aged Unbound Registration Reservations Are Observable
The system SHALL surface a deterministic signal for registration reservations that remain unbound past a configurable age threshold, so operators can detect stranded registrations. Observation MUST NOT grant application access, reveal the registration password, or alter the reservation lifecycle. A reservation whose Firebase outcome is uncertain SHALL remain retained and observable, never expired by the signal alone.

#### Scenario: Aged unbound registration reservation is surfaced
- **GIVEN** a registration reservation has stayed in the reserved state longer than the configured age threshold
- **WHEN** the observability signal is evaluated
- **THEN** the system reports that reservation as aged and unbound
- **AND** the report identifies the reserved normalized email and reserved Firebase UID without exposing the original password or session credentials

#### Scenario: Recently created or bound reservation is not flagged
- **GIVEN** a registration reservation is younger than the age threshold or has transitioned to bound
- **WHEN** the observability signal is evaluated
- **THEN** the system does not flag it as aged and unbound

#### Scenario: Observation does not grant access or mutate the reservation
- **GIVEN** an aged unbound registration reservation exists
- **WHEN** an operator inspects the observability signal
- **THEN** no local user, workspace, membership, or session is created
- **AND** the reservation state, UID, and original non-secret foundation payload remain unchanged

#### Scenario: Uncertain Firebase outcome remains retained
- **GIVEN** an aged unbound reservation has an unknown Firebase creation outcome
- **WHEN** the observability signal is evaluated
- **THEN** the system retains the reservation because a late provider creation may still finish
- **AND** the signal does not expire, delete, recreate, or reassign the reserved UID

### Requirement: Operator Recovery Is Audited And Reuses Identity Locks
The system SHALL provide an operator-initiated recovery path for a registration reservation that is conclusively abandoned, reusing the same identity locks, reservation identity, and adoption checks as automated exact-UID recovery. The operator path MUST record an audit entry with the non-secret reservation provenance and the operator decision. It MUST NOT delete an identity that is bound, adopted, or whose provider existence is uncertain.

#### Scenario: Conclusively abandoned reservation can be resolved by an operator
- **GIVEN** an aged unbound registration reservation is proven conclusively abandoned: the reserved Firebase UID is confirmed absent by the provider and the identity is not bound or adopted by any committed local account
- **WHEN** an operator initiates recovery under the shared identity locks
- **THEN** the system resolves the reservation and records an audit entry with the reservation identity and operator decision
- **AND** the original non-secret registration intent is preserved in the audit record without the password

#### Scenario: Uncertain outcome is never resolved by operator action
- **GIVEN** an aged unbound reservation has an uncertain Firebase creation outcome, including a single temporary user-not-found observation
- **WHEN** an operator attempts recovery
- **THEN** the system refuses to resolve it and retains the reservation
- **AND** a late provider creation completing after the observation is never erased

#### Scenario: Generic errors and arbitrary deletion never authorize cleanup
- **GIVEN** a recovery assessment encounters a generic network error, an internal error, a single user-not-found lookup, or an arbitrary SQL deletion request
- **WHEN** the operator path evaluates authorization for provenance cleanup
- **THEN** the system does not authorize cleanup of the reservation or its provider identity
- **AND** provider creation that may have completed after a lost response is preserved

#### Scenario: Adopted or bound identity is never deleted
- **GIVEN** an aged reservation's Firebase UID has been bound or adopted by a committed local account
- **WHEN** an operator initiates recovery against that reservation
- **THEN** the system refuses to delete the identity or alter the bound reservation
- **AND** the committed local account, workspace, membership, and sessions are unaffected

#### Scenario: Operator recovery preserves exact-UID authenticated recovery
- **GIVEN** a registration reservation is retained for exact-UID authenticated recovery
- **WHEN** the operator recovery path is added alongside automated recovery
- **THEN** backend-verified authentication proving control of the exact reserved UID still completes or reuses the original foundation under the shared locks
- **AND** the operator path does not change the canonical UID, credentials, or two-sided verified-email proof rules
