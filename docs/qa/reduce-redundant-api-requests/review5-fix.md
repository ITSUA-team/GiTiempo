# Consensus review 5 — fixes and manual regression

Date: 2026-12-18. Branch: `spec/651-reduce-redundant-api-requests`. Base commit: `67498b64`, with the previous and current uncommitted fixes.

**Result: PASS — all 12 reproduced primary viewport cases passed; 4 additional browser controls passed.** [Previous manual confirmation](review5-manual-confirmation.md) · [Sanitized browser trace, automated results and source hashes](review5-fix-trace.json).

## Fixes and browser evidence

Chrome for Testing 161.0.8219.4, desktop 1440×900 and mobile emulation 390×844. Real local SPAs and Nest API, isolated migrated/seeded PostgreSQL tmpfs; fake Firebase sign-in. Held responses, artificial destination workspace and controlled permission changes were used for the specific race and access scenarios.

| Previously confirmed defect | Actual result on both viewports | Status |
| --- | --- | --- |
| F2 — visible project collection authoritative 403 | Project groups hidden; request error and retry visible; inaccessible target not offered in Time Entries. Real 200 recovery returned project groups. A subsequent warm filter denial cleared its URL project ID and displayed label with one projects GET. | PASS 2/2 |
| F1/F4/F6/F14/F16 — delayed create after workspace switch | Old A POST 201 did not change B project/task selection or populate B derived task options cache; one B task GET. | PASS 2/2 |
| F3 — initial Admin focus shares pending memberships | One memberships GET; no extra members/projects/invites page reads; search node and typed value preserved; next fresh focus issued no auth/page reads. | PASS 2/2 |
| F5/F10/F15 — edit replacement no longer available in own-time | One projects GET and one narrowed tasks GET; stale selection and suggestion removed; attempted invalid saves produced zero PATCH. Original own task still selectable; intercepted valid same-task PATCH generated once and closed dialog. | PASS 2/2 |
| F9 — stale timer option loads after switch | Old projects and owners responses did not affect the current picker or produce stale toast; even an old owners response containing an organization did not trigger an extra organization GET in the destination. One B projects, one owners and one task GET. | PASS 2/2 |
| F12/F17 — project input during unchanged background refresh | Same enabled project input retained focus before, during and after one held projects GET. | PASS 2/2 |
| Dashboard edit-dialog focus (additional) | Same interaction and focus retention, one projects GET. | PASS 2/2 |
| Actual membership loss (additional) | Deleting only the respective test seed memberships produced real projects 401 and refresh 401; redirected to login; no projects displayed. | PASS 2/2 |

The save button remains enabled after an invalid replacement is cleared, consistent with form validation: it displays a required-field error and cannot issue the revoked PATCH. During reconciliation, the button is disabled. The final revision additionally guards a stale reconciliation lock when the selected project changes and authoritative denial of an inactive original project (automated regression tests). The independent review identified a duplicate GitHub page GET on structural sharing after a stale equal task refetch; the canonical cache reference and pagination scope guards prevent this, covered by focused tests.

## Automated verification

- `pnpm typecheck`, `pnpm lint`, `pnpm test`: PASS (5,296 package tests plus 5 CI target-detection tests). User SPA 906 tests; Admin SPA 1,670 tests.
- API E2E: 634 tests / 45 files PASS. Executed directly against a separate isolated migrated/seeded PostgreSQL tmpfs database rather than the root Docker Compose wrapper because normal Docker volume storage was previously exhausted.
- Both SPA production builds: PASS.
- `pnpm exec openspec validate reduce-redundant-api-requests --strict`: PASS; all OpenSpec task checkboxes checked.
- `git diff --check`: PASS.

## Acceptance boundaries

Changed interaction states were checked against the existing Pencil project/task, timer picker, Time Entries dialog and Admin Members frames (yAu6B, FRM1d, LKDTn, R2FI0, hjdYE, sBfSO) and desktop/mobile screenshots. No layout or design-token changes were required by the behavioral fixes; no new visual deviation was observed in the exercised states. This is not a whole-app pixel-parity audit. Mobile emulation is not a physical-device test. GitHub/provider sign-in was not live; synthetic scenario requests were controlled, and the task creation and valid entry PATCH responses were intercepted, not forwarded. Actual membership revocation used only the disposable test DB. Existing lint, build size and dependency/lockfile synchronization warnings remain. Previous F7 and F8/F11 observations were not confirmed defects and were not changed by this task. The analogous Time Entries repository pagination path was not independently stress-tested under workspace switch. Local screenshots and harnesses: `/tmp/gi651-review5-fix/`. No commit or push.
