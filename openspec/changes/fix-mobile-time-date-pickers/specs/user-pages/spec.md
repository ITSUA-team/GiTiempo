# Spec Delta

## MODIFIED Requirements

### Requirement: Time Entries Page Record Management
The Time Entries page MUST allow authenticated users to review, filter, create, edit, and delete their own time entries while keeping manual completed-entry creation out of the global top-bar timer surface, including GitHub-issue selection for visible GitHub-backed projects. The date range filter SHALL use the shared date-range picker with quick-period presets and single-session custom range selection, and on mobile viewports it SHALL NOT raise the OS on-screen keyboard.

#### Scenario: Page renders approved record-management shell

- **WHEN** an authenticated user opens the Time Entries page
- **THEN** the page renders inside the authenticated shell
- **AND** the top-bar breadcrumb identifies the Time Entries page
- **AND** the page renders date-range, single-project, and task lookup filters above the grouped results region
- **AND** the page does not render a separate page-content text `+ New time entry` opener when the approved design relies on contextual group actions.

#### Scenario: User filters own entries

- **GIVEN** the user is viewing their own time entries
- **WHEN** the user applies date range, project, task search, selected task, or pagination controls
- **THEN** the page requests `GET /time-entries` with the matching shared list query fields
- **AND** task-title search filters the server-side paginated result set through `search`
- **AND** selecting a concrete task option may additionally filter by that task's `taskId`.

#### Scenario: Mobile date range filter opens without the OS keyboard

- **GIVEN** the user is on the Time Entries page at a mobile viewport
- **WHEN** the user taps the date range filter
- **THEN** the picker panel opens directly without the OS on-screen keyboard covering it
- **AND** the quick-period presets, calendar, and Confirm/Cancel actions stay reachable in that view while the filter is applied from the panel

#### Scenario: Entries render grouped by day

- **GIVEN** the own-entry list request succeeds with entries across multiple dates
- **WHEN** the page renders results
- **THEN** entries are grouped by their started-at day
- **AND** each day group shows a day heading, the total time tracked that day, and a primary icon-only `New time entry` action with explicit tooltip and accessible label copy `New time entry`
- **AND** each entry row shows task, project, time range, duration, edit, and delete affordances according to entry state.

#### Scenario: Day heading shows the tracked total for that day

- **GIVEN** a day group renders with one or more own time entries
- **WHEN** the page renders the day heading
- **THEN** the heading shows the sum of the durations of that group's entries beside the day label
- **AND** the total uses the same compact duration format as the entry rows
- **AND** each entry contributes its full duration, matching the duration its own row displays

#### Scenario: Day total advances while an entry in that day is running

- **GIVEN** a day group contains a running entry
- **WHEN** the running duration advances
- **THEN** that day's total advances with it without requiring a page reload

#### Scenario: Day total is presented as the approved chip

- **WHEN** the page renders a day heading total
- **THEN** it renders as a tinted chip carrying a clock glyph and the duration
- **AND** the heading does not place a separator character between the day label and the total

#### Scenario: Running entries stay visible but not editable

- **GIVEN** the own-entry list includes a running entry
- **WHEN** the Time Entries page renders that row
- **THEN** the row is visually highlighted as running
- **AND** the row displays running duration in `HH:MM:SS` format
- **AND** the page does not allow editing or deleting it as a completed manual interval before it is stopped
- **AND** timer stop remains owned by the global top-bar timer.

#### Scenario: Day create opens manual-entry dialog with day preset

- **WHEN** the user activates a day-level primary icon-only `New time entry` action
- **THEN** the page opens the same PrimeVue dialog in create mode
- **AND** the dialog pre-fills the selected day in the started-at and ended-at fields while allowing the user to adjust times
- **AND** the dialog submit action copy remains unchanged.

#### Scenario: Pagination reflects backend metadata

- **GIVEN** the own-entry list response includes pagination metadata
- **WHEN** the page renders pagination
- **THEN** it uses the backend total and current page metadata for the PrimeVue paginator
- **AND** changing page requests the corresponding server-side page without discarding active filters.

#### Scenario: Manual entry dialog appends unsynced GitHub issues

- **GIVEN** the user opens the manual time-entry create or edit dialog
- **AND** the user selects a visible active GitHub-backed project
- **WHEN** the project has open GitHub issues that are not yet represented by visible local tasks
- **THEN** the dialog keeps visible local tasks available first
- **AND** it appends unsynced GitHub issue options for that project

#### Scenario: Manual entry dialog materializes selected GitHub issue before save

- **GIVEN** the user opens the manual time-entry create or edit dialog
- **AND** the selected task option is an unsynced GitHub issue
- **WHEN** the user saves the dialog successfully
- **THEN** the app first requests local task materialization for that issue
- **AND** it creates or updates the time entry with the returned local task id

#### Scenario: Manual entry dialog keeps GitHub suggestion request failure distinct

- **GIVEN** the user opens the manual time-entry create or edit dialog for a visible active GitHub-backed project
- **WHEN** GitHub issue suggestion loading fails
- **THEN** the dialog keeps a request-failure state visible
- **AND** it does not replace that failure with empty-task messaging

### Requirement: Time Entries Editing Flow

The time entries page SHALL allow the user to review and edit their own completed entries through a shared dialog surface. The started-at and ended-at datetime pickers SHALL fit the viewport so their month header, calendar, time section and button bar stay reachable, and manual time adjustment SHALL use the pickers' tap controls on mobile and the existing keyboard spinbuttons on desktop.

#### Scenario: Dialog edit for a time entry

- **GIVEN** the user views their time entries list
- **WHEN** they choose to edit one completed entry
- **THEN** the edit interaction opens in a PrimeVue dialog
- **AND** the dialog pre-fills the selected entry's project, task, started-at, ended-at, description, and billable state
- **AND** saving valid changes updates the entry, closes or resets the dialog according to the page flow, refreshes or reconciles the list without a redundant success/info notification

#### Scenario: Edit dialog uses approved field order

- **WHEN** the create or edit time-entry dialog renders
- **THEN** it renders project, task, started-at, ended-at, description, and billable fields in the approved order
- **AND** project uses a PrimeVue Select, task uses a PrimeVue AutoComplete, dates use PrimeVue DatePicker with time, description uses PrimeVue Textarea, and billable uses a binary PrimeVue Checkbox

#### Scenario: Started and ended pickers always fit the viewport

- **GIVEN** the create or edit time-entry dialog is open at a mobile viewport or a short desktop window
- **WHEN** the user opens the started-at or ended-at datetime picker
- **THEN** the full panel, including the month header, calendar, time section, and button bar, stays visible within the viewport or scrolls inside the capped panel
- **AND** Confirm and Cancel remain reachable without hiding the time section

#### Scenario: Mobile manual time adjustment uses tap controls

- **GIVEN** the started-at or ended-at picker panel is open on a mobile viewport
- **WHEN** the user adjusts hour or minute values with the panel's native tap controls, including press-and-hold repeat
- **THEN** the values change without any OS on-screen keyboard appearing over the panel
- **WHEN** the same panel is used on desktop with a hardware keyboard
- **THEN** the existing keyboard spinbutton entry keeps working unchanged

#### Scenario: Completed entry can move to a different visible task

- **GIVEN** the user edits a completed own time entry
- **WHEN** the user selects a different visible active project and task and saves
- **THEN** the page submits the selected task identifier in the update request
- **AND** the refreshed row reflects the updated project and task display context

#### Scenario: Running entry is not editable before stop

- **GIVEN** the user views a running time entry in the Time Entries page
- **WHEN** edit controls are rendered for that entry
- **THEN** the page does not allow editing it as a completed manual interval
- **AND** the user can stop the running timer from the global top-bar timer instead

#### Scenario: Edit failures stay retryable

- **GIVEN** the user has changed values in the edit dialog
- **WHEN** the update request fails validation, authorization, visibility, or conflict checks
- **THEN** the dialog remains open with the user's pending values available for correction
- **AND** the page shows error toast feedback using the repository error-message order
