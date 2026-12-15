# Proposal

## Why

GitHub #472 reports an unclear Hours choice, a clipped Billable % filter and a suspect total on Admin Reports. Make the choices readable and verify the total against the filtered data.

## What Changes

- Offer only Any, 8h+ and 40h+ on desktop and mobile.
- **BREAKING** Saved-report configuration writes reject `gt0`. Existing presets load with Hours set to Any.
- Fit Below 50% in both Select states and align the column through the footer.
- Verify weighted totals and rounding across filters, collapse and exports. Preserve summary card scope and grouping behavior.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `admin-pages` defines Reports filter choices, label visibility and total presentation.
- `saved-reports` defines Hours compatibility for stored presets and current writes.

## Impact

Admin frontend, shared validation, generated API contract, regression tests and admin UI documentation. No authentication, Projects, global style, database or reporting endpoint changes planned.
