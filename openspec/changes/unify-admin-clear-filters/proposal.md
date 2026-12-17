# Proposal

## Why

GitHub #634 reports duplicate resets on Dashboard, inconsistent styling on Time Entries and no reset for matching invoices. Members, Projects and Reports also need a way to clear discovery filters without losing their current context.

## What Changes

- Offer exactly one active-only **Clear filters** action alongside each of the six admin filter surfaces, using Dashboard's brand-text appearance on desktop and mobile.
- Keep the action available when filtered results are empty or a request fails with controls still present. Keep Retry and contextual navigation distinct.
- Share presentation through an admin-local ClearFiltersButton. Each feature retains its own defaults, permissions, editing guards, sorting, pagination and request behavior.
- Separate Reports table clearing from New report. Preserve the date window, grouping, collapsed groups, saved preset, and all #472 behavior. Clear selected organizations and projects through the report query cache, keeping the other table filters local.
- Document and design the responsive states, then verify them with component, integration and real-page checks.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `admin-pages` defines the common reset behavior and Reports table scope.
- `admin-dashboard-page` ensures one activity reset, including sort and zero matches.
- `admin-time-entries-page` clears entry filters within the selected project.
- `admin-invoices-page` exposes a reset across list states within the selected group.
- `admin-members-page` clears member discovery filters under existing editor guards.
- `admin-projects-page` clears project discovery filters and returns to page one within the selected organization context.

## Impact

Admin frontend, its tests, UI documentation and relevant Pencil frames. No backend, API contract, authentication, persistence, shared theme or user SPA changes. Form lookups, navigation redesigns and unrelated refactoring are outside scope.
