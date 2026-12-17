# Spec Delta

## ADDED Requirements

### Requirement: Invoice reset remains available across list states
Invoices SHALL offer the common admin reset below the filter grid and before bulk actions and results. It SHALL preserve the current All invoices, Ungrouped or named group view and the existing responsive filter layout.

#### Scenario: Matching invoices on a later page
- **GIVEN** active search, project, period and status criteria with invoices selected
- **WHEN** the user clears filters
- **THEN** title search clears, project and status return to all, both dates become unset and page one is requested within the same authorized group unless already cached
- **AND** selection is invalidated through the normal query change without duplicate requests

#### Scenario: Filtered zero results and genuine empty group
- **GIVEN** an active filter in a personal group
- **WHEN** no invoices match
- **THEN** the no-match message appears with the sole reset above it
- **WHEN** clearing the filters reveals an empty group
- **THEN** Create invoice and Browse all invoices remain available without a reset

#### Scenario: Request failure with active criteria
- **GIVEN** active invoice criteria
- **WHEN** the invoice list, statistics or project options fail to load
- **THEN** search and the three filter controls stay mounted with exactly one Clear filters action and the appropriate Retry action
- **AND** clearing preserves the group and cannot silently dismiss an unresolved independent error
