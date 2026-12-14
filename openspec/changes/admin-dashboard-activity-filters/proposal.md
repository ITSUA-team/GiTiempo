# Proposal

## Why

The Admin Dashboard "Recent Activity" card only offers a binary "View all activity" / "Show less" toggle. With dozens of activity rows spanning invites, member activity, project updates, and time entries, an admin cannot quickly narrow down to "what happened today on project X" or "show me only invite activity from last week." GitHub issue #466 asks for at least date, project, and user filters so admins can rapidly surface relevant activity instead of scrolling through an unfiltered feed.

## What Changes

- Add a compact filter bar above the recent activity feed with:
  - **Type filter** (MultiSelect, chips): Invite, Member, Project, Time — filter by activity type
  - **Date range filter** (Select, presets): Any time, Today, Last 7 days, Last 30 days, This month — filter by activity timestamp
  - **Project filter** (Select with clear): filter rows associated with a specific project — populated from already-fetched project list
  - **User filter** (Select with clear): filter rows associated with a specific user — populated from already-fetched members (time rows are excluded from the user filter because the grouped report carries no per-user identity)
  - **Text search** (InputText): free-text search within activity descriptions
- Add a **sort control** (Select): Newest first (default), Oldest first, By type (grouped)
- Enrich the client-side activity row view model with optional structured fields (`projectId`, `projectName`, `userId`, `userDisplayName`, `userEmail`) so project and user filters can match rows without parsing free-text
- Add a **result count** indicator ("X of Y activities") and a **Clear filters** action
- The existing "View all activity" / "Show less" expand-collapse behavior continues to work on the filtered result set — when filters reduce the row count below the 5-row preview limit, the expand button is hidden
- All filtering and sorting happen client-side on already-derived rows — no new API endpoints, no shared contract changes, no database migrations
- PM role: project, date, type, and text filters remain available; user filter is hidden when member/invite data is not loaded (PM-safe)

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `admin-dashboard-page`: The "Recent Activity Uses Design Feed" requirement gains new scenarios for client-side filter controls (type, date range, project, user, text search), sort direction, result count, clear-filters action, and enriched row view model. The expand-collapse scenario is updated to interact with the filtered result set. The "uses existing endpoints only" constraint is preserved — no new endpoints or contracts are introduced.

## Impact

- **Layer affected**: frontend (admin-web) only
- **Contracts**: no shared contract changes — the enriched fields are client-side view-model additions, not API response changes
- **Authentication**: no changes
- **Affected code**:
  - `apps/admin-web` — dashboard activity feed component, activity composables, view model, constants
  - `openspec/specs/admin-dashboard-page/spec.md` — spec delta
  - `docs/ui/pages-admin.md` — dashboard section updated to document filter/sort behavior
- **Design file**: `GITiempo.pen` — all three Admin Dashboard frames now include the filter bar (type, date, project, user, search, sort, clear filters) and result count between the "Recent Activity" title and the activity feed list, using existing design tokens (`$color-surface`, `$color-divider`, `$color-text-muted`, `$color-brand`, `$radius-sm`)
- **GitHub issue**: #466
