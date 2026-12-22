# Spec Delta

## ADDED Requirements

### Requirement: Clear managed entry filters within the selected project
Time Entries SHALL provide the common admin reset with the member and date controls, clearing task search, member and date bounds while preserving the selected project and access restrictions.

#### Scenario: Reset a later page
- **GIVEN** a manager on a later page with search, a historical contributor and a date range applied
- **WHEN** the manager clears filters
- **THEN** the first page for the same project appears with no search, member or date constraints
- **AND** no duplicate list request is issued and an older filtered response cannot restore stale entries

#### Scenario: Single-field clear stays independent
- **GIVEN** an applied date and member
- **WHEN** the manager clears only the date picker
- **THEN** the member stays selected and Clear filters remains available
- **WHEN** the manager clears all filters
- **THEN** the picker and member control both show their defaults
