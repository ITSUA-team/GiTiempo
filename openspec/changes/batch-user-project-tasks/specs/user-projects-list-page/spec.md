# Spec Delta

## ADDED Requirements

### Requirement: Load visible project tasks in a single request

The Projects page SHALL make one batch request per confirmed access set in a load or refresh for all required default task collections that are not already covered by a current shared read. It MUST exclude inactive projects and skip the request when no collections need reading. This budget is independent of project discovery and unrelated shell activity.

#### Scenario: Cold load with eleven active projects
- **GIVEN** an empty page cache and a visible project list containing eleven active projects and one inactive project
- **WHEN** the Projects page opens
- **THEN** the page makes one task batch request containing exactly the eleven active IDs and zero individual task list requests
- **AND** section headings follow the active project order from discovery regardless of batch result order
- **AND** each section shows its own active tasks ordered by newest update first and title ascending on ties, with the correct count, including a zero count for an authorized empty collection

#### Scenario: Access changes during the read
- **GIVEN** a batch for A and B confirms A but contradicts the discovered access to B
- **WHEN** one corrective visibility check changes only B and A remains usable
- **THEN** only B needs a corrective batch, with no second read for A
- **AND** disappearance needs no replacement, and further disagreement stays hidden with manual retry

#### Scenario: Corrective discovery changes several projects
- **GIVEN** a mismatch for B triggers a visibility check after a batch for A, B and C
- **WHEN** discovery narrows A, confirms a new scope for B, leaves C usable and reveals D
- **THEN** obsolete rows and actions for A and B disappear and one corrective batch requests A, B and D under current scopes
- **AND** C remains available without another request
- **AND** removed projects stay excluded and a second discrepancy cannot trigger another automatic correction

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
