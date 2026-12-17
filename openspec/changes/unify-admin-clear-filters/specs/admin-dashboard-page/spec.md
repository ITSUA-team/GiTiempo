# Spec Delta

## ADDED Requirements

### Requirement: Recent Activity has one filter recovery action
Recent Activity SHALL use the common admin reset at the end of the wrapping desktop controls or opposite the mobile result count. Sorting alone SHALL activate it.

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
