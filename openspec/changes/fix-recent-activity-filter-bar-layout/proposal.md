# Proposal

## Why

GitHub issue #691: the admin Dashboard → Recent Activity filter bar places every control (type, date range, project, user, search, sort, clear) in a single desktop row with fixed widths. Long values truncate with ellipses (`Last 30 d...`, `ITSUA-team/Ke...`, `Andrii Kokhane...`) even while horizontal space remains available, making projects and members hard to distinguish at a glance. The issue's approved reference layout fixes this by splitting the bar into two rows and giving the wide selectors room.

## What Changes

- Reorganize the desktop (≥640px) Recent Activity filter bar into two rows per the issue #691 reference:
  - Top row: the `Search activity...` input on the left, the sort dropdown (`Newest first`) and the `Clear filters` action right-aligned.
  - Bottom row: labeled filter controls `Type`, `Date`, `Projects`, `Users` with flexible widths so long project and user names fit without premature clipping.
- The `Projects` and `Users` selectors (and `Date` where practical) expand to use the available container width instead of the fixed 190px/150px that clips today.
- Bottom-row selects gain leading icons from the reference (tag, calendar, folder, person).
- `Clear filters` on this surface renders with the shared text-button reset used by every other admin surface (brand label with a leading × icon, no border or background fill).
- PM role keeps the user filter hidden; the remaining three labeled controls stretch across the full row width.
- Mobile (<640px) filter layout, result count, no-match message, empty state, and feed rows are unchanged.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `admin-dashboard-page`: the desktop Recent Activity filter bar requirement changes from a single wrapping unlabeled row to the two-row labeled layout with flexible selector widths, and the Recent Activity reset requirement changes its desktop placement and control style to the shared text-button reset with a leading × icon.

## Impact

- **Layer**: frontend only (`apps/admin-web`). No backend, contract, auth, database, migration, or OpenAPI changes.
- `apps/admin-web/src/components/dashboard/DashboardRecentActivityFeed.vue` is reorganized (two desktop rows, labels, leading icons, flexible widths) with its component specs updated.
- `apps/admin-web/src/components/ClearFiltersButton.vue` keeps its single shared text-button contract for every admin surface and adds a leading × icon before the label; no surface-scoped variant is introduced.
- `docs/ui/pages-admin.md` Dashboard filter-bar bullets are updated to the new two-row layout.
- Reference: GitHub issue #691 attachment (approved layout mock). No `.pen` frame exists for this layout yet; the issue attachment is the parity reference.
