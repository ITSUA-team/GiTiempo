# Spec Delta

## ADDED Requirements

### Requirement: Coordinate batch reads with project visibility and freshness

Projects SHALL determine the required task collections from the latest applicable visibility result and the current authorized cache. Concurrent triggers for the same state MUST share one refresh. A superseded read or manual cache update MUST NOT satisfy a newer authoritative access check.

#### Scenario: Fresh and stale route return
- **GIVEN** retained results for the same user, workspace, role and project access scopes
- **WHEN** the user returns without an explicit refresh
- **THEN** fresh valid task lists are reused and missing, stale or invalidated lists are loaded together
- **AND** no task request is made when all results are reusable

#### Scenario: Focus with mixed scopes
- **GIVEN** fresh project-wide A, fresh own-time B, stale C and newly visible D
- **WHEN** focus revalidates project visibility without changing A or B
- **THEN** one batch requests B, C and D while A stays cached
- **AND** B loses tasks no longer backed by the caller's entries even if project metadata did not change

#### Scenario: Concurrent refreshes
- **GIVEN** two overlapping explicit refreshes for the same authorized scope
- **WHEN** project visibility returns both existing and newly visible projects
- **THEN** they share one visibility refresh and one task batch covering all current active projects
- **AND** a later focus check requiring newer authorization supersedes any older pending own-time read

### Requirement: Reconcile batch results with scoped task state

A batch SHALL populate the existing per-project task collections used by Projects, Time Entries and timer consumers only while each result is current for its session, workspace, user, role, project and access scope. Mutations MUST reconcile affected resources without broad refetches.

#### Scenario: Edit during a pending batch
- **GIVEN** a batch for A and B began before a successful task edit in A
- **WHEN** the older batch arrives
- **THEN** A retains the new task values, sort order and dependent labels, and B can accept its current result
- **AND** if A still needs a complete read only A is refreshed
- **AND** returning to Projects cannot replay the older batch over the edit

#### Scenario: Create, delete and conflict
- **GIVEN** a loaded project task collection
- **WHEN** a create or delete succeeds
- **THEN** the affected list, count and search results reflect the change exactly once even after a late response
- **AND** a rejected deletion with HTTP 409 leaves the task visible

#### Scenario: Scope narrows or access disappears
- **GIVEN** a cached project-wide task list
- **WHEN** current visibility or a valid batch establishes a different scope or an unavailable project
- **THEN** the obsolete collection and unauthorized selections, search matches, pickers and dialogs are cleared immediately
- **AND** inconsistent project and task scopes trigger visibility reconciliation before any replacement is displayed
- **AND** unaffected projects remain usable

#### Scenario: An obsolete response arrives
- **GIVEN** the session, workspace, user, role or refresh generation has changed
- **WHEN** a superseded request succeeds or fails late
- **THEN** it cannot populate, evict or report errors in the new scope or trigger a refresh there
