# Spec Delta

## ADDED Requirements

### Requirement: Projects Table Provides An Edit Action For Each Project

The projects table MUST provide an Edit action for each loaded project on both desktop rows and mobile record cards, and invoking it MUST navigate to that project's dedicated edit page. The project name MUST keep its existing role as the inline row-expansion toggle and MUST NOT navigate to the edit page.

#### Scenario: Edit action opens the project edit page

- **GIVEN** the projects table has loaded project rows
- **WHEN** the admin invokes the Edit action of a project on the desktop row or on the mobile record card
- **THEN** the page navigates to that project's edit page

#### Scenario: The project name keeps the expansion toggle role

- **GIVEN** the projects table has loaded project rows
- **WHEN** the admin selects the project name
- **THEN** the inline row expansion toggles for that project
- **AND** the name selection does not navigate to the edit page

#### Scenario: Edit action is available for archived projects

- **GIVEN** the projects table has loaded project rows including an archived project
- **WHEN** the admin invokes the Edit action of the archived project on the desktop row or the mobile record card
- **THEN** the page navigates to that archived project's edit page

### Requirement: Add Project Form Sets Initial Project Defaults

The Add Project form MUST let the creating admin set the project's initial default billable value for new tasks and the project's time rounding step, and MUST send both values with the project create request. Rounding inherits the workspace default when null, and no no-rounding option is offered because rounding is always active.

#### Scenario: Add Project form includes task billable default

- **WHEN** an admin opens the Add Project page
- **THEN** the form includes `Default billable for new tasks`
- **AND** submitting the form sends the selected project default billable value with the project create request

#### Scenario: Add Project form includes time rounding step

- **WHEN** an admin opens the Add Project page
- **THEN** the form includes a `Time rounding step (minutes)` Select control defaulting to `Inherit from workspace`
- **AND** submitting the form sends the selected `timeRoundingStepMinutes` (null when inheriting) with the project create request

## MODIFIED Requirements

### Requirement: Projects Table Is A Dumb Presentational Table

The Projects table rendering component MUST NOT own project filtering, filtered-row derivation, expansion state, or project settings form rendering.

#### Scenario: Projects page owns table view model

- **GIVEN** the Projects page has loaded projects and workspace member data
- **WHEN** the page renders the Projects table
- **THEN** the page or a focused page composable derives the visible project table rows, filter options, empty-state copy, and expanded rows
- **AND** the Projects table receives those values as props and emits updates or row intents without storing or deriving them internally

#### Scenario: Projects table forwards presentational intents

- **GIVEN** the Projects table renders prepared desktop rows or mobile cards
- **WHEN** the admin changes a search/filter control or invokes Edit
- **THEN** the table emits the corresponding filter update or row intent with the selected project
- **AND** the table itself does not filter projects, toggle expansion, collapse rows, render project settings forms, call APIs, show toasts, or open confirmations

#### Scenario: Projects table remains presentational after archive refactor

- **WHEN** the Projects table is mounted for isolated component testing
- **THEN** it can render supplied rows, filters, mobile cards, and row-expansion slots without providing admin API clients, auth stores, toast services, confirmation services, workspace member derivation, or project settings form components
- **AND** Archive and Unarchive action labels, tooltips, active/archived action visibility, and filter behavior remain unchanged from the user's perspective
- **AND** the Edit action becomes the dedicated edit-page entry point — the desktop trailing Edit action and the mobile Edit pencil navigate to the project's edit page instead of toggling expansion — while the project-name chevron keeps the existing row-expansion toggle behavior

### Requirement: Admin Can Inline-Edit Project Via Row Expansion

The admin Projects page MUST provide an inline editor for project settings covering only member assignments, Project manager selection, and the archive/unarchive actions, on both desktop rows and mobile cards. General information (name, description, color, visibility, billable default, rounding step) MUST be edited on the dedicated edit page instead and MUST NOT be edited in the expansion. The Select members dropdown MUST appear only when the project's saved visibility is Private.

#### Scenario: Open a public project with existing assignments

- **GIVEN** a public project already has assigned members
- **WHEN** the admin expands its settings
- **THEN** Select members is absent from both the visible form and keyboard navigation
- **AND** the admin can edit the project manager and archive actions, with no general information fields such as name or visibility
- **AND** saving unrelated settings preserves every existing assignment

#### Scenario: General information is not edited in the expansion

- **GIVEN** the admin opens the inline editor for a project
- **WHEN** the editor expands
- **THEN** the form exposes no name, description, color, visibility, billable default, or rounding step editing
- **AND** the row's Edit action navigates to the project's edit page for those fields

#### Scenario: Edit form saves project changes

- **GIVEN** the admin opens a private project's settings
- **WHEN** the editor expands
- **THEN** it preselects the assigned members
- **AND** saving member changes applies the additions and removals explicitly selected by the admin

#### Scenario: Switch from private to public in the editor

- **GIVEN** the admin has edited the selected members of a private project
- **WHEN** the admin looks in the editor for a visibility switch to Public
- **THEN** the editor provides no visibility control because visibility editing lives on the edit page
- **AND** saving the member changes carries no visibility change
- **AND** cancelling leaves persisted visibility and assignments intact

#### Scenario: Switch from public to private in the editor

- **GIVEN** the admin opens the editor for a public project
- **WHEN** the admin intends to switch the project to Private before assigning members
- **THEN** the editor offers no visibility control and Select members remains absent
- **AND** the admin changes the visibility on the project's edit page instead

#### Scenario: Projects expansion form emits save payload

- **GIVEN** the admin submits valid project settings
- **WHEN** the form emits the typed save intent
- **THEN** the page or its composable performs authorization checks and applies the requested member and Project manager changes, carrying no general information fields
- **AND** it refreshes rows and summary stats and collapses the editor on success, and shows actionable feedback on error
- **AND** the form delegates API calls, authentication, confirmations and notifications to the page

### Requirement: Admin Can Archive And Unarchive Projects

The admin Projects page MUST allow archiving active projects and unarchiving archived projects. Unarchiving a GitHub-associated project whose name is held by an active project MUST be rejected with an actionable error instead of being renamed automatically.

#### Scenario: Archive and unarchive update project activity

- **WHEN** the admin archives an active project
- **THEN** the page calls `PATCH /projects/:id` with `{ isActive: false }`
- **AND** the project is visually treated as archived with Unarchive as the status-specific action while the Edit action stays available on desktop and mobile
- **AND** unarchiving calls `PATCH /projects/:id` with `{ isActive: true }` and restores active project settings actions
- **AND** the page refreshes project rows and summary stats after either mutation

#### Scenario: Unarchiving a GitHub project with a conflicting active name is rejected

- **GIVEN** an archived GitHub-associated project whose stored name is held by an active project in the same workspace
- **WHEN** the admin unarchives it
- **THEN** the page handles the rejected restore with actionable feedback asking to rename the conflicting active project first
- **AND** no automatic rename occurs and the project remains archived with its original name

### Requirement: Project Settings Expansion Emits Archive Intents

The Projects page MUST keep project archive and unarchive API orchestration outside the Projects table and project settings rendering components while preserving the documented action placement: desktop table rows MUST NOT carry archive or unarchive controls, and the mobile record card keeps its existing archive and unarchive action buttons — including the existing disabled state when the project's organization is archived — which emit the same page-handled intents.

#### Scenario: Project settings archive action emits intent

- **GIVEN** the Projects page renders inline project settings for an active project
- **WHEN** the admin invokes the settings section's `Archive project` action
- **THEN** the page-owned settings content emits an `archive` intent with the selected project
- **AND** the Projects table does not expose row-level archive controls on desktop table rows, open the confirmation dialog, call the project-update API, refresh loaded projects or summary stats, or show toast feedback

#### Scenario: Projects page handles confirmed archive

- **GIVEN** the Projects page receives an `archive` intent from the page-owned inline settings content
- **WHEN** the page handles the intent
- **THEN** it opens the shared destructive confirmation dialog using the selected project's name
- **AND** confirming updates the project with `{ isActive: false }`, refreshes project rows and summary stats on success without a redundant success/info notification
- **AND** cancelling sends no project-update request
- **AND** archive API errors are surfaced through error toast feedback without removing or changing the row in loaded data

#### Scenario: Project settings unarchive action emits intent

- **GIVEN** the Projects page renders inline project settings for an archived project
- **WHEN** the admin invokes the settings section's `Unarchive project` action
- **THEN** the page-owned settings content emits an `unarchive` intent with the selected project
- **AND** the Projects table does not expose row-level unarchive controls on desktop table rows, call the project-update API, refresh loaded projects or summary stats, or show toast feedback

#### Scenario: Mobile record card keeps its archive actions

- **GIVEN** the projects page renders a project's mobile record card
- **WHEN** the admin invokes the card's archive or unarchive action button
- **THEN** the card emits the same `archive` or `unarchive` intent handled page-side with the page-owned confirmation and API orchestration
- **AND** the card's unarchive action keeps its existing disabled state when the project's organization is archived

#### Scenario: Projects page handles unarchive

- **GIVEN** the Projects page receives an `unarchive` intent from the page-owned inline settings content
- **WHEN** the page handles the intent
- **THEN** it updates the project with `{ isActive: true }`, refreshes project rows and summary stats on success without a redundant success/info notification
- **AND** unarchive API errors are surfaced through error toast feedback without changing the row in loaded data

#### Scenario: Unarchive explains an automatic rename

- **GIVEN** a non-GitHub archived project whose original name is held by another active project
- **WHEN** unarchive succeeds with a different authoritative name
- **THEN** the refreshed project displays its resulting name
- **AND** retained feedback explains the rename and its cause

#### Scenario: Unarchive rejection for a GitHub name conflict surfaces actionable feedback

- **GIVEN** an archived GitHub-associated project whose stored name is held by an active project
- **WHEN** the page handles the failed unarchive
- **THEN** error feedback asks to rename the conflicting active project first
- **AND** no automatic rename occurs and the row in loaded data remains unchanged

## REMOVED Requirements

### Requirement: Admin Projects Page Edits Project Billable Default

**Reason**: Project billable-default editing moves from the Projects page to the dedicated project edit page; the inline expansion keeps only member assignments, Project manager selection, and archive/unarchive actions.

**Migration**: Billable-default editing is covered by the `admin-project-edit-page` capability; the Add Project form's initial billable default is preserved by the "Add Project Form Sets Initial Project Defaults" requirement added in this delta.

### Requirement: Admin Projects Page Prompts For Project Existing-Record Backfill

**Reason**: The billable-default backfill follow-up flow moved together with billable-default editing to the dedicated project edit page.

**Migration**: The moved flow is covered by the "Edit Page Preserves The Billable Default Backfill Flow" requirement of the `admin-project-edit-page` capability.

### Requirement: Admin Projects Page Edits Project Time Rounding Step

**Reason**: Project rounding-step editing moves from the Projects page to the dedicated project edit page; the inline expansion keeps only member assignments, Project manager selection, and archive/unarchive actions.

**Migration**: Rounding-step editing is covered by the `admin-project-edit-page` capability; the Add Project form's rounding step is preserved by the "Add Project Form Sets Initial Project Defaults" requirement added in this delta.
