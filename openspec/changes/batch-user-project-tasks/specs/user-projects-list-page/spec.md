# Spec Delta

## ADDED Requirements

### Requirement: Load visible project tasks in a single request

The Projects page SHALL load every required default task collection in one task request per load or refresh. It MUST exclude inactive projects and skip the request when no collections need reading. This budget is independent of project discovery and unrelated shell activity.

#### Scenario: Cold load with eleven active projects
- **GIVEN** an empty page cache and a visible project list containing eleven active projects and one inactive project
- **WHEN** the Projects page opens
- **THEN** the page makes one task batch request containing exactly the eleven active IDs and zero individual task list requests
- **AND** each section shows its own sorted active tasks and count, including a zero count for an authorized empty collection

#### Scenario: No active projects
- **GIVEN** the project list contains no visible active projects
- **WHEN** discovery succeeds
- **THEN** the page shows its empty state and sends no task request

#### Scenario: Filter previously loaded tasks
- **GIVEN** a successful batch with multiple projects
- **WHEN** the user searches or changes status or updated-date filters
- **THEN** the existing client-side filtering works across the groups without another task request

### Requirement: Recover from a failed batch without per-project retries

The page SHALL distinguish a failed task read from successful empty results and confirmed loss of access. A failed batch MUST NOT trigger a fallback to individual requests.

#### Scenario: Initial load fails and the user retries
- **GIVEN** a task batch fails with a transport error or invalid response and no usable content exists
- **WHEN** the error is presented
- **THEN** the user sees retryable feedback distinct from the empty state
- **AND** one retry after visibility succeeds sends one new batch for the required projects

#### Scenario: Refresh fails after a successful load
- **GIVEN** authorized content is visible and a newly visible project requires tasks
- **WHEN** the batch is pending and then fails transiently
- **THEN** usable groups stay mounted and the failed read remains retryable
- **AND** the new group is not reported as having zero tasks on the basis of that failure
