# Spec Delta

## MODIFIED Requirements

### Requirement: Admin Dashboard Recent Activity Uses Design Feed

The admin Dashboard recent activity surface MUST render as a compact feed with client-side filtering and sorting controls, matching the approved design.

#### Scenario: Recent activity feed renders derived rows

- **WHEN** dashboard data loads successfully and activity-like data is available
- **THEN** Recent Activity renders feed rows with circular type indicators, activity text, and relative or formatted time information
- **AND** rows are derived from current endpoint data such as member activity, invite creation, project updates, and report/time timestamps
- **AND** rows include structured fields for activity type, timestamp, associated project, and associated user where available, enabling client-side filtering without parsing free-text descriptions
- **AND** the default sort is newest first and the feed is limited to the dashboard's compact recent activity surface
- **AND** visible type/status labels are not rendered as tags or table columns
- **AND** circular indicators expose their activity type with the same PrimeVue tooltip treatment used by navigation and accessible label text

#### Scenario: PM recent activity excludes admin-only member and invite rows

- **WHEN** dashboard data loads successfully for a PM and activity-like data is available
- **THEN** Recent Activity derives rows from PM-safe project updates and report/time timestamps only
- **AND** it does not require member or invite activity data

#### Scenario: Recent activity can expand locally when more rows exist

- **WHEN** more than five activity rows match the current filter criteria
- **THEN** Recent Activity initially previews the first five matching rows
- **AND** it renders a PrimeVue button labeled `View all activity`
- **AND** activating the button expands the feed locally without navigating or calling a new endpoint
- **AND** the expanded feed can collapse back to the five-row preview
- **AND** when filters reduce the matching row count to five or fewer, the expand button is not rendered

#### Scenario: Recent activity empty state is distinct

- **WHEN** dashboard data loads successfully but no activity rows can be derived
- **THEN** the Recent Activity feed area renders the shared empty-state treatment
- **AND** it does not render a request-error message or fabricated activity rows

#### Scenario: Recent activity no-match state is distinct from empty state

- **WHEN** dashboard data loads successfully and activity rows exist but none match the current filter criteria
- **THEN** the feed renders a no-match message indicating filters excluded all rows
- **AND** it offers a clear-filters action to reset all filters
- **AND** it does not render the shared empty-state treatment used when no data exists

## ADDED Requirements

### Requirement: Admin Dashboard Recent Activity Supports Type And Date Filters

The Recent Activity feed MUST provide type and date filters that narrow the displayed rows client-side without additional API calls.

#### Scenario: Type filter narrows rows by activity type

- **WHEN** the admin selects one or more activity types (Invite, Member, Project, Time) in the type filter
- **THEN** the feed displays only rows whose activity type matches a selected type
- **AND** when no types are selected, all types are included
- **AND** the filter control reflects the selected types as removable chips or clearable selections

#### Scenario: Date range filter narrows rows by timestamp preset

- **WHEN** the admin selects a date range preset (Any time, Today, Last 7 days, Last 30 days, This month)
- **THEN** the feed displays only rows whose timestamp falls within the selected range relative to the current date
- **AND** the default selection is Any time, which includes all rows regardless of timestamp
- **AND** the filter can be cleared to return to Any time

### Requirement: Admin Dashboard Recent Activity Supports Project And User Filters

The Recent Activity feed MUST provide project and user filters populated from already-fetched dashboard data, operating client-side without additional API calls.

#### Scenario: Project filter narrows rows by associated project

- **WHEN** the admin selects a project in the project filter
- **THEN** the feed displays only rows associated with that project, including project-update rows and time-entry rows for that project
- **AND** rows not associated with any project are excluded when a project filter is active
- **AND** the filter can be cleared to show all rows regardless of project association

#### Scenario: User filter narrows rows by associated user

- **WHEN** the admin selects a user in the user filter
- **THEN** the feed displays only rows associated with that user, including member-activity rows and invite rows for that user
- **AND** rows not associated with any user are excluded when a user filter is active, including all time-entry rows, because the dashboard report groups time data by project so time rows carry no user identity
- **AND** the filter can be cleared to show all rows regardless of user association

#### Scenario: Workspace switch resets stale user and project selections

- **WHEN** workspace data changes and the refreshed filter options no longer contain the selected user or project (for example after switching to a workspace where member data is not loaded)
- **THEN** the stale selection is reset to its default so no removed user or project keeps filtering the feed
- **AND** a selected user or project that is still present in the refreshed options is preserved

#### Scenario: User filter is hidden for PM role

- **WHEN** a PM views the dashboard and member and invite data is not loaded
- **THEN** the user filter control is not rendered
- **AND** project, type, date, and text search filters remain available

### Requirement: Admin Dashboard Recent Activity Supports Text Search

The Recent Activity feed MUST provide a free-text search input that filters rows by matching the activity description text.

#### Scenario: Text search filters rows by description

- **WHEN** the admin types a search term in the text search input
- **THEN** the feed displays only rows whose activity description contains the search term, case-insensitive
- **AND** clearing the search input restores all rows that match other active filters

### Requirement: Admin Dashboard Recent Activity Supports Sort Direction

The Recent Activity feed MUST provide a sort control that changes the row ordering client-side.

#### Scenario: Sort by newest first

- **WHEN** the admin selects Newest first (default)
- **THEN** rows are ordered by timestamp descending, newest first

#### Scenario: Sort by oldest first

- **WHEN** the admin selects Oldest first
- **THEN** rows are ordered by timestamp ascending, oldest first

#### Scenario: Sort by type

- **WHEN** the admin selects By type
- **THEN** rows are grouped by activity type in alphabetical order (Invite, Member, Project, Time)
- **AND** within each type group, rows are ordered by timestamp descending

### Requirement: Admin Dashboard Recent Activity Shows Filter State

The Recent Activity feed MUST display the current filter state and provide a clear-filters action.

#### Scenario: Result count reflects filtered rows

- **WHEN** filters are active or inactive
- **THEN** the feed displays a count of matching rows relative to the total available rows (e.g. "3 of 15 activities")
- **AND** the count updates immediately when any filter or sort changes

#### Scenario: Clear filters resets all filter controls

- **WHEN** the admin activates the Clear filters action
- **THEN** all filter controls reset to their default values (no type filter, Any time, no project, no user, empty search)
- **AND** the sort resets to Newest first
- **AND** the feed displays all available rows

#### Scenario: Clear filters is only visible when filters are active

- **WHEN** no filters are active and sort is the default
- **THEN** the Clear filters action is not rendered
- **AND** when any filter is non-default or sort is changed, the Clear filters action is rendered

### Requirement: Admin Dashboard Recent Activity Filters Are Responsive (Mobile)

The Recent Activity filter controls MUST adapt to mobile viewports (below 640px) so that all controls remain usable without horizontal scrolling, overlapping, or truncation. The mobile layout MUST follow the established admin-web mobile filter pattern: always-visible labeled stacked controls with two-column grid pairs for narrow selectors.

#### Scenario: Mobile viewport stacks filters with labels

- **WHEN** the dashboard renders on a viewport narrower than 640px
- **THEN** the filter bar switches from the desktop horizontal filter row to a vertical stack of labeled controls
- **AND** each filter control has a visible text label above it (e.g. "Search", "Type", "Date range", "Project", "User", "Sort")
- **AND** the text search input takes the full available width
- **AND** the type filter (MultiSelect) takes the full available width so selected chips do not overflow or truncate
- **AND** the result count and Clear filters action render in a horizontal row with space between them below the filter stack

#### Scenario: Mobile two-column grid pairs narrow selectors

- **WHEN** the dashboard renders on a viewport narrower than 640px
- **THEN** the date range and sort selectors render side by side in a two-column grid, each taking half the available width
- **AND** the project and user selectors render side by side in a two-column grid below the date and sort pair
- **AND** when the user filter is hidden for PM role, the project filter takes the full available width on its row

### Requirement: Admin Dashboard Recent Activity Filters Wrap On Desktop

On viewports 640px and wider, the filter controls MUST render in a horizontal row that wraps onto additional lines within the card when the available width is insufficient, keeping the search input usable without horizontal scrolling or overflow.

#### Scenario: Desktop viewport renders filters in a wrapping horizontal row

- **WHEN** the dashboard renders on a viewport 640px or wider
- **THEN** all filter controls render in a horizontal row without labels above each control
- **AND** when the combined control widths exceed the available card width, the controls wrap onto additional lines within the card instead of overflowing
- **AND** the text search input fills the remaining horizontal space on its line so it stays at a usable width when the controls wrap
- **AND** no filter control overflows, overlaps, or requires horizontal scrolling within the card

#### Scenario: Mobile filter controls use touch-friendly sizing

- **WHEN** the dashboard renders on a viewport narrower than 640px
- **THEN** each filter control has a minimum touch target height of 38px
- **AND** dropdown options in the opened panel have a minimum row height of 44px for touch accessibility
- **AND** the Clear filters action has a minimum touch target height of 38px

#### Scenario: Mobile pen frame exists for parity verification

- **WHEN** the approved design file is inspected
- **THEN** a mobile-width (375px) Admin Dashboard frame exists showing the Recent Activity card with stacked filter controls
- **AND** the mobile frame uses the same design tokens and visual language as the desktop frame
- **AND** the implementation is verified against the mobile frame at 375px viewport width
