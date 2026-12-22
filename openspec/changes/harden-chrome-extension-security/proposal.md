# Proposal

## Why

GitHub issue [#650](https://github.com/ITSUA-team/GiTiempo/issues/650) item 5 (parent [#641](https://github.com/ITSUA-team/GiTiempo/issues/641)) identifies three security-hardening gaps in `apps/chrome-ext`: the injected GitHub issue control attaches an open shadow root that page scripts can read, injected timer buttons accept synthesized click events because no `event.isTrusted` check exists, and the popup interpolates a detected issue number into HTML without escaping. A malicious or compromised GitHub page running arbitrary script could therefore probe the injected control's DOM and drive timer state changes, and the popup render layer depends on the URL parser's number validation rather than its own output escaping.

## What Changes

- **Closed shadow root for the injected control** ([`apps/chrome-ext/src/content/main.ts`]( ../../../apps/chrome-ext/src/content/main.ts), `mountInjectedIssueControl`): the injected UI host changes from `attachShadow({ mode: "open" })` to a closed/protected shadow root so GitHub page scripts cannot read the injected DOM, while content-script-owned behavior (render, timers, destroy) is unchanged through retained element references.
- **Trusted-event validation on injected timer actions** (`bindEvents` in `apps/chrome-ext/src/content/main.ts`): the `Start Timer` and `Stop Timer` click handlers in the injected control ignore synthetic events that do not report `event.isTrusted`, so page scripts cannot start or stop timers by dispatching clicks.
- **Escaped issue-number rendering in the popup** (`apps/chrome-ext/src/popup/render.ts`, `renderIssueCard`): the detected issue number is escaped (and rendered as text) before interpolation, matching the escaping already applied to the issue title, repository, and workspace names; the identical raw interpolation in the injected heading (`renderInjectedIssueHeading` in `apps/chrome-ext/src/content/main.ts`) is hardened the same way.
- No documentation-behavior change is required beyond a privacy checklist note; the manifest, permissions, host access, and MV3 CSP configuration are unchanged.

This affects the frontend layer only (the Chrome extension in `apps/chrome-ext`). It does **not** modify API contracts (`packages/shared`) and does **not** change authentication behavior: sessions, provider flows, and timer API calls behave exactly as specified today.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `chrome-extension`: this change adds security behavior to the existing capability through ADDED requirements in a delta spec (existing requirements stay intact): page-inaccessible rendering for the injected issue control, trusted-event validation for injected timer actions, and literal-text rendering of detected issue numbers in the popup and the injected control heading.

No API contract and no authentication behavior changes.

## Impact

- **Code**: `apps/chrome-ext/src/content/main.ts` (shadow root mode, `bindEvents` guards), `apps/chrome-ext/src/popup/render.ts` (issue-number escaping), and their existing unit tests (`src/content/main.spec.ts`, `src/popup/main.spec.ts`). No manifest or build configuration changes.
- **APIs / contracts**: none. Requests to `POST /time-entries/timer/start-from-github-reference` and `POST /time-entries/timer/stop` are unchanged.
- **Auth**: none.
- **Docs**: `docs/chrome-web-store-privacy.md` gains an engineering note that the release-package inspection should be repeated because the shipped bundle changes; no new permission or remote-code claim is introduced.
- **Behavioral risk**: low. Timer actions now reject synthetic events, which is invisible to real users; the closed shadow root requires no code beyond keeping existing element references inside the mount closure, and the escaping fix does not change rendered output for valid numeric issue numbers.
