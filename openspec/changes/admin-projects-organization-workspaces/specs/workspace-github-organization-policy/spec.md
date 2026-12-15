# Spec Delta

## MODIFIED Requirements

### Requirement: Workspace GitHub Organization Policy Exists
The system SHALL maintain a workspace-owned allow-list of GitHub organization logins that defines which GitHub organizations can be used in provider-backed workspace GitHub flows.
 External reference recording SHALL not require organization approval or modify the allow-list. This exception MUST NOT broaden provider-backed browsing, import, or installation authorization.
The workspace organization surface SHALL include both allowed organizations (policy rows backed by OAuth membership and App installations) and external organizations (persisted entities auto-created from reference tracking). The allow-list policy is one classification within the broader organization management surface. External organizations MUST NOT require policy approval to exist or to be listed.

#### Scenario: Workspace has allowed GitHub organizations
- **GIVEN** the operation uses provider-backed browsing, import or installation tracking
- **AND** a workspace has saved GitHub organization policy records
- **WHEN** the system reads the workspace GitHub organization policy
- **THEN** it returns the allowed organization logins for that workspace
- **AND** it does not return policy records from another workspace


#### Scenario: Empty policy allows no organizations
- **GIVEN** the operation uses provider-backed browsing, import or installation tracking
- **AND** a workspace has no saved GitHub organization policy records
- **WHEN** the system evaluates organization-scoped GitHub access for that workspace
- **THEN** no GitHub organization is treated as allowed
- **AND** personal GitHub account scope is not disabled by the empty organization policy


#### Scenario: Allowing an organization reconciles existing GitHub-backed workspace refs
- **GIVEN** the operation uses provider-backed browsing, import or installation tracking
- **AND** the workspace already contains GitHub-backed local project or task refs for repositories in an organization being allowed
- **WHEN** an admin adds that organization to the workspace policy
- **THEN** the system verifies those existing refs do not map the same normalized repository or issue to different local records
- **AND** the system backfills canonical organization-login GitHub refs for the existing local records when they are unambiguous


#### Scenario: Removing an organization preserves historical GitHub-backed workspace refs
- **GIVEN** the operation uses provider-backed browsing, import or installation tracking
- **AND** the workspace already contains GitHub-backed local project or task refs for repositories in an organization
- **AND** that organization is removed from the workspace policy
- **WHEN** users view existing local GiTiempo project, task, or time history that already references those GitHub refs
- **THEN** the system does not delete the local records or erase their existing external refs
- **AND** the removed organization remains unavailable for new GitHub browsing, task-picker, or selection flows

#### Scenario: Unlisted customer can be tracked by reference
- **GIVEN** a customer organization is absent from workspace policy
- **WHEN** an active member starts an otherwise valid external issue reference
- **THEN** the reference start is permitted without adding the organization or broadening browsing/import access

#### Scenario: External organizations are listed without policy approval
- **GIVEN** an organization has no workspace policy row
- **AND** recorded external references for its repositories created a persisted organization entity
- **WHEN** the workspace organization surface is listed
- **THEN** the organization appears with the External classification
- **AND** no policy approval was required for it to exist or to be listed

### Requirement: Adding Workspace GitHub Organizations Requires Connected Admin Account

Adding a workspace GitHub organization SHALL require workspace admin authority and usable OAuth read:org membership access. The server SHALL validate active membership through that admin's OAuth account before saving the workspace-owned row. Missing App installation alone MUST NOT reject addition. Existing normalization, duplicate prevention and reference reconciliation SHALL remain in force. Converting an external organization to allowed SHALL require the same OAuth membership validation as manual addition before the policy row is saved. Creating a manual organization that is not GitHub-linked MUST NOT require OAuth.

#### Scenario: OAuth membership validates addition before installation
- **GIVEN** a workspace admin has OAuth-visible active membership in an organization with no GiTiempo App installation
- **WHEN** the admin adds that organization
- **THEN** the server SHALL validate membership with OAuth and save the policy row
- **AND** it MUST NOT require App installation, auto-install an App, or authorize browsing/tracking by saving the row

#### Scenario: Missing OAuth prevents writes
- **GIVEN** an admin lacks usable OAuth authorization or effective read:org
- **WHEN** the admin requests an addition
- **THEN** the server SHALL reject without writing policy and return safe authorization recovery guidance
- **AND** it MUST NOT call GitHub with missing or invalid token material

#### Scenario: Provider membership or policy denies addition
- **GIVEN** OAuth cannot verify active membership or GitHub restricts access
- **WHEN** an admin requests an addition
- **THEN** the server MUST reject without saving a row
- **AND** it SHALL distinguish membership, OAuth permission/policy and transient provider failures without exposing secrets

#### Scenario: Read and removal need no personal connection
- **GIVEN** an authenticated admin has no personal GitHub connection
- **WHEN** the admin reads or removes existing policy
- **THEN** the operation SHALL use existing workspace authorization without requiring GitHub provider access

#### Scenario: Policy remains a filter
- **GIVEN** an organization has been added using OAuth
- **WHEN** another member browses its data or starts an installation-backed timer
- **THEN** each operation SHALL still enforce its existing provider credentials and workspace authorization
- **AND** OAuth membership discovery MUST NOT replace installation verification

#### Scenario: Converting an external organization to allowed validates membership
- **GIVEN** an external organization exists in the workspace organization surface
- **WHEN** an admin converts it to allowed
- **THEN** the server SHALL validate active membership through the admin's OAuth account before saving the policy row
- **AND** a missing or failed membership validation MUST NOT promote the organization to allowed

#### Scenario: Manual organization creation does not require OAuth
- **GIVEN** an admin creates a manual organization that is not GitHub-linked
- **WHEN** the organization is created
- **THEN** the creation MUST NOT require OAuth read:org validation or any GitHub connection
- **AND** the organization is listed with the Manual classification

## ADDED Requirements

### Requirement: Allowed Organization Removal Preserves External Classification

When an allowed organization is demoted to external (unlinked), the system SHALL remove the policy row and its installation association while the organization entity persists with the External classification. Projects managed under the organization MUST keep their tracking mode. The organization remains visible in the organization list as long as it has projects with external refs.

#### Scenario: Unlinking removes the policy row but keeps the organization entity
- **GIVEN** an allowed organization with a saved policy row and installation
- **WHEN** an admin removes the allowed organization
- **THEN** the policy row and installation association are removed
- **AND** the organization entity persists with the External classification

#### Scenario: Managed projects keep their tracking mode
- **GIVEN** projects are managed under an organization being demoted to external
- **WHEN** the allowed organization is unlinked
- **THEN** each managed project keeps its tracking mode
- **AND** no project tracking settings change because of the removal

#### Scenario: Unlinked organization stays listed while external refs exist
- **GIVEN** an organization has been demoted from allowed to external
- **AND** at least one project under it carries external refs owned by that organization
- **WHEN** the organization list is shown
- **THEN** the organization appears with the External classification
- **AND** the organization stays in the list only while projects with its external refs exist
