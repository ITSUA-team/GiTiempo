# Proposal

## Why

[GiTiempo #677](https://github.com/ITSUA-team/GiTiempo/issues/677) leaves admins unable to undo organization archival from Projects. The archived organization also blocks reactivation of individual projects, so an accidental archive can prevent work across the entire organization.

## What Changes

- Offer **Unarchive** in the selected archived organization's Manage menu on desktop and mobile for Manual, External and Allowed organizations.
- Confirm the organization and affected project and task counts. State explicitly that even items archived separately before the organization will become active.
- Restore the organization, all its projects and all their tasks in one admin-only operation. Apply the same rule to existing archives and future ones, without tracking archive history.
- Preserve stopped timers, time entries, invoices, assignments, organization classification, GitHub policy and installation state, project visibility and tracking modes.
- Keep available original project names. Resolve collisions deterministically with the existing numbered suffix convention, checking each final name after shortening it to fit. Report only actual renames.
- Refresh Projects without losing selection or filters. Invalidate Organizations, Projects, Dashboard and Reports for the initiating user, role and workspace after success. Isolate late responses from subsequent visits. Repeated requests for an active organization change nothing on the server.

## Capabilities

### New Capabilities

- `workspace-organization-management` — Add the unarchive operation to the organization lifecycle introduced by the pending `admin-projects-organization-workspaces` change. Reuse that capability path, which is still absent from the baseline specs.

### Modified Capabilities

- `admin-projects-page` — Add the organization-level action, confirmation, retry and refresh behavior to the existing Projects page.

## Impact

The API, shared Zod contracts, generated OpenAPI and admin-web change together. Add `POST /organizations/{id}/unarchive` and supply the missing inactive-task count for confirmation. Reuse workspace admin authorization. Authentication, standalone project and task actions, user-web and database structure remain unchanged. No migration or bulk reactivation at deployment is required.
