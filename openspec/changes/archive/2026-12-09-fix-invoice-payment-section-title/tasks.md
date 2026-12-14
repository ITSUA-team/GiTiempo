# Tasks

## 1. Approved invoice detail design

- [x] 1.1 Record the manager’s approval to unify the headings and the developer’s selection of **Payment instructions**. Update the two text nodes in mobile Detail frames `i527_1217` and `task_detail_mobile` in `GITiempo.pen` and verify that all four Detail frames display the same title and the diff is confined to those nodes.

## 2. Admin web

- [x] 2.1 Set the existing payment heading to **Payment instructions** in `InvoiceDetailDocument.vue`. In `InvoiceDetailView.spec.ts`, assert the exact heading in all four combinations of Time entry and Task with desktop and mobile viewport branches. Confirm the existing `Pay online` and applicable-field test still passes. Run the focused view suite and check that the production diff is limited to the heading.
- [x] 2.2 Open saved invoices in both modes on the real admin invoice detail page at 375, 639, and 640 CSS px. Confirm identical heading text at all six combinations, the expected mobile and desktop layouts, and readable heading fit. Check that payment lines, the Card payment link, and notes still render as before. Record each scenario's result and evidence, compare with the four approved frames, and document any remaining design deltas or PrimeVue constraints.
- [x] 2.3 Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `openspec validate fix-invoice-payment-section-title --strict`. Record the outcomes.

## Verification results

Time entry browser QA on revision `5cfc0fd3` with the heading, test, and design changes present in the working tree. Existing saved invoice `/invoices/34851736-1b94-4744-bb7a-4b96850b8fa8` in Time entry mode, with Card payment and notes.

| Saved mode | Width | Result |
|---|---:|---|
| Time entry | 375 px | PASS. Cards, exact heading fits, three payment lines and HTTPS Pay online link visible, notes below the payment card. |
| Time entry | 639 px | PASS. Cards, exact heading fits, three payment lines and HTTPS Pay online link visible, notes below the payment card. |
| Time entry | 640 px | PASS. Table, exact heading fits, three payment lines and HTTPS Pay online link visible, notes inside the payment card. |
| Task | 375 px | PASS (manual). Exact heading, correct mobile layout, payment details, Pay online link, and notes. No visual regressions observed. |
| Task | 639 px | PASS (manual). Exact heading, correct mobile layout, payment details, Pay online link, and notes. No visual regressions observed. |
| Task | 640 px | PASS (manual). Exact heading, correct desktop layout, payment details, Pay online link, and notes. No visual regressions observed. |

The browser run used an isolated headless Chrome profile and recorded DOM checks in the local run log `/tmp/gitiempo-538-browser-final.log`. No screenshots were retained. The heading text matches all four updated Detail frames. The two mobile title nodes are the only Pencil changes. No PrimeVue exception was needed. The requester manually verified the saved Task invoice at all three widths and visually checked both updated mobile Detail frames in Pencil. The requester also reported an independent JSON comparison confirming that only the two expected text nodes changed.

- Focused `InvoiceDetailView.spec.ts` run passed all 59 tests, including the four heading cases and existing Card coverage. Both new mobile cases failed before the heading change. The full Admin Web run with `pnpm --filter admin-web test --maxWorkers=2` passed all 1,303 tests across 102 files.
- `pnpm lint` passed, with warnings in unrelated files. Root typecheck passed with `XDG_CONFIG_HOME=/tmp/gitiempo-538-xdg ASTRO_TELEMETRY_DISABLED=1 pnpm typecheck --env-mode=loose` after the default Astro configuration directory was unavailable.
- `openspec validate fix-invoice-payment-section-title --strict` and `git diff --check` passed.
- Root `pnpm test` did not pass. The first run hit Chrome extension timeouts. The reduced-concurrency retry reached API failures, including the E2E database guard and corrupt PNG logo tests. Both reproduced in a focused single-worker run inside the sandbox. The same two API files passed all 44 tests in an isolated retry outside the sandbox. The final strict full-suite attempt was interrupted before a result and no further outside-sandbox attempts were made. The requester subsequently completed the full verification outside the Codex sandbox:

  - `pnpm --filter admin-web test --maxWorkers=1 src/components/invoices/InvoiceCreateDialog.spec.ts` passed 132/132 tests, including the previously timed-out case.
  - `pnpm exec turbo run test --concurrency=1` completed successfully with 11/11 tasks, 10 cached, in 3m45.344s.
  - `node --test .github/scripts/detect-ci-targets.test.mjs` passed 5/5 tests.
