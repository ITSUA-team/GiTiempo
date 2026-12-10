# Spec Delta

## MODIFIED Requirements

### Requirement: Reference Starts Resolve Shared Identity Before Personal Visibility
Issue mappings MUST be resolved before repository mappings in the active workspace, independent of the caller's read scope. External-reference targets SHALL reuse hidden mappings or atomically create missing private repository projects, tasks, references, and owned entries. New external owners SHALL be recorded as external organization entities, visible in management immediately. Repository and issue identity MUST ignore case and exclude the tracking user; tracking MUST NOT create assignments.

#### Scenario: Two members share a hidden project and task
- **GIVEN** member A has recorded time on a repository issue and member B has no time or other access to it
- **WHEN** B starts that issue from the extension
- **THEN** B records time against the same project and task IDs; only after successful commit can B read them within B's own-time scope

#### Scenario: Another issue reuses the repository project
- **GIVEN** A tracked issue 15 and B cannot see its repository project
- **WHEN** B starts issue 28 from that repository
- **THEN** the existing project is reused, issue 28 is created or reused, and B can see issue 28 without learning issue 15

#### Scenario: Concurrent starts preserve identity
- **GIVEN** two authorized members start the same issue using different owner/repository casing
- **WHEN** both requests materialize work concurrently
- **THEN** at most one repository project and one issue task exist and each successful caller receives their own entry

#### Scenario: Failed first start grants nothing
- **GIVEN** a first reference start fails authorization or conflicts with an already running timer
- **WHEN** its transaction completes
- **THEN** it creates no project, task, reference, assignment, or entry and grants no derived visibility

#### Scenario: Workspace identity is isolated
- **GIVEN** the same repository has already been tracked in another workspace
- **WHEN** a member starts it in their current workspace
- **THEN** only current-workspace mappings are considered and no record or access is borrowed from the other workspace

#### Scenario: First external tracking persists the owner organization
- **GIVEN** no persisted organization entity exists for an issue's repository owner in the workspace
- **WHEN** a member starts the reference and the materialization transaction commits
- **THEN** a persisted external organization entity exists for that owner
- **AND** it was created in the same transaction as the repository project and its external references
