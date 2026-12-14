# Spec Delta

## MODIFIED Requirements

### Requirement: Invoice List Page

The invoices list page MUST display a searchable, filterable table of invoices with stats cards, pagination, and a create action, using only backend-provided data.

#### Scenario: Admin sees the full invoice list

- **GIVEN** an authenticated admin opens the invoices page
- **WHEN** invoice data loads successfully
- **THEN** the page shows a table with columns: Invoice reference and recipient, Project, Period (dateFrom–dateTo), Hours (totalHours), Amount (totalAmount with currency), and a Status badge (draft/sent/paid)
- **AND** each invoice's reference is a link that navigates to the invoice detail page
- **AND** the Amount column is formatted using `Intl.NumberFormat` with the invoice's `currency` field
- **AND** the page shows a `Create invoice` action button in the table header

#### Scenario: PM sees scoped invoice list

- **GIVEN** an authenticated PM opens the invoices page
- **WHEN** invoice data loads successfully
- **THEN** the table shows only invoices for projects visible to the PM
- **AND** workspace-wide invoices (null projectId) are not shown to PMs
- **AND** the `Create invoice` action button is visible

#### Scenario: Search filters by invoice title

- **GIVEN** an admin or PM is on the invoices page with loaded data
- **WHEN** the user types in the global search control
- **THEN** the page sends the `search` query parameter to the invoice list endpoint
- **AND** the results are filtered server-side by case-insensitive title match

#### Scenario: Filter row narrows results

- **GIVEN** an admin or PM is on the invoices page
- **WHEN** the user selects a Project, Date range, or Status filter
- **THEN** the page sends the corresponding `projectId`, `dateFrom`, `dateTo`, or `status` query parameters to the invoice list endpoint
- **AND** the Date range filter uses the shared date-range picker with quick-period presets and single-session custom range selection as defined in the `frontend-date-range` capability
- **AND** no amount filter is offered because the API does not support it
- **AND** clearing filters restores the role-allowed result set in the selected group view

#### Scenario: Pagination controls page navigation

- **GIVEN** the invoice list returns more than one page of results
- **WHEN** the user navigates pages
- **THEN** the page shows a pagination control below the table
- **AND** the current page and total pages are derived from the API `meta` response

#### Scenario: Stats cards display invoice summaries

- **GIVEN** an admin or PM opens the invoices page
- **WHEN** invoice stats load successfully
- **THEN** the page shows three stats cards from `GET /invoices/stats`
- **AND** the "Open Invoices" card shows draft + sent count with a breakdown by draft and sent status
- **AND** the "Billed This Month" card shows the sum of `totalAmount` for invoices created this month with a subtitle identifying scope and currency
- **AND** the "Drafts" card shows the draft count with subtitle "Ready for review"
- **AND** the "Billed This Month" total uses the single currency returned by the API `thisMonth` field (multi-currency approximation note is a future enhancement pending API support for per-currency breakdown)

### Requirement: Invoice Create Dialog

The invoices page MUST provide a create dialog that submits only contract-supported fields and previews eligible time entries from the backend.

#### Scenario: Admin creates a workspace-wide invoice

- **GIVEN** an authenticated admin opens the create dialog
- **WHEN** the dialog renders
- **THEN** it shows fields: Title (required), Project (optional), Date range (required), Hourly rate (required, defaults from settings when available), Currency (required, workspace currency options), Discount (optional, default 0), and Notes (optional)
- **AND** the Date range field uses the shared date-range picker with quick-period presets and single-session custom range selection as defined in the `frontend-date-range` capability
- **AND** the admin may leave Project empty to create a workspace-wide invoice
- **AND** no Status field is shown — the invoice is always created as `draft`

#### Scenario: PM must select a project

- **GIVEN** an authenticated PM opens the create dialog
- **WHEN** the dialog renders
- **THEN** the Project field is required and limited to projects visible under the existing PM project-access policy
- **AND** submitting without a project is blocked

#### Scenario: Live eligible-entries preview

- **GIVEN** the user has entered a Date range (and a Project for PMs)
- **WHEN** the preview loads from `GET /invoices/eligible-entries`
- **THEN** the dialog shows the hours and amount for the included selection using the authoritative billing preview
- **AND** the Time entry view shows selectable eligible entries with Date, User, Duration and Description, and the Task view groups those eligible entries
- **AND** the Hourly rate field is pre-filled with `defaultHourlyRate` from the preview response when available
- **AND** Currency is pre-selected with the workspace settings currency as soon as the dialog opens, and the preview `defaultCurrency` fills it only while the workspace settings currency is not yet loaded

#### Scenario: Currency dropdown mirrors workspace settings

- **GIVEN** the user opens the create dialog while the workspace settings currency is known
- **WHEN** the dialog renders
- **THEN** the Currency dropdown lists the same currency options as Settings → Currency (plus the persisted workspace currency first when it is outside the standard option list)
- **AND** the workspace settings currency is already selected before any preview request
- **AND** after the user selects a currency, neither the workspace currency nor preview defaults re-select it automatically

#### Scenario: Empty preview warning

- **GIVEN** the eligible-entries preview returns zero entries
- **WHEN** the preview result is displayed
- **THEN** the dialog explains there are no eligible entries and suggests changing the project or period
- **AND** zero entries alone do not block creation; all required document fields and billing inputs must still be valid

#### Scenario: Successful creation

- **GIVEN** the user has filled all required document fields and supplied valid billing inputs
- **WHEN** the user activates `Create invoice`
- **THEN** the page sends a POST request with only contract-supported fields
- **AND** on success the dialog closes and the invoice list refreshes without a redundant success/info notification

#### Scenario: Domain error on missing rate or currency

- **GIVEN** the user submits without an hourly rate or currency and the workspace has no default
- **WHEN** the API returns 422 with `invoice_rate_required` or `invoice_currency_required`
- **THEN** the page shows the API message beside the corresponding rate or currency field
- **AND** the dialog remains open with the user's input preserved

#### Scenario: Domain error on total overflow

- **GIVEN** the computed total amount exceeds the maximum
- **WHEN** the API returns 422 with `invoice_total_overflow`
- **THEN** the page shows the API message beside the corresponding rate or currency field
- **AND** the dialog remains open

#### Scenario: Create with billing details and selected entries

- **GIVEN** an authorized user opens Create invoice inside a custom group
- **WHEN** the form loads
- **THEN** the personal group is preselected and changeable, and From and How to pay use the workspace invoice defaults
- **AND** the user can edit sender, recipient, service description, payment details, billing inputs and selection before submission
- **AND** the user can exclude individual eligible entries, including all of them, and see included count, billed hours, subtotal, discount and total for the selection
- **AND** a failed preview offers retry and is distinguishable from a successful zero-entry preview
