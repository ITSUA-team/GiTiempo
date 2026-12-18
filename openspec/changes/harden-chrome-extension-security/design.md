# Design

## Context

`apps/chrome-ext` is a Manifest V3 extension with three surfaces: a background service worker, the `chrome-extension://` popup (`popup.html` → `src/popup/`), and a content script registered on `https://github.com/*` that mounts an injected issue control under strict issue-context validation (`src/content/main.ts`). The extension rules live in [`apps/chrome-ext/AGENTS.md`](../../../apps/chrome-ext/AGENTS.md): MV3 only, Tailwind-only UI, no SPA imports, extension-owned storage/messaging/runtime orchestration. This change is single-layer (frontend, extension only); there is no backend or `packages/*` coordination — the timer API calls and session handling are untouched.

Current state relevant to the three fixes (issue #650 item 5, parent #641):

1. **Open shadow root.** `mountInjectedIssueControl` in `src/content/main.ts` (line ~442) creates the host `#gitiempo-extension-root` and calls `host.attachShadow({ mode: "open" })`, appending the content stylesheet and the render root. Page scripts on github.com can therefore read `host.shadowRoot` and the full injected markup. Every other component touches only the retained `root` element reference (`InjectedAppOptions.root`), and `isMountedAtExpectedTarget` checks host/target DOM positions — the shadow root itself is consulted nowhere else.
2. **No trusted-event check.** `bindEvents()` in `createInjectedIssueApp` wires the injected `start-timer`, `stop-timer`, `retry`, and `open-extension` click handlers straight to the timer flows. A github.com page script can synthesize clicks at those buttons and could drive timer start/stop without user interaction.
3. **Unescaped issue number.** The popup `renderIssueCard` in `src/popup/render.ts` (line ~194) interpolates `#${pageContext.issueNumber}` as raw markup while the adjoining title and repo go through `escapeHtml` (`src/lib/html.ts`). The injected heading `renderInjectedIssueHeading` in `src/content/main.ts` (line ~81) has the same raw interpolation of the same field. Issue numbers are validated as positive safe integers by the context detector, so this is defense-in-depth at the output-encoding layer — but the popup render layer should not depend on the detector's guarantee.

## Goals / Non-Goals

**Goals:**

- Injected control markup becomes unreadable to page scripts (closed shadow root).
- Injected timer actions ignore synthesized events; real user activation is unaffected.
- Issue numbers are output-encoded at render time in the popup and the injected heading.
- Regression tests for all three behaviors; existing 146+ test suite keeps passing.

**Non-Goals:**

- No manifest, permission, host-permission, CSP, or build-config changes; no new dependencies.
- No `isTrusted` gate in the popup: the popup document is an isolated extension page that github.com scripts cannot reach, and the issue scope targets the injected timer buttons.
- No visual, markup-layout, or state changes for real users — rendered output for valid data stays identical (no `.pen` frame parity delta; `docs/ui/*` UI rules are unaffected).
- No rework of the string-rendering architecture, background messaging, or session/token handling.

## Decisions

### `apps/chrome-ext` — content script (`src/content/main.ts`)

**1. Closed shadow root in `mountInjectedIssueControl`.** Change `attachShadow({ mode: "open" })` to `mode: "closed"` and keep the returned reference in the mount closure, exactly as the current `root` reference is retained.

*Why*: closed is the strongest available isolation against page scripts (issue 650.5.1 explicitly asks for a closed/protected root) and costs one keyword because the app already renders through the held element reference.

*Alternatives considered*:
- Keep an open root and rely on the GitHub page CSP — rejected: it does not prevent script reads, and the target origin allows first-party page scripts.
- Wrap the control in a custom element with private internals (`ElementInternals`) — rejected: disproportionate; does not beat `closed` mode for this single-host injection.
- Keep open mode and move sensitive markup elsewhere (e.g. into the background page and render via screenshot/iframe) — rejected: rewrites the mounting architecture for no behavioral gain; the control must remain page-local per the existing mount requirements.

*Interaction with existing architecture*: `createInjectedIssueApp` receives `root` as an element and re-renders via `root.innerHTML`; `bootstrapInjectedIssueControl` only compares host/target positions during remount checks; `destroy()` removes the host. All of these keep working with a closed root. The only behavior change observable to page scripts is the loss of `host.shadowRoot` access.

**2. Trusted-input guard in `bindEvents`.** Add an early return on `!event.isTrusted` at the top of each injected click handler. The normative spec requirement covers `start-timer` and `stop-timer` (the state-changing actions singled out by the issue); `retry` and `open-extension` receive the identical one-line guard for consistency because they share the same bind site — rejecting synthesized events there also prevents scripted retry loops and open-popup spam. Handlers keep their existing `preventDefault`/`stopPropagation` behavior for trusted events.

*Alternatives considered*:
- A delegated capture listener on the shadow root that filters untrusted events for all buttons — rejected: the current per-button binding is explicit and tested; a delegation layer adds indirection.
- Nonce/token confirmation in the background service worker for each timer mutation — rejected: the backend already authorizes mutations; input-origin filtering belongs at the event boundary, and the message channel is not reachable from page scripts.

*Test note*: in jsdom, dispatched events always report `isTrusted: false`, and it is an init-only property — regression tests must patch it per-event (e.g. `Object.defineProperty(event, "isTrusted", { value: true })`) to exercise both branches. This is why the spec includes the trusted-click-still-works scenario.

### `apps/chrome-ext` — popup and injected rendering

**3. Escape issue numbers through the shared escaping helper.** Route the issue number through `escapeHtml` at both render sites: `renderIssueCard` in `src/popup/render.ts` and `renderInjectedIssueHeading` in `src/content/main.ts` (string conversion as needed, since values are numeric at the type level). The popup running-timer task line already escapes the composed `#number` + title string as a whole and stays as-is.

*Why*: one uniform output-encoding rule for every interpolated dynamic value keeps the renders self-consistent and removes the popup's dependence on the context detector's validation order (issue 650.5.3).

*Alternatives considered*:
- Validate-and-throw at the context detector for non-numeric values — unnecessary: the detector already restricts numbers, and throwing in render paths would surface errors to users rather than degrade gracefully.
- Render values via `textContent` node building instead of HTML strings — rejected: a architectural rewrite of both renderers, beyond this change.

### `docs` — `docs/chrome-web-store-privacy.md`

**4. Release-inspection engineering note.** Add a short 2026-12 engineering entry stating that the extension bundle changes (content script and popup render), so the release-package inspection gates ("Build and inspect the final Chrome artifact…"/remote-code review in the CWS release checklist) must be repeated before the next submission; no permissions, host, CSP, or remote-code declaration changes.

*Why*: the document's own gates require a fresh inspection whenever the produced archive changes; recording this avoids a stale hash claim later.

## Risks / Trade-offs

- [Closed root hides the injected UI from devtools inspection, complicating manual troubleshooting] → Keep `data-testid` markers and rely on the popup/extension-owned surfaces for state; document a debugging note in the extension README if needed.
- [A future change might assume `host.shadowRoot` is readable (regressing to an inaccessible root or breaking on it)] → The mount closure retains the root reference; a regression test asserts the UI still renders/updates/destroys while a page-context probe cannot reach the shadow root.
- [jsdom's always-untrusted events make the isTrusted guard hard to test naively] → Tests patch `isTrusted` per event (see decision 2); a naive `button.click()`-based test would fail without it.
- [Over-escaping could mangle expected output] → Issue numbers are digits at the type level; output for valid values is unchanged, covered by an exact-output regression test.
- [Extension store review surface changes] → No manifest/CWS declaration changes; only the privacy checklist note (decision 4) keeps the release inspection gate honest.

## Migration Plan

No data or deployment migration. Land the three fixes behind the normal extension release train (`pnpm --filter chrome-ext build` for Chrome/Firefox targets); rollback is a plain revert commit. Before the next Chrome Web Store upload, repeat the release-package inspection per `docs/chrome-web-store-privacy.md` and record the new result there.

## Open Questions

(none)
