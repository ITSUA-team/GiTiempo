## MODIFIED Requirements

### Requirement: Time Reports Support Shared Filters Search Sorting And Pagination

The backend MUST allow time reports to be filtered by one or more projects, one or more organizations (Phase 2, requires `workspace_organizations` entity from issue #617), user, date window, and case-insensitive search, and MUST return paginated JSON rows with metadata. Pagination MUST operate on top-level groups of the requested grouping path: `page` and `limit` select groups of the first grouping dimension ordered by the requested sort applied to their aggregate totals, and the response MUST include every leaf row belonging to the selected top-level groups so per-level subtotals derived from a page are exact.

When `projectIds` is supplied, only entries whose project matches one of the provided project IDs contribute to report rows and summary totals. When `projectIds` is omitted or empty, entries from all projects in the requester's scope contribute. When `organizationIds` is supplied (Phase 2), only entries whose project belongs to one of the provided organizations contribute; `projectIds` and `organizationIds` MAY be combined — entries must match at least one selected project AND at least one selected organization. When neither is supplied, entries from all in-scope projects contribute.

For PM-scoped requests, each project ID in `projectIds` MUST be validated against the PM's report scope (active public projects plus active private projects assigned to the PM). A project ID outside the PM's scope MUST NOT widen the result — the backend MUST silently exclude out-of-scope projects rather than returning an error.

#### Scenario: Report filters by project

- **GIVEN** matching completed entries exist across projects
- **WHEN** an admin or scoped PM supplies `projectIds: ["<projectA>"]`
- **THEN** only entries for project A contribute to report rows and summary totals

#### Scenario: Report filters by multiple projects

- **GIVEN** matching completed entries exist across projects A, B, and C
- **WHEN** an admin supplies `projectIds: ["<projectA>", "<projectB>"]`
- **THEN** only entries for projects A and B contribute to report rows and summary totals
- **AND** entries for project C do not contribute

#### Scenario: Report without project filter includes all in-scope projects

- **GIVEN** matching completed entries exist across multiple in-scope projects
- **WHEN** an admin or PM omits `projectIds` or supplies an empty array
- **THEN** entries from all in-scope projects contribute to report rows and summary totals

#### Scenario: PM multi-project filter cannot widen scope

- **GIVEN** an authenticated PM supplies `projectIds` containing an unassigned private project alongside an assigned project
- **WHEN** the PM requests a time report
- **THEN** the assigned project's entries contribute to the report
- **AND** the unassigned private project's entries do not contribute

#### Scenario: Report filters by a single organization (Phase 2, requires #617)

- **GIVEN** matching completed entries exist across projects belonging to organizations X and Y
- **WHEN** an admin supplies `organizationIds: ["<orgX>"]`
- **THEN** only entries for projects belonging to organization X contribute to report rows and summary totals

#### Scenario: Report filters by multiple organizations (Phase 2, requires #617)

- **GIVEN** matching completed entries exist across projects belonging to organizations X, Y, and Z
- **WHEN** an admin supplies `organizationIds: ["<orgX>", "<orgY>"]`
- **THEN** only entries for projects belonging to organizations X and Y contribute to report rows and summary totals

#### Scenario: Report combines project and organization filters (Phase 2, requires #617)

- **GIVEN** projects A and B belong to organization X, and project C belongs to organization Y
- **AND** matching completed entries exist across all three projects
- **WHEN** an admin supplies `projectIds: ["<projectA>", "<projectC>"]` and `organizationIds: ["<orgX>"]`
- **THEN** only entries for project A contribute (it matches both filters)
- **AND** entries for project B do not contribute (not in `projectIds`)
- **AND** entries for project C do not contribute (not in `organizationIds`)

#### Scenario: Report filters by user

- **GIVEN** matching completed entries exist across users
- **WHEN** an admin or PM supplies `userId`
- **THEN** only entries owned by that user contribute to report rows and summary totals

#### Scenario: Report search filters rows

- **GIVEN** matching completed entries exist across projects, tasks, and users
- **WHEN** an admin or PM supplies `search`
- **THEN** only entries whose project name, task title, user display name, or user email contains the search text contribute to report rows and summary totals
- **AND** the match is case-insensitive

#### Scenario: Report rows are paginated by top-level group

- **GIVEN** the filtered aggregate result has more top-level groups than the requested limit
- **WHEN** an admin or PM supplies `page` and `limit`
- **THEN** the response includes only leaf rows belonging to the requested page of top-level groups
- **AND** the response metadata reports the total top-level group count and total pages for the filtered result set

#### Scenario: Paginated subtrees are complete

- **GIVEN** a multi-level grouping request where a top-level group has many nested leaf rows
- **WHEN** an admin or PM requests a page that includes that top-level group
- **THEN** the response contains every leaf row of that top-level group
- **AND** no leaf row of an included top-level group is deferred to another page

#### Scenario: Report summary ignores pagination

- **GIVEN** the filtered aggregate result spans multiple pages
- **WHEN** an admin or PM requests a page of the report
- **THEN** the summary totals reflect all filtered matching entries
- **AND** the summary totals are not limited to the current page rows
