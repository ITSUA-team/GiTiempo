# API Endpoints

REST API contract for GI Tiempo. All endpoints return JSON. Authentication via `Authorization: Bearer <access_token>` header unless noted otherwise.

**Base path:** `/`

---

## 1. Authentication

| Method | Path            | Auth | Role | Description                                              |
| ------ | --------------- | ---- | ---- | -------------------------------------------------------- |
| POST   | `/auth/login`   | None | —    | Exchange Firebase ID token for JWT access/refresh tokens |
| POST   | `/auth/register` | None | —    | Request a registration email; enqueues verification delivery (202, no session) |
| GET    | `/auth/registration/verification/:token` | None | — | Preview a pending registration verification (read-only, does not consume the token) |
| POST   | `/auth/complete-registration` | None | — | Complete registration from an emailed verification token and issue API tokens |
| POST   | `/auth/refresh` | None | —    | Exchange refresh token for new access/refresh pair       |
| POST   | `/auth/switch-workspace` | JWT | Any | Switch the authenticated session to another workspace membership and issue a fresh token pair |
| POST   | `/auth/logout`  | JWT  | Any  | Invalidate current refresh token                         |

**POST /auth/login** body: `{ firebaseIdToken: string, googleIdToken?: string }`
**POST /auth/register** body: `{ email: string }` — responds `202` with an empty body
**GET /auth/registration/verification/:token** response: `{ email: string, expiresAt: string }` (`expiresAt` is an ISO date-time)
**POST /auth/complete-registration** body: `{ token: string, fullName: string, workspaceName: string, password: string, ownerAcknowledgement: true }` — returns the token-pair response
**POST /auth/refresh** body: `{ refreshToken: string }`
**POST /auth/switch-workspace** body: `{ refreshToken: string, workspaceId: string }`

`POST /auth/login` accepts only a verified Firebase identity. A first successful Google sign-in (`firebase.sign_in_provider = google.com` and a verified email) creates one personal foundation atomically when that local user has no workspace memberships: local user if needed, a workspace named exactly `Workspace`, its default settings, and an `admin` membership, followed by the normal token pair. It does not infer marketing or workspace-email consent. Repeating the login, including concurrent requests, reuses that same foundation. A user with memberships receives a session for the earliest `joined_at` membership (then workspace ID); refresh never provisions another workspace. The narrow exception for another provider without membership is authenticated recovery of its original manual-registration reservation by the exact reserved Firebase UID; ordinary password login does not provision a workspace.

Email-only account adoption requires proof that the incoming identity and the existing account own the same normalized verified email. A local email value, pending invitation, or creation reservation is insufficient. An unverified password account cannot be adopted by a different Google/GitHub identity merely presenting that email: the API returns `identity_proof_required` without an application session or identity binding. Existing immutable subject/provider ownership and conflicting-owner rejection remain in force.

If a verified Firebase token authenticates through Google but lacks verified email, the optional `googleIdToken` can supply the incoming email proof. The API independently verifies its Google signature, issuer, configured `GOOGLE_OAUTH_CLIENT_IDS` audience/authorized party, expiry, issued-at and verified-email claims, and requires its Google subject to match the signed Firebase Google identity. A conflicting present email is rejected. The live Firebase identity must remain enabled and retain that provider subject; a missing live top-level email is allowed only with this paired proof. An empty audience allowlist disables the fallback. Client profile email and OAuth access tokens are not email-ownership proof. Neither ID token is logged or persisted. Existing-account proof, canonical claims and token-pair responses remain unchanged; Firebase-only callers remain supported.

`POST /auth/register` is step 1 of the manual first-workspace-owner flow. It accepts only an email address and durably enqueues the verification delivery; the answer is a uniform `202 Accepted` with no body, independent of account state, and enqueue failures surface as the generic `registration_service_unavailable` error. Delivery happens off the response path through the registration email worker, so the verification email may arrive later. Existing-workspace member onboarding remains invite-only; the User SPA `/register` flow must not reuse `/invites/accept` for first-workspace-owner creation. Workspace display names are not unique: `Workspace` and any manually entered name may be used by multiple workspaces, and rename keeps the workspace ID stable.

The emailed link carries a single-use completion token. `GET /auth/registration/verification/:token` previews the pending verification without consuming it: it returns the verified address and the link expiry so the completion page can pre-fill and warn, and every unusable token — unknown, malformed, expired, consumed, or superseded — fails with the same generic `invalid_verification_token` response. `POST /auth/complete-registration` is step 2: it claims the token atomically inside the same transaction that provisions the Firebase identity, local user, workspace, owner membership, and returns the normal token pair. The registration email comes only from the claimed verification record — no request field can substitute it. A successful completion marks the token consumed; a failed attempt rolls the claim back, leaving the link reusable for a retry. Re-submitting the same address supersedes the verification record in place (gated by the per-address resend cooldown) and kills the previously issued token.

Completion commits a registration identity reservation containing the exact generated Firebase UID and the validated non-secret foundation data (names and explicit owner acknowledgement) in its own transaction before requesting Firebase creation. It never stores the password. A provider timeout or unknown outcome returns `503` with `registration_service_unavailable` and retains the reservation — keeping its recovery trail (compensation, late Firebase outcomes, operator resolution) — without granting a session. Known failures clean up only the attempt's own unadopted identity; uncertain deletion retains provenance.

Successful workspace switching rotates the current refresh-token session into the selected workspace and returns the same token-pair response shape as login/refresh: `{ accessToken, refreshToken, accessTokenExpiresIn }`. The backend must reject target workspaces where the caller does not have an existing membership with `403 Forbidden`.

Expected frontend-visible registration error codes: `email_registered_elsewhere`, `invalid_verification_token`, `invalid_workspace_name`, `weak_password`, `rate_limited`, and `registration_service_unavailable`. These are returned in the standard error response `code` field; `error` remains the HTTP-category label. `duplicate_email` is retired for API responses: register answers uniformly, and a duplicate at completion returns `email_registered_elsewhere` to a valid-token holder only. `workspace_name_unavailable` remains retired because display names are intentionally reusable.

Per-endpoint registration error responses:

- `POST /auth/register`: `400` invalid registration email, `429` too many registration attempts, `503` `registration_service_unavailable`.
- `GET /auth/registration/verification/:token`: `400` `invalid_verification_token`, `429` too many verification preview attempts.
- `POST /auth/complete-registration`: `400` (`invalid_verification_token`, `email_registered_elsewhere`, `invalid_workspace_name`, or `weak_password`), `429` too many registration completion attempts, `503` `registration_service_unavailable`.

---

## 2. User Profile

| Method | Path        | Auth | Role | Description                               |
| ------ | ----------- | ---- | ---- | ----------------------------------------- |
| GET    | `/users/me` | JWT  | Any  | Get current user profile + workspace role |
| GET    | `/users/me/workspaces` | JWT | Any | List the authenticated user's accessible workspace memberships |
| PATCH  | `/users/me` | JWT  | Any  | Update display name, avatar (setting an avatar stops identity sync from replacing it) |

**GET /users/me/workspaces** response: `{ items: Array<{ workspaceId: string, workspaceName: string, role: "admin" | "pm" | "member", isCurrent: boolean }> }`

- The user record tracks whether its avatar is owned by the identity provider or by the member. Login and invite sync fill or refresh the avatar from the verified Firebase `picture` claim only while it is provider-owned, and never clear it when a sign-in carries no picture.
- `PATCH /users/me` with a non-null `avatarUrl` makes the avatar member-owned, so later logins leave it alone. Sending `avatarUrl: null` clears it and returns ownership to the provider, letting the next login refill it. The ownership marker is internal and is not part of the public user contract.

---

## 3. GitHub Connection

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/auth/github/start` | None | Start user/admin/extension OAuth sign-in; request `user:email read:org read:project`. |
| GET | `/auth/github/callback` | Browser binding | Dispatch signed sign-in state or opaque `account_link.*` state without fallback. |
| POST | `/auth/github/session` | Single-use handoff | Commit the identity/OAuth grant and issue the unchanged token pair after initiator proof. |
| GET | `/github/connection` | JWT | Identity metadata, OAuth status/scopes, separate capabilities and server-derived disconnect eligibility. |
| GET | `/github/account/auth-url` | JWT | Start OAuth account linking with PKCE, user/session binding and generation; fixed Profile return. |
| GET | `/github/auth-url` | JWT | Authorize personal GitHub App data access for the already linked GitHub identity. |
| GET | `/github/callback` | Opaque App state | Complete personal App authorization; reject a different GitHub ID. |
| DELETE | `/github/connection` | JWT | Full personal unlink; HTTP 200 with `{disconnected:true,providerRevocation:"confirmed"|"unconfirmed"|"not_required"}`. |

`GET /github/connection` keeps `status: connected | disconnected` and safe `account` metadata. `oauth.status` is `not_authorized | authorized | reauthorization_required`; `missingScopes` contains known requested scopes only. `capabilities.organizationDiscovery` and `capabilities.personalData` independently report `ready | authorization_required | permission_required`. `disconnect` is `allowed | alternative_signin_required | verification_unavailable`. Workspace installations use their existing workspace endpoints.

Account-link clients include credentials on the auth-URL request: the API sets an encrypted, HttpOnly, SameSite=Lax session-binding cookie scoped to `/auth/github` for ten minutes. The callback validates the initiating session and active membership; logout invalidates pending authorization generations. GitHub sign-in keeps browser nonce and extension challenge/verifier behavior and configured destinations, but the callback only stages an encrypted candidate: it never creates a local user, workspace, membership, OAuth link, grant, or session. `POST /auth/github/session` performs the single-use proof exchange and atomically persists the selected identity/OAuth grant, provisions a personal foundation when the resolved user has no memberships, and issues the token pair. A linked immutable GitHub ID resolves first; otherwise only GitHub-verified emails may resolve an existing user or form a new candidate. Invalid, replayed, stale-generation, disconnected, or failed proof exchanges leave no durable candidate account or partial OAuth/session state.

The Profile callback uses `github=connected` or `github=error&code=<safe-code>`. Ownership conflict and identity mismatch do not expose another person's details. Disconnect checks an enabled Firebase account with supported password or Google sign-in on the server, including a fresh check on DELETE. Failure to verify prevents mutation. Successful unlink preserves current GiTiempo sessions, workspace/history data and installations. `unconfirmed` warns that local unlink succeeded but provider revocation could not be confirmed.

---

## 4. GitHub Data

| Method | Path                                                         | Auth | Role | Description                               |
| ------ | ------------------------------------------------------------ | ---- | ---- | ----------------------------------------- |
| GET    | `/github/organizations`                                      | JWT  | Any  | List current user's OAuth-visible active GitHub organizations before App installation for admin workspace allow-list setup; this is not filtered by the workspace allow-list |
| GET    | `/github/owners?type=all\|personal\|organization`           | JWT  | Any  | List GitHub owners available for browsing; organization owners are filtered by the workspace allow-list |
| GET    | `/github/projects?ownerType=personal\|organization&owner=<login>` | JWT  | Any  | List GitHub Projects (V2) for an owner scope |
| GET    | `/github/repos?ownerType=personal\|organization&owner=<login>` | JWT  | Any  | List repositories for an owner scope      |
| GET    | `/github/projects/:projectId/issues`                         | JWT  | Any  | List issues in a GitHub Project           |
| GET    | `/github/repos/:owner/:repo/issues`                          | JWT  | Any  | List issues in a GitHub repository        |

**Prerequisites:** Organization setup uses OAuth `read:org`; private owners/repositories/issues/Projects browsing and imports use the retained personal GitHub App grant. No token-family fallback is permitted. Installation-backed timer verification uses workspace installation tokens independently.

---

## 5. Projects

| Method | Path                           | Auth | Role     | Description                                                                                                                                      |
| ------ | ------------------------------ | ---- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/projects`                    | JWT  | Any      | List visible workspace projects with `description`, `visibility`, derived `source`, `totalSeconds` from completed time entries, and assigned members. |
| POST   | `/projects`                    | JWT  | Admin/PM | Create a provider-neutral project with optional `description`. PM creators are automatically assigned to the created project.                     |
| GET    | `/projects/management-summary` | JWT  | Admin/PM | Get management counts: `activeProjects`, `privateProjects`, and `publicProjects`.                                                                |
| GET    | `/projects/my-summary`         | JWT  | Any      | Get personal summary: `visibleProjects`, `trackedHoursWeek`, and `trackedHoursMonth`.                                                            |
| GET    | `/projects/:id`                | JWT  | Any      | Get project details when visible, including detail summaries for provider, tracked time, and assigned members, plus the `hasExistingTasks`/`hasExistingTimeEntries` record-existence indicators. Admins can read all workspace projects, including archived ones. |
| PATCH  | `/projects/:id`                | JWT  | Admin    | Update project metadata (name, description, color, visibility, default billable value, rounding step) and archive/unarchive via `isActive` for any workspace project, including archived ones. Non-admins cannot update projects: a PM or member sees `403` on a visible project and `404` on an unassigned private or inactive one. Renaming a GitHub-associated project is refused with `422` (casing-only changes included); repeating the project's unchanged name skips the active-name conflict check; restoring an archived GitHub project onto a name an active project holds returns `409` naming the conflicting project instead of auto-renaming. |
| POST   | `/projects/:id/billable-default/backfill` | JWT | Admin | Backfill existing tasks and/or existing time entries from the project's saved billable default; returns `tasksUpdated` and `timeEntriesUpdated` counts. Works for archived projects too. |

`GET /projects` derives `source` as `manual | github` from `project_external_refs`; it is not stored on `projects`.

Project time totals are exposed in seconds. `totalSeconds` is derived from completed time entries by summing `duration_seconds` through project tasks and returning zero when no completed entries exist.

`GET /projects/:id` returns the list-level project fields plus `providerSummary`, `trackedSummary` (`totalSeconds`, `billableSeconds`, `billableShare`, `lastActivityAt`), `assignedMembersSummary` (`count`, up to three `previewMembers`, `remainingCount`), and the `hasExistingTasks`/`hasExistingTimeEntries` booleans. The booleans report whether the project has existing downstream records so a consumer can decide whether an existing-record backfill applies; they are computed regardless of the project's active state, so an archived project reports its existing tasks and time entries to an admin. Only full-project-scope detail responses include them — own-time responses omit them.

Admins see all workspace projects. Non-admins see active public projects plus active assigned projects; private projects require assignment.

**PATCH /projects/:id** requires the workspace Admin role: a PM or member attempting an update receives `403` when the project is visible to them and `404` for an unassigned private or an inactive project; derived own-time visibility grants no project update authority. Admins may archive or unarchive with `{ isActive: true | false }` for any workspace project, including archived ones.

Name handling on update: the update schema carries no client-declared provider field, and the project's GitHub association is always derived from the stored external ref. A `name` different from the stored name — casing-only changes included — is refused with `422` and no project field is modified. A `name` that case-insensitively equals the stored name is treated as unchanged: the active-name conflict check and auto-rename are skipped (an archived project saves cleanly with its unchanged name even when an active project holds that name) while the requested casing is still stored for non-GitHub projects. The skip never applies to restoration: reactivating with `isActive: true` always runs the restore name handling. Restoring an archived GitHub project onto a name an active project holds returns `409` naming the conflicting project and asking that it be renamed first — no auto-rename, no partial restore, the project stays archived. Non-GitHub restores keep the existing semantics: an omitted name is auto-renamed with a `(2)` suffix to avoid the conflict, an explicitly supplied available name is kept, and an explicitly supplied conflicting name — including the project's stored name while an active project holds it — returns `409`.

**POST /projects/:id/billable-default/backfill** body: `{ updateTasks?: boolean, updateTimeEntries?: boolean }` with at least one record type requested. The endpoint re-applies the project's saved `defaultBillableForTasks` to each existing task's billable default and/or each linked time entry's `isBillable` and returns `{ tasksUpdated, timeEntriesUpdated }`. It follows the same admin-only policy as the project PATCH (`403`/`404` for PMs and members) and also works for archived projects.

Summary tracked hours use completed entries, UTC ISO week windows, and UTC calendar month windows.


---

## 6. Project Assignments

| Method | Path                                | Auth | Role  | Description                                       |
| ------ | ----------------------------------- | ---- | ----- | ------------------------------------------------- |
| GET    | `/projects/:id/assignments`         | JWT  | Admin | List user assignments for a project               |
| POST   | `/projects/:id/assignments`         | JWT  | Admin | Assign a non-admin (`pm` or `member`) user to project |
| DELETE | `/projects/:id/assignments/:userId` | JWT  | Admin | Remove a `pm` or `member` assignment from project |

Assignments grant non-admin access to private projects and to any assigned active projects. Admins have implicit access to all workspace projects and do not need assignment rows.

---

## 7. Tasks

| Method | Path                       | Auth | Role | Description                                                                                      |
| ------ | -------------------------- | ---- | ---- | ------------------------------------------------------------------------------------------------ |
| GET    | `/projects/:id/tasks`      | JWT  | Any  | List active tasks for a visible active project by default. Private projects require assignment for non-admin users. |
| GET    | `/projects/:id/github/issues` | JWT | Any | List GitHub repository issues for a visible GitHub-backed project using the connected GitHub account. |
| POST   | `/projects/:id/tasks`      | JWT  | Any  | Create a provider-neutral task in a visible active project.                                      |
| GET    | `/tasks/:id`               | JWT  | Any  | Get task details when the user has visibility to the task's project.                             |
| PATCH  | `/tasks/:id`               | JWT  | Any  | Update task (title, status, isActive) when the user has visibility to the task's active project. Closing a task stops currently running timers for that task. |
| DELETE | `/tasks/:id`               | JWT  | Any  | Permanently delete a visible task only when it has no related time entries.                      |
| POST   | `/tasks/from-github`       | JWT  | Any  | Create or reuse a local task for a selected GitHub issue in a visible GitHub-backed project.     |
| POST   | `/projects/:id/tasks/sync` | JWT  | Any  | Trigger task sync from the project's configured external provider refs.                          |

**DELETE /tasks/:id** returns `204 No Content` when the task has no related time entries. If any time entry references the task, the backend returns `409 Conflict` with an explanatory message. Task responses do not include `canDelete`, `hasTimeEntries`, or other delete-eligibility metadata; clients must handle a rejected delete attempt.

**PATCH /tasks/:id** with `status: "closed"` makes the task unavailable for future manual entries and timer starts. If any users currently have running timers on that task, the backend ends those entries at the close timestamp, computes positive `durationSeconds`, and clears them from `GET /time-entries/current` responses.

**GET /projects/:id/github/issues** query: `limit?`, `state?`, `pageToken?`, `q?`

- Requires the project to be visible and GitHub-backed.
- Uses the caller's connected GitHub account to browse the mapped repository; the client does not send repository identity separately.

**POST /tasks/from-github** body: `{ projectId: string, issueNumber: number }`

- Requires the project to be visible and GitHub-backed.
- Verifies the selected open issue through the caller's connected GitHub account before creating or reusing the local task mapping.
- Rejects closed GitHub issues instead of creating local tasks for work that cannot be tracked.
- Uses provider data as the source of truth for the issue title and repository identity.

---

## 8. Time Entries

| Method | Path                                    | Auth | Role | Description                                                                                        |
| ------ | --------------------------------------- | ---- | ---- | -------------------------------------------------------------------------------------------------- |
| GET    | `/time-entries`                         | JWT  | Any  | List current user's time entries (filterable by date, project, task, task-title search)            |
| POST   | `/time-entries`                         | JWT  | Any  | Create manual time entry (start/end)                                                               |
| GET    | `/time-entries/:id`                     | JWT  | Any  | Get time entry details                                                                             |
| PATCH  | `/time-entries/:id`                     | JWT  | Any  | Update own time entry (task, description, times, billable)                                         |
| DELETE | `/time-entries/:id`                     | JWT  | Any  | Delete own time entry                                                                              |
| GET    | `/time-entries/current`                 | JWT  | Any  | Get the authenticated user's currently running timer across workspaces, if any                      |
| POST   | `/time-entries/timer/capability`        | JWT  | Any  | Read-only tracking preflight for canonical GitHub issue context; returns scope or a safe denial reason |
| POST   | `/time-entries/timer/start`             | JWT  | Any  | Start timer against an existing task                                                               |
| POST   | `/time-entries/timer/start-from-github-reference` | JWT | Any | Start from strict browser issue context; managed delegation or atomic external reference recording |
| POST   | `/time-entries/timer/start-from-github` | JWT  | Any  | Legacy managed GitHub start; requires verified workspace installation and existing authorized managed mapping |
| POST   | `/time-entries/timer/stop`              | JWT  | Any  | Stop the authenticated user's running timer across workspaces; supports conditional identity checks |

**GET /time-entries** query: `page?`, `limit?`, `dateFrom?`, `dateTo?`, `projectId?`, `taskId?`, `search?`

Time entry responses include safe display summaries for `project`, `task`, `user`, and `workspace` plus the corresponding ids. The `workspace` summary is `{ id: string, name: string }` and is required so clients can label running timers that belong to a different workspace than the active session workspace.

**POST /time-entries** body: `{ taskId: string, startedAt: string, endedAt: string, description?: string | null, isBillable?: boolean }`

- Creates a completed manual time entry, not a running timer.
- `taskId` must reference a visible active open task; closed or inactive work is rejected with `422 Unprocessable Entity`, while invisible private work remains `404 Not Found`.
- `startedAt` and `endedAt` are ISO 8601 datetimes.
- `endedAt` must be later than `startedAt`.
- `isBillable` defaults to `true` when omitted.

**PATCH /time-entries/:id** body: `{ taskId?: string, startedAt?: string, endedAt?: string, description?: string | null, isBillable?: boolean }`

- Completed entries may update `taskId`, `startedAt`, `endedAt`, `description`, and `isBillable`.
- Running entries may update `taskId` and `description` only; `startedAt`, `endedAt`, and `isBillable` still require stopping the timer first.
- `taskId` may be changed to move the entry to another visible active open task; closed or inactive targets are rejected with `422 Unprocessable Entity`, while invisible private targets remain `404 Not Found`.
- If both `startedAt` and `endedAt` are provided, `endedAt` must be later than `startedAt`.

**POST /time-entries/timer/start** body: `{ taskId: string, description?: string | null }`
**POST /time-entries/timer/start-from-github** body: `{ githubRepo: "org/repo", issueNumber: number, githubProjectId?: string }`
**POST /time-entries/timer/start-from-github-reference** body: `{ githubRepo: "org/repo", issueNumber: number, issueTitle: string, issueUrl: "https://github.com/org/repo/issues/123" }`

**POST /time-entries/timer/capability** accepts the same strict issue-context body and returns `{ canStartTracking: boolean, accessScope: "project" | "own-time" | null, reason: string | null }`. Allowed results have a null reason; denied results have a safe reason and null scope. The read-only preflight creates no projects, tasks, references, or entries and returns no protected mapping metadata. External reference tracking remains available to active workspace members without GitHub setup. Managed targets retain their authorization and installation checks. The extension refreshes this issue-bound capability before enabling Start; the start endpoint independently rechecks authorization at the write boundary.

- This strict request rejects unknown fields, unsafe/non-positive numbers, missing/overlong/control-character titles and nonmatching URLs. It accepts canonical direct HTTPS `github.com` URLs only; no queries/fragments, board URLs, credentials, port, or caller-supplied authority. Session workspace and fresh active membership determine the destination.
- Existing issue identity wins over repository identity. Managed mappings delegate to installation-backed authorization with no fallback after denial. Legacy `/start-from-github` rejects external mappings before provider access.
- Missing/external mappings atomically create/reuse a private external project and exact issue task, preserving IDs/title/state/defaults/history. Context is user-supplied, no GitHub request or provider verification occurs, and no GitHub link, customer App approval, assignment or admin toggle is required. Failed/conflicting starts roll back materialization.
- Project responses include `trackingMode`, nullable `referenceProvenance`, `accessScope: project | own-time`, and `capabilities.canManageTasks`; task responses include scope/capability. Own-time reads expose only exact tasks with owned entries and personal completed totals/activity, `members: []`, `assignedMembersSummary: null`, and no memberCount. Running entries grant visibility with zero completed duration. Management/report/export eligibility is separate.
- Manual entry creation/moves and saved external starts require current exact-task access. Last own entry deletion/move removes derived visibility; a fresh reference start can restore it. Shared task/project/billing/assignment mutations are denied for own-time-only access.


- `GET /time-entries/current` returns `{ timeEntry: TimeEntryResponse | null }`. It is user-global: it returns the caller's own running timer even when the entry belongs to a different workspace than the active JWT workspace claim.
- `/time-entries/timer/start` requires `taskId` to reference a visible active open task; closed or inactive work is rejected with `422 Unprocessable Entity`.
- Active workspace members can start timers on active open tasks in active public projects without a project assignment. The rule applies to manual tasks and saved GitHub-linked tasks regardless of personal GitHub connection state or issue assignee status. Saved starts for inaccessible private tasks return `404` without protected details.
- Managed GitHub starts and capability checks use the same public-project rule after workspace installation and issue verification. An ordinary member without access to a mapped private project receives `403 project_assignment_required` on a managed GitHub start.
- `/time-entries/timer/start` remains scoped to the active JWT workspace through task visibility. If the user already has any running timer in any workspace, it rejects with `409 Conflict` and leaves the existing running timer unchanged.
- `/time-entries/timer/start-from-github` creates or reuses the local GitHub issue mapping, but an existing closed mapped task is rejected with `422 Unprocessable Entity` and no running entry is created.
- `/time-entries/timer/stop` accepts an optional `{ expectedTimerId: string }` body. Current web and extension clients send the authoritative id; the API conditionally stops only that still-running entry and returns `409 Conflict` if it changed. A bodyless request remains temporarily supported for installed legacy extension builds and retains the previous user-global stop behavior. Both forms stop only the caller's own timer and can stop a timer from another workspace while preserving its original workspace identity in the response.

**GET /projects/:id/time-entries** query: `page?`, `limit?`, `dateFrom?`, `dateTo?`, `taskId?`, `search?`

---

## 9. Team Time Entries (read-only)

| Method | Path                         | Auth | Role | Description                                                                                                                                               |
| ------ | ---------------------------- | ---- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/projects/:id/time-entries` | JWT  | Any  | List entries within the resolved project scope, with optional task-title search. Own-time external access returns owned entries and totals only; explicit project access retains established team reads. |

### Administrative time entry management

All routes below require an active Admin or PM membership in the session workspace. Admins can manage every workspace project. PMs need an explicit assignment to the requested project, including public projects. Invoice-view permission is independent of this access.

| Method | Path | Input | Result |
| --- | --- | --- | --- |
| GET | `/management/projects` | `page`, `limit` | Manageable projects, including archived projects. Options include `id`, `name` and `isActive`. |
| GET | `/management/projects/:projectId/time-entry-members` | `purpose` (`filter` or `create`), optional `taskId` for create, `page`, `limit` | Distinct owners with `id`, `displayName` and `email`. Filter includes historical owners. Create includes current members eligible for the specified task or for at least one project task when omitted. |
| GET | `/management/projects/:projectId/time-entry-tasks` | Optional `userId`, `page`, `limit` | Distinct tasks with `id`, `title` and `defaultBillableForTimeEntries`. Without an owner, the list includes tasks trackable by at least one current workspace member. With an owner, it includes that owner's trackable tasks and returns `isOwnerAssigned` even on empty pages. |
| GET | `/management/projects/:projectId/time-entries` | `page`, `limit`, optional `userId`, `search`, `dateFrom` and `dateTo` | Individual records, including running and invoiced time. |
| POST | `/management/projects/:projectId/time-entries` | `userId` plus the manual-entry fields | 201 with a completed entry owned by the selected user. |
| PATCH | `/management/projects/:projectId/time-entries/:entryId` | At least one of `projectId`, `userId`, `taskId`, `startedAt`, `endedAt`, `description` and `isBillable` | 200 with the same entry ID and its resulting project, member and task. |
| DELETE | `/management/projects/:projectId/time-entries/:entryId` | None | 204. |

Lists return `items` and `meta` with `page`, `limit`, `total` and `totalPages`. Entry search matches partial task titles case-insensitively. The date filters apply to the start time, with an inclusive lower bound and exclusive upper bound.

A current workspace member explicitly assigned to an active project can track every active, non-closed task in it. Public-project access and exact-task access through previous time entries can make an unassigned member eligible, while `isOwnerAssigned` reflects explicit assignment.

The PATCH path always identifies the current project. To move an entry, send `projectId` and a `taskId` from the destination project. The caller must be able to manage both projects. Omit `userId` to keep the current owner, provided they can track the destination task. Omitted interval, description and billable values retain their stored values. An empty patch, a project change without `taskId`, or an invalid interval returns 400.

The server returns 401 for missing authentication, 403 for an insufficient workspace role and 404 for an out-of-scope project, entry or write destination task. If the requested projects and destination task are in scope but the entry is absent from the current project, administrative PATCH and DELETE include `time_entry_not_found` in the 404 response. A create-member lookup whose `taskId` is absent from the requested project returns an empty page. Creation and changes to project, owner or task require the resulting owner's current tracking access. The server rejects an ineligible owner or inactive work with 422. A completed, unlinked entry can receive interval, description or billable corrections with its existing project, owner and task, or be deleted, even after its owner's access ends or the work is archived.

Administrative PATCH and DELETE return 409 with `time_entry_running` when the timer must be stopped, or `time_entry_invoiced` when the entry belongs to an invoice in any status, including draft. These protections apply to this management API. Personal time-entry and timer routes follow the rules in section 8.

Administrative PATCH also returns 409 with `time_entry_concurrent_update` if concurrent edits prevent it from resolving an omitted member or task after three attempts. The client can retry the update.

---

## 10. Reports

| Method | Path                   | Auth | Role     | Description                                                                                                                                                                |
| ------ | ---------------------- | ---- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/reports/time`        | JWT  | Admin/PM | Aggregated time report. Filters: `projectId`, `userId`, `dateFrom`, `dateTo`. PM sees assigned projects only.                                                              |
| GET    | `/reports/time/export` | JWT  | Admin/PM | Export detailed CSV rows for matching report data. Uses the same filters, sorting parameters, and scope as `/reports/time`, but rows aggregate by project, task, and user. |

---

## 11. Invoices

| Method | Path            | Auth | Role     | Description                                |
| ------ | --------------- | ---- | -------- | ------------------------------------------ |
| GET    | `/invoices`     | JWT  | Admin/PM | List invoices (PM: assigned projects only, requires `canViewInvoices`) |
| POST   | `/invoices`     | JWT  | Admin/PM | Create invoice from eligible time entries (PM: requires `canViewInvoices`)  |
| GET    | `/invoices/defaults` | JWT  | Admin/PM | Get invoice defaults (currency, default hourly rate, rounding step) |
| GET    | `/invoices/eligible-entries` | JWT  | Admin/PM | Preview eligible time entries for a potential invoice (PM: requires `canViewInvoices`) |
| GET    | `/invoices/stats`            | JWT  | Admin/PM | Get invoice stats (counts by status, this month summary, PM: requires `canViewInvoices`) |
| GET    | `/invoices/:id` | JWT  | Admin/PM | Get invoice details (PM: requires `canViewInvoices`)                        |
| PATCH  | `/invoices/:id` | JWT  | Admin/PM | Revise invoice business data and status (PM: requires `canViewInvoices`)      |
| DELETE | `/invoices/:id` | JWT  | Admin    | Delete invoice                             |

**GET /invoices** query: `page?`, `limit?`, `projectId?`, `status?`, `dateFrom?`, `dateTo?`, `search?`, `groupId?`

- PMs see only invoices scoped to active public projects or private projects assigned to them. Workspace-wide invoices (no project scope) are admin-only.
- PMs must have `canViewInvoices = true` (set by an admin on the Members page); otherwise the endpoint returns `403`.

**GET /invoices/defaults**

- Returns workspace-level defaults for invoice creation: currency, default hourly rate, time rounding step and billing profile.
- Accessible to admins and PMs with `canViewInvoices`; members and PMs without that permission receive 403.
- Response: `{ currency: string, defaultHourlyRate: number | null, timeRoundingStepMinutes: number, billingProfile: InvoiceBillingProfile | null }`

**POST /invoices** body: `{ title: string, dateFrom: string (YYYY-MM-DD), dateTo: string (YYYY-MM-DD), projectId?: string, hourlyRate?: number, currency?: string, discountPercent?: number (0–100, step 0.01, default 0), notes?: string | null }`

- Creates an invoice from eligible time entries in the requested workspace, project, and date range.
- **Eligibility:** only completed, billable time entries with a finalized duration that are not already linked to another invoice are selected. Running, non-billable, and already-invoiced entries are excluded.
- **Atomicity:** entry selection, invoice insert, and `time_entries.invoice_id` association happen in a single transaction with `SELECT ... FOR UPDATE`, so concurrent requests cannot bill the same entry twice.
- **Totals:** `totalHours = SUM(duration_seconds) / 3600`, `totalAmount = totalHours × hourlyRate × (1 − discountPercent / 100)`. Both are stored as snapshot values at creation time.
- **Rate fallback:** when `hourlyRate` is omitted, the workspace `default_hourly_rate` is used. When `currency` is omitted, the workspace `currency` is used. If neither is configured and no rate is supplied, the request is rejected with `422`.
- PMs must scope invoice creation to a project they can see (active public project or private project assigned to them); workspace-wide invoices (no `projectId`) are admin-only.

**GET /invoices/eligible-entries** query: `dateFrom: string (YYYY-MM-DD), dateTo: string (YYYY-MM-DD), projectId?: string`

- Returns the set of completed, billable, not-yet-invoiced time entries matching the date range and optional project scope, along with computed total hours — without creating an invoice or modifying any data.
- PMs must scope the preview to a project they can see (active public project or private project assigned to them); a request without `projectId` from a PM is rejected with `403`.
- `dateTo` must be later than or equal to `dateFrom`; reversed bounds are rejected with a validation error.
- Response: `{ count: number, totalHours: number, entries: InvoiceTimeEntrySummary[], defaultHourlyRate: number | null, defaultCurrency: string | null }`
- Each entry summary includes `id`, `taskId`, `userId`, `userName`, `taskName`, `startedAt`, `endedAt`, `durationSeconds`, `isBillable`, `description`.

**GET /invoices/stats**

- Returns aggregate invoice counts grouped by status (`draft`, `sent`, `paid`) and a summary of invoices created in the current calendar month, scoped to the caller's visibility.
- The current month starts at midnight on its first day in the workspace's configured timezone, independently of the database session timezone.
- Admins see all workspace invoices; PMs see only invoices for active public projects or private projects assigned to them. Workspace-wide invoices (null `projectId`) are excluded from PM counts.
- Response: `{ byStatus: { draft: number, sent: number, paid: number }, thisMonth: { invoiceCount: number, projectCount: number, totalAmount: number, currency: string } }`
- `thisMonth.totalAmount` sums all currencies without conversion; the workspace default currency is returned for display purposes. The UI should note that totals are approximate when multiple currencies are present.

**PATCH /invoices/:id** body: `{ title?: string, status?: "draft" | "sent" | "paid", notes?: string | null }`

- Accepts business fields from invoice creation, reviewed `timeEntryIds`, nullable personal `groupId`, and `expectedRevision`. Totals and line links are recalculated atomically when billing inputs change. IDs, reference, workspace, creator and calculated totals remain read-only.
- All pairs of `draft`, `sent` and `paid` are supported. A stale `expectedRevision` or unavailable selected entry returns 409 without partial writes. Status changes preserve billed entry links; they do not send email or record a payment.

**DELETE /invoices/:id** (Admin only)

- Only `draft` invoices can be deleted, including invoices returned to Draft through the status selector. Deleting Sent or Paid invoices returns 409.
- Deleting a draft invoice unlinks its time entries via `time_entries.invoice_id` `ON DELETE SET NULL`, making them eligible for a later invoice. Time entries themselves are not deleted.

**Invoice list response** items include snapshot fields (`hourlyRate`, `currency`, `totalHours`, `totalAmount`, `discountPercent`), `status`, billing date range, optional `project` summary, and `timeEntryCount` (no `timeEntries` array in list items).

**Invoice detail response** (`GET /invoices/:id`) includes all list fields plus the `timeEntries` array with linked entry summaries.

**Eligible entries response** (`GET /invoices/eligible-entries`) returns `{ count, totalHours, entries, defaultHourlyRate, defaultCurrency }` where `entries` is an array of time-entry summaries with `userName` and `taskName` for display.

**Invoice stats response** (`GET /invoices/stats`) returns `{ byStatus: { draft, sent, paid }, thisMonth: { invoiceCount, projectCount, totalAmount, currency } }`.

**Time entry responses** include an `invoiceId` field (nullable) so clients can surface billed state.

---

## 12. Members (Workspace)

| Method | Path                | Auth | Role  | Description                  |
| ------ | ------------------- | ---- | ----- | ---------------------------- |
| GET    | `/members`          | JWT  | Admin | List workspace members       |
| PATCH  | `/members/:id/role` | JWT  | Admin | Update member role           |
| PATCH  | `/members/:id/permissions` | JWT | Admin | Update member permissions (`canViewInvoices`) |
| DELETE | `/members/:id`      | JWT  | Admin | Remove member from workspace |

**PATCH /members/:id/permissions** body: `{ canViewInvoices: boolean }`

- Admin-only. Toggles whether a PM member can view and manage invoices for their assigned projects.
- When `canViewInvoices` is `false`, the PM is denied access to all invoice endpoints (`/invoices`, `/invoices/:id`, `/invoices/stats`, `/invoices/eligible-entries`) with `403`.
- On the frontend, the PM's invoices nav item is hidden and the `/invoices` and `/invoices/:id` routes redirect to the forbidden page.
- The updated `canViewInvoices` value is reflected in `GET /users/me` and `GET /members` responses.

---

## 13. Invites

| Method | Path                   | Auth | Role  | Description                                                          |
| ------ | ---------------------- | ---- | ----- | -------------------------------------------------------------------- |
| GET    | `/invites`             | JWT  | Admin | List pending invites                                                 |
| POST   | `/invites`             | JWT  | Admin | Create invite (send email)                                           |
| POST   | `/invites/:id/resend`  | JWT  | Admin | Resend pending invite delivery without changing token or expiration  |
| DELETE | `/invites/:id`         | JWT  | Admin | Cancel pending invite                                                |
| POST   | `/invites/accept`      | None | —     | Accept invite by token: `{ token: string, firebaseIdToken: string, googleIdToken?: string }` |

`POST /invites/accept` returns `204 No Content` on success. Expected frontend-visible failure messages include `Invite not found` (`404`), `Invite has expired` (`410`), `Invite cannot be accepted` (`409`), `Invite email does not match identity` (`403`), and `User is already a workspace member` (`409`). The User SPA invite accept page must call this endpoint after Firebase sign-in and before calling normal app login for a first-time invited user. The optional bounded `googleIdToken` uses the same paired proof verifier as login before comparing the invited email. The live Google subject is rechecked under identity locks; its alias, membership and invite acceptance commit together. Rejected proof leaves them unchanged, and invitation-first acceptance creates no personal workspace. Neither identity credential is logged or persisted. Email/password account creation is not performed by the browser; invite delivery reserves/provisions the Firebase identity and sends Firebase password setup/reset link delivery. A pending invite never blocks a verified social user from receiving their own personal `Workspace`, and normal login never accepts that invitation implicitly; explicit acceptance later adds the invited membership. The API must not receive raw passwords.

`POST /invites/:id/resend` is admin-only and accepts no body. It returns the existing invite response on success after redelivering invite email content for the same pending invite token and expiration. It must reject missing, accepted, canceled, or cross-workspace invites with `404 Pending invite not found`, reject expired pending invites with `410 Invite has expired`, and return `503` with the delivery/Firebase failure message when resend cannot complete after the pending invite is found. Resend generates fresh Firebase password setup/reset link content for delivery, but it must not create a new invite row, extend expiration, or create workspace membership.

---

## 14. Workspace Settings

| Method | Path                  | Auth | Role  | Description                                             |
| ------ | --------------------- | ---- | ----- | ------------------------------------------------------- |
| GET    | `/workspace`          | JWT  | Any   | Get current workspace info                              |
| PATCH  | `/workspace`          | JWT  | Admin | Update workspace settings (name)                        |
| GET    | `/workspace/settings` | JWT  | Admin | Get workspace settings (currency, default hourly rate, time zone)  |
| PATCH  | `/workspace/settings` | JWT  | Admin | Update workspace settings (currency, defaultHourlyRate, timeZone) |
| GET    | `/workspace/github/organizations` | JWT | Admin | List workspace allowed GitHub organizations |
| POST   | `/workspace/github/organizations` | JWT | Admin | Add an allowed GitHub organization after validating it through the admin's connected GitHub account |
| DELETE | `/workspace/github/organizations/:organizationId` | JWT | Admin | Remove an allowed GitHub organization policy row |

**GET /workspace/settings** response includes `{ id, workspaceId, currency, defaultHourlyRate, timeZone, createdAt, updatedAt }`.

`GET /workspace` always returns the currently active workspace bound to the caller's active JWT session. It does not list alternate workspace memberships.

`PATCH /workspace` changes only the current workspace's display name. The name can duplicate another workspace name and the workspace ID does not change. The endpoint remains admin-only.

**PATCH /workspace/settings** body: `{ currency?: string, defaultHourlyRate?: number | null, timeZone?: string }`

- `timeZone` must be a valid IANA time-zone identifier such as `UTC` or `Europe/Kyiv`.
- `defaultHourlyRate` is a nullable workspace billing default for invoice creation; invoice records store their own hourly-rate snapshot after creation.

**GET /workspace/github/organizations** response: `{ items: Array<{ id, workspaceId, organizationLogin, createdAt, createdByUserId }> }`.

**POST /workspace/github/organizations** body: `{ organizationLogin: string }`. The backend validates the organization through the requesting admin's connected GitHub account before saving it. Recoverable GitHub connection or provider-access failures return a stable `code` and structured `recovery` payload for the admin Settings GitHub App access cards without exposing GitHub token material.

**DELETE /workspace/github/organizations/:organizationId** returns `204 No Content` on success and scopes removal to the current workspace.

---

## 15. Health & Metrics

| Method | Path       | Auth | Role | Description                            |
| ------ | ---------- | ---- | ---- | -------------------------------------- |
| GET    | `/health`  | None | —    | Health check (DB connectivity, uptime) |
| GET    | `/metrics` | None | —    | Prometheus-format metrics              |

---

## Common Query Parameters

| Parameter   | Used in                         | Description                             |
| ----------- | ------------------------------- | --------------------------------------- |
| `page`      | List endpoints                  | Page number (1-based, default: 1)       |
| `limit`     | List endpoints                  | Items per page (default: 20, max: 100)  |
| `dateFrom`  | Time entries, reports, invoices | Filter start date (ISO 8601)            |
| `dateTo`    | Time entries, reports, invoices | Filter end date (ISO 8601)              |
| `projectId` | Time entries, reports, invoices | Filter by project                       |
| `taskId`    | Time entries                    | Filter by task                          |
| `search`    | Time entries, invoices          | Text search filter (task/invoice title) |

## Standard Error Response

```json
{
  "statusCode": 400,
  "error": "BadRequest",
  "message": "This email address is already registered. Try signing in instead.",
  "code": "email_registered_elsewhere",
  "requestId": "req_123"
}
```

`code` is optional unless an endpoint defines stable machine-readable error identifiers. When present, clients should branch on `code` and treat `message` as display text rather than as the parsing contract.

### Extended invoice workflows (#527)

Invoice create accepts explicit `timeEntryIds`, parties (`sender`, `recipient`), `services`, `payment`, optional `logo` and personal `groupId`. An omitted selection preserves automatic eligibility selection. An empty array creates a zero-hour draft. PATCH accepts the same business inputs plus any supported status and `expectedRevision`. Revisions atomically update links and totals. Stale edits or unavailable selected entries return 409. Exclusion releases a link and preserves tracked work.

- `POST /invoices/preview` calculates a reviewed selection without saving. Supply `invoiceId` when editing to include the invoice's own entries.
- `GET /invoices/:id/pdf` downloads the saved document. Missing issuer, recipient, services or payment sections return `invoice_document_incomplete` with 422 and `details.missingFields` listing `sender`, `recipient`, `services` and/or `payment`. Successful responses use `application/pdf` and an attachment filename derived from the saved reference.
- `GET /invoices/groups` returns personal groups and authorized counts. POST creates, PATCH `/invoices/groups/:id` renames, DELETE removes only the group.
- `POST /invoices/groups/move` accepts `invoiceIds` and nullable `groupId` and commits one personal move. List queries support `groupId` as a UUID or `ungrouped`.

Workspace settings accept a `billingProfile` with sender, payment, optional logo and invoice prefix. Authorized PMs read these through `GET /invoices/defaults`. Existing saved invoices retain their applied details.

PNG logos are fully decoded at API writes and PDF export with a 4-megapixel limit, then normalized within 512 × 512 pixels. Invalid image content returns `422` with `invoice_logo_invalid`, including when an older saved invoice contains an invalid logo. The existing 250 KB upload limit applies to PNG and static SVG inputs.

Invoice list responses include recipient summaries for display. Sender, payment instructions, services, logos and saved time-entry rows are returned by the detail endpoint. List entry counts use saved document rows. Editing an invoice preserves retained historical rows even when their source time entries have subsequently changed or been deleted. A deliberately revised period or project must still contain the retained rows.

Create, `POST /invoices/preview` and PATCH accept optional `timeDisplayMode: "entries" | "tasks"`; null and unknown values are rejected. Detail, create/update and billing-preview responses expose the resolved mode and retain individual entry summaries and entry counts. New invoices and previews default to `entries`. A revision preview that supplies `invoiceId` inherits its accessible saved invoice's mode unless explicitly overridden, without writing anything. An omitted PATCH mode preserves the saved preference. A mode-only PATCH uses the normal access and `expectedRevision` checks and advances the revision without changing entry links, historical snapshots or billed values. The eligible-entries and invoice-list contracts remain independent of display mode.

PDF export uses the saved mode. Task rows group included historical snapshots by task ID in first-appearance order, taking the first nonblank saved task name or `Unnamed task`. Each task shows summed rounded duration, the saved hourly rate and its pre-discount amount, without entry dates, people or descriptions. Amounts sum the cents allocated to each entry in original saved order before grouping; subtotal, discount and total match entry mode. Empty selections produce no work rows and zero charges. Unsaved edits never affect export.

Editors submit changed fields with `expectedRevision`. After a revision conflict they compare their original values, local edits and the latest saved invoice before retrying. Personal group moves use their dedicated endpoint and retain their independence from business revisions.

### Invoice dates and method-specific payment details

Invoice create and patch accept `issueDate` (YYYY-MM-DD) and `dueDate` (YYYY-MM-DD or null). Omitted issue dates on creation use today in the workspace time zone. Omitted due dates remain unset. Patches validate the combined persisted and submitted dates, returning 422 `invoice_invalid_payment_dates` when the due date precedes the issue date. Response and PDF use saved issue dates. `payment.swift` and `payment.paymentUrl` are optional; payment URLs must use HTTPS. Bank-transfer PDFs include account and SWIFT details, card PDFs include provider and a clickable payment link, and Other/custom methods retain free-form payment details. Terms and instructions apply to every method.
