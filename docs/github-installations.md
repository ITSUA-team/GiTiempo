# Workspace GitHub App Installations

Managed timer starts from GitHub issue identifiers use a verified GitHub App installation associated with the workspace. This is separate from a member's personal GitHub connection: personal connection supports browsing and import, while an installation authorizes server-side issue verification for managed starts. Starting an already saved local task uses its stored GitHub linkage and current GiTiempo project authorization.

External-reference starts are separate. They are enabled by default for authenticated workspace members and use browser-provided repository, issue number, title, and canonical URL without GitHub API access, a personal GitHub link, organization allow-list entry, or App installation. If the workspace already has a managed mapping, the server preserves the managed route and its denial; it never falls back to external recording.

## Administrator setup

1. On the Admin **Projects** page, add an allowed GitHub workspace organization from the organization tag bar. The tag bar lists allowed organizations as pills with their project counts, and each organization's `Install App` and `Unlink` actions live in the Manage (ellipsis) menu once installation status loads successfully and no verified workspace association exists.
2. When that policy list loads, and after an organization is added, GiTiempo automatically considers every allowed organization with no saved installation association. This work runs in the background; existing toasts report outcomes, with no separate installations card or status labels.
3. For an eligible admin with OAuth `read:org` access and active membership in the organization, the backend creates opaque one-time setup state and uses an App JWT to look up the configured App installation. When GitHub finds one, the client immediately submits `existingInstallationId` with that state to `POST /workspace/github/installations/complete`. The server validates the state, exact App installation, organization identity, required permissions, and workspace organization policy. No personal App authorization or organization-owner role is required to link an existing installation.
4. Each Projects page visit rechecks saved verified installations against GitHub. Suspended and unavailable associations are automatically rediscovered; locally disconnected associations are preserved. A confirmed 404 leaves or marks the association unavailable. A transient failure keeps the previous status and reports an error.
5. Click `Install App` to explicitly retry setup. If the App is already installed, GiTiempo verifies it directly without asking you to reinstall. If discovery returns 404, successful setup opens the configured App installation page in the current tab. GitHub decides whether the signed-in account can install the App on the selected organization; the return to the Projects page is accepted only after checking that installation against the initiating organization. Discovery or verification failures report an error without navigation.
6. Reconciliation also runs after a new organization is added. While a row is being checked, the Projects page shows `Checking App` and hides `Install App`. Once checks finish, the install action appears only if no verified installation exists. A successful check restores the verified state without asking the administrator to click another action. Locally disconnected associations still require an explicit install attempt.

Only workspace administrators may use these endpoints. Setup uses the current admin's OAuth `read:org` access to confirm active membership and bind the organization ID; GitHub decides who can newly install the App. Existing installations are verified using GitHub App authentication, including exact App and organization identity, active status, required permissions, and restricted installation-token minting. Personal GitHub App authorization remains necessary for private repository/project browsing and import, but not for workspace installation setup or re-verification. Installation access is never a replacement for a missing, suspended, or unavailable installation at timer start. Reading status, locally disconnecting access, and removing policy do not need a personal GitHub connection.

## Setup error recovery

- `Authorize GitHub organization access to set up the App` (HTTP 409): the admin needs an OAuth grant that includes `read:org`; authorize or reconnect the GitHub account from Profile, then retry `Install App`.
- `The selected organization is not an active organization for this GitHub account` (HTTP 403): the selected organization is no longer an active membership of the linked GitHub account. Confirm the intended GitHub account and its organization membership, then retry.
- `GitHub installation does not belong to the selected organization` (HTTP 403): GitHub returned an installation for a different organization; do not retry with that ID. Start a fresh setup for the intended organization.

Failed completion consumes its single-use state, so retry through `Install App` instead of replaying the callback URL. Both failures leave the previous association intact and grant no tracking access. These recovery instructions apply to administrator setup, not to members starting timers.

## Required application configuration

Production configuration requires `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_PRIVATE_KEY`, and `GITHUB_APP_WEBHOOK_SECRET`. The private key remains server-only and may contain literal `\\n` line breaks in environment configuration. Do not place it, an installation access token, or the webhook secret in an SPA, extension build, logs, or support material.

Grant the GitHub App the least privileges needed for this feature: read access to organization members, issues, and repository metadata, plus Organization projects read access when board mapping verification is enabled. Configure repository access to include every repository whose issues may start timers.

## Webhook and lifecycle operation

Set the GitHub App **Setup URL** to `${ADMIN_SPA_URL}/projects` (the deployed HTTPS Admin Projects URL). GitHub appends `state`, `installation_id`, and optionally `setup_action`. This is separate from the OAuth sign-in callback; never accept a caller-provided redirect URL.

Deployments that still point the Setup URL at `${ADMIN_SPA_URL}/settings` keep working: the Settings page forwards the callback's `state` and `installation_id` query parameters to the Projects page, which then completes the installation exactly as described above.

Configure the GitHub App webhook to `POST /github/installations/webhook`. The API bootstrap preserves the raw request body; signature verification uses `GITHUB_APP_WEBHOOK_SECRET` before JSON parsing. Lifecycle deliveries are deduplicated by GitHub delivery ID and update the stored installation status, so a deleted, suspended, or inaccessible installation cannot remain usable.

Monitor failed webhook delivery and reverify requests. Do not manually mark an installation healthy after a lifecycle failure; reverify through the administrator endpoint after GitHub-side access has been repaired.

## Start-time enforcement and recovery

Each managed `start-from-github` request rechecks the installation, allowed organization, repository access, canonical GitHub identifiers, existing project mapping, and the member's project access. The server may materialize the issue as a task only inside that existing mapped project. It never auto-creates a project or assignment.

The reference-start endpoint instead resolves shared repository/issue identity locally under namespace locks. When neither a managed nor external mapping exists, the first successful start atomically creates a private `external-reference` project, a user-supplied repository/issue reference, its task, and the caller's time entry. It does not create an assignment. Later members reuse those records; absent an existing project grant they receive only own-time reads. Imports and board association cannot take over an external mapping.

For saved tasks, active workspace members can start a timer on active open work in an active public project regardless of project assignment, personal GitHub connection or GitHub issue assignee status. Saved starts use local GiTiempo access and return `404` for inaccessible private tasks. Starting directly from GitHub or checking capability for a managed issue also verifies the workspace installation and issue mapping. An ordinary member starting from GitHub on an inaccessible private project receives `403 project_assignment_required`.

- Assignment failures use the exact message: `You are not assigned to this project. Contact your workspace administrator or project manager to get access and start tracking time.`
- Installation, organization, or repository permission failures are resolved by a workspace administrator in GitHub and the Admin Projects page.
- Mapping failures are resolved by a workspace administrator or project manager by preparing the existing GiTiempo project mapping.
- Provider failures are retried after GitHub is available.

Do not roll back to user-to-server, personal tokens, or an administrator token as a production or UAT fallback. Rollback disables starts from GitHub identifiers by disconnecting or disabling the workspace installation; saved-task starts still use local project authorization. Manual tracking, personal browsing, imports, and authoritative stopping of an already-running owned timer remain available.

Full personal GitHub Disconnect clears OAuth and personal App credentials and identity ownership. It does not uninstall the App or delete workspace installation credentials/policy; installation-backed timer authorization and owned timer stops retain their existing rules.
