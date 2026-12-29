# Proposal

## Why

[GiTiempo #676](https://github.com/ITSUA-team/GiTiempo/issues/676) asks to remove the mandatory archive step when an organization has no projects. Today both Projects and the API require archiving even a newly created empty organization.

## What Changes

- Enable **Delete permanently** for an active organization with zero projects and reuse the existing confirmation dialog. Confirmation deletes it directly without an archive request.
- Remove a confirmed deletion from Projects even if reloading the list fails. Keep late responses from affecting another workspace visit or a replacement dialog.
- Keep deletion disabled and reject direct requests until archival if any project belongs to the organization, even if all projects are archived.
- If the server reports that an active organization has gained a project, block repeat deletion until a fresh organization read establishes eligibility. Refresh the workspace total alongside the organization's count, project rows and statistics.
- Preserve archived deletion behavior and verify that both direct project links and invoiced time entries protect invoice snapshots.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `admin-projects-page` — Apply the same deletion eligibility in Manage and in the confirmation dialog.
- `workspace-organization-management` — Narrow the archive prerequisite in **Organization Delete Cascades Permanently**, introduced by the pending `admin-projects-organization-workspaces` change. Sync that requirement before syncing this delta.

## Impact

The admin frontend and backend change together. For workspace admins, `DELETE /organizations/{id}` will return the existing success response instead of a conflict for active empty organizations. Update the endpoint description and Projects guidance. Authentication, roles, request and response schemas, database structure, archive and unarchive behavior remain unchanged.
