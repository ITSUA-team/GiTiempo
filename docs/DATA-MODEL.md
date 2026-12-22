# Data Model

Entity definitions and relationships for GI Tiempo.

**Workspace model:** The application keeps a seeded default workspace for bootstrap and local development, and also creates a personal workspace for a verified first Google or GitHub sign-in whose account has no memberships. The automatic workspace is named `Workspace`; manual registration may create another workspace with the same display name. All workspace-owned entities reference `workspace_id`.

---

## Entity-Relationship Diagram

```
┌──────────────┐       ┌─────────────────────┐       ┌──────────────┐       ┌───────────────────┐
│  workspaces  │──1:N──│ workspace_members   │──N:1──│    users     │──1:0..1│github_connections│
└──────┬───────┘       └─────────────────────┘       └──────┬───────┘       └───────────────────┘
       │                                                    │
       │ 1:N                                                │ 1:N
       ▼                                                    ▼
┌──────────────┐       ┌───────────────────┐       ┌──────────────┐
│   projects   │──1:N──│project_assignments│──N:1──│ time_entries  │
└──────┬───────┘       │ (User → Project)  │       └──────┬───────┘
       │               │has workspace_id   │              │ │
       │ 1:N           └───────────────────┘              │ │ N:0..1
       ▼                                                  │ │
┌──────────────┐                                          │ ▼
│    tasks     │──────────────────────────────────────────┘ ┌──────────────┐
│has workspace_id│     (N:1)                                │   invoices   │
└──────┬───────┘                                            └──────────────┘
       │
       │ 1:N
       ▼
┌─────────────────────┐
│ task_external_refs  │
└─────────────────────┘

┌────────────────────────┐
│ project_external_refs  │──N:1── projects
└────────────────────────┘

┌──────────────┐       ┌────────────────────┐
│   invites    │       │workspace_settings  │──1:1── workspaces
└──────────────┘       └────────────────────┘

┌──────────────────────────────┐   ┌────────────────────────┐
│pending_email_verifications   │   │ registration_email_jobs │
└──────────────────────────────┘   └────────────────────────┘

  workspaces owns: projects, invoices, invites, workspace_settings, workspace_members
  Denormalized workspace_id on: tasks, time_entries, project_assignments, external refs
  github_connections belongs to users (workspace-independent)
  Email-verified registration tables (pending_email_verifications, registration_email_jobs)
  are FK-free: their rows track email addresses that have no account yet
```

---

## Entities

### User (`users`)

A person authenticated via Firebase Auth (Google SSO or email/password). `firebase_uid` remains the stable canonical Firebase subject; additional verified social Firebase subjects are stored separately and resolve to the same user without replacing it. GitHub identity is optional and stored in `github_account_links`; OAuth and personal App credentials are separate.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | Internal identifier |
| `firebase_uid` | VARCHAR(128) | UNIQUE, NOT NULL | Firebase Auth UID |
| `email` | VARCHAR(255) | NOT NULL | Email from Firebase Auth |
| `display_name` | VARCHAR(255) | | Display name |
| `avatar_url` | TEXT | | Avatar URL (from Google or uploaded) |
| `created_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |

**Indexes:**
- `users_firebase_uid_unique` UNIQUE on `firebase_uid`
- `users_email_lookup_unique` UNIQUE on `lower(btrim(email))`

### Firebase social identities and reservations

`firebase_subject_bindings` maps proven social Firebase subjects to exactly one local user and records trusted provider/normalized verified-email evidence, including canonical-subject evidence where needed for later account adoption. Together with `users.firebase_uid`, it preserves canonical ownership while allowing additional verified subjects. Email-only adoption requires proof on both the incoming identity and existing account; a local email value or reservation alone does not verify ownership. A conflicting subject owned by another local user is rejected rather than merged.

`firebase_identity_reservations` reserves an exact generated Firebase UID before the API calls Firebase for a new GitHub-sign-in, invitation, or manual-registration identity. It stores normalized email, purpose (`github-signin`, `invitation`, or `registration`), lifecycle (`reserved`, `confirmed`, or `bound`), and immutable non-secret original manual-registration data when applicable. Passwords are never persisted. Unknown creation/deletion outcomes retain the reservation, including across process restarts; an absent UID after a timeout does not authorize erasing or recreating it. Only authenticated control of the exact manual reserved UID can finish its foundation. Background UID reconciliation updates reservation state without granting access. Email lookup, invitation presence, and the reservation alone are not email-ownership proof. Reservations and subject bindings use the same normalized-email and canonical/alias UID locks as all identity writers.

---

### GitHub account ownership and OAuth grants

`github_account_links` owns the workspace-independent identity: one unique user ID and one globally unique immutable GitHub ID, safe display metadata and timestamps. The separate `github_oauth_grants` row stores encrypted OAuth access/optional refresh tokens, actual granted scopes and optional provider expiry metadata. No OAuth grant is fabricated during migration.

`github_authorization_generations` persists after unlink. Its per-user generation and disconnect cutoff serialize authorization/refresh commits against Disconnect and reject guest sign-in flows started before the cutoff. Disconnect deletes active ownership and both personal credentials, releasing the GitHub ID; it preserves installations, policy, core projects/tasks/time records and GiTiempo sessions.

Migration backfills only unambiguous active legacy App identities. For every GitHub ID with multiple active legacy owners, it removes all matching personal connection rows (including historical rows), invalidates pending authorizations and records a durable generation/cutoff. It selects no owner and preserves GiTiempo users, sessions, workspace records and history; affected users must explicitly relink. Disconnected history otherwise reserves no identity. See [rollout rules](github-oauth-account-linking.md).

### GitHubConnection (`github_connections`)

Stores the user's GitHub App connection. Optional — users can work with manual tasks without GitHub. Authorized through the separate personal GitHub App data action in Profile; its GitHub ID must match account ownership.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | |
| `user_id` | UUID | FK → `users.id`, UNIQUE, NOT NULL | One connection per user |
| `github_user_id` | BIGINT | NOT NULL | GitHub user ID |
| `login` | VARCHAR(255) | NOT NULL | GitHub username |
| `avatar_url` | TEXT | | GitHub avatar URL |
| `access_token_encrypted` | TEXT | | AES-encrypted GitHub user access token (prefix `ghu_`) |
| `refresh_token_encrypted` | TEXT | | AES-encrypted GitHub refresh token (prefix `ghr_`) |
| `token_expires_at` | TIMESTAMPTZ | | When the current access token expires |
| `connected` | BOOLEAN | NOT NULL, default `true` | `false` if user disconnected or token revoked |
| `connected_at` | TIMESTAMPTZ | NOT NULL, default `now()` | When GitHub was first connected |
| `updated_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |

**Indexes:**
- `github_connections_user_id_unique` UNIQUE on `user_id`
- `github_connections_github_user_id_idx` on `github_user_id`

---

### Workspace (`workspaces`)

A grouping container for workspace-owned operational data. A default workspace may still be seeded for bootstrap environments, and additional workspaces may be created through the public first-owner registration flow.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | |
| `name` | VARCHAR(255) | NOT NULL | Workspace display name |
| `created_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |

**Notes:**
- Workspace names are display labels, not identifiers. They are intentionally not globally unique; selection and authorization always use the immutable workspace ID.
- A verified first social login with no membership creates an exact `Workspace` label, default settings, and an admin membership in one transaction. Existing memberships select the earliest `joined_at`, then workspace ID, instead.

---

### WorkspaceSettings (`workspace_settings`)

Per-workspace configuration. One settings record per workspace, created automatically with the workspace.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | |
| `workspace_id` | UUID | FK → `workspaces.id`, UNIQUE, NOT NULL | One settings record per workspace |
| `currency` | VARCHAR(3) | NOT NULL, default `'USD'` | ISO 4217 currency code |
| `default_hourly_rate` | DECIMAL(10,2) | nullable | Nullable workspace billing default for invoice creation |
| `time_zone` | VARCHAR(64) | NOT NULL, default `'UTC'` | IANA time-zone identifier for workspace calendar periods |
| `created_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |

**Notes:**

- `default_hourly_rate` is a default only. Invoice creation copies the selected hourly rate into `invoices.hourly_rate`; later workspace setting changes do not retroactively update existing invoices.
- `time_zone` defines how workspace calendar periods such as days, weeks, report ranges, and invoice date ranges are interpreted. Stored timestamps remain timestamptz values.

**Indexes:**
- `workspace_settings_workspace_id_unique` UNIQUE on `workspace_id`

---

### WorkspaceMember (`workspace_members`)

Joins users to workspaces with a role. A user may hold memberships in different workspaces at the same time; the authenticated API session resolves one active workspace context at a time and may later switch that session to another existing membership.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | |
| `workspace_id` | UUID | FK → `workspaces.id`, NOT NULL | |
| `user_id` | UUID | FK → `users.id`, NOT NULL | |
| `role` | VARCHAR(20) | NOT NULL, default `'member'` | `'admin'`, `'pm'`, or `'member'` |
| `joined_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |

**Indexes:**
- `workspace_members_workspace_id_user_id_unique` UNIQUE on `(workspace_id, user_id)`
- `workspace_members_user_id_idx` on `user_id`

---

### RefreshToken (`refresh_tokens`)

Persists API refresh-token sessions. Each row belongs to one user and one selected workspace context so refresh and workspace-switch rotation keep the session bound to exactly one active workspace at a time.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | |
| `user_id` | UUID | FK → `users.id`, NOT NULL | Session owner |
| `workspace_id` | UUID | FK → `workspaces.id`, NOT NULL | Selected workspace context for this refresh-token session |
| `family_id` | UUID | NOT NULL | Rotation family identifier for reuse detection |
| `token_hash` | VARCHAR(64) | UNIQUE, NOT NULL | `sha256` hash of the opaque refresh token |
| `replaced_by` | UUID | FK → `refresh_tokens.id` | Next rotated session row when this token is spent |
| `revoked_at` | TIMESTAMPTZ | | Soft-revoked timestamp used for reuse detection |
| `expires_at` | TIMESTAMPTZ | NOT NULL | Session expiry time |
| `created_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |

**Indexes:**
- `refresh_tokens_user_id_idx` on `user_id`
- `refresh_tokens_workspace_id_idx` on `workspace_id`
- `refresh_tokens_family_id_idx` on `family_id`
- `refresh_tokens_token_hash_idx` on `token_hash`

**Notes:**
- The backend stores only the token hash, never the raw refresh token.
- `workspace_id` is the persisted source of truth for the workspace context used by refresh rotation.
- Existing rows were backfilled to the user's deterministic default membership by `joined_at ASC`, then `workspace_id ASC`; rows without a resolvable membership were deleted before `workspace_id` became required.

---

### Project (`projects`)

Groups tasks within a workspace. Projects are provider-neutral core records: a project may be purely local, or it may be linked to one or more external providers through `project_external_refs`.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | |
| `workspace_id` | UUID | FK → `workspaces.id`, NOT NULL | |
| `name` | VARCHAR(255) | NOT NULL | Project display name |
| `color` | VARCHAR(7) | | Hex color code (e.g. `#FF5733`) |
| `visibility` | VARCHAR(20) | NOT NULL, default `'private'` | `'public'` or `'private'` |
| `is_active` | BOOLEAN | NOT NULL, default `true` | Soft-disable project |
| `created_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |

**Indexes:**
- `projects_workspace_id_idx` on `workspace_id`
- `projects_workspace_id_active_idx` on `(workspace_id, is_active)`
- `projects_workspace_active_visibility_idx` on `(workspace_id, is_active, visibility)`

**Notes:**
- New projects are private by default. Existing projects are backfilled as `managed`; external reference recording writes `external-reference` atomically with its first timer. A repository import does not convert that stored policy.
- Own-time visibility is derived from entries and never persisted as assignments. Exact-task own-entry existence (running included) scopes tasks and aggregates. Last-entry removal hides work but retains shared records.
- Local/manual projects have no external reference rows.
- Provider-specific identifiers, URLs, and sync metadata live in `project_external_refs`.
- API `source` values are derived from `project_external_refs`; provider-specific source columns do not belong in `projects`.

---

### ProjectExternalRef (`project_external_refs`)

Links a core project to an external provider object, such as a GitHub repository or GitHub Project V2 board. This keeps the project table stable when future integrations such as Jira or Trello are added.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | |
| `workspace_id` | UUID | FK → `workspaces.id`, NOT NULL | Denormalized from project for multi-tenant queries |
| `project_id` | UUID | FK → `projects.id`, NOT NULL | Linked core project |
| `provider` | VARCHAR(50) | NOT NULL | Integration provider, e.g. `github` |
| `external_type` | VARCHAR(50) | NOT NULL | Provider object type, e.g. `repository`, `project_v2` |
| `external_id` | VARCHAR(255) | nullable | Stable provider ID when available; stored as string to avoid numeric precision issues |
| `external_key` | VARCHAR(500) | NOT NULL | Human-readable lookup key, e.g. `owner/repo` |
| `external_url` | TEXT | nullable | Canonical provider URL |
| `metadata` | JSONB | NOT NULL, default `'{}'` | Provider-specific fields not needed for core queries |
| `reference_provenance` | VARCHAR(32) | NOT NULL, default 'provider-verified' | `provider-verified` or `user-supplied` |
| `synced_at` | TIMESTAMPTZ | nullable | Last successful provider sync; null for user-supplied references |
| `created_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |

**Indexes:**
- `project_external_refs_project_id_idx` on `project_id`
- `project_external_refs_workspace_provider_key_unique` UNIQUE on `(workspace_id, provider, external_type, external_key)`
- `project_external_refs_workspace_provider_repository_key_ci_unique` UNIQUE on `(workspace_id, provider, LOWER(external_key))` where provider is GitHub and external type is repository
- `project_external_refs_workspace_provider_id_idx` on `(workspace_id, provider, external_type, external_id)` where `external_id` is not null

**Notes:**
- GitHub repository auto-create uses `provider = 'github'`, `external_type = 'repository'`, and `external_key = 'owner/repo'`.
- GitHub-specific fields such as repository ID, project number, or organization login belong here or in `metadata`, not in `projects`.

---

### ProjectAssignment (`project_assignments`)

Links workspace users to specific projects. Assignments grant non-admin access to private projects and to any assigned active projects. Admins have implicit access to all projects and are not listed here.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | |
| `project_id` | UUID | FK → `projects.id`, NOT NULL | |
| `user_id` | UUID | FK → `users.id`, NOT NULL | Must be an active workspace member with role `pm` or `member` at assignment time |
| `workspace_id` | UUID | FK → `workspaces.id`, NOT NULL | Denormalized from project for multi-tenant queries |
| `assigned_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |
| `assigned_by` | UUID | FK → `users.id`, NOT NULL | Admin who assigned |

**Indexes:**
- `project_assignments_project_id_user_id_unique` UNIQUE on `(project_id, user_id)`
- `project_assignments_user_id_idx` on `user_id`
- `project_assignments_workspace_id_idx` on `workspace_id`

**Notes:**
- Active public projects are visible to non-admin users without assignment.
- Private projects require assignment for `pm` and `member` users.
- Assignments remain valid when a user changes between `pm` and `member`; the role controls allowed actions, while the assignment controls private-project access.
- Admins manage assignments but do not need assignment rows for project access.

---

### Task (`tasks`)

A trackable unit of work. Every task belongs to a project. Tasks are provider-neutral core records: a task may be purely local, or it may be linked to one or more external provider work items through `task_external_refs`.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | |
| `project_id` | UUID | FK → `projects.id`, NOT NULL | |
| `workspace_id` | UUID | FK → `workspaces.id`, NOT NULL | Denormalized from project for multi-tenant queries |
| `title` | TEXT | NOT NULL | Task title |
| `status` | VARCHAR(20) | NOT NULL, default `'open'` | `'open'` or `'closed'` |
| `is_active` | BOOLEAN | NOT NULL, default `true` | Soft-disable task |
| `created_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |

**Indexes:**
- `tasks_project_id_idx` on `project_id`
- `tasks_workspace_id_idx` on `workspace_id`
- `tasks_workspace_project_active_idx` on `(workspace_id, project_id, is_active)`

**Notes:**
- Local/manual tasks have no external reference rows.
- Provider-specific issue, card, ticket, URL, and sync metadata live in `task_external_refs`.

---

### TaskExternalRef (`task_external_refs`)

Links a core task to an external provider work item, such as a GitHub issue. This keeps task tracking independent from any single integration provider.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | |
| `workspace_id` | UUID | FK → `workspaces.id`, NOT NULL | Denormalized from task/project for multi-tenant queries |
| `project_id` | UUID | FK → `projects.id`, NOT NULL | Denormalized for provider lookups within project scope |
| `task_id` | UUID | FK → `tasks.id`, NOT NULL | Linked core task |
| `provider` | VARCHAR(50) | NOT NULL | Integration provider, e.g. `github` |
| `external_type` | VARCHAR(50) | NOT NULL | Provider object type, e.g. `issue` |
| `external_id` | VARCHAR(255) | nullable | Stable provider ID when available; stored as string to avoid numeric precision issues |
| `external_key` | VARCHAR(500) | NOT NULL | Human-readable lookup key, e.g. `owner/repo#123` |
| `external_url` | TEXT | nullable | Canonical provider URL |
| `metadata` | JSONB | NOT NULL, default `'{}'` | Provider-specific fields not needed for core queries |
| `reference_provenance` | VARCHAR(32) | NOT NULL, default 'provider-verified' | `provider-verified` or `user-supplied` |
| `synced_at` | TIMESTAMPTZ | nullable | Last successful provider sync; null for user-supplied references |
| `created_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |

**Indexes:**
- `task_external_refs_task_id_idx` on `task_id`
- `task_external_refs_workspace_provider_key_unique` UNIQUE on `(workspace_id, provider, external_type, external_key)`
- `task_external_refs_workspace_provider_id_idx` on `(workspace_id, provider, external_type, external_id)` where `external_id` is not null

**Notes:**
- GitHub issue auto-create uses `provider = 'github'`, `external_type = 'issue'`, and `external_key = 'owner/repo#123'`.
- GitHub-specific fields such as issue number, issue node ID, or repository full name belong here or in `metadata`, not in `tasks`.

---

### TimeEntry (`time_entries`)

The core record. Represents a period of tracked time.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | |
| `task_id` | UUID | FK → `tasks.id`, NOT NULL | |
| `user_id` | UUID | FK → `users.id`, NOT NULL | Who tracked this time |
| `workspace_id` | UUID | FK → `workspaces.id`, NOT NULL | Denormalized from task→project for multi-tenant queries |
| `started_at` | TIMESTAMPTZ | NOT NULL | Timer start or manual start |
| `ended_at` | TIMESTAMPTZ | nullable | null = timer currently running |
| `duration_seconds` | INT | nullable | Computed: `ended_at - started_at` in seconds. null if running. |
| `description` | TEXT | nullable | Optional note |
| `is_billable` | BOOLEAN | NOT NULL, default `true` | |
| `source` | VARCHAR(20) | NOT NULL, default `'web'` | `'web'`, `'extension'`, or `'manual'` |
| `invoice_id` | UUID | FK → `invoices.id`, nullable | Linked invoice (set when invoice is generated) |
| `created_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |

**Indexes:**
- `time_entries_task_id_idx` on `task_id`
- `time_entries_user_id_idx` on `user_id`
- `time_entries_workspace_id_idx` on `workspace_id`
- `time_entries_invoice_id_idx` on `invoice_id` (where not null)
- `time_entries_date_range_idx` on `(workspace_id, user_id, started_at, ended_at)`
- `time_entries_running_unique` UNIQUE on `(user_id)` where `ended_at IS NULL` (partial unique index — enforces one running timer per user at DB level)

**Constraints:**
- A user can have at most **one** running timer (`ended_at IS NULL`) at a time (enforced at database level via partial unique index `time_entries_running_unique`).

---

### Invoice (`invoices`)

Billing record generated from reviewed time entries, with a saved document revision used for PDF export.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | |
| `workspace_id` | UUID | FK → `workspaces.id`, NOT NULL | |
| `project_id` | UUID | FK → `projects.id`, nullable | Optional project scope |
| `title` | VARCHAR(255) | NOT NULL | Invoice title |
| `reference` | TEXT | NOT NULL, unique per workspace | Stable allocated document reference |
| `revision` | INTEGER | NOT NULL, default 1 | Optimistic edit precondition |
| `document` | JSONB | nullable for historical rows | Saved parties, payment, logo and line descriptions |
| `status` | VARCHAR(20) | NOT NULL, default `'draft'` | `'draft'`, `'sent'`, `'paid'` |
| `date_from` | DATE | NOT NULL | Start of billing period |
| `date_to` | DATE | NOT NULL | End of billing period |
| `hourly_rate` | DECIMAL(10,2) | NOT NULL | Rate per hour (snapshot from user input or `workspace_settings.default_hourly_rate`) |
| `currency` | VARCHAR(3) | NOT NULL | ISO 4217 currency code (snapshot from `workspace_settings` at creation) |
| `discount_percent` | DECIMAL(5,2) | NOT NULL, default `0` | Optional discount (0–100) |
| `total_hours` | DECIMAL(10,2) | NOT NULL, default `0` | Aggregated from time entries |
| `total_amount` | DECIMAL(12,2) | NOT NULL, default `0` | Computed: hours x rate - discount |
| `notes` | TEXT | nullable | |
| `created_by` | UUID | FK → `users.id`, NOT NULL | |
| `created_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |

**Indexes:**
- `invoices_workspace_id_idx` on `workspace_id`
- `invoices_workspace_status_idx` on `(workspace_id, status)` — optimizes filtered list queries by workspace and status.

**Note:** Invoice stores financial values and line display data as a saved revision. Individual time entries are linked via `time_entries.invoice_id`. Underlying work edits do not alter the saved document; an explicit invoice billing revision recalculates reviewed entries and totals atomically.

---

### Invite (`invites`)

Pending workspace invitation.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | |
| `workspace_id` | UUID | FK → `workspaces.id`, NOT NULL | |
| `email` | VARCHAR(255) | NOT NULL | Invited email address |
| `token` | VARCHAR(255) | UNIQUE, NOT NULL | One-time invitation token |
| `invited_by` | UUID | FK → `users.id`, NOT NULL | Admin who sent invite |
| `role` | VARCHAR(20) | NOT NULL, default `'member'` | Role to assign on acceptance (`admin`, `pm`, `member`) |
| `status` | VARCHAR(20) | NOT NULL, default `'pending'` | `'pending'`, `'accepted'`, `'expired'` |
| `expires_at` | TIMESTAMPTZ | NOT NULL | Token expiration (default 7 days) |
| `created_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |

**Indexes:**
- `invites_token_unique` UNIQUE on `token`
- `invites_workspace_id_idx` on `workspace_id`
- `invites_email_status_idx` on `(workspace_id, email, status)`

---

### Registration email verification (`pending_email_verifications`, `registration_email_jobs`)

Two step-1 tables for the email-verified first-workspace-owner registration flow. Both deliberately carry no foreign keys: their rows track email addresses that do not have accounts yet, so nothing may depend on or cascade from user, workspace, or membership rows.

`pending_email_verifications` holds the outstanding verification, at most one row per normalized email. Issuance overwrites the token columns in place, so a superseding resend kills the previously issued token; the per-address resend cooldown is enforced by comparing `last_issued_at` against the cooldown cutoff. Tokens are stored only as hashes.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | |
| `normalized_email` | VARCHAR(255) | NOT NULL | Normalized registration email |
| `token_hash` | VARCHAR(64) | NOT NULL | SHA-256 hash of the single-use completion token (never plaintext) |
| `expires_at` | TIMESTAMPTZ | NOT NULL | Verification expiry, set from `REGISTRATION_VERIFICATION_TOKEN_TTL` (default 24h) |
| `consumed_at` | TIMESTAMPTZ | | Set when completion claims the token |
| `last_issued_at` | TIMESTAMPTZ | NOT NULL, default `now()` | Issuance time of the current token; gates the resend cooldown |
| `created_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |
| `updated_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |

**Indexes:**
- `pending_email_verifications_normalized_email_unique` UNIQUE on `normalized_email`
- `pending_email_verifications_token_hash_unique` UNIQUE on `token_hash`

`registration_email_jobs` is the durable queue behind step 1: every rate-limit-eligible accepted submission enqueues a row, and the delivery worker leases rows with `SELECT ... FOR UPDATE SKIP LOCKED` on `(status, available_at)`.

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | UUID | PK, default `gen_random_uuid()` | |
| `normalized_email` | VARCHAR(255) | NOT NULL | Normalized registration email |
| `status` | VARCHAR(16) | NOT NULL, default `'pending'` | `'pending'`, `'processing'`, `'processed'`, `'failed'` |
| `attempts` | INTEGER | NOT NULL, default `0` | Delivery attempts made by the worker |
| `available_at` | TIMESTAMPTZ | NOT NULL | Earliest time the worker may lease the job |
| `created_at` | TIMESTAMPTZ | NOT NULL, default `now()` | |
| `processed_at` | TIMESTAMPTZ | | Set when delivery completes |

**Indexes:**
- `registration_email_jobs_status_available_at_idx` on `(status, available_at)` (worker lease path)
- `registration_email_jobs_normalized_email_idx` on `normalized_email`

**Retention:** the worker's retention purge deletes processed and failed job rows and consumed or expired verification records older than `REGISTRATION_VERIFICATION_RETENTION_DAYS` (default 30).

**Relationships:** none — no foreign keys. Completion links a consumed verification to the provisioned account only through the registration identity reservation; the rows themselves stay independent of account state.

---

## Enums and Status Values

| Table | Field | Values |
|---|---|---|
| `workspace_members` | `role` | `admin`, `pm`, `member` |
| `invites` | `role` | `admin`, `pm`, `member` |
| `tasks` | `status` | `open`, `closed` |
| `time_entries` | `source` | `web`, `extension`, `manual` |
| `invoices` | `status` | `draft`, `sent`, `paid` |
| `invites` | `status` | `pending`, `accepted`, `expired` |
| `registration_email_jobs` | `status` | `pending`, `processing`, `processed`, `failed` |
| `github_connections` | `connected` | `true`, `false` |
| `project_external_refs`, `task_external_refs` | `provider` | application-validated integration key, e.g. `github` |

All enums are stored as `VARCHAR` with application-level validation via Zod schemas in `packages/shared`; `registration_email_jobs.status` is instead typed by `REGISTRATION_EMAIL_JOB_STATUSES` in its Drizzle schema.

---

## Cascading Behavior

| Parent → Child | On Delete |
|---|---|
| `workspaces` → `workspace_members` | CASCADE |
| `workspaces` → `workspace_settings` | CASCADE |
| `workspaces` → `projects` | RESTRICT (must delete projects first) |
| `workspaces` → `invoices` | RESTRICT |
| `workspaces` → `invites` | CASCADE |
| `projects` → `tasks` | RESTRICT (must delete/archive tasks first) |
| `projects` → `project_assignments` | CASCADE |
| `projects` → `project_external_refs` | CASCADE |
| `tasks` → `task_external_refs` | CASCADE |
| `tasks` → `time_entries` | RESTRICT (must delete time entries first) |
| `invoices` → `time_entries` | SET NULL (deleting invoice unlinks entries) |
| `users` → `time_entries` | RESTRICT |
| `users` → `workspace_members` | CASCADE |
| `users` → `github_connections` | CASCADE |
| `users` → `project_assignments` | CASCADE through workspace membership removal |

**Delete behavior:** Projects use `is_active` for archive/unarchive behavior. Tasks may be permanently deleted only when no `time_entries` row references them; this hard-delete rule overrides the previous task soft-delete default for unused tasks. Tasks that have related time entries must remain stored and may only be deactivated with `is_active = false`. Time entries are never deleted by cascade — admins can manually remove them.

---

## Seed Data (Single-Tenant MVP)

On first deployment, a seed migration creates:

1. **Default workspace** — `name: "Default Workspace"`
2. **Default workspace settings** — `currency: "USD"`, `default_hourly_rate: null`, `time_zone: "UTC"`
3. **Initial admin user** — seeded with a preconfigured email and Firebase UID. This admin is the first user in the system.

**Post-deployment flow:**

1. The seeded admin signs in via Firebase Auth (using the preconfigured email).
2. Admin invites other users by email, assigning roles (`member`, `pm`, or `admin`).
3. Invited users sign in via Firebase Auth → `users` record created → `workspace_members` record created with the assigned role.

All subsequent users are added exclusively via the invite flow.

## External-reference migration and deployment

Migration `0022_external_reference_project_policy.sql` adds mode/provenance defaults and the case-insensitive GitHub repository identity constraint. Run `pnpm --filter @gitiempo/api github:repository-reference-preflight` read-only against the intended database first. Conflicts identify workspace/project/reference IDs; migration raises an error rather than merge or delete history. Resolve collisions deliberately before retrying. Writers acquire the same namespace lock and recheck authoritative mappings. Task reference uniqueness remains unchanged.

Deploy the migration and access-safe API with compatible SPA consumers before distributing the reference-start extension. A rollback must retain mode enforcement, owned stop, and history. Do not downgrade to code that interprets external rows as ordinary full-access projects or drop the mode/provenance columns while they contain data. Use a compatible forward fix for rollback. Rename/transfer/conversion are deferred; no automatic mapping rebinding is performed.

### Invoice document revisions and personal organization (#527)

Migrations 0032–0034 add nullable workspace billing profiles and invoice document snapshots, a stable reference and integer revision. Existing invoices retain amounts and entry associations. New reference allocation uses a database sequence and the configured prefix. Missing historical parties and payment information remain unset for explicit review.

`invoice_groups` belongs to one workspace and user. Names are unique after trimmed case-insensitive comparison. `invoice_group_memberships` permits one assignment per workspace, user and invoice, with composite foreign keys enforcing matching owner/workspace. Deleting a group removes only assignments. The invoice document contains saved parties, services, payment, logo and line summaries. Personal organization has no effect on the document or business revision.

`invoices.document.timeDisplayMode` stores `entries` or `tasks`. Missing historical values resolve to `entries` on read without rewriting data; no migration or backfill is needed. A format-only revision preserves links, snapshots, rounded durations and financial values. Task rows are derived from included saved entry snapshots by task ID, ordered by the first included snapshot, with the first nonblank saved name (or `Unnamed task`). Equal names on different task IDs remain separate. Rounded entry durations are summed without rounding the group again. PDF line amounts sum original entry allocations, preserving cents across formats.

Migration 0035 freezes available historical line descriptions, people, task labels and billed durations using each invoice's saved rounding step. It preserves financial totals and keeps unknown issuer/recipient/payment information unset. A rehearsal on an isolated `gitiempo_e2e` legacy fixture passed with unchanged invoice ID, status, reference, totals and entry association. Logo content is stored as a validated immutable data URI value inside each invoice snapshot, so replacing workspace defaults cannot remove a historical logo.

### Invoice issue and payment dates

Migration 0036 adds `invoices.issue_date` (date, required) and `due_date` (nullable date). Historical issue dates are derived from creation timestamps using each workspace's configured time zone, defaulting to UTC. New API invoices default to today's workspace-local date. A check constraint ensures a due date never precedes the issue date. Billing periods are independent. Payment snapshots additionally support optional `swift` and HTTPS `paymentUrl` fields.
