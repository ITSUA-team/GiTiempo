# Spec Delta

## Purpose

Defines the behavior of the shared date-range picker component used across Admin Reports, User Time Entries, Admin Invoices, and Admin Time Entries — covering quick-period presets, single-session custom range selection, keyboard input, and non-disruptive dependent refresh.

## ADDED Requirements

### Requirement: Quick-period presets

The date-range picker SHALL offer six predefined period shortcuts: Today, Yesterday, This week, Last week, This month, Last month. The picker SHALL NOT offer "Last 7 days" or "Last 30 days". Selecting a quick period SHALL immediately apply the corresponding absolute date range without requiring a confirmation step.

#### Scenario: Today preset applies single-day range
- **GIVEN** the user opens the date-range picker
- **WHEN** the user selects the "Today" preset
- **THEN** the picker sets the range to the current local calendar day (start-of-day through end-of-day) and applies it immediately

#### Scenario: Yesterday preset applies previous single-day range
- **GIVEN** the user opens the date-range picker
- **WHEN** the user selects the "Yesterday" preset
- **THEN** the picker sets the range to the previous local calendar day and applies it immediately

#### Scenario: This week preset applies full calendar week
- **GIVEN** the user opens the date-range picker
- **WHEN** the user selects the "This week" preset
- **THEN** the picker sets the range from Monday through Sunday of the current week in the user's local calendar and applies it immediately

#### Scenario: Last week preset applies full previous calendar week
- **GIVEN** the user opens the date-range picker
- **WHEN** the user selects the "Last week" preset
- **THEN** the picker sets the range from Monday through Sunday of the previous week in the user's local calendar and applies it immediately

#### Scenario: This month preset applies full calendar month
- **GIVEN** the user opens the date-range picker
- **WHEN** the user selects the "This month" preset
- **THEN** the picker sets the range from the first through the last day of the current month in the user's local calendar and applies it immediately

#### Scenario: Last month preset applies full previous calendar month
- **GIVEN** the user opens the date-range picker
- **WHEN** the user selects the "Last month" preset
- **THEN** the picker sets the range from the first through the last day of the previous month in the user's local calendar and applies it immediately

#### Scenario: Last 7 days and Last 30 days are absent
- **GIVEN** the user opens the date-range picker
- **WHEN** the user views the available presets
- **THEN** "Last 7 days" and "Last 30 days" are not present as options

### Requirement: Current week and month include full calendar period

The "This week" and "This month" presets SHALL select the complete calendar period (Monday through Sunday for weeks, first through last day for months), not only dates up to today. Period boundaries SHALL be calculated using the user's local calendar dates.

#### Scenario: This week includes future days up to Sunday
- **GIVEN** today is Wednesday
- **WHEN** the user selects "This week"
- **THEN** the range includes Monday through the upcoming Sunday, not just Monday through Wednesday

#### Scenario: This month includes days after today through month end
- **GIVEN** today is the 15th of the month
- **WHEN** the user selects "This month"
- **THEN** the range includes the 1st through the last day of the month, not just the 1st through the 15th

### Requirement: Custom range selection in a single session

The picker SHALL allow selecting a custom start and end range in one uninterrupted picker session. A single date click SHALL apply a single-day range automatically and leave the picker open. A second date click SHALL complete the custom range automatically. No confirmation button SHALL be required for range or quick-period application.

#### Scenario: Single click applies single-day range
- **GIVEN** the user opens the picker and no range is selected
- **WHEN** the user clicks a single date
- **THEN** the picker applies a single-day range (start equals end equals clicked date) and remains open

#### Scenario: Two clicks apply custom range without reopening
- **GIVEN** the user opens the picker and clicks a first date
- **WHEN** the user clicks a second date
- **THEN** the picker applies the range from the first to the second date without closing or requiring the user to reopen the picker

#### Scenario: Custom four-day range in one session
- **GIVEN** the user wants to select a four-day range
- **WHEN** the user opens the picker, clicks the start date, then clicks the end date four days later
- **THEN** the four-day range is applied in a single picker session with no page reload, no reopening, and no confirmation step

#### Scenario: Quick period applies without confirmation
- **GIVEN** the user opens the picker
- **WHEN** the user selects a quick period preset
- **THEN** the range is applied immediately without clicking a confirm button

### Requirement: Keyboard date input

The date-range picker SHALL allow users to type dates directly into the input field using the keyboard. Typed input SHALL be parsed and validated as a valid date.

#### Scenario: User types a start date
- **GIVEN** the user focuses the date-range input field
- **WHEN** the user types a date in the expected format
- **THEN** the picker parses the typed date and updates the range start

#### Scenario: User types both start and end dates
- **GIVEN** the user focuses the date-range input field
- **WHEN** the user types a start date and an end date
- **THEN** the picker parses both dates and applies the range

#### Scenario: Invalid typed input is rejected
- **GIVEN** the user is typing in the date-range input field
- **WHEN** the user enters text that cannot be parsed as a valid date
- **THEN** the picker does not apply an invalid range and provides feedback that the input is invalid

### Requirement: Non-disruptive dependent refresh

Range changes SHALL refresh only the dependent results, summary, or preview components without a full-page refresh or interruption of the picker. The picker SHALL remain open and interactive while dependent data loads.

#### Scenario: Range change refreshes results without page reload
- **GIVEN** the user applies a new date range
- **WHEN** the dependent data begins to refresh
- **THEN** only the dependent result components update; the page does not reload and the picker is not interrupted

#### Scenario: Picker stays open during data load
- **GIVEN** the user applies a range and data is loading
- **WHEN** the user interacts with the picker again
- **THEN** the picker remains open and responsive

#### Scenario: Previous results retained during refresh
- **GIVEN** the user changes the date range and results are loading
- **WHEN** the new results have not yet arrived
- **THEN** the previous results and matching totals remain visible with local loading feedback

#### Scenario: New results and totals commit together
- **GIVEN** the user changes the date range and results are loading
- **WHEN** the new results arrive
- **THEN** new rows and their totals replace the previous results together in a single update

### Requirement: Rapid selection coalescing and stale response guard

Rapid successive date selections SHALL be coalesced so that only the latest effective range triggers a refresh. Stale responses from earlier ranges SHALL NOT replace results for the latest range.

#### Scenario: Rapid successive selections trigger one refresh
- **GIVEN** the user rapidly changes the date range multiple times in quick succession
- **WHEN** the selections settle
- **THEN** only the final effective range triggers a data refresh

#### Scenario: Stale response does not overwrite latest results
- **GIVEN** the user selects range A, then quickly selects range B before range A results arrive
- **WHEN** the response for range A arrives after range B was selected
- **THEN** the range A response is discarded and does not replace the results for range B

### Requirement: Invalid and unchanged range guards

An invalid custom range (end before start) SHALL NOT trigger a data request. An unchanged effective range SHALL NOT trigger a duplicate refresh.

#### Scenario: Inverted range does not trigger request
- **GIVEN** the user selects an end date earlier than the start date
- **WHEN** the range would be applied
- **THEN** no data request is sent and the user is informed that the range is invalid

#### Scenario: Unchanged range does not trigger duplicate refresh
- **GIVEN** the current effective range is January 1 through January 7
- **WHEN** the user reselects the same January 1 through January 7 range
- **THEN** no duplicate data refresh is triggered

### Requirement: Clear range

The picker SHALL provide a clear action that resets the range to empty or unset, removing any date filter.

#### Scenario: Clear resets the range
- **GIVEN** a date range is currently selected
- **WHEN** the user clicks the clear button
- **THEN** the range is reset to empty and the dependent results update to reflect the unfiltered state

### Requirement: Selected dates display

The picker SHALL clearly display the concrete selected start and end dates in the input field. The date format SHALL be consistent across all range-picker surfaces.

#### Scenario: Selected range is visible in the input
- **GIVEN** a date range from January 5 to February 2 is selected
- **WHEN** the picker is closed
- **THEN** the input field displays both dates in a clear, human-readable format

#### Scenario: Single-day range displays one date
- **GIVEN** a single-day range (start equals end) is selected
- **WHEN** the picker is closed
- **THEN** the input field displays the single date

### Requirement: Date boundary and month-year transition correctness

Date boundaries SHALL be computed using local calendar dates. Month and year transitions SHALL produce correct ranges at boundaries.

#### Scenario: Month boundary transition
- **GIVEN** the user selects a range from January 30 to February 2
- **WHEN** the range is applied
- **THEN** the range correctly spans the month boundary using local calendar dates

#### Scenario: Year boundary transition
- **GIVEN** the user selects a range from December 30 to January 2 of the next year
- **WHEN** the range is applied
- **THEN** the range correctly spans the year boundary using local calendar dates

#### Scenario: Last month preset at year boundary
- **GIVEN** the current date is in January
- **WHEN** the user selects "Last month"
- **THEN** the range covers December 1 through December 31 of the previous year

### Requirement: Desktop and mobile consistency

All range-picker surfaces SHALL expose the six quick periods and custom range consistently on both desktop and mobile viewport sizes.

#### Scenario: Quick periods available on mobile
- **GIVEN** the user is on a mobile viewport
- **WHEN** the user opens the date-range picker
- **THEN** all six quick-period presets and the custom range option are available

#### Scenario: Quick periods available on desktop
- **GIVEN** the user is on a desktop viewport
- **WHEN** the user opens the date-range picker
- **THEN** all six quick-period presets and the custom range option are available
