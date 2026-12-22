# user-projects-list-page Specification

## Purpose
TBD - created by archiving change implement-user-projects-list-page. Update Purpose after archive.
## Requirements
### Requirement: User Projects List Route
The user-web app MUST provide an authenticated Projects list page reached from the authenticated shell Projects navigation without requiring a placeholder project id.

#### Scenario: Projects navigation opens list page
- **GIVEN** an authenticated user is in the user-web shell
- **WHEN** the user activates the Projects navigation item
- **THEN** the app navigates to the Projects list page
- **AND** the Projects navigation item is marked active
- **AND** the route does not require a synthetic project id such as `workspace-alpha`

#### Scenario: Anonymous user is redirected from projects list
- **GIVEN** a user is not authenticated
- **WHEN** the user opens the Projects list route
- **THEN** the app redirects to the login route with the Projects list route preserved as the redirect target

### Requirement: User Projects List Layout
The Projects list page MUST match the approved user Projects list design and render visible projects grouped with their active tasks.

#### Scenario: Projects page renders approved breadcrumb and lightweight filters
- **WHEN** an authenticated user opens the Projects list page
- **THEN** the authenticated shell top-bar breadcrumb identifies the `Projects` page
- **AND** the filter row renders a combined PrimeVue AutoComplete search field with placeholder `Search projects or tasks`
- **AND** the filter row renders a `Status` PrimeVue Select with `All statuses`, `Open`, and `Closed` options
- **AND** the filter row renders an `Updated` PrimeVue Select with `Any time`, `Today`, `Last 7 days`, and `Older` options
- **AND** the page does not render a separate page-content text `+ New task` opener when task creation is provided through contextual project sections

#### Scenario: Visible projects render grouped task sections
- **GIVEN** visible projects and their active tasks load successfully
- **WHEN** the Projects list page renders the results
- **THEN** the content is grouped by visible project
- **AND** each project section header shows the project name and active task count
- **AND** each project section header renders a primary icon-only `Add task` action with tooltip and accessible label copy `Add task`
- **AND** each task row shows a clickable task title, status, and updated metadata without separate `Edit` or `Delete` row-action cells

#### Scenario: Inactive tasks are excluded from grouped list
- **GIVEN** a visible project has inactive tasks
- **WHEN** the Projects list page loads the project's default task list
- **THEN** inactive tasks are not shown in the grouped default list

#### Scenario: Inactive projects are excluded from the page
- **GIVEN** the visible projects response includes inactive projects
- **WHEN** the Projects list page prepares grouped project sections
- **THEN** inactive projects are excluded from the rendered grouped list
- **AND** the page does not request default task lists for those inactive projects

### Requirement: User Projects Combined Search
The Projects list page MUST filter already-loaded visible project and task data on the frontend using one combined projects/tasks search control plus lightweight `Status` and `Updated` controls. The `Updated` control MUST use the user's browser-local timezone for date buckets: `Today` is the current local calendar day, `Last 7 days` is the rolling seven-day local window including today, and `Older` is before that window.

#### Scenario: Project match keeps full project group visible
- **GIVEN** visible projects and tasks have loaded
- **AND** the `Status` filter is `All statuses`
- **AND** the `Updated` filter is `Any time`
- **WHEN** the user searches text that matches a project name
- **THEN** the matching project section remains visible
- **AND** all loaded active task rows for that matching project remain visible

#### Scenario: Task match narrows parent project rows
- **GIVEN** visible projects and tasks have loaded
- **AND** the `Status` filter is `All statuses`
- **AND** the `Updated` filter is `Any time`
- **WHEN** the user searches text that matches one or more task names
- **THEN** each parent project section for matching tasks remains visible
- **AND** each matching parent section shows only the matching task rows

#### Scenario: Status filter narrows task rows
- **GIVEN** visible projects and tasks have loaded with both open and closed tasks
- **WHEN** the user selects `Open` from the `Status` filter
- **THEN** only task rows with the user-facing status label `Open` remain visible
- **AND** project groups with no remaining matching task rows are removed
- **WHEN** the user selects `Closed` from the `Status` filter
- **THEN** only task rows with the user-facing status label `Closed` remain visible
- **AND** project groups with no remaining matching task rows are removed

#### Scenario: Updated filter narrows task rows
- **GIVEN** visible projects and tasks have loaded with tasks updated today, tasks updated within the last seven local days, and tasks updated before that seven-day window
- **WHEN** the user selects `Today` from the `Updated` filter
- **THEN** only task rows updated during the current browser-local calendar day remain visible
- **AND** project groups with no remaining matching task rows are removed
- **WHEN** the user selects `Last 7 days` from the `Updated` filter
- **THEN** only task rows updated within the rolling seven-day browser-local window remain visible
- **AND** project groups with no remaining matching task rows are removed
- **WHEN** the user selects `Older` from the `Updated` filter
- **THEN** only task rows updated before the rolling seven-day browser-local window remain visible
- **AND** project groups with no remaining matching task rows are removed

#### Scenario: Structured filters continue narrowing project-name matches
- **GIVEN** visible projects and tasks have loaded
- **AND** a project name matches the combined search text
- **AND** only some tasks in that project match the selected `Status` and `Updated` filters
- **WHEN** the Projects list page renders the filtered results
- **THEN** the matching project section remains visible
- **AND** that section shows only the task rows matching the selected `Status` and `Updated` filters
- **AND** the matching project section is removed if no task rows remain after those structured filters

#### Scenario: Filters stay frontend-only and user-scoped
- **GIVEN** visible projects and tasks have already loaded
- **WHEN** the user changes the combined search, `Status`, or `Updated` filters
- **THEN** the page filters the already loaded visible project/task data on the frontend
- **AND** the page does not add backend free-text search, backend status filters, backend updated filters, or new project/task list query parameters for these controls
- **AND** the page does not render admin-style filters such as source, members, visibility, or billable-default

#### Scenario: Clearing filters restores grouped list
- **GIVEN** the combined projects/tasks search or structured filters have filtered the page
- **WHEN** the user clears the search field and resets `Status` to `All statuses` and `Updated` to `Any time`
- **THEN** the full loaded grouped project list is restored

### Requirement: User Projects Task Dialogs
The Projects list page MUST use a true PrimeVue Dialog for task creation and update flows.

#### Scenario: Project-level add task opens preselected create dialog
- **GIVEN** a visible project section is rendered
- **WHEN** the user activates that section's primary icon-only `Add task` action
- **THEN** a task create dialog opens with that project selected
- **AND** submitting valid input creates the task in that project
- **AND** the dialog submit action copy remains unchanged.

#### Scenario: Task title opens update dialog
- **GIVEN** a task row is rendered
- **WHEN** the user activates the task title
- **THEN** a task update dialog opens
- **AND** the dialog pre-fills the task's project, title, and status
- **AND** the project field is display-only in update mode
- **AND** saving valid changes updates the task and refreshes the rendered row from the authoritative response.

#### Scenario: Task dialog validation and request failures are retryable
- **WHEN** task dialog validation fails or the create/update request fails
- **THEN** the dialog remains open
- **AND** the page surfaces the specific validation or request error
- **AND** the user can correct the input and retry without reopening the dialog.

### Requirement: User Projects Task Popup Footer

The user-web Projects list task create and update popups SHALL follow the shared non-destructive popup footer pattern while preserving task save behavior.

#### Scenario: Task create popup footer uses create action only

- **GIVEN** visible projects are available
- **WHEN** the task create dialog renders from the project-level `Add task` action
- **THEN** the dialog footer shows the primary `Create task` action
- **AND** the dialog footer does not show a `Cancel` dismissal button

#### Scenario: Task update popup footer uses save action only

- **GIVEN** a task row is rendered
- **WHEN** the task update dialog renders from the task-title edit entry point
- **THEN** the dialog footer shows the primary `Save changes` action
- **AND** the dialog footer does not show a `Cancel` dismissal button

#### Scenario: Task dialog dismissal uses popup close control

- **GIVEN** a task create or update dialog is open and not saving
- **WHEN** the user activates the built-in dialog close control or existing non-destructive mask dismissal
- **THEN** the dialog closes without creating or updating a task
- **AND** task validation and request-failure retry behavior remains unchanged when the user uses the primary action

### Requirement: User Projects Task Deletion
The Projects list page MUST use confirmation before deleting tasks and MUST treat backend delete responses as authoritative.

#### Scenario: Delete succeeds after confirmation
- **GIVEN** a task row is rendered
- **WHEN** the user confirms the row `Delete` action
- **AND** the backend returns `204 No Content`
- **THEN** the task is removed from the grouped list
- **AND** the removed row communicates success without a redundant success/info notification

#### Scenario: Delete conflict keeps task visible
- **GIVEN** a task has related time entries
- **WHEN** the user confirms deletion for that task
- **AND** the backend returns `409 Conflict` with an explanatory message
- **THEN** the task remains visible in the grouped list
- **AND** the page surfaces the backend message to the user

#### Scenario: Delete availability is not inferred from response metadata
- **WHEN** the Projects list page renders task rows
- **THEN** the page does not require `canDelete`, `hasTimeEntries`, or other delete-eligibility metadata on task responses
- **AND** delete failures are handled after the backend responds

### Requirement: User Projects Direct Task Timer Actions

The Projects list page SHALL provide a task-specific direct timer action beside each visible task name on desktop rows and mobile cards while preserving the global top-bar timer as the authoritative task-picker and cross-workspace recovery surface.

#### Scenario: Idle task row starts a fresh timer

- **GIVEN** the authenticated member has no running timer
- **AND** a visible active task is rendered on the Projects page
- **WHEN** the member activates that task's direct timer action
- **THEN** the app starts a fresh timer for that task without opening the task-picker dialog
- **AND** the action uses task-specific tooltip and accessible label copy `Start timer for <task title>`
- **AND** the app refreshes the shared authoritative timer state without a redundant success/info notification

#### Scenario: Matching running task row stops the timer

- **GIVEN** the authenticated member's authoritative running timer belongs to a task rendered on the Projects page
- **WHEN** the Projects task section renders
- **THEN** that task's direct action is `Stop timer`
- **AND** the action uses task-specific tooltip and accessible label copy `Stop timer for <task title>`
- **WHEN** the member activates the action
- **THEN** the app verifies that the authoritative timer still belongs to that task
- **AND** conditionally stops that exact authoritative timer without opening the task-picker dialog
- **AND** refreshes the shared authoritative timer state without a redundant success/info notification

#### Scenario: Another task already owns the running timer

- **GIVEN** the authenticated member has a running timer for a different task
- **WHEN** the Projects page renders another task's direct start action
- **THEN** that start action is presented as blocked
- **AND** activating it does not send a start request
- **AND** opens the existing top-bar task-and-timer guidance so the member can stop the current timer first

#### Scenario: Another workspace owns the running timer

- **GIVEN** the authenticated member has a running timer in another workspace
- **WHEN** the member activates a Projects task's blocked direct start action in the active workspace
- **THEN** the app does not send a start request for the Projects task
- **AND** opens the existing cross-workspace stop-first guidance in the top-bar task-and-timer surface
- **AND** preserves the Projects filters and task list state

#### Scenario: Stale start conflict reconciles authoritative state

- **GIVEN** the Projects page believes no timer is running
- **AND** another timer becomes authoritative before a direct start request completes
- **WHEN** the backend rejects the direct start with `409 Conflict`
- **THEN** the app shows the backend failure message
- **AND** refreshes the authoritative current-timer state
- **AND** opens the existing stop-first guidance
- **AND** does not clear Projects filters or task state as if the start had succeeded

#### Scenario: Stale stop action does not stop a changed timer

- **GIVEN** a Projects task is rendered with a `Stop timer` action
- **AND** the authoritative running timer changes before the member activates that action
- **WHEN** the member activates the stale stop action
- **THEN** the app refreshes authoritative timer state
- **AND** does not stop a timer that no longer belongs to the selected task
- **AND** provides retryable feedback that the timer changed

#### Scenario: Closed tasks are not offered a direct timer action

- **GIVEN** a visible Projects task has status `closed`
- **WHEN** the Projects page renders the task row or card
- **THEN** it does not render a direct start or stop timer action

#### Scenario: Direct timer request failure remains retryable

- **WHEN** a Projects direct start or stop request fails
- **THEN** the app shows task-scoped loading only while the request is pending
- **AND** surfaces repository-standard toast feedback for the failure
- **AND** refreshes authoritative timer state
- **AND** leaves the Projects page, filters, and task rows available for retry

#### Scenario: Timer mutation locks all direct actions

- **WHEN** a Projects direct start or stop request, or authoritative timer reconciliation, is pending
- **THEN** every Projects direct timer action is native-disabled
- **AND** only the task that initiated the request displays its loading state

#### Scenario: Desktop task rows render the timer action beside the task name

- **GIVEN** the Projects page renders at or above the mobile breakpoint
- **WHEN** a project task row is visible
- **THEN** the row renders the direct timer action immediately before the task-title group in the task column
- **AND** preserves the task title, optional GitHub issue link, status, and updated metadata

#### Scenario: Mobile task cards preserve timer action parity

- **GIVEN** the Projects page renders below the mobile breakpoint
- **WHEN** a project task card is visible
- **THEN** the card renders the same direct start, stop, blocked, and pending states as the desktop row
- **AND** places the timer action beside the task-title block
- **AND** preserves the task title, optional GitHub issue link, status, and updated metadata

### Requirement: User Projects Page States
The Projects list page MUST render loading, empty, and request-error states distinctly.

#### Scenario: Projects page loading state
- **WHEN** visible projects or project tasks are loading
- **THEN** the page renders a loading state that is distinct from empty and failed states

#### Scenario: Projects page empty state
- **GIVEN** visible projects and tasks load successfully
- **AND** no visible project/task rows are available for the current view
- **WHEN** the Projects list page renders
- **THEN** the page renders an empty state
- **AND** the page does not render request-error copy

#### Scenario: Projects page request error state
- **WHEN** visible projects or project tasks fail to load
- **THEN** the page renders a request-error state
- **AND** the page does not collapse the failure into empty-data messaging
- **AND** the page provides retryable feedback for the failed load

### Requirement: User Projects Client Boundary Regression Safety
Extending the user-web time/task client for Projects page task update and delete operations MUST NOT force unrelated feature modules to depend on the full mutable task-management client surface; Dashboard overview MAY depend on the narrow own-entry read and timer lifecycle client surface required by Dashboard recent-entry controls.

#### Scenario: Dashboard overview keeps a narrow client dependency
- **GIVEN** the dashboard overview feature reads own time entries and owns direct Dashboard recent-entry timer actions
- **WHEN** the Projects page adds task update and delete methods to the existing time/task client
- **THEN** the dashboard overview composable depends on a narrow client boundary for own-entry listing, current-timer guard state, timer start, and timer stop operations
- **AND** dashboard overview specs do not need to mock unrelated task management methods such as `updateTask`, `deleteTask`, task creation, project member assignment, or project mutation methods

### Requirement: User Projects Task Sections Adapt To Mobile Cards

User-web Projects task sections SHALL preserve desktop table rendering on tablet and desktop viewports while rendering mobile-readable stacked task cards below the documented mobile breakpoint. Projects task rows and cards SHALL hide the column-heading strip, place the timer action before the task title on mobile, and highlight the active task on both desktop and mobile.

#### Scenario: Projects task sections render mobile cards

- **GIVEN** the Projects page has a visible project section with active tasks
- **WHEN** the project section renders below the mobile breakpoint
- **THEN** the section renders one stacked card per task instead of the fixed-width desktop task table
- **AND** each task card places the timer action before the task title, matching the unified record-list layout
- **AND** each task card shows a clickable task title, status, and updated metadata without separate `Edit` or `Delete` actions
- **AND** the task card representing the authoritative running timer is highlighted
- **AND** the project-level primary icon-only `Add task` action remains available in the section header with explicit tooltip and accessible label copy `Add task`.

#### Scenario: Projects task sections preserve desktop table

- **GIVEN** the Projects page has a visible project section with active tasks
- **WHEN** the project section renders at or above the mobile breakpoint
- **THEN** the section continues to render the existing desktop task table with task, status, and updated columns
- **AND** the table does not render a column-heading strip
- **AND** the task row representing the authoritative running timer is highlighted
- **AND** the project-level primary icon-only `Add task` action remains available in the section header with explicit tooltip and accessible label copy `Add task`.

### Requirement: User Projects Updated Metadata Uses Browser-Local Timezone

The user-web Projects list page SHALL format task updated metadata in the authenticated user's current browser-local timezone.

#### Scenario: Updated metadata uses local day-relative labels

- **GIVEN** the Projects list page renders task `updated` metadata from stored task timestamps
- **WHEN** a task timestamp falls on the user's current browser-local calendar day or previous browser-local calendar day
- **THEN** the rendered metadata uses browser-local `Today` or `Yesterday` labeling with browser-local time
- **AND** it does not derive those labels from UTC day boundaries

#### Scenario: Older updated metadata uses local weekday and time

- **GIVEN** the Projects list page renders task `updated` metadata for an older timestamp
- **WHEN** the timestamp is outside the user's current browser-local today/yesterday windows
- **THEN** the rendered metadata uses browser-local weekday and browser-local time formatting
- **AND** it does not render a raw ISO string or UTC-only formatted time label

### Requirement: External Items Reuse Existing Views
External-reference projects and tasks SHALL use the existing Projects sections, task rows/cards, dialogs and selectors. The UI SHALL add a compact `External` tag based on server-owned tracking policy without introducing external-only pages, routes, navigation sections, or parallel view components. Existing capability and data-scope restrictions SHALL still apply within those components.

#### Scenario: Managed and external projects share the Projects page
- **GIVEN** the server returns both managed and external-reference projects
- **WHEN** the member opens the existing Projects page
- **THEN** both use the existing project-section and task row/card structure
- **AND** only external-reference projects and tasks carry the `External` tag
- **AND** no separate external-project or external-task view is required.

#### Scenario: Own-time project explains its scope with contextual help
- **GIVEN** an external-reference project has `accessScope: "own-time"`
- **WHEN** its existing Projects card or section renders
- **THEN** a `?` help control explains `You can only see your own time and tasks with your time entries.`
- **AND** the explanation is available on hover, keyboard focus, and tap/click with an accessible control name
- **AND** Escape or outside interaction dismisses the explanation
- **AND** it does not require a dedicated page or permanent explanatory panel.

#### Scenario: Full project access does not show an own-time-only explanation
- **GIVEN** an external-reference project has `accessScope: "project"`
- **WHEN** an administrator or separately authorized member views it
- **THEN** its `External` tag remains visible
- **AND** the UI does not claim that only the viewer's own time is visible
- **AND** the existing view follows the server-provided scope and capabilities.

### Requirement: User Projects List Enforces Own-Time Scope
The user Projects page SHALL render the server-authorized project and task collection only. For an external-reference project returned with `accessScope: "own-time"`, it SHALL show only the member's project/tasks that have own time entries, including a running entry, and SHALL treat that scope as read-only for shared project data. The Projects page SHALL NOT display tracked-duration totals for projects or tasks; tracked time remains in the existing Time Entries view.

#### Scenario: External project stays absent before own time exists
- **GIVEN** another workspace member has recorded time in an external-reference project
- **AND** the current member has no own time entry in that project and no separately granted project access
- **WHEN** the Projects list loads
- **THEN** the page does not render that project or any of its tasks
- **AND** frontend search and task suggestions cannot reveal it.

#### Scenario: Start makes the returned own-time project visible
- **GIVEN** an extension reference start succeeds for the current member
- **WHEN** the Projects list refreshes or reconciles its data
- **THEN** it renders the returned external project and the task of the new running entry
- **AND** it does not render other tasks in that project unless each is separately returned by the server.

#### Scenario: Own-time scope removes shared controls
- **GIVEN** a project or task response has `accessScope: "own-time"` and `canManageTasks: false`
- **WHEN** the Projects page renders that project section
- **THEN** it does not render Add task, task create, task edit, task delete, project member, or shared configuration controls
- **AND** it does not infer management authority from the task's presence in the list.

#### Scenario: Own-time task counts remain personal
- **GIVEN** a project response has `accessScope: "own-time"`
- **WHEN** the Projects page renders task count data
- **THEN** it uses only server-provided values scoped to the current member
- **AND** it does not render members, member count, assigned-member summary, colleague totals, or a placeholder implying those values are zero.

#### Scenario: Projects keeps durations in Time Entries
- **GIVEN** the server returns an authorized managed or external-reference project with tasks
- **WHEN** the Projects page renders its desktop table or mobile task cards
- **THEN** it shows task status and updated metadata without project or task tracked-duration totals
- **AND** time tracking actions and the existing Time Entries view remain available according to server capabilities.

#### Scenario: Losing final own-time visibility clears stale data
- **GIVEN** the current member's visible external project or task has only one own time entry
- **WHEN** that entry is deleted or moved to another task or project and the server response no longer authorizes the original item
- **THEN** the page removes the task from local list, search, and picker state
- **AND** it removes the project when it has no remaining authorized tasks
- **AND** it clears a selected hidden project/task and closes any dialog whose target is no longer authorized.

#### Scenario: Explicit project access remains distinct from own-time access
- **GIVEN** a response grants `accessScope: "project"`
- **WHEN** the Projects page renders the project
- **THEN** it follows the separately returned capabilities for management and summaries
- **AND** it does not downgrade or augment those capabilities based only on the member's own time entries.

### Requirement: User Projects Direct Actions Respect Server Capabilities
The Projects page SHALL render direct timer actions for returned visible tasks while gating task mutation controls on `canManageTasks` and clearing local data after an authorization change.

#### Scenario: Own-time task can repeat start
- **GIVEN** an own-time task is visible and the current timer guard permits a new timer
- **WHEN** the member activates its direct Start timer action
- **THEN** the app starts a fresh timer for that same returned task
- **AND** it does not require project assignment or expose other project tasks.

#### Scenario: Capability change reconciles stale rows
- **GIVEN** a project or task mutation, timer mutation, workspace switch, or refresh returns a different scope or removes an item
- **WHEN** the Projects page reconciles client state
- **THEN** it replaces capability data from the latest response
- **AND** it removes controls and cached rows that are no longer authorized before further user interaction.

### Requirement: User Projects Task Sections Hide Column Headings

Projects task sections SHALL hide the column-heading strip on all viewports through the existing page-level table option, while preserving project section headings and mobile task card content (task name, status, and updated time).

#### Scenario: Projects hides column headings on desktop

- **GIVEN** the Projects page renders a visible project section with active tasks at or above the mobile breakpoint
- **WHEN** the task table renders
- **THEN** the table does not render a column-heading strip
- **AND** the project section heading remains visible
- **AND** the task, status, and updated columns retain their content and layout

#### Scenario: Projects preserves mobile metadata content

- **GIVEN** the Projects page renders a visible project section with active tasks below the mobile breakpoint
- **WHEN** the task cards render
- **THEN** each task card shows the task name, status, and updated time as visible content
- **AND** the project section heading remains visible

### Requirement: User Projects Active Task Highlight

Projects SHALL highlight the task row or card that represents the authoritative running timer on both desktop and mobile, so users can identify the active task at a glance alongside the existing direct timer action.

#### Scenario: Active task row is highlighted on desktop

- **GIVEN** the authenticated member's authoritative running timer belongs to a task rendered on the Projects page
- **WHEN** the Projects page renders at or above the mobile breakpoint
- **THEN** the task row representing the running timer is visually highlighted
- **AND** the row renders the `Stop timer` direct action as specified by the existing direct timer controls requirement

#### Scenario: Active task card is highlighted on mobile

- **GIVEN** the authenticated member's authoritative running timer belongs to a task rendered on the Projects page
- **WHEN** the Projects page renders below the mobile breakpoint
- **THEN** the task card representing the running timer is visually highlighted
- **AND** the card renders the `Stop timer` direct action as specified by the existing direct timer controls requirement

### Requirement: User Projects Loading Skeletons Match Unified Layouts

Projects loading skeletons SHALL match the headerless task-section layouts and the final row dimensions after unification.

#### Scenario: Projects loading skeleton matches headerless layout

- **WHEN** the Projects page data request is pending
- **THEN** the skeleton does not reserve space for a column-heading strip
- **AND** the skeleton row or card dimensions match the final unified row or card dimensions
