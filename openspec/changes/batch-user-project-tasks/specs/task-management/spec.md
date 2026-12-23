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
- **GIVEN** a private external-reference project with admin rights or assignment, or a regular public project visible through its public grant alone
- **WHEN** the caller also has personal entries in the project
- **THEN** the batch returns `project` scope and the same capabilities as the existing endpoint for each grant independently
- **AND** it includes an active task with no entry by the caller in each case

#### Scenario: Personal history after assignment removal
- **GIVEN** a non-admin with personal entries in two private projects, one regular and one external-reference
- **WHEN** both assignments have been revoked and the member reads both projects
- **THEN** the regular project is unavailable, consistent with its individual 404
- **AND** only the external-reference project returns own-time tasks

#### Scenario: Access changes between project discovery and task loading
- **GIVEN** a request containing an accessible project and IDs that are missing, inactive, from another workspace or no longer visible
- **WHEN** current access is evaluated
- **THEN** the accessible project succeeds and each inaccessible ID receives the same unavailable outcome
- **AND** the response discloses no project details, counts, tasks or reason for any unavailable ID
- **AND** projects that retain only own-time access return only that narrower collection

#### Scenario: Membership changes while the request is in progress
- **GIVEN** a user who was an admin when the request started
- **WHEN** membership removal or demotion commits before the batch data snapshot
- **THEN** removal fails the whole read with 401 and demotion applies only current member access
- **AND** membership, assignment and task visibility are evaluated at the same point in time

#### Scenario: Only a peer has entries
- **GIVEN** a private active external-reference project with only peer time and no assignment for the requesting non-admin
- **WHEN** that member requests its tasks
- **THEN** the batch marks it unavailable without details and the individual route returns 404
- **AND** after a first personal entry only its task becomes visible with own-time access

#### Scenario: Authentication or membership is invalid
- **GIVEN** missing or invalid credentials or a caller without active workspace membership
- **WHEN** the caller requests a batch
- **THEN** the entire request returns HTTP 401 under the existing authentication and membership rules without returning task data

#### Scenario: Existing consumers remain compatible
- **GIVEN** a client using `GET /projects/:projectId/tasks`
- **WHEN** the batch endpoint becomes available
- **THEN** the original response array, `includeInactive` behavior and individual access errors remain unchanged
