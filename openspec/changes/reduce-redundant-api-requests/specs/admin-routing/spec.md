# Spec Delta

## MODIFIED Requirements

### Requirement: Revoked Invoice Permission Closes Open Invoice Page

Admin-web SHALL treat a change in `canViewInvoices` as an authorization change. If a PM loses access on an invoice route, the next eligible focus check that detects revocation SHALL redirect to forbidden. A workspace switch SHALL evaluate the destination permissions immediately and redirect to the dashboard if access is missing.

#### Scenario: PM on invoices page redirected to forbidden when permission revoked on focus

- **GIVEN** a PM with `canViewInvoices = true` is on `/invoices`
- **WHEN** the window regains focus and the next eligible authorization check detects `canViewInvoices` changed to `false`
- **THEN** the router redirects to the forbidden route

#### Scenario: PM on invoices page redirected to dashboard when switching to workspace without permission

- **GIVEN** a PM with `canViewInvoices = true` is on `/invoices`
- **WHEN** the PM switches within the 60-second window to a workspace where `canViewInvoices = false`
- **THEN** the router redirects to the dashboard route

#### Scenario: Invoice detail loses access after a recent check

- **GIVEN** a PM is on `/invoices/:id` and permission is revoked remotely after a successful check
- **WHEN** focus returns before 60 seconds and again at or after 60 seconds with no intervening authorization update
- **THEN** the early focus does not repeat the check or extend its lifetime
- **AND** the later focus detects the revocation and redirects to forbidden

## ADDED Requirements

### Requirement: Admin Route Access Gate Explains Hidden Content

When the authenticated admin shell cannot render a protected route because its current authorization context is unavailable or inconsistent, it MUST keep protected content unmounted and show a neutral, accessible status explaining why the content is hidden. This status MUST NOT replace the existing authorization gate, recovery feedback or redirect behavior.

#### Scenario: Authorization reconciliation blocks route rendering

- **GIVEN** the admin shell's existing route access gate prevents the protected route from rendering
- **WHEN** its main content area renders during reconciliation or after an unsuccessful check
- **THEN** it shows a status explaining that page content is hidden until access is verified
- **AND** the blocked protected view is not mounted and no stale protected content is exposed
- **AND** the status does not imply ongoing network activity after a check has failed
- **AND** normal route rendering resumes only when the existing access gate allows it
