# Spec Delta

## ADDED Requirements

### Requirement: Projects allows confirmed deletion of empty active organizations

On desktop and mobile, the Projects Manage menu and confirmation dialog SHALL allow admins to delete an active organization only when its total project count is zero. Archived organizations MUST retain the existing confirmed deletion flow.

#### Scenario: Confirm direct deletion
- **GIVEN** an admin selects an active organization with zero projects
- **WHEN** the admin chooses the enabled **Delete permanently** action in Manage
- **THEN** the existing irreversible deletion warning appears with confirmation enabled and no archive prerequisite
- **AND** confirming sends one deletion request for that organization without archiving it
- **AND** on success the dialog closes, the organization disappears and the selection returns to **All projects**

#### Scenario: The list refresh fails after deletion
- **GIVEN** deletion succeeded for the selected active empty organization
- **WHEN** the following list request fails temporarily
- **THEN** the dialog stays closed, All projects stays selected and the organization cannot be selected again
- **AND** retrying refreshes only the list without repeating deletion

#### Scenario: A deletion result arrives after navigation
- **GIVEN** the admin started deletion and then changed workspace visits or opened a replacement dialog
- **WHEN** the previous request succeeds or fails
- **THEN** it cannot close the new dialog or change its error
- **AND** it cannot overwrite another visit's list, selection, counts or deletion eligibility, even after returning to the original workspace

#### Scenario: Cancel direct deletion
- **GIVEN** the deletion confirmation is open for an active empty organization
- **WHEN** the admin cancels
- **THEN** the organization stays active and selected without a deletion or archive request

#### Scenario: A filtered or inactive project still counts
- **GIVEN** an active organization has at least one project, even if every project is archived or hidden by filters
- **WHEN** the admin opens Manage
- **THEN** **Delete permanently** remains disabled with the archive-first explanation
- **AND** the confirmation dialog cannot submit deletion for that state

#### Scenario: The organization gains a project before confirmation
- **GIVEN** the dialog opened for an empty active organization
- **WHEN** the server rejects deletion because a project now belongs to it
- **THEN** the dialog shows the archive prerequisite, the organization stays selected and its project count refreshes
- **AND** confirmation and Manage deletion immediately become unavailable, including after closing the dialog, without another delete or archive request
- **AND** when the refreshed count is positive and the organization is active, both actions remain disabled
- **AND** if the organization is still selected, the project table or mobile cards and statistics refresh for it with the current filters preserved
- **AND** **All projects** refreshes from the entire workspace regardless of the selected organization or table filters

#### Scenario: Refresh fails after an archive prerequisite conflict
- **GIVEN** deletion was rejected because an active organization gained a project
- **WHEN** refreshing the organization list fails temporarily
- **THEN** deletion stays blocked for that organization in the dialog and Manage despite the old zero count
- **AND** the admin can close the dialog and retry the read without resubmitting deletion
- **AND** a successful retry restores the normal rule using the latest archive state and total project count
- **AND** the workspace total and the still-selected organization's projects and statistics refresh as on the initial read
