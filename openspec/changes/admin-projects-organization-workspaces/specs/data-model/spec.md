# Spec Delta

## MODIFIED Requirements

### Requirement: Workspace GitHub Organization Policy Persistence
The backend data model SHALL persist allowed GitHub organization logins as workspace-owned records. The organization entity SHALL additionally store a classification (allowed, external, or manual), an isArchived flag, an optional displayName override, and createdAt/updatedAt timestamps beyond the bare policy row. The policy table and the organization entity MAY be the same extended table or separate tables; the data model SHALL persist all of these fields.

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

#### Scenario: Organization entity stores classification and lifecycle fields
- **GIVEN** an organization is stored under any classification, external or manual included
- **WHEN** its record is read back
- **THEN** the row exposes classification, isArchived, an optional displayName override, and createdAt/updatedAt timestamps
- **AND** duplicate comparisons still use the normalized login

### Requirement: Project And Task Soft-Disable
Projects and tasks MUST remain representable after deactivation instead of being removed by hard delete. An organization archive MUST cascade inactive state to the organization's projects and their tasks within a single transaction and MUST stop running time entries on those archived tasks.

#### Scenario: Deactivated project remains referenceable
- **GIVEN** a project is no longer active
- **WHEN** the project is disabled
- **THEN** the project remains stored with inactive state
- **AND** related historical data can still reference it

#### Scenario: Deactivated task remains referenceable
- **GIVEN** a task is no longer active
- **WHEN** the task is disabled
- **THEN** the task remains stored with inactive state
- **AND** existing time entries continue to reference it

#### Scenario: Organization archive cascades states and stops running entries
- **GIVEN** an organization has active projects and tasks, including one task with a running time entry
- **WHEN** the organization is archived
- **THEN** its projects and tasks are marked inactive within a single transaction
- **AND** the running entry is stopped with endedAt set to the archive time and a positive duration

## ADDED Requirements

### Requirement: Project Organization Association Is Stored
Projects SHALL store an optional association to a workspace organization entity. For GitHub-sourced projects, the association SHALL be derived from the external reference owner and persisted for query efficiency. For manual projects, the association SHALL be set at creation. Projects without an association SHALL be listed under the Ungrouped group.

#### Scenario: GitHub-sourced project persists its owner association
- **GIVEN** an external reference start materializes a repository project
- **WHEN** the project and its external references are stored
- **THEN** the project stores an association to the organization entity matching the external reference owner

#### Scenario: Manual project records its organization at creation
- **GIVEN** an admin creates a manual project with a selected workspace organization
- **WHEN** the project row is stored
- **THEN** the organization association is persisted on the project at creation

#### Scenario: Ungrouped projects have no association
- **GIVEN** projects exist with a null organization association
- **WHEN** organization-grouped project listings are read
- **THEN** those projects are represented under the Ungrouped group
- **AND** no association is invented for them
