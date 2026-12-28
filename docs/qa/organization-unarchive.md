# Organization unarchive — issue #677

## Browser acceptance (2026-12-28)

Environment: local admin SPA and Nest API, isolated migrated and seeded PostgreSQL 16 database `gitiempo_e2e_677qa`, test authentication. Chrome in a dedicated Playwright container, desktop 1440 × 900 and mobile emulation 390 × 844. No production or developer database writes.

Pre-edit parity checklist (Admin Projects, Admin Projects — Mobile, and Projects · Organization control states in `GITiempo.pen`):

- Preserve the 56px rounded tag bar, 32px pills, 8px spacing, selected accent tint and archived dimming/strikethrough.
- Preserve the 32px ellipsis Manage trigger beside the organization title, classification and applicable status on both viewports; retain accessible Manage label and pressed tag state.
- Preserve existing desktop statistics, mobile project cards and filters; change only archive-dependent actions.
- Reuse the existing organization confirmation shell, responsive width, Cancel-first focus and Escape behavior. Keep ordinary success quiet and explain any conflicting names.

On both viewports, create a Manual organization with two projects and three tasks. Archive one project and one task in the other project independently, and start a timer on the remaining active task. In Projects, archive the organization from its Manage menu. Filter the rows to one project, open Unarchive, cancel, open again and confirm. Reload the page and check the descendants and stopped entry through the API.

| Check | Desktop | Mobile |
| --- | --- | --- |
| Selected archived tag and Manage action | Pass | Pass |
| Dialog names the organization and shows 2 projects, 3 tasks despite the filter | Pass | Pass |
| Warning includes separately archived items and stopped timers | Pass | Pass |
| Cancel closes dialog, no restore request | Pass | Pass |
| Confirm sends exactly one POST; selection and search filter stay applied | Pass | Pass |
| Active tag and Archive action return without a page reload | Pass | Pass |
| After reload: 2 active projects, 3 active tasks, 0 inactive tasks | Pass | Pass |
| Archived timer remains stopped | Pass | Pass |
| Browser page errors | None | None |

Visual parity: the existing selected-pill and Manage trigger patterns, classification badge, desktop statistics/table and mobile project cards are retained. The new confirmation uses the existing organization dialog shell with Cancel and the primary Unarchive action; the desktop and mobile confirmation layouts fit the respective viewports. No separate approved Unarchive dialog frame exists, so the existing confirmation pattern is the visual reference. No new layout deviation was observed in the tested flow.

## Automated verification

- `pnpm typecheck` and `pnpm lint`: pass (lint warnings in unchanged files only).
- Full test workflow: 5,736 tests passed, 6 skipped, including 1,773 admin-web tests and the five CI target-detection tests. The first parallel run encountered timeouts; the same Turbo test tasks passed on a serial rerun with `VITEST_MAX_WORKERS=2 pnpm exec turbo run test --concurrency=1 --env-mode=loose`, followed by `node --test .github/scripts/detect-ci-targets.test.mjs`.
- `pnpm api:e2e:docker`: 50 files, 687 tests passed, including 24 new unarchive scenarios. Used an isolated Compose project and a temporary Docker CLI configuration to avoid writing the user's Docker configuration.
- `pnpm openapi:export` and `openspec validate unarchive-organization --strict`: pass.
