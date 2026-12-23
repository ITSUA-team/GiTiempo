# Spec Delta

## ADDED Requirements

### Requirement: Read active tasks across authorized projects

The API SHALL support a read-only, authenticated `POST /tasks/batch-read` returning HTTP 200 for a valid selection by an active workspace member. It MUST independently determine current access for every requested project and task. Each available collection SHALL match the default single-project read at the same point in time.

#### Scenario: Mixed full and own-time access
- **GIVEN** a member with full access to A and only own time on an external-reference project B
- **WHEN** the member requests both projects
- **THEN** A includes all active tasks, including active closed tasks, with the same capabilities and GitHub issue metadata as its single-project read
- **AND** B includes only active tasks with that member's completed or running entries, with `own-time` scope and no task management permission
- **AND** neither collection contains inactive tasks or duplicate rows from multiple entries

#### Scenario: Existing full access takes precedence
- **GIVEN** an active project visible through workspace admin rights, public visibility or assignment
- **WHEN** the caller also has personal entries in the project
- **THEN** the batch grants the same project-wide read as the existing endpoint

#### Scenario: Access changes between project discovery and task loading
- **GIVEN** a request containing an accessible project and IDs that are missing, inactive, from another workspace or no longer visible
- **WHEN** current access is evaluated
- **THEN** the accessible project succeeds and each inaccessible ID receives the same unavailable outcome
- **AND** the response discloses no project details, counts, tasks or reason for any unavailable ID
- **AND** projects that retain only own-time access return only that narrower collection

#### Scenario: Authentication or membership is invalid
- **GIVEN** missing or invalid credentials or a caller without active workspace membership
- **WHEN** the caller requests a batch
- **THEN** the entire request fails under the existing authentication and membership rules without returning task data

#### Scenario: Existing consumers remain compatible
- **GIVEN** a client using `GET /projects/:projectId/tasks`
- **WHEN** the batch endpoint becomes available
- **THEN** the original response array, `includeInactive` behavior and individual access errors remain unchanged
