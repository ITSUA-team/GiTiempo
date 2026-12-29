# Spec Delta

## MODIFIED Requirements

### Requirement: Organization Delete Cascades Permanently

Deleting a workspace organization SHALL permanently remove the organization, its projects, tasks and time entries. Workspace admins MUST be able to delete an active organization directly when it has zero associated projects. An active organization with any project, including an archived project, MUST first be archived. Deletion MUST be refused when a project or its time entries are linked to an invoice.

#### Scenario: An active empty organization can be deleted directly
- **GIVEN** an active organization in the admin's workspace has no projects
- **WHEN** the admin requests permanent deletion without first archiving it
- **THEN** the server removes the organization and returns HTTP 200 with zero deleted projects, tasks and time entries

#### Scenario: Active organization deletion is rejected when projects exist
- **GIVEN** an active organization has one or more projects at deletion time, even if all are archived or a project was added after the admin last viewed it
- **WHEN** an admin attempts to delete it
- **THEN** the server returns HTTP 409 with `message` equal to `The organization must be archived before it can be deleted`
- **AND** the organization and its dependent data remain intact

#### Scenario: Archived organization can be deleted with its data
- **GIVEN** an organization is archived and neither its projects nor their time entries link to invoices
- **WHEN** an admin deletes the organization
- **THEN** the organization, its projects, tasks and time entries are permanently removed

#### Scenario: Deletion is refused when invoices reference its projects
- **GIVEN** an archived organization has a project or time entry linked to an invoice
- **WHEN** an admin attempts to delete the organization
- **THEN** the server rejects the deletion
- **AND** the organization, dependent data, invoice and snapshot remain intact
