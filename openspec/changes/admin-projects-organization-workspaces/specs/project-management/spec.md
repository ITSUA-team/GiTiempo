# Spec Delta

## MODIFIED Requirements

### Requirement: Project Visibility Is Role And Assignment Scoped
The system MUST enforce project visibility from workspace membership and separately evaluated project or own-time access. Every returned project MUST include isActive and accessScope. For external-reference projects, active members without separate project authority SHALL additionally receive own-time scope only while they have an own entry in the project. Running entries count. Only admin or explicit project grants authorize wider access. Full-project responses retain their assigned members list; own-time responses SHALL return members empty and omit peer identities. No scope SHALL include a memberCount scalar. Own-time empty members MUST NOT be presented as a zero team size. The admin projects list endpoint SHALL accept an optional organization filter query parameter; when it is provided, only projects associated with that organization are returned, and without it all workspace projects are returned as before.

#### Scenario: Admin lists all projects
- **GIVEN** the request is evaluated under the existing full-project access policy
- **AND** the requester is an admin member of the workspace
- **WHEN** the requester lists projects without an organization filter
- **THEN** the system returns active and inactive projects in that workspace
- **AND** the result includes both public and private projects
- **AND** each full-project response includes `members` from which the assigned-member count can be derived
- **AND** each project includes `isActive`
- **AND** the result covers every organization association in the workspace, including projects with none

#### Scenario: Admin filters the projects list by organization
- **GIVEN** the request is evaluated under the existing full-project access policy
- **AND** the requester is an admin member of the workspace
- **AND** workspace projects are associated with more than one organization and with no organization
- **WHEN** the requester lists projects with the organization filter set to one organization
- **THEN** the system returns only the projects associated with that organization
- **AND** projects associated with other organizations or with no organization are omitted

#### Scenario: Non-admin lists active public and assigned projects
- **GIVEN** the request is evaluated under the existing full-project access policy
- **AND** the requester is a `pm` or `member` in the workspace
- **WHEN** the requester lists projects
- **THEN** the system returns active public projects in that workspace
- **AND** the system returns active private projects assigned to that requester
- **AND** projects matching both public and assigned scope are returned once
- **AND** each full-project response includes `members` from which the assigned-member count can be derived

#### Scenario: Non-admin can read active public project
- **GIVEN** the request is evaluated under the existing full-project access policy
- **AND** the requester is a `pm` or `member` in the workspace
- **AND** the project is active and public
- **WHEN** the requester reads that project by id
- **THEN** the system returns the project
- **AND** the full-project response includes its assigned `members` list

#### Scenario: Non-admin can read assigned private project
- **GIVEN** the request is evaluated under the existing full-project access policy
- **AND** the requester is a `pm` or `member` in the workspace
- **AND** the requester is assigned to an active private project
- **WHEN** the requester reads that project by id
- **THEN** the system returns the project
- **AND** the full-project response includes its assigned `members` list

#### Scenario: Non-admin cannot read unassigned private project
- **GIVEN** the request is evaluated under the existing full-project access policy
- **AND** the requester is a `pm` or `member` in the workspace
- **AND** the requester is not assigned to a private project
- **WHEN** the requester reads that project by id
- **THEN** the system responds with 404 Not Found

#### Scenario: Non-admin cannot read inactive project
- **GIVEN** the request is evaluated under the existing full-project access policy
- **AND** the requester is a `pm` or `member` in the workspace
- **AND** the project is inactive
- **WHEN** the requester reads that project by id
- **THEN** the system responds with 404 Not Found

#### Scenario: Own-time project appears without assignment
- **GIVEN** a member has own time on an external task but no separate project authorization
- **WHEN** the member lists visible projects
- **THEN** the external project is returned with own-time scope while projects containing no own entries remain hidden

### Requirement: Admin And PM Can Create Projects

The system MUST allow admins and project managers to create provider-neutral projects. A project name already held by an active project in the same workspace MUST be refused as a conflict, compared without regard to letter case, and the refusal MUST name the collision rather than surfacing a storage error. Creation MAY specify an optional organization association: for a manual organization the created project is linked to the specified organization entity, and for a GitHub-sourced project the organization is resolved from the external ref owner.

#### Scenario: Admin creates project

- **GIVEN** the requester is an admin member of the workspace
- **WHEN** the requester creates a project with valid project fields
- **THEN** the system creates the project in the requester's workspace
- **AND** the admin does not require a project assignment row for access

#### Scenario: PM creates project and is assigned

- **GIVEN** the requester is a `pm` member of the workspace
- **WHEN** the requester creates a project with valid project fields
- **THEN** the system creates the project in the requester's workspace
- **AND** the system assigns the requester to the created project

#### Scenario: Member cannot create project

- **GIVEN** the requester is a `member` in the workspace
- **WHEN** the requester attempts to create a project
- **THEN** the system responds with 403 Forbidden

#### Scenario: A name an active project already holds is refused

- **GIVEN** an active project in the workspace
- **WHEN** an authorized requester creates a project whose name matches it in any letter casing
- **THEN** the system responds with a conflict identifying the name
- **AND** no project is created

#### Scenario: A name held only by a disabled project is accepted

- **GIVEN** the only project holding a name is disabled
- **WHEN** an authorized requester creates a project with that name
- **THEN** the project is created

#### Scenario: Project is created with an organization association

- **GIVEN** an authorized requester creates a project with valid project fields and an organization association
- **WHEN** the system creates the project
- **THEN** the project is linked to the specified organization entity
- **AND** the organization association is returned with the created project

#### Scenario: GitHub-sourced project resolves its organization from the external ref owner

- **GIVEN** a project creation records a GitHub external ref for the new project
- **WHEN** the system creates the project
- **THEN** the project's organization association is resolved from the external ref owner
- **AND** no separate organization input is required for the association

## ADDED Requirements

### Requirement: Project List Response Includes Organization Association

The project list response SHALL include an optional organization field with the organization id, displayName, and classification for each project, so the frontend can group and display projects by organization without a separate fetch.

#### Scenario: Associated project returns organization details

- **GIVEN** a listed project is associated with an organization
- **WHEN** the project list response is returned
- **THEN** that project entry includes the organization id, displayName, and classification
- **AND** the frontend groups and displays projects by organization without a separate fetch

#### Scenario: Unassociated project omits the organization field

- **GIVEN** a listed project has no organization association
- **WHEN** the project list response is returned
- **THEN** no organization field is present for that project entry
