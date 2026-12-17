# Spec Delta

## ADDED Requirements

### Requirement: Projects discovery reset retains project context
Projects SHALL provide the common admin reset near desktop search and below mobile filters, keeping the existing Hours choices and management context.

#### Scenario: Restore loaded projects
- **GIVEN** global search, project text, source, assigned members, Hours or visibility restrictions
- **WHEN** the user clears filters
- **THEN** both text fields clear, source and visibility become unrestricted, assigned members clear and Hours returns to Any
- **AND** authorized loaded projects return without a list request or changes to project assignments

#### Scenario: Projects continues to support Tracked
- **GIVEN** Tracked is the only active criterion
- **WHEN** the user clears filters and reopens Hours
- **THEN** Any, Tracked, 40h+ and No hours remain available with Any selected
