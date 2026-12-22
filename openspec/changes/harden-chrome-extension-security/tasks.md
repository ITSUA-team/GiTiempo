# Tasks

## 1. chrome-ext — injected control isolation (closed shadow root)

- [x] 1.1 In `src/content/main.ts` `mountInjectedIssueControl`, attach the shadow root in closed mode and keep the returned root reference in the mount closure; verify `pnpm --filter chrome-ext test` keeps the existing mount/remount tests passing.
- [x] 1.2 Add a regression test in `src/content/main.spec.ts` asserting a page-side probe cannot reach the injected markup (host exposes no shadow root) while the control still renders its idle state; verify the new test passes.

## 2. chrome-ext — trusted-event gating on injected timer actions

- [x] 2.1 In `src/content/main.ts` `bindEvents`, add an early `isTrusted` guard to the `start-timer` and `stop-timer` click handlers (and the same one-line guard to `retry` and `open-extension` for consistency); verify existing event-handling tests still pass with `pnpm --filter chrome-ext test`.
- [x] 2.2 Add unit tests in `src/content/main.spec.ts` covering both branches: a synthesized click (default jsdom `isTrusted: false`) on `Start Timer`/`Stop Timer` must not invoke the runtime timer mutation and leaves state unchanged, while an event with a patched trusted `isTrusted` flag proceeds through the normal flow; verify `pnpm --filter chrome-ext typecheck` and `pnpm --filter chrome-ext test` pass.

## 3. chrome-ext — issue-number output encoding

- [x] 3.1 In `src/popup/render.ts` `renderIssueCard`, render the detected issue number through the shared HTML escaping helper so the `#<number> <title>` line contains no raw markup; add a `src/popup/main.spec.ts` regression asserting the rendered output for a valid numeric issue number is byte-identical to today's.
- [x] 3.2 In `src/content/main.ts` `renderInjectedIssueHeading`, apply the same escaping to the `<repo> · #<number>` line; extend `src/content/main.spec.ts` with the same exact-output regression; verify `pnpm --filter chrome-ext test` passes.

## 4. chrome-ext — full verification

- [x] 4.1 Run `pnpm --filter chrome-ext typecheck`, `pnpm --filter chrome-ext lint`, and `pnpm --filter chrome-ext test` (all suites) and confirm zero new errors.
- [x] 4.2 Run `pnpm --filter chrome-ext build` for both `chrome` and (`EXT_TARGET=firefox`) targets and confirm the bundles build successfully. (Verified locally for both targets with the committed `.env.example` defaults plus a placeholder for the release-only `VITE_EXTENSION_GOOGLE_CLIENT_ID`; real release env values are not in the repository.)
- [ ] 4.3 Manually verify on an unpacked Chrome build: load an unpacked build on a supported GitHub issue, confirm start/stop work by real clicks and keyboard, confirm a console page-context probe cannot read the injected control markup, and confirm the popup issue card shows the correct `#<number> <title>` text; record the results in this change. (Manual verification needed on an unpacked Chrome build.)

## 5. docs

- [ ] 5.1 Add a 2026-12 engineering note to `docs/chrome-web-store-privacy.md` stating the extension bundle changes (content script isolation, trusted-event gating, render escaping) and that the release-package inspection and remote-code review must be repeated before the next submission, with no permission, host, CSP, or remote-code declaration changes; verify the note appears under the existing release-checklist sections. (The 2026-12 engineering note is added to `docs/chrome-web-store-privacy.md`, but the release-package inspection and remote-code review it mandates must be repeated on the rebuilt archive before the next submission.)

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result and reference the implementation in issue #650 (item 5).
