# Spec Delta

## MODIFIED Requirements

### Requirement: Project Updates Follow Role And Visibility Policy

The system MUST restrict project updates to workspace admins: updating any project field — name, description, color, visibility, default billable value, rounding step, or active state — requires the workspace Admin role. Derived own-time visibility MUST NOT grant project update, assignment, billing, or PM management authority. External-reference projects SHALL stay private; mode conversion and changing external visibility to public are outside this release.

#### Scenario: Admin updates any project

- **GIVEN** the request is evaluated under the existing full-project access policy
- **AND** the requester is an admin member of the workspace
- **WHEN** the requester updates an active or inactive project in that workspace
- **THEN** the system applies the valid mutable project fields

#### Scenario: PM updates visible active project metadata

- **GIVEN** the request is evaluated under the existing full-project access policy
- **AND** the requester is a `pm` member of the workspace
- **AND** the requester can see an active project through public visibility or assignment
- **WHEN** the requester attempts to update any project field, including metadata
- **THEN** the system rejects the update with 403 Forbidden instead of applying it

#### Scenario: PM cannot change project active state

- **GIVEN** the request is evaluated under the existing full-project access policy
- **AND** the requester is a `pm` member of the workspace
- **AND** the requester can see an active project through public visibility or assignment
- **WHEN** the requester attempts to change the project's active state
- **THEN** the system responds with 403 Forbidden

#### Scenario: PM cannot update unassigned private project

- **GIVEN** the request is evaluated under the existing full-project access policy
- **AND** the requester is a `pm` member of the workspace
- **AND** the requester is not assigned to a private project
- **WHEN** the requester attempts to update that project
- **THEN** the system responds with 404 Not Found

#### Scenario: PM cannot update inactive project

- **GIVEN** the request is evaluated under the existing full-project access policy
- **AND** the requester is a `pm` member of the workspace
- **AND** the project is inactive
- **WHEN** the requester attempts to update that project
- **THEN** the system responds with 404 Not Found

#### Scenario: Member cannot update project

- **GIVEN** the request is evaluated under the existing full-project access policy
- **AND** the requester is a `member` with visibility to a project
- **WHEN** the requester attempts to update that project
- **THEN** the system responds with 403 Forbidden

#### Scenario: Own-time participation cannot change a shared project

- **GIVEN** a member has own time on an external task but no separate project authorization
- **WHEN** the member attempts to update the project name, visibility, billing default or active state
- **THEN** the server denies the mutation and leaves the project unchanged

### Requirement: Renaming A Project Cannot Collide With An Active Project

Renaming a project MUST refuse a name an active project in the same workspace already holds, compared without regard to letter case. A project MUST remain able to keep its own name. An update carrying the project's current name MUST be treated as unchanged and MUST skip the active-name check instead of failing it, including for archived projects whose unchanged name matches an active project's name. A restore request MUST NOT use this skip: reactivation always applies the restore name handling.

#### Scenario: Rename onto another active project's name is refused

- **GIVEN** two active projects in a workspace
- **WHEN** one is renamed to the other's name in any letter casing
- **THEN** the system responds with a conflict identifying the name
- **AND** neither project is changed

#### Scenario: Saving a project without changing its name succeeds

- **GIVEN** an active project
- **WHEN** it is updated with its own name unchanged
- **THEN** the update succeeds

#### Scenario: Changing only the casing of a project's own name succeeds

- **GIVEN** an active project
- **WHEN** it is renamed to the same name in different letter casing
- **THEN** the update succeeds
- **AND** the stored name uses the new casing

#### Scenario: Updating an archived project with its unchanged name succeeds

- **GIVEN** an archived project whose name matches an active project's name
- **WHEN** it is updated with its own name unchanged alongside other project changes that do not restore it
- **THEN** the update succeeds
- **AND** the active-name check is skipped for the unchanged name

### Requirement: Project Billable Default Backfill Updates Selected Existing Records

The system MUST provide an explicit project-level propagation operation that updates selected existing downstream records from the already-saved project default billable value. Backfill MUST require the same permission as updating the project, so only a workspace admin can run it.

#### Scenario: Project backfill updates existing task defaults

- **GIVEN** the requester has permission to update a project
- **AND** the project has existing tasks
- **AND** the project has a saved `defaultBillableForTasks` value
- **WHEN** the requester asks to update existing tasks for that project
- **THEN** the system sets each task's `defaultBillableForTimeEntries` to the project's saved default value
- **AND** the response reports the number of tasks updated

#### Scenario: Project backfill updates existing project time entries

- **GIVEN** the requester has permission to update a project
- **AND** the project has existing time entries
- **AND** the project has a saved `defaultBillableForTasks` value
- **WHEN** the requester asks to update existing time entries for that project
- **THEN** the system sets each linked time entry's `isBillable` value to the project's saved default value
- **AND** the response reports the number of time entries updated

#### Scenario: Project backfill can update tasks and time entries together

- **GIVEN** the requester has permission to update a project
- **AND** the project has existing tasks and time entries
- **WHEN** the requester asks to update both existing tasks and existing time entries
- **THEN** the system updates both selected downstream record types in one request
- **AND** the response reports task and time-entry update counts independently

#### Scenario: Project backfill requires update permission

- **GIVEN** the requester cannot update the project under existing project update policy
- **WHEN** the requester asks to backfill the project's billable default
- **THEN** the system rejects the request without changing tasks or time entries

#### Scenario: Project backfill requires the workspace Admin role

- **GIVEN** the requester is a workspace `pm` or `member`
- **WHEN** the requester asks to backfill the project's billable default
- **THEN** the system rejects the request without changing tasks or time entries

## ADDED Requirements

### Requirement: GitHub Project Names Are Read-Only

The system MUST refuse a name change for any project with a stored GitHub association and MUST respond with HTTP 422 and an explanatory error. The read-only name MUST be determined by the stored association alone, never by client input, applying to explicit imports and auto-created external-reference projects alike. Updates keeping the stored name MUST succeed so other settings stay editable, and the association and the remote GitHub project MUST remain unchanged.

#### Scenario: Renaming a GitHub-associated project is refused

- **GIVEN** a project with a stored GitHub association
- **WHEN** the project is updated with a name different from its stored name
- **THEN** the system responds with 422 and an explanatory error that a GitHub project's name cannot be changed
- **AND** the project keeps its stored name and no project fields are modified

#### Scenario: The read-only name follows the stored association, not client input

- **GIVEN** two projects in the same workspace with the same current name, one with a stored GitHub association and one without
- **WHEN** a requester attempts the same rename on each project
- **THEN** only the GitHub-associated project is refused
- **AND** the refusal does not depend on the requester's role or on any client-declared provider flag

#### Scenario: Saving other settings with the stored name succeeds

- **GIVEN** a project with a stored GitHub association
- **WHEN** the project is updated with settings such as description, color, visibility, or defaults while keeping the stored name
- **THEN** the update succeeds
- **AND** the stored GitHub association is unchanged and the remote GitHub project is never modified

### Requirement: Restoring A GitHub Project With A Conflicting Active Name Is Rejected

Restoring an archived project with a stored GitHub association whose name is held by an active project in the same workspace MUST fail with HTTP 409 Conflict and an actionable error asking to rename the conflicting active project first. The restore MUST NOT rename the restored project automatically and MUST NOT partially restore it. Non-GitHub restores keep the existing automatic rename behavior.

#### Scenario: Restoring a GitHub project onto a taken name is rejected

- **GIVEN** an archived project with a stored GitHub association whose stored name matches an active project's name
- **WHEN** the restore is requested, with or without the project's unchanged name included in the request
- **THEN** the system responds with 409 and an actionable error asking to rename the conflicting active project first
- **AND** no automatic rename is applied and no partial restoration occurs

#### Scenario: A rejected restore leaves both projects unchanged

- **GIVEN** the restore of a GitHub-associated project was rejected for a conflicting active name
- **WHEN** the failure settles
- **THEN** the archived project remains archived under its original name
- **AND** the conflicting active project is unchanged

#### Scenario: Restoration succeeds after the conflict is resolved

- **GIVEN** an archived GitHub-associated project whose restore was rejected for a conflicting active name
- **WHEN** the conflicting active project no longer holds the name
- **AND** the restore is requested again
- **THEN** the restore succeeds with the original name

#### Scenario: Non-GitHub restore keeps automatic rename

- **GIVEN** an archived project without a stored GitHub association whose name matches an active project's name
- **WHEN** the restore is requested
- **THEN** the system applies the existing automatic rename on restore behavior for that project
- **AND** the restore is not rejected for the conflicting name
