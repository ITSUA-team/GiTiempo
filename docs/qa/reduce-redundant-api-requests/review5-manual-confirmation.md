# Consensus review 5 — manual confirmation

Date: 2026-12-18. Branch: `spec/651-reduce-redundant-api-requests`. Base commit: `67498b64` plus the existing uncommitted fixes. All 25 changed application/UI source hashes match the preceding [post-manual regression trace](post-manual-fix-trace.json). No application code changed during this verification.

**Result: NOT READY — six review findings reproduced in the stated browser scenarios.** The 12 primary viewport cases failed; both additional real-membership-revocation controls passed. Scope and severity qualifications below are important.

## Test environment

Chrome for Testing 161.0.8219.4 (Playwright Docker), desktop 1440×900 and mobile emulation 390×844, real local SPAs and local Nest API using a fresh migrated/seeded PostgreSQL test database `gitiempo_e2e_review5`. Database storage was tmpfs because Docker's regular volume had insufficient free space. Fake Firebase login; no live provider sign-in. Controlled visibility events, delayed/modified responses and synthetic destination workspace were used where specified. Synthetic B reads and controlled POST/PATCH were never sent to the server. For the real revocation control only, the membership for the respective isolated seed account was deleted directly in the isolated DB; no user/staging/production data changed.

[Sanitized browser evidence and final source hashes](review5-manual-confirmation-trace.json). Screenshots and scripts are supplementary local artifacts in `/tmp/gi651-review5-qa/`.

## Findings

| Review finding | Expected | Observed desktop and mobile | Status |
| --- | --- | --- | --- |
| F2 — controlled `GET /projects` 403 | Once an authoritative denial is received, inaccessible targets are no longer displayed or selectable. | A controlled 403 renders the refresh error but retains project groups and the target project. The same target is still offered in Time Entries project filter. | FAIL 2/2 |
| F1/F4/F6/F14/F16 — delayed task creation | After switching from A to B, a task-create result initiated in A must not change B selection or B-scoped cache. | Release held controlled A POST with 201 after selecting B project/task. B project remains selected, task switches to the A-created task. Read-only inspection of the live QueryClient confirms the A task in the B-scoped derived task-options cache under A-project key. | FAIL 2/2 |
| F3 — Admin initial membership join | First focus joins the held initial shell memberships request; successful unchanged authorization leaves active page and filters intact. | One shared successful membership GET. Releasing it triggers three additional GETs (members, projects, invites), replaces the Members search input DOM node and resets the typed filter. Next fresh focus performs zero auth GETs. | FAIL 2/2 |
| F5/F10/F15 — edit dialog own-time narrowing | After successful scope narrowing and task-list omission, the stale replacement task is no longer selectable or saveable. Previously lawful history remains. | One narrowed project GET and one own-time tasks GET omit the synthetic replacement while retaining the original own task. The edit dialog retains and offers the omitted replacement, Save stays enabled, and a PATCH with the revoked task is attempted. PATCH was intercepted and rejected with controlled 403; inline error visible. No write forwarded. | FAIL 2/2 |
| F9 — delayed picker reads after switch | Old workspace cancellation/completion cannot update the new workspace or emit an irrelevant error. | While A projects/GitHub owners GETs are pending, switch to B; canceled A callbacks produce “Could not load timer task options” toast over B. B reads succeed. After choosing B project/task and releasing A GETs, B selection remains correct and no persistent inline error appears. | FAIL 2/2 (stale feedback only; no B data overwrite shown) |
| F12/F17 — project input focus | With an open edit dialog and previously loaded projects, a background successful unchanged GET must retain focus. | Focused enabled project input becomes disabled, document activeElement becomes BODY while one projects GET is held; after response 200 the input re-enables without restoring focus. | FAIL 2/2 |

## Severity and additional controls

- **F2 actual membership loss (both viewports): PASS 2/2.** Removed the active membership for two separate test seed accounts while authenticated in Projects. The real API returned 401 for GET /projects; POST /auth/refresh returned 401; SPA redirected to /login and hid Projects. No controlled denial or fake membership response in this control. This refutes classifying the tested path as a proven P0 authorization bypass. The controlled 403 UX/cache defect remains.
- **F7 role renewal and failed switch: not reproduced through tested UI (desktop).** A second workspace option initially exists while menu open. During held role renewal the option disappears and protected Members content is hidden. No normal switch can be started in that interval. Other concurrency paths remain unverified.
- **F8/F11 repeated focus: observation (desktop).** Two distinct controlled visibility transitions while reads are held generated two GETs each for current timer and projects; first current timer request canceled, both project HTTP reads completed 200. Because these are separate focus waves and the spec does not establish that the first can satisfy the second, this is not classified as a confirmed spec violation.

Initial harness interruptions from Vite host allowlist, modal/menu/toast overlap were resolved with an allowed test hostname and by dismissing overlays. A first mobile 403 attempt got the stale Projects rows but timed out clicking the filter; completed retry confirmed both observations. Only completed primary viewport cases count in the 12 FAILs.

## Outcome

Recommend fixing the five P1 classes and safe handling of authoritative 403; do not treat the verified 401 flow as broken or assert unauthorized server access. This run is targeted behavioral and network QA, no new full automated-suite execution, no physical mobile device, staging/production or live provider authentication, and no pixel-parity audit. Source and OpenSpec tasks remain unchanged.
