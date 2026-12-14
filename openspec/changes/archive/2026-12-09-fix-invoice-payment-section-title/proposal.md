# Proposal

## Why

The payment section on admin invoice details uses different headings depending on the viewport. Readers should see the same heading when they open the same saved invoice on desktop or mobile. [GitHub issue #538](https://github.com/ITSUA-team/GiTiempo/issues/538)

## What Changes

- Use the existing desktop heading **Payment instructions** at every viewport width in both Time entry and Task modes.
- Preserve payment behavior, responsive layout, editor copy, and individual payment field labels.
- Align the two mobile Detail headings with the desktop wording as part of the manager-approved unification.
- Cover both modes and both viewport branches in regression tests and verify the responsive layout at 375, 639, and 640 px.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `admin-invoices-page` requires one payment section heading across widths and saved invoice display modes.

## Impact

Admin frontend copy and focused view tests, plus the two mobile Detail design text nodes. API contracts, authentication, and PDF output are unaffected.
