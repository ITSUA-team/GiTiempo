## MODIFIED Requirements

### Requirement: Report Presets Capture The Report Configuration

A preset configuration MUST record an absolute report date range, the ordered grouping path, the project scope as an array of project IDs (empty or null means all in-scope projects), the organization scope as an array of organization IDs (Phase 2, requires `workspace_organizations` entity from issue #617; empty or null means all organizations), the member scope, and the table column filters. The backend MUST validate the configuration against the shared contract on write and reject configurations that do not conform. When applying a stored preset, project IDs and organization IDs that no longer exist or are outside the requester's scope MUST be silently dropped (filtered to null/empty) rather than causing an error, preserving the remaining filter selections.

#### Scenario: Preset stores an absolute window

- **GIVEN** an authenticated admin creates a preset
- **WHEN** the configuration date range is an absolute window with a start and end date
- **THEN** the backend stores those dates unchanged

#### Scenario: Preset stores grouping, scope, and column filters

- **GIVEN** an authenticated admin creates a preset
- **WHEN** the configuration carries an ordered grouping path, a project scope (as an array of project IDs), a member scope, and column filter selections
- **THEN** the backend stores every one of those values
- **AND** listing the preset returns them unchanged

#### Scenario: Invalid configuration is rejected

- **GIVEN** an authenticated admin or PM creates or updates a preset
- **WHEN** the configuration is missing its date range, carries an unknown grouping dimension, uses a retired relative date range shape, or carries a column filter value outside its current vocabulary
- **THEN** the backend rejects the request as a validation error
- **AND** no preset is created or modified

#### Scenario: Preset stores multiple project IDs

- **GIVEN** an admin creates a preset with `projectIds: ["<projectA>", "<projectB>"]`
- **WHEN** the preset is saved and later loaded
- **THEN** the stored configuration includes both project IDs
- **AND** applying the preset filters the report to those two projects

#### Scenario: Preset stores all-projects scope

- **GIVEN** an admin creates a preset with `projectIds: null` (or an empty array)
- **WHEN** the preset is applied
- **THEN** the report includes all in-scope projects

#### Scenario: Preset drops unavailable project IDs on load

- **GIVEN** a stored preset contains `projectIds: ["<projectA>", "<deletedProject>"]`
- **WHEN** the preset is loaded and project A still exists but the deleted project does not
- **THEN** the applied configuration contains only `projectIds: ["<projectA>"]`
- **AND** no error is raised

#### Scenario: Preset stores multiple organization IDs (Phase 2, requires #617)

- **GIVEN** an admin creates a preset with `organizationIds: ["<orgX>", "<orgY>"]`
- **WHEN** the preset is saved and later loaded
- **THEN** the stored configuration includes both organization IDs
- **AND** applying the preset filters the report to projects in those organizations

#### Scenario: Preset drops unavailable organization IDs on load (Phase 2, requires #617)

- **GIVEN** a stored preset contains `organizationIds: ["<orgX>", "<deletedOrg>"]`
- **WHEN** the preset is loaded and organization X still exists but the deleted organization does not
- **THEN** the applied configuration contains only `organizationIds: ["<orgX>"]`
- **AND** no error is raised

#### Scenario: Preset combines project and organization scope (Phase 2, requires #617)

- **GIVEN** an admin creates a preset with both `projectIds` and `organizationIds` set
- **WHEN** the preset is applied
- **THEN** the report uses both filters in combination (AND logic)
