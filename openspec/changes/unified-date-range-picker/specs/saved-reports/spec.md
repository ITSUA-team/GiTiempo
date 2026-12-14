# Spec Delta

## ADDED Requirements

### Requirement: Quick-period selection resolves to absolute dates

When a user selects a quick-period preset from the shared date-range picker on the Reports page and then saves the report configuration, the preset SHALL be resolved to concrete absolute start and end dates before persistence. The saved preset SHALL NOT store a rolling or dynamically shifting date range. Reloading or applying a saved report after a quick-period selection SHALL reproduce the same absolute date window that was saved, not a re-evaluated period relative to the current date.

#### Scenario: Save report after selecting This week preset
- **GIVEN** the user selects the "This week" preset on the Reports date-range picker
- **WHEN** the user saves the report configuration
- **THEN** the saved configuration stores the absolute start (Monday) and end (Sunday) dates of that specific week
- **AND** the saved configuration does not store a relative "this week" token

#### Scenario: Apply saved report retains original absolute dates
- **GIVEN** a report was saved after selecting "This month" on the 15th of January
- **WHEN** the user applies that saved report on February 10
- **THEN** the report loads with the absolute date range January 1 through January 31
- **AND** the range does not shift to February 1 through February 28

#### Scenario: Quick-period does not introduce rolling saved reports
- **GIVEN** the user selects a quick period and saves a report
- **WHEN** the saved report is opened on a different date
- **THEN** the report always shows the absolute dates captured at save time
- **AND** no dynamically rolling or relative date range behavior is introduced
