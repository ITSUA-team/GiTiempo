# Spec Delta

## ADDED Requirements

### Requirement: Consistent admin list filter reset
Dashboard Recent Activity, Time Entries, Invoices, Members, Projects and Reports SHALL each show exactly one Clear filters text button in the filter area while any resettable criterion is active. Each surface SHALL hide it at defaults and preserve authorization, navigation context and editing restrictions.

#### Scenario: Active criteria determine visibility
- **GIVEN** the filter controls are available at their defaults
- **WHEN** only whitespace is entered in an otherwise empty search or only the current page changes
- **THEN** Clear filters remains hidden
- **WHEN** an effective filter is applied or Dashboard sorting changes from its default
- **THEN** exactly one Clear filters action appears and remains until all resettable criteria return to defaults

#### Scenario: Result changes retain a single action
- **GIVEN** active filters and mounted controls
- **WHEN** results are populated, refreshing, empty or replaced by an error
- **THEN** one action remains with the filters and none is repeated in the result message
- **AND** request errors retain Retry and unfiltered empty states have no filter reset

#### Scenario: Responsive keyboard and touch interaction
- **GIVEN** desktop or mobile controls with an active filter
- **WHEN** the action is displayed
- **THEN** its brand-colored semibold text, visible keyboard focus and position before results remain usable without clipping or horizontal scrolling to the action
- **AND** its width is at least 104 pixels and its mobile touch target is at least 44 pixels tall
- **WHEN** a keyboard user activates the action
- **THEN** the button disappears and focus returns to an available control in the same filter area

### Requirement: Reports table reset preserves report setup
Reports SHALL clear search, selected organizations and projects, member, Hours, Billable, Billable % and Last activity. Clearing MUST preserve the current date range, grouping, collapsed groups and saved-report selection without writing a preset. Clearing organization or project selections SHALL restore the full authorized scope through the normal report query and cache. Other table criteria SHALL clear locally.

#### Scenario: Clear a saved report's table criteria
- **GIVEN** a preset with active table criteria, a custom date range and a collapsed group
- **WHEN** the user clears filters
- **THEN** search is blank, organization, project and member are unrestricted within authorized scope, and all four aggregate filters return to their neutral choices
- **AND** the preset stays selected and Unsaved reflects comparison with the stored baseline
- **AND** the hierarchy, weighted total and both CSV and PDF exports reflect the restored scope, and summary cards reflect the committed report scope

#### Scenario: Report setup alone does not activate reset
- **GIVEN** default table filters
- **WHEN** the user changes only dates or grouping
- **THEN** Clear filters remains hidden and New report retains its separate behavior
