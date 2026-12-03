# Spec Delta

## MODIFIED Requirements

### Requirement: Admin Projects Page Renders Stats Header

The admin Projects page MUST display a stats header and three stat cards sourced from `GET /projects/management-summary`. The stats header renders within or above the right detail panel (the projects of the selected organization). Stats MUST reflect the selected organization scope: when an organization is selected, the summary covers that organization's projects; when "All projects" is selected, the summary covers all workspace projects.

#### Scenario: Stats cards reflect live summary data

- **WHEN** the admin opens the Projects page
- **THEN** the page fetches `GET /projects/management-summary`
- **AND** it renders Active Projects, Private, and Public counts from the response
- **AND** the counts reflect the selected organization scope, covering all workspace projects when "All projects" is selected

#### Scenario: Stats refresh after mutation

- **WHEN** the admin saves an edit, archives, or unarchives a project
- **THEN** the page re-fetches `GET /projects/management-summary` without a full page reload

#### Scenario: Stats refresh when the organization selection changes

- **WHEN** the admin selects a different organization or preset in the left panel
- **THEN** the page re-fetches `GET /projects/management-summary` scoped to the new organization context without a full page reload

### Requirement: Admin Projects Page Renders Filterable Projects Table

The admin Projects page MUST use a master-detail layout: the left card lists workspace organizations with the "All projects" and "Ungrouped" presets, and the right card shows the projects management table for the selected organization. The table remains searchable and column-filterable with the existing filters within the selected organization context. On mobile, a Select dropdown for organization selection replaces the left card.

#### Scenario: Table loads projects on mount

- **WHEN** the admin opens the Projects page
- **THEN** the page fetches `GET /projects` for the selected organization context, which defaults to "All projects" on mount
- **AND** it fetches `GET /workspace-members` for assigned-member filter options
- **AND** the table shows Project, Source, Assigned members, Hours, and Visibility columns without a separate row-actions column
- **AND** active projects appear before archived projects
- **AND** the table card header exposes a global search control with placeholder `Search projects`
- **AND** the table card header exposes a primary icon-only `New project` action next to the search control with explicit tooltip and accessible label copy `New project`.

#### Scenario: Switching organizations swaps the right panel

- **WHEN** the admin selects an organization in the left card
- **THEN** the page loads and shows that organization's projects in the right card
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

#### Scenario: Mobile organization selection uses a dropdown

- **WHEN** the Projects page renders on mobile
- **THEN** the left organization card is replaced by a Select dropdown listing the same organizations and presets
- **AND** selecting an entry in the dropdown switches the projects table to that organization context

### Requirement: Admin Projects Page Uses Component Composition

The admin Projects page MUST be implemented as named Vue components and standard PrimeVue controls. The organization list MUST be a dedicated presentational `OrganizationList` component that emits selection events; the view or its composable owns organization state and data fetching.

#### Scenario: Page view is composition-only

- **WHEN** `ProjectsView.vue` renders
- **THEN** it composes dedicated stats header, stat card, organization list, projects table, and project edit form components
- **AND** non-trivial table or form markup does not live directly in the route view
- **AND** standard interactive controls use PrimeVue components

#### Scenario: Organization list stays presentational

- **WHEN** the `OrganizationList` component renders
- **THEN** it renders organizations and presets from props and emits selection events upward
- **AND** it does not fetch organization data or own which organization is selected

## ADDED Requirements

### Requirement: Admin Projects Page Shows Organization List

The admin Projects page MUST list all workspace organizations in the left panel, each with a type badge (Allowed, External, or Manual) and a project count. The list MUST include the preset entries "All projects" (null selection) and "Ungrouped" (projects without an organization association) and MUST support search by name, sort, and filter by organization type.

#### Scenario: Admin sees allowed and external organizations

- **GIVEN** the workspace has allowed, external, and manual organizations
- **WHEN** the admin opens the Projects page
- **THEN** the left panel lists every organization with its type badge and project count
- **AND** organizations without a policy row appear with the External badge
- **AND** organizations created manually appear with the Manual badge

#### Scenario: Search filters the organization list by name

- **GIVEN** the organization list has loaded
- **WHEN** the admin enters search text
- **THEN** the list shows only organizations whose name matches the search text
- **AND** clearing the search restores the full list

#### Scenario: Ungrouped shows projects without an organization

- **GIVEN** some workspace projects have no organization association
- **WHEN** the admin selects the "Ungrouped" preset
- **THEN** the right panel shows only projects without an organization association
- **AND** the "Ungrouped" entry shows the count of those projects

#### Scenario: All projects shows every workspace project

- **GIVEN** an organization or the "Ungrouped" preset is selected
- **WHEN** the admin selects the "All projects" preset
- **THEN** the right panel shows all workspace projects regardless of organization association
- **AND** the "All projects" entry shows the total workspace project count

### Requirement: Admin Projects Page Supports Organization Actions

The admin Projects page MUST let admins archive, delete, rename, and convert organizations through dialogs and confirmations. Cascade archive and cascade delete MUST open a confirmation dialog explaining the impact on dependent projects before the action executes.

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
