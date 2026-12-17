# Spec Delta

## ADDED Requirements

### Requirement: Members discovery reset respects editor state
Members SHALL provide the common admin reset near desktop search and below the mobile filter stack. Reset SHALL use the same editing restrictions as other filter updates.

#### Scenario: Restore loaded members
- **GIVEN** global search, name or email criteria, a role, assigned projects or a last-active restriction
- **WHEN** the user clears filters
- **THEN** both text fields are empty, all roles and projects are allowed and Any activity is selected
- **AND** all permitted loaded members return without a list request or changes to pending invitations

#### Scenario: Editing guard blocks filter changes
- **GIVEN** a member operation that locks filter updates
- **WHEN** the user attempts to reset
- **THEN** the filters, pending changes and editor remain intact until filtering is permitted again
