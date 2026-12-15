# Spec Delta

## ADDED Requirements

### Requirement: Saved report Hours vocabulary and legacy reads
Saved reports MUST accept only `any`, `gte8` and `gte40` as explicit Hours values on configuration writes and MUST tolerate retired Hours values in storage.

#### Scenario: Legacy preset remains usable
- **GIVEN** an otherwise valid stored preset with Hours set to `gt0`
- **WHEN** the preset is listed and opened
- **THEN** Hours resolves to `any` and all other valid selections survive
- **AND** the view opens with Any selected and no unsaved change or automatic write

#### Scenario: Retired value submitted
- **GIVEN** an otherwise valid configuration containing Hours `gt0`
- **WHEN** a client creates a preset or updates its configuration
- **THEN** the request fails validation without creating or changing a preset
