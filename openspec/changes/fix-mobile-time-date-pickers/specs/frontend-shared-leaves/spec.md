# Spec Delta

## ADDED Requirements

### Requirement: Shared Date-Range Picker Input Is Viewport-Adaptive
The shared date-range picker leaf SHALL adapt its range-filter input to the viewport. On mobile viewports the input SHALL NOT accept typing and SHALL NOT raise the operating system on-screen keyboard; tapping the field opens the picker panel directly. On desktop viewports the input SHALL remain editable so users can type a manual date range with a hardware keyboard. Quick-period presets, live-apply selection, and the confirm/cancel/close semantics SHALL work identically on both viewports.

#### Scenario: Mobile filter opens the panel without the OS keyboard
- **GIVEN** any range-filter surface is open on a mobile viewport
- **WHEN** the user taps the range filter input
- **THEN** the picker panel opens directly without the OS on-screen keyboard covering it
- **AND** the quick-period presets, calendar, and Confirm/Cancel actions are reachable in that view

#### Scenario: Desktop keeps typed manual ranges
- **GIVEN** a range-filter surface is open on a desktop viewport
- **WHEN** the user types a valid date range into the input and confirms it
- **THEN** the typed range is parsed and applied

#### Scenario: Viewport change keeps the picker usable
- **GIVEN** a range-filter surface rendered on one viewport class
- **WHEN** the viewport crosses the mobile breakpoint and the filter is opened again
- **THEN** the new viewport class governs the input: typing works on desktop and the panel opens without the OS keyboard on mobile

### Requirement: Shared Date-Range Picker Clear Control Stays Inside Field Bounds
The inline clear control rendered inside the shared date-range picker input SHALL be a circular action positioned on the input's clear-icon anchor and fit entirely within the field: its rendered circle SHALL stay within the field's height with no overflow above or below the input, and SHALL NOT overflow past the field's trailing edge. The control SHALL keep its accessible name and its clear semantics on every range-filter surface.

#### Scenario: Clear control fits the field
- **GIVEN** a range filter with a selected range on any surface
- **WHEN** the inline clear control renders
- **THEN** the circle is vertically centered inside the 38px field and does not overflow the top, bottom, or trailing edge of the field

#### Scenario: Clear control keeps its accessible name
- **WHEN** the clear control renders on any range-filter surface
- **THEN** it exposes the same accessible clear-range labeling as before and clears the range through the unchanged shared picker semantics

### Requirement: Shared Date-Picker Panel Fits The Viewport
One shared frontend leave SHALL cap and clamp a date-picker panel to the viewport: the panel is height-capped from the space around its anchor input and the opened panel is clamped back inside the viewport. The shared date-range picker and both SPA time-entry dialogs' Start/End datetime pickers SHALL consume this leave so their full panel content stays reachable on mobile viewports and short desktop windows without page-level scrolling.

#### Scenario: Time-entry dialog panels always fit the viewport
- **GIVEN** the admin or the user time-entry dialog is open at a mobile viewport or a short desktop window
- **WHEN** the user opens the Start or End datetime picker
- **THEN** the whole panel, including the month selector header, the calendar, the time section, and the button bar, is visible within the viewport or scrollable inside the capped panel

#### Scenario: Range filter panels keep their existing fitting
- **WHEN** a range filter opens its picker panel on any viewport
- **THEN** the panel is capped by the same shared fitting behavior that caps the time-entry dialog panels, with no behavior change to the picker's selection semantics

#### Scenario: Mobile manual time entry uses tap controls without the OS keyboard
- **GIVEN** a time-entry datetime picker panel is open on a mobile viewport
- **WHEN** the user adjusts hour, minute, or second values
- **THEN** the picker's native increment and decrement tap controls are fully visible and usable, including press-and-hold repeat, and no OS on-screen keyboard appears over the panel
- **AND** on desktop the existing spinbutton keyboard entry for the time section keeps working unchanged
