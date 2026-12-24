# Spec Delta

## Purpose

Define the dedicated admin page for editing a project's general information — name, description, color, visibility, default billable value for new tasks, and time rounding step — with admin-only access, shared field validation and inline name-conflict feedback, read-only names for GitHub-associated projects, and the billable-default backfill follow-up flow after save.

## ADDED Requirements

### Requirement: Admin Opens The Project Edit Page From The Projects Table

The admin experience MUST provide an Edit action for every loaded project, on both desktop table rows and mobile record cards, and the action MUST navigate to that project's dedicated edit page. Only workspace admins MUST be able to open the edit page; any non-admin MUST be denied.

#### Scenario: Edit action opens the project edit page

- **GIVEN** the Projects table has loaded project rows
- **WHEN** an admin invokes a project's Edit action on the desktop row or on the mobile record card
- **THEN** the app navigates to that project's edit page
- **AND** the page presents that project's general information

#### Scenario: Non-admins are denied the project edit page

- **GIVEN** an authenticated user whose workspace role is not admin
- **WHEN** the user attempts to open a project's edit page
- **THEN** the navigation is denied and the user is redirected to the standalone forbidden route
- **AND** the edit page does not render

### Requirement: Edit Page Exposes Project General Information

The project edit page MUST show and edit the project general information: name, description, color, visibility (Public/Private), the default billable value for new tasks, and the time rounding step. The rounding step control MUST offer an inherit-from-workspace option and display the workspace's effective rounding value for it. The page MUST provide Save and Cancel actions; Save persists the changed fields, and Cancel MUST leave the project unchanged.

#### Scenario: Edit page shows the project's current general information

- **GIVEN** an admin opens a project's edit page
- **WHEN** the project data has loaded
- **THEN** the page shows the project's name, description, color, visibility, default billable value for new tasks, and time rounding step initialized from the authoritative project state

#### Scenario: Saving applies general information changes

- **GIVEN** an admin changed one or more general information fields on the edit page
- **WHEN** the admin activates Save
- **THEN** the page sends the changed fields in the project update request
- **AND** the page treats the saved values as the authoritative project state

#### Scenario: Inherit option displays the workspace effective rounding value

- **GIVEN** the workspace time rounding step is 5 minutes
- **AND** the project's rounding step is null
- **WHEN** the admin opens the edit page
- **THEN** the rounding control shows the inherit-from-workspace option active with the workspace's effective value of 5

#### Scenario: Cancel leaves the project unchanged

- **GIVEN** the admin modified fields on the edit page
- **WHEN** the admin activates Cancel
- **THEN** no project update request is sent
- **AND** the project keeps its previously saved state

### Requirement: Edit Page Preserves Field Validation And Name Conflict Feedback

The edit page MUST apply the same field validation as project creation to every edited field, and a save whose name collides with a name an active project already holds MUST surface the conflict as an inline error on the name field, matching the feedback pattern used by project creation. Entered values MUST remain available for correction instead of the failure being reported as a generic error.

#### Scenario: Field validation applies before save

- **GIVEN** the admin opened the edit page
- **WHEN** the admin submits values that fail the existing field validation, for example an empty name or an out-of-range rounding step
- **THEN** the page reports the field-level error inline
- **AND** no project update request is sent

#### Scenario: Name conflict surfaces inline on the name field

- **GIVEN** another active project in the same workspace holds the submitted name
- **WHEN** the save fails with the name conflict
- **THEN** the page reports the conflict as an inline error on the name field
- **AND** the entered values remain available for correction

### Requirement: GitHub Project Names Are Read-Only On The Edit Page

For a project with a stored GitHub association — an explicitly imported repository or an auto-created external-reference project — the edit page MUST render the name field read-only with an explanation that a GitHub project's name cannot be changed in GiTiempo. All other editable fields MUST remain editable, and an external-reference project MUST keep its visibility locked to Private with the existing explanation.

#### Scenario: GitHub project name is read-only

- **GIVEN** a project with a stored GitHub association
- **WHEN** the admin opens its edit page
- **THEN** the name field is read-only
- **AND** the page explains that a GitHub project's name cannot be changed in GiTiempo

#### Scenario: Other fields stay editable for a GitHub project

- **GIVEN** a project with a stored GitHub association
- **WHEN** the admin edits description, color, visibility, billable default, or rounding step and saves
- **THEN** the save succeeds
- **AND** the read-only stored name is preserved

#### Scenario: External-reference project stays locked to private

- **GIVEN** an auto-created external-reference project
- **WHEN** the admin opens its edit page
- **THEN** visibility is locked to Private
- **AND** the page explains why the visibility cannot change

### Requirement: Edit Page Preserves The Billable Default Backfill Flow

After a save that changes the project's default billable value for new tasks, the edit page MUST prompt whether to apply the saved default to the project's existing tasks and existing time entries, and MUST report the outcome of that follow-up. The prompt MUST appear only when the saved default changed and the project has downstream records, and dismissing it MUST leave existing records unchanged.

#### Scenario: Backfill prompt follows a saved billable default change

- **GIVEN** the admin saved a changed default billable value on the edit page
- **AND** the project has existing tasks or existing time entries
- **WHEN** the save flow settles
- **THEN** the page asks whether to apply the saved default to existing tasks and time entries
- **AND** the prompt explains that the future default is already saved

#### Scenario: Confirming the prompt applies the selected backfills and reports the result

- **GIVEN** the backfill prompt is open on the edit page
- **WHEN** the admin selects the backfill targets and confirms
- **THEN** the page requests the selected backfills
- **AND** success feedback reports the returned update counts
- **AND** failure feedback keeps the saved future default visible and does not imply existing records were updated

#### Scenario: Dismissing the prompt leaves existing records unchanged

- **GIVEN** the backfill prompt is open after the future default was saved
- **WHEN** the admin dismisses it
- **THEN** no backfill request is sent
- **AND** existing tasks and time entries remain unchanged

#### Scenario: No prompt when nothing can be backfilled

- **GIVEN** the admin saved a changed default billable value
- **AND** the project has no existing tasks and no existing time entries
- **WHEN** the save flow settles
- **THEN** the edit page does not show the backfill prompt
