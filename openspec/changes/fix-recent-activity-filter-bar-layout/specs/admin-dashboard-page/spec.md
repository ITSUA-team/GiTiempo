# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: Admin Dashboard Recent Activity Filters Wrap On Desktop`
- TO: `### Requirement: Admin Dashboard Recent Activity Filter Bar Uses Two Labeled Rows On Desktop`

## MODIFIED Requirements

### Requirement: Admin Dashboard Recent Activity Filter Bar Uses Two Labeled Rows On Desktop

On viewports 640px and wider, the Recent Activity filter controls MUST render as two rows inside the card: a top row with the text search on the left and the sort control plus the reset action right-aligned, and a bottom row of labeled filter controls with flexible widths so long project and user values remain readable without premature clipping.

#### Scenario: Desktop viewport renders the two-row filter bar

- **WHEN** the dashboard renders on a viewport 640px or wider
- **THEN** the filter area renders a top row with the `Search activity...` input on the left and the sort dropdown and `Clear filters` action right-aligned on the same row
- **AND** the text search input takes the available top-row width up to a practical maximum so it stays usable without starving the right-aligned controls
- **AND** it renders a bottom row with the labeled filter controls in order: `Type`, `Date`, `Projects`, and `Users`, without the `Users` control for PM roles
- **AND** each bottom-row control shows a visible text label above it while the top-row controls show no labels
- **AND** the result count stays between the filter bar and the feed

#### Scenario: Wide selectors use the available container width

- **WHEN** the bottom row renders on any viewport 640px or wider
- **THEN** the `Projects` and `Users` selectors occupy a substantially larger share of the row than the `Type` and `Date` selectors and expand to use the available container width instead of clipping values prematurely
- **AND** long project names and user names fit inside their selectors without ellipsis truncation at the approved card width
- **AND** when the user filter is hidden for the PM role, the remaining labeled controls stretch across the full row width

#### Scenario: Narrow desktop viewports wrap without overflow

- **WHEN** the combined minimum widths of the bottom-row controls exceed the available card width
- **THEN** the controls wrap onto an additional line within the card instead of overflowing or requiring horizontal scrolling
- **AND** each label stays attached to its control when the row wraps

#### Scenario: Leading icons mark the labeled selectors

- **WHEN** the bottom-row filter controls render on desktop
- **THEN** the `Type`, `Date`, `Projects`, and `Users` selectors each show a leading icon before their displayed value: tag for `Type`, calendar for `Date`, folder for `Projects`, and person for `Users`

#### Scenario: Hover reveals the full selected value

- **WHEN** a desktop labeled selector displays a selected value
- **THEN** the selector offers a hover tooltip with the full value text so a truncated selection can be read
- **AND** a selector showing its placeholder offers no tooltip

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

### Requirement: Admin Dashboard Recent Activity Filters Are Responsive (Mobile)

The Recent Activity filter controls MUST adapt to mobile viewports (below 640px) so that all controls remain usable without horizontal scrolling, overlapping, or truncation. The mobile layout MUST follow the established admin-web mobile filter pattern: always-visible labeled stacked controls with two-column grid pairs for narrow selectors. The mobile label texts match the desktop bottom-row labels so each control keeps its name across breakpoints.

#### Scenario: Mobile viewport stacks filters with labels

- **WHEN** the dashboard renders on a viewport narrower than 640px
- **THEN** the filter bar switches from the desktop horizontal filter row to a vertical stack of labeled controls
- **AND** each filter control has a visible text label above it (e.g. "Search", "Type", "Date", "Projects", "Users", "Sort")
- **AND** the text search input takes the full available width
- **AND** the type filter (MultiSelect) takes the full available width so selected chips do not overflow or truncate
- **AND** the result count and Clear filters action render in a horizontal row with space between them below the filter stack

#### Scenario: Mobile two-column grid pairs narrow selectors

- **WHEN** the dashboard renders on a viewport narrower than 640px
- **THEN** the date range and sort selectors render side by side in a two-column grid, each taking half the available width
- **AND** the project and user selectors render side by side in a two-column grid below the date and sort pair
- **AND** when the user filter is hidden for PM role, the project filter takes the full available width on its row

### Requirement: Recent Activity has one filter recovery action

Recent Activity SHALL use exactly one `Clear filters` action right-aligned beside the sort control in the desktop top filter row, or opposite the mobile result count. On the Recent Activity desktop surface it SHALL render as a bordered button matching the approved reference; other admin surfaces keep the shared text-button reset. Both the bordered and shared text variants SHALL render a leading × icon before the label on all viewports. Sorting alone SHALL activate it.

#### Scenario: No activities match

- **GIVEN** available activities excluded by the current criteria
- **WHEN** the no-match message appears
- **THEN** the filter area offers the only Clear filters action and the matching count is zero
- **WHEN** it is activated
- **THEN** search and type selections clear, date returns to Any time, project and user restrictions clear and sorting returns to Newest first
- **AND** the count reflects all authorized activities locally with the existing preview and expansion rules

#### Scenario: PM changes only the sort

- **GIVEN** a PM with default filters and no user selector
- **WHEN** the PM changes sorting and activates Clear filters
- **THEN** Newest first returns, the reset disappears and the user selector remains hidden without extra requests
