# Spec Delta

## MODIFIED Requirements

### Requirement: Admin Projects Page Renders Stats Header

The admin Projects page MUST display a stats row with three stat cards sourced from `GET /projects/management-summary`, rendered below the organization tag bar and above the projects table. Stats MUST reflect the selected organization scope: when an organization is selected, the summary covers that organization's projects; with the "Ungrouped" preset, projects without an organization association; when "All projects" is selected, all workspace projects.

#### Scenario: Stats cards reflect live summary data

- **WHEN** the admin opens the Projects page
- **THEN** the page fetches `GET /projects/management-summary`
- **AND** it renders Active Projects, Private, and Public counts from the response
- **AND** the counts reflect the selected organization scope, covering all workspace projects when "All projects" is selected

#### Scenario: Stats refresh after mutation

- **WHEN** the admin saves an edit, archives, or unarchives a project
- **THEN** the page re-fetches `GET /projects/management-summary` without a full page reload

#### Scenario: Stats refresh when the organization selection changes

- **WHEN** the admin selects a different organization or preset on the organization tag bar
- **THEN** the page re-fetches `GET /projects/management-summary` scoped to the new organization context without a full page reload

### Requirement: Admin Projects Page Renders Filterable Projects Table

The admin Projects page MUST use a single-column layout: a horizontal organization tag bar above the stats row lists workspace organizations with the "All projects" and "Ungrouped" presets, and the projects management table below shows the projects of the selected organization context. The table remains searchable and column-filterable with the existing filters within the selected organization context. On mobile, the page keeps the same horizontal organization tag bar.

#### Scenario: Table loads projects on mount

- **WHEN** the admin opens the Projects page
- **THEN** the page fetches `GET /projects` for the selected organization context, which defaults to "All projects" on mount
- **AND** it fetches `GET /workspace-members` for assigned-member filter options
- **AND** the table shows Project, Source, Assigned members, Hours, and Visibility columns without a separate row-actions column
- **AND** active projects appear before archived projects
- **AND** the table card header exposes a global search control with placeholder `Search projects`
- **AND** the table card header exposes a primary icon-only `New project` action next to the search control with explicit tooltip and accessible label copy `New project`.

#### Scenario: Switching organizations swaps the projects context

- **WHEN** the admin selects an organization on the organization tag bar
- **THEN** the page loads and shows that organization's projects in the projects table
- **AND** global search and row filters continue to apply to the loaded rows

#### Scenario: Projects member filters require loaded workspace member data

- **GIVEN** project data has loaded
- **AND** workspace member data is still loading
- **WHEN** the Projects page is still completing its initial load
- **THEN** the page keeps the initial loading surface instead of rendering the Projects table with empty assigned-member filter options
- **AND** if workspace member data fails during initial load, the page renders the retryable Projects request-error surface
- **AND** the table does not imply that no workspace members are available only because workspace member data is unavailable.

#### Scenario: Project discovery filters narrow visible rows

- **WHEN** the admin enters global search text or selects Project, Source, Assigned members, Hours, or Visibility filters
- **THEN** visible project rows and mobile cards are limited to loaded projects matching all active filters
- **AND** global search matches project name, source label, assigned member names or emails or count, formatted total time, visibility label, and archived row status when rendered
- **AND** assigned-member filter options come from `GET /workspace-members`
- **AND** assigned-member row matching uses loaded project member assignments
- **AND** hours filter options are `Any`, `Tracked`, `40h+`, and `No hours`
- **AND** `Tracked` matches loaded rows with `totalSeconds > 0`
- **AND** `40h+` matches loaded rows with `totalSeconds >= 144000`
- **AND** `No hours` matches loaded rows with `totalSeconds === 0`
- **AND** clearing active filters restores all loaded projects allowed by the page's role scope within the selected organization context
- **AND** filtering does not require a projects API request solely for table discovery.

#### Scenario: Projects filters follow approved table layout

- **WHEN** the Projects table renders on desktop
- **THEN** it shows a filter row directly below the column header with controls for Project, Source, Assigned members, Hours, and Visibility
- **AND** no row-actions column or row-action filter control is rendered
- **AND** the mobile card list exposes equivalent search and filter controls above the cards.

#### Scenario: Mobile organization selection keeps the organization tag bar

- **WHEN** the Projects page renders on mobile (< 640px)
- **THEN** the page keeps the same horizontal organization tag bar as desktop, horizontally scrollable
- **AND** selecting an entry on the bar switches the projects list to that organization context

### Requirement: Admin Projects Page Uses Component Composition

The admin Projects page MUST be implemented as named Vue components and standard PrimeVue controls. The organization tag bar MUST be a dedicated presentational `OrganizationTagBar` component that emits selection, create, and retry events; the view or its composable owns organization state and data fetching.

#### Scenario: Page view is composition-only

- **WHEN** `ProjectsView.vue` renders
- **THEN** it composes dedicated organization tag bar, stats row, stat card, projects table, and project edit form components
- **AND** non-trivial table or form markup does not live directly in the route view
- **AND** standard interactive controls use PrimeVue components

#### Scenario: Organization tag bar stays presentational

- **WHEN** the `OrganizationTagBar` component renders
- **THEN** it renders presets and organizations from props and emits selection, create, and retry events upward
- **AND** it does not fetch organization data or own which organization is selected

## ADDED Requirements

### Requirement: Admin Projects Page Shows Organization Tag Bar

The admin Projects page MUST list all workspace organizations in a horizontal organization tag bar above the stats row and the projects list: preset entries "All projects" (null selection) and "Ungrouped" (projects without an organization association) each with their project count, one pill per workspace organization showing its display name and project count, and an icon-only "New organization" create button. The tag bar MUST intentionally provide no search, sort, or filter controls.

#### Scenario: Tag bar lists presets and organizations without filter controls

- **GIVEN** the workspace has allowed, external, and manual organizations
- **WHEN** the admin opens the Projects page
- **THEN** the tag bar renders the "All projects" and "Ungrouped" preset pills first, followed by one pill per workspace organization showing its name and project count
- **AND** the tag bar provides no search, sort, or filter controls and always renders the full organization list

#### Scenario: Selected organization shows its classification badge in the projects context heading

- **GIVEN** the workspace has allowed, external, and manual organizations
- **WHEN** the admin selects an organization pill on the tag bar
- **THEN** the projects table context heading shows the selected organization's display name with its classification badge (Allowed, External, or Manual)
- **AND** organizations without a policy row show the External badge and organizations created manually show the Manual badge
- **AND** preset selections render the "All projects" / "Ungrouped" titles without a classification badge

#### Scenario: Selected pill uses the shared selection treatment

- **WHEN** the admin selects a preset or organization pill on the tag bar
- **THEN** the selected pill uses the shared accent-tint highlight
- **AND** pills expose `aria-pressed` button state reflecting the current selection

#### Scenario: Ungrouped shows projects without an organization

- **GIVEN** some workspace projects have no organization association
- **WHEN** the admin selects the "Ungrouped" preset
- **THEN** the projects table shows only projects without an organization association
- **AND** the "Ungrouped" pill shows the count of those projects

#### Scenario: All projects shows every workspace project

- **GIVEN** an organization or the "Ungrouped" preset is selected
- **WHEN** the admin selects the "All projects" preset
- **THEN** the projects table shows all workspace projects regardless of organization association
- **AND** the "All projects" pill shows the total workspace project count

#### Scenario: Tag bar exposes the New organization create trigger

- **WHEN** the admin opens the Projects page
- **THEN** the tag bar exposes an icon-only "New organization" create button with accessible label copy `New organization`
- **AND** activating it opens the organization create menu with the `Manual organization` and `GitHub organization` options

#### Scenario: Tag bar shows skeleton pills while organizations load

- **WHEN** the Projects page is loading and the organizations have not loaded yet
- **THEN** the tag bar shows skeleton pills with a screen-reader status announcing `Loading organizations…`
- **AND** the tag bar and the "New organization" create button remain visible while loading
- **AND** during a background refresh of an already-loaded list, the preset and organization pills remain visible without skeleton pills

#### Scenario: Failed organization load keeps the tag bar usable

- **WHEN** loading the organizations fails
- **THEN** the tag bar renders an inline error message with a `Try again` retry action inside the bar
- **AND** the "New organization" create button and any already-loaded preset pills remain visible alongside the error
- **AND** activating the retry action re-fetches the organizations
- **AND** an empty organization list is not a distinct empty state: the preset pills and the create button remain

#### Scenario: Archived organizations render dimmed with strikethrough names

- **GIVEN** the workspace has an archived organization
- **WHEN** the admin opens the Projects page
- **THEN** the archived organization's pill renders dimmed with a strikethrough name and keeps its project count
- **AND** the archived organization remains selectable like any other organization

### Requirement: Admin Projects Page Supports Organization Actions

The admin Projects page MUST let admins archive, delete, rename, and convert organizations through dialogs and confirmations. Cascade archive and cascade delete MUST open a confirmation dialog explaining the impact on dependent projects before the action executes. Organization actions are exposed only through the projects table context heading's icon-only Manage menu (ellipsis) for the selected organization, on desktop and mobile alike.

#### Scenario: Archiving an organization requires confirmation

- **GIVEN** an active organization with dependent projects
- **WHEN** the admin chooses to archive it
- **THEN** a confirmation dialog opens explaining the cascade impact on dependent projects
- **AND** confirming archives the organization and refreshes the organization list

#### Scenario: Deleting an archived organization requires confirmation

- **GIVEN** an archived organization
- **WHEN** the admin chooses to delete it
- **THEN** a confirmation dialog opens explaining the cascade impact before the action executes
- **AND** confirming deletes the organization and refreshes the organization list

#### Scenario: Rename organization via dialog

- **GIVEN** a renameable organization
- **WHEN** the admin chooses to rename it
- **THEN** a dialog opens for editing the organization name
- **AND** submitting a valid name renames the organization and refreshes the organization list

#### Scenario: Converting external to allowed triggers the installation flow

- **GIVEN** an external organization
- **WHEN** the admin chooses to convert it to allowed
- **THEN** the OAuth membership validation and installation flow for allowing an organization starts
- **AND** on success the organization is listed with the Allowed badge
