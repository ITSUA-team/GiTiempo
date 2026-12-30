# Spec Delta

## ADDED Requirements

### Requirement: Admins can confirm organization restoration from Projects

The Projects page SHALL offer Unarchive in the selected archived organization's Manage menu on desktop and mobile when the server provides restoration counts. Before submission the admin MUST see the organization name, the full impact and a choice to cancel.

#### Scenario: Show the action for archived organizations only

- **GIVEN** an admin selects an archived Manual, External or Allowed organization with restoration counts available
- **WHEN** the admin opens Manage on desktop or mobile
- **THEN** Unarchive is available in place of Archive and the remaining applicable actions are preserved
- **AND** active organizations, All projects and Ungrouped never offer organization unarchive

#### Scenario: An open client receives a legacy organization summary after rollback

- **GIVEN** the server returns a summary without an inactive task count
- **WHEN** the client loads organizations or processes a successful existing organization mutation
- **THEN** the client accepts the response and preserves the existing organization actions
- **AND** Unarchive is unavailable until a reliable count is supplied, while a known zero permits restoration

#### Scenario: Explain the cascade before confirmation

- **GIVEN** an archived organization with two inactive projects and three inactive tasks, some hidden by filters
- **WHEN** the admin selects Unarchive
- **THEN** the Unarchive organization dialog names the organization and shows two projects and three tasks
- **AND** it explains that all projects and tasks, including those archived separately, will be activated and stopped timers will stay stopped
- **AND** cancelling closes the dialog without a mutation or change in selection

#### Scenario: Submit once and refresh the selected organization

- **GIVEN** the confirmation is open
- **WHEN** the admin confirms
- **THEN** one restore request targets the confirmed organization and duplicate submission is prevented while pending
- **AND** on success the dialog closes and the page refreshes the organization tags, counts, project rows and statistics without a full reload
- **AND** the same organization and filters stay selected, archived styling clears and the active organization actions return
- **AND** routine success is quiet while any automatic project renames are explained with the resulting names and reason

#### Scenario: Retry after a failed mutation

- **GIVEN** the admin confirmed restoration
- **WHEN** the restore request fails and the target still supports restoration
- **THEN** the page keeps the archived state and presents an actionable error with a retryable confirmation
- **AND** retrying after the failure submits only one new request

#### Scenario: Refresh fails after a successful restore

- **GIVEN** the server has confirmed the organization is active
- **WHEN** refreshing the project list fails
- **THEN** the page offers a read retry without reporting that the restore failed or submitting it again

#### Scenario: Switch workspaces during restoration

- **GIVEN** an unarchive dialog or request belongs to workspace A
- **WHEN** the admin switches to workspace B
- **THEN** the previous confirmation is cleared and late results from A cannot update B's selection, data or feedback
- **AND** neither a late success nor a late failure can close a new dialog or change its error or busy state in B

#### Scenario: Return to the original workspace before a request settles

- **GIVEN** an admin confirms a restore in A, switches to B and returns to A with another dialog open
- **AND** the second visit has already loaded the archived state before the original request completes
- **WHEN** the original request succeeds or fails
- **THEN** the new dialog, selection, pending state and feedback belong only to the current visit
- **AND** on late success fresh reads for the current visit show the active organization, project rows, counts, statistics and available actions without manual reload
- **AND** a late rejection leaves the second visit's data unchanged

### Requirement: Restoration refreshes the affected admin views

Every successful restore SHALL invalidate cached Organizations, Projects, Dashboard and Reports data for the initiating workspace, user and role only. Unrelated data MUST remain unaffected.

#### Scenario: An older read finishes after restoration

- **GIVEN** a filtered report request starts before restoration and the admin leaves Reports for Projects
- **WHEN** a successful restore renames a project and the earlier report response arrives after invalidation
- **THEN** the earlier result cannot become fresh cached data or replace a newer result
- **AND** reopening the same report with unchanged filters and visibility shows the restored name after reloading

#### Scenario: Revisit Dashboard and Reports after a successful restore

- **GIVEN** the initiating admin has cached dashboard totals and a filtered report containing a project that will be renamed
- **WHEN** restoration succeeds and the admin revisits these views before the old data would expire
- **THEN** refreshed Dashboard totals include the restored projects and Reports shows their current names
- **AND** the organization's summary, project list and project statistics reflect restoration
- **AND** other workspace, user and role scopes and unrelated settings remain untouched

#### Scenario: A request completes after navigation

- **GIVEN** an admin opens confirmation in workspace A
- **WHEN** the admin submits and switches to B before success
- **THEN** only the original scope in A is invalidated and B receives no restore feedback

#### Scenario: Unsuccessful attempts leave caches intact

- **GIVEN** the admin opens the confirmation with cached project data
- **WHEN** the admin cancels before submitting or the server rejects the mutation
- **THEN** no restore invalidation occurs
