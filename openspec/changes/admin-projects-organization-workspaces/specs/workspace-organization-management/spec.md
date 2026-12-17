# Spec Delta

## Purpose

Define the admin-facing workspace organization lifecycle: listing organizations with allowed/external classification, search, sorting, and filtering, renaming with display name overrides, manual creation without GitHub linkage, archive and permanent delete cascades across projects, tasks, and time entries, and conversion between external and allowed classification for GitHub-connected and manual organizations.

## ADDED Requirements

### Requirement: Workspace Organizations Are Listed With Classification
The system SHALL provide an admin endpoint listing every workspace organization in one collection, including allowed organizations persisted by policy and external organizations derived from project external reference owners without a policy row plus persisted external organization entities. Each entry SHALL include id, canonicalLogin, displayName, classification (allowed, external, or manual), projectCount, isArchived, and avatarUrl when GitHub-linked.

#### Scenario: Admin sees allowed and external organizations together
- **GIVEN** a workspace has one allowed organization and one external organization whose owner is only known from external reference projects
- **WHEN** an admin requests the organization list
- **THEN** both organizations are returned in the same response with their classifications
- **AND** each entry carries id, canonicalLogin, displayName, projectCount, isArchived, and avatarUrl when GitHub-linked

#### Scenario: Non-admin is rejected
- **GIVEN** an authenticated user without an admin role in the workspace
- **WHEN** that user requests the organization list
- **THEN** the server responds with 403
- **AND** no organization data is returned or computed for that caller

#### Scenario: External organization appears after first extension tracking
- **GIVEN** a repository owner has no organization representation in the workspace
- **WHEN** a member's first external reference start materializes a project for that owner
- **THEN** the owner appears in the organization list classified as external without any admin setup
- **AND** its projectCount includes the newly linked project

### Requirement: Organization List Supports Search Sort And Filter
The organization list endpoint SHALL support case-insensitive search across organization names, sorting by name, projectCount, or createdAt, and filters by classification and by active or archived state.

#### Scenario: Search matches partial organization name
- **GIVEN** a workspace contains organizations including one named acme-corp
- **WHEN** an admin searches the list with the partial term acme
- **THEN** only matching organizations such as acme-corp are returned
- **AND** the search matches both the canonicalLogin and the displayName override

#### Scenario: Filter returns external organizations only
- **GIVEN** the workspace list contains allowed, external, and manual organizations
- **WHEN** an admin filters the list by external classification only
- **THEN** the response contains only organizations classified external
- **AND** allowed and manual organizations are withheld from that response

#### Scenario: Sort by project count
- **GIVEN** several organizations have differing projectCount values
- **WHEN** an admin requests the list sorted by projectCount
- **THEN** organizations are returned ordered by projectCount in the requested direction
- **AND** ties resolve deterministically

### Requirement: Organization Can Be Renamed
An admin SHALL be able to set a displayName override on any workspace organization. The GitHub login MUST remain the canonical identity used for matching, policy comparison, and uniqueness; the display name override SHALL affect presentation and search only.

#### Scenario: External organization can be renamed
- **GIVEN** an external organization derived from external reference owners
- **WHEN** an admin sets a new displayName override on it
- **THEN** subsequent list and detail reads present the override
- **AND** the canonical login remains unchanged for matching

#### Scenario: Allowed organization can be renamed
- **GIVEN** an allowed organization backed by a policy row
- **WHEN** an admin sets a new displayName override on it
- **THEN** the override is stored without altering the policy login
- **AND** duplicate prevention still compares canonical logins

#### Scenario: Non-admin rename is rejected
- **GIVEN** an authenticated non-admin submits an organization rename
- **WHEN** the rename request is processed
- **THEN** the server rejects it with 403
- **AND** no organization data changes

### Requirement: Organization Can Be Manually Created
An admin SHALL be able to create a workspace organization without a GitHub connection, OAuth grant, or App installation. A manually created organization SHALL be listed with classification manual and MAY later be linked to GitHub, at which point it is classified by that linkage.

#### Scenario: Manual organization is created without GitHub linkage
- **GIVEN** an admin provides a name for a new organization with no GitHub login
- **WHEN** the organization is created
- **THEN** it is stored and listed with classification manual
- **AND** no policy row, installation, or avatar is required

#### Scenario: Duplicate normalized name is rejected
- **GIVEN** a workspace organization exists whose normalized name matches the proposed name
- **WHEN** an admin creates another organization with casing that normalizes identically
- **THEN** the server rejects the creation as a duplicate
- **AND** no second organization row is stored

#### Scenario: Manual organization can hold projects
- **GIVEN** a manually created organization exists
- **WHEN** projects are created under that organization
- **THEN** the projects persist their organization association
- **AND** the organization's projectCount includes them

### Requirement: Organization Archive Cascades To Projects Tasks And Time Entries
Archiving a workspace organization SHALL set the organization inactive, archive all of its projects and their tasks, and stop any running time entries on those tasks by clamping endedAt to the archive time with a minimum one-second duration. The cascade SHALL apply within a single transaction.

#### Scenario: Archiving cascades and stops a running timer
- **GIVEN** an organization with active projects, at least one task in them, and a running time entry on that task
- **WHEN** an admin archives the organization
- **THEN** the organization, its projects, and those tasks all become inactive
- **AND** the running entry stops with endedAt clamped to the archive time and a duration of at least one second

#### Scenario: Archiving an already archived organization is safe
- **GIVEN** an organization already archived with cascaded inactive projects and tasks
- **WHEN** an admin archives it again
- **THEN** the request succeeds idempotently
- **AND** no state changes and no time entries are created

#### Scenario: Archiving an organization without projects
- **GIVEN** an organization has no projects
- **WHEN** an admin archives it
- **THEN** the organization becomes inactive
- **AND** no project, task, or time entry is affected

### Requirement: Organization Delete Cascades Permanently
Deleting a workspace organization SHALL permanently remove the organization, its projects, tasks, and time entries. Deletion MUST be refused while the organization is still active: it SHALL first be archived, and deletion MUST also be refused when a project under the organization is linked to an invoice.

#### Scenario: Archived organization can be deleted with its data
- **GIVEN** an organization is archived after cascading and none of its projects link to invoices
- **WHEN** an admin deletes the organization
- **THEN** the organization, its projects, tasks, and time entries are permanently removed

#### Scenario: Active organization deletion is rejected
- **GIVEN** an organization is still active and has not been archived
- **WHEN** an admin attempts to delete it
- **THEN** the server rejects the request
- **AND** the organization and its cascading data remain intact

#### Scenario: Deletion is refused when invoices reference its projects
- **GIVEN** an archived organization has a project linked to an invoice
- **WHEN** an admin attempts to delete the organization
- **THEN** the server rejects the deletion
- **AND** the invoice and its snapshot data remain intact

### Requirement: External Organization Can Be Promoted To Allowed
An admin SHALL be able to convert an external organization classification to allowed. Promotion SHALL trigger the existing OAuth membership validation and GitHub App installation setup flow and succeeds only when the organization is accessible to the promoting admin's GitHub account. Projects already tracked through external references SHALL keep their tracking mode.

#### Scenario: Valid GitHub membership promotes the organization
- **GIVEN** an external organization visible to the promoting admin's connected GitHub account
- **WHEN** the admin promotes it to allowed
- **THEN** OAuth membership validation and installation setup succeed and the organization is classified allowed
- **AND** existing external-reference projects keep their tracking mode

#### Scenario: Promotion is rejected when the organization is not visible to the admin's GitHub account
- **GIVEN** an external organization that the admin's GitHub account cannot access
- **WHEN** the admin attempts promotion
- **THEN** membership validation fails and the server rejects the promotion
- **AND** the organization remains external

#### Scenario: Promoting an already allowed organization is idempotent
- **GIVEN** an organization already classified allowed
- **WHEN** an admin performs the promote action again
- **THEN** the request succeeds without duplicating policy or installation records
- **AND** the classification remains allowed

### Requirement: Allowed Organization Can Be Demoted To External
An admin SHALL be able to unlink an allowed organization. Unlinking MUST remove the policy row and installation record while the organization stays visible as external only when its projects still hold external references. Managed projects SHALL keep their tracking mode.

#### Scenario: Unlinking demotes the organization to external
- **GIVEN** an allowed organization whose projects include external references
- **WHEN** an admin unlinks it
- **THEN** the policy row and installation record are removed
- **AND** the organization remains listed as external with managed projects keeping their tracking mode

#### Scenario: Unlinking without external references removes the organization from the list
- **GIVEN** an allowed organization whose projects hold no external references
- **WHEN** an admin unlinks it
- **THEN** no policy row remains and the organization disappears from the management list

#### Scenario: An unlinked organization can be linked again later
- **GIVEN** an organization previously unlinked and listed as external
- **WHEN** an admin later promotes it back to allowed
- **THEN** the promotion follows the normal OAuth membership validation and installation flow
- **AND** no historical project data was lost by the unlink
