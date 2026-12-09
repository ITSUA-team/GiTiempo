# Design

## Context

`InvoiceDetailDocument.vue` uses one payment heading for both invoice modes and currently selects its text using the mobile viewport flag. That flag also controls payment-line grouping and notes placement. The Detail frames listed in `docs/ui/pages-admin.md` originally mirrored the viewport-dependent copy.

## Goals / Non-Goals

- Keep the change local to the existing payment heading and targeted regression coverage.
- Preserve the heading level, typography, spacing, applicable payment fields and links, and responsive rendering. Editor labels and PDF output are outside scope.

## Decisions

- **Admin web.** Follow `apps/admin-web/AGENTS.md` and the frontend rules skill. Replace the viewport-dependent expression inside the existing payment `h2` in `apps/admin-web/src/components/invoices/InvoiceDetailDocument.vue` with static text. Keep the mobile flag in the existing layout and content logic. Use the existing view tests in `apps/admin-web/src/views/InvoiceDetailView.spec.ts` for the four mode and viewport combinations.
- **Approved design.** Desktop frames `i527_0281` and `task_detail_desktop` already say **Payment instructions**. The project manager approved unifying the desktop and mobile headings for #538. The developer selected **Payment instructions** and updated the heading text in mobile frames `i527_1217` (text node `i527_1213`) and `task_detail_mobile` (text node `itm_1069`). The correction in `GITiempo.pen` is limited to those two text nodes. The existing heading supports the new text without a PrimeVue exception.

## Risks / Trade-offs

- The longer mobile heading can wrap and change the card height. Check the actual invoice detail page at 375 and 639 px and compare its transition to the desktop layout at 640 px.
- The mobile viewport flag also controls saved content presentation. Limit the production diff to heading text and verify payment lines, the Card payment link, and notes placement against the current behavior.
