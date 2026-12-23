# Spec Delta

## ADDED Requirements

### Requirement: Project task batch request

The shared request contract for `POST /tasks/batch-read` SHALL accept a strict JSON object with a non-empty `projectIds` array of distinct UUIDs. The caller MUST NOT supply workspace, role, access scope or task visibility overrides.

#### Scenario: Valid selection
- **GIVEN** one or more distinct project UUIDs
- **WHEN** a client submits them in `projectIds`
- **THEN** the request passes validation regardless of project order

#### Scenario: Invalid selection
- **GIVEN** an authenticated caller
- **WHEN** the body omits the array, includes an invalid or repeated UUID, supplies an empty array or adds an unknown field such as `includeInactive`
- **THEN** the API returns a standard 400 validation error without partial results

### Requirement: Complete project task batch response

A successful response SHALL contain a `results` array with one outcome per requested project ID and no other IDs. An available outcome MUST include `projectId`, `accessScope` and `tasks` matching the shared task list contract. An unavailable outcome MUST contain only `projectId` and `unavailable: true`.

#### Scenario: Empty and unavailable results are distinct
- **GIVEN** a visible active project with zero active tasks and a second project outside the caller's access
- **WHEN** a batch includes both
- **THEN** the first result identified by its project ID carries its authorized scope and an empty task array
- **AND** the second carries the unavailable marker without disclosing the reason

#### Scenario: Validate the entire response before use
- **GIVEN** the original request and current workspace
- **WHEN** a response omits, repeats or adds a project, mixes result variants, or includes a duplicate, inactive, wrong-workspace, wrong-project or wrong-scope task
- **THEN** the client rejects the response before applying any result
- **AND** reordering valid project results does not change their meaning
