# Spec Delta

## Purpose

Define how workspace admins manage organization lifecycle changes and restore access to archived projects and tasks.

## ADDED Requirements

### Requirement: Admins can unarchive a workspace organization atomically

Only admins of the current workspace SHALL be able to unarchive a Manual, External or Allowed organization. If the organization is archived at execution time, the operation MUST activate it, every associated project and every task in those projects together, regardless of archive date or reason. If it is already active the operation MUST succeed without modifying any records.

#### Scenario: Restore the complete hierarchy including older manual archives

- **GIVEN** an archived organization contains a previously archived project and a separately archived task in another project
- **WHEN** a workspace admin submits `POST /organizations/{id}/unarchive`
- **THEN** the response is 200 with the active organization and the numbers of projects and tasks actually reactivated
- **AND** all its projects and tasks are active, including both separately archived items
- **AND** the same outcome applies to organizations archived before this feature shipped
- **AND** other organizations, ungrouped projects and other workspaces are unchanged

#### Scenario: Restore an empty organization

- **GIVEN** an archived organization has no projects
- **WHEN** an admin unarchives it
- **THEN** the organization becomes active with zero affected projects and tasks

#### Scenario: Preserve historical and integration data

- **GIVEN** an Allowed or External organization with existing time entries and invoices whose archive stopped a running timer
- **WHEN** the organization is unarchived
- **THEN** no timer starts and no time entry, invoice or invoice snapshot changes
- **AND** classification, GitHub links, allow-list policy, installation state, tracking modes, visibility and assignments are preserved, including the absence of policy or installation records

#### Scenario: A restore fails partway through

- **GIVEN** an archived organization with multiple projects and tasks
- **WHEN** any part of restoration fails
- **THEN** the request reports failure and no organization, project or task changes persist

#### Scenario: Repeated requests leave active organizations untouched

- **GIVEN** the organization is already active and a project or task was archived independently
- **WHEN** an admin repeats the unarchive request
- **THEN** the response is 200 with zero affected projects and tasks and no renames
- **AND** the independently archived items remain inactive

#### Scenario: Reject unauthorized and out-of-scope requests

- **GIVEN** an organization in workspace A
- **WHEN** an authenticated non-admin in A requests its restoration
- **THEN** the response is 403 and no data changes
- **AND** an admin acting in workspace B receives the same 404 as for an unknown organization ID, without changes or disclosure of A's data

#### Scenario: A busy workspace prevents restoration

- **GIVEN** another operation holds the workspace project-name lock beyond the restore retry budget
- **WHEN** an admin requests restoration
- **THEN** a still-archived target returns a retryable 409 without partial changes
- **AND** an active target still returns 200 without changes and missing or foreign targets still return identical 404 errors

### Requirement: Restoration preserves unique active project names

The system MUST preserve active names and reserve available original names before assigning numbered suffixes in ascending project ID order. For duplicate originals the lowest project ID keeps an available name. Final names MUST be unique within the active workspace without regard to case and fit the 255-character limit. The response MUST identify only projects whose names changed.

#### Scenario: A name was reused or occurs twice in the archive

- **GIVEN** an active project named Atlas and two archived projects named Atlas and ATLAS in the target organization
- **WHEN** the admin restores the organization
- **THEN** the existing active project retains its name and both restored projects receive distinct available names, ignoring case
- **AND** the response identifies each renamed project and its original and resulting names
- **AND** available names remain unchanged

#### Scenario: A generated suffix would take an available original

- **GIVEN** active Atlas and archived Atlas and Atlas (2), with Atlas (3) available
- **WHEN** the organization is restored
- **THEN** archived Atlas (2) keeps its name regardless of processing order
- **AND** only archived Atlas is reported as renamed to Atlas (3)

#### Scenario: Two archived originals differ only in case

- **GIVEN** archived Atlas and ATLAS with no active owner of that name or its numbered variants
- **WHEN** the organization is restored
- **THEN** the lower project ID retains its exact spelling and the other receives its original spelling followed by ` (2)`
- **AND** the outcome is independent of input row order

#### Scenario: More than 200 projects share an original name

- **GIVEN** 201 archived projects named Atlas and no active owner of Atlas or its numbered variants
- **WHEN** the admin restores the organization
- **THEN** all 201 projects become active and the lowest ID keeps Atlas
- **AND** the response reports exactly 200 renames from Atlas (2) through Atlas (201)

#### Scenario: A shortened candidate is already active

- **GIVEN** an active name of 255 A characters and another active name of 251 A characters followed by ` (2)`
- **AND** an archived project has the first name and the corresponding ` (3)` variant is free
- **WHEN** the organization is restored
- **THEN** the project gets 251 A characters followed by ` (3)` and both active names stay unchanged
- **AND** the rename report contains the restored project's ID and exact old and new names

### Requirement: Organization summaries expose restoration counts

An archived organization's summary SHALL provide enough information to preview the numbers of inactive projects and inactive tasks across the complete organization.

#### Scenario: Preview includes tasks hidden by project filters

- **GIVEN** an archived organization contains two inactive projects with three inactive tasks in total and no active tasks
- **WHEN** the admin requests the organization list
- **THEN** its summary identifies two projects and three tasks to reactivate, independent of the visible project rows
