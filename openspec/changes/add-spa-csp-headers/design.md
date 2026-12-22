# Design

## Context

Both SPAs deploy as Cloudflare Workers Static Assets (`apps/<app>/wrangler.toml`, assets directory `./dist`, `not_found_handling = "single-page-application"`), built and verified by the existing GitHub Actions gates, then `wrangler deploy --env staging|production` (wrangler `^4.153.0`). Nothing today adds response headers. Workers Static Assets natively parses an `_headers` file placed in the assets directory (the Vite `public/` directory) and applies its rules to every served asset response — including the SPA fallback — without changing the deploy architecture; the file itself is not served and does not apply to Worker-generated responses, which is irrelevant here because these Workers generate no responses themselves. Local `vite dev`, tests, and CI are unaffected because header application happens only at the Cloudflare edge.

See `proposal.md` for motivation and `specs/frontend-staging-deploys` / `specs/frontend-auth` deltas for the normative behavior.

## Goals / Non-Goals

**Goals:**

- Every served response of the user-web and admin-web Workers (staging and production) carries `Content-Security-Policy` with `frame-ancestors 'none'`, plus `X-Frame-Options: DENY` as a legacy companion.
- The policy allowlists only what the apps actually use, derived from committed config rather than guesswork, and every specified user flow still works (verified in staging before production).
- The refresh-token storage decision (localStorage stays; cookie migration is a separate future change) is recorded normatively in `specs/frontend-auth`.

**Non-Goals:**

- No changes to `src/` of either SPA, no UI work (so `docs/ui/*` / `.pen` parity rules do not apply), no API or contract changes, no landing-web changes, no changing of wrangler deploy workflows beyond what already ships via `dist/`.
- No cookie-based refresh-token transport (explicit follow-up), no report-only CSP phase, no reporting collector.

## Decisions

### D1: Delivery via a generated `_headers` at the assets directory root

- **Chosen:** a build-time Vite plugin (`cloudflare-static-assets-headers`, defined inline in each app's `vite.config.ts`) writes `dist/_headers` at build end; wrangler applies it to asset responses. The static `public/_headers` approach was replaced per review finding F7 (see D2).
- **Rejected:** a Worker script or `assets.run_worker_first` to inject headers — changes the response architecture of both Workers for no benefit; `<meta http-equiv="Content-Security-Policy">` in `index.html` — cannot express `frame-ancestors` (ignored as meta) and would not cover non-HTML assets; a committed static `public/_headers` — cannot be per-environment (D2).

### D2: Per-environment generated policy (replacing the committed union)

Review finding F7: a committed static `_headers` must be the union of both environments, which lets every environment's policy also list the other environment's first-party origins; the `frontend-staging-deploys` spec only allows that breadth for staging. The `_headers` file is therefore generated at build time from the build environment's `VITE_API_BASE_URL` (API origin, `connect-src`) and `VITE_FIREBASE_AUTH_DOMAIN` (auth origin, `connect-src`/`frame-src`), so each environment's policy lists only its own origins; the app origins always resolve via `'self'`.

Fail-closed behavior: when an origin variable is empty or unset the build still emits a policy without that origin (strictest possible) and logs a warning. Deploy builds always have both variables because every frontend deploy workflow `require_env`-checks them before building; non-deploy CI builds legitimately run without deployment env vars, so a hard build failure there would break the CI gates for no deploy value. The generated file is the fail-closed artifact: it is written on every build and still asserted post-deploy with `curl` (same evidence as the previously committed static file).

### D3: CSP allowlist derivation

Origins are derived from `deploy/github-environment.{staging,production}.example.env` and the app bootstrap code:

| Directive | Allowlist (staging + production union) | Derived from |
| --- | --- | --- |
| `default-src` | `'self'` | static assets + same-origin resources |
| `script-src` | `'self'`, `https://apis.google.com`, `https://www.gstatic.com` | Firebase Auth web-channel/reCAPTCHA loaders; app bundles are `'self'` (no `unsafe-eval`: production Vue/PrimeVue builds do not require it) |
| `style-src` | `'self'`, `'unsafe-inline'` | PrimeVue v4 styled mode and Tailwind v4 inject inline styles at bootstrap (`@gitiempo/web-config/theme`) |
| `img-src` | `'self'`, `data:`, `https:` | base64 invoice logos (`invoiceLogoSchema` data URLs), identity-provider avatars (Google `*.googleusercontent.com`), GitHub avatars (`avatars.githubusercontent.com`), and user-set `avatarUrl` (the users contract currently permits any HTTPS URL up to 2048 chars) |
| `font-src` | `'self'` | self-hosted PrimeIcons; confirm no external font hosts during verification |
| `connect-src` | `'self'`, the environment's API origin (from `VITE_API_BASE_URL`), the environment's `authDomain` origin, `https://*.googleapis.com`, `https://apis.google.com` | `VITE_API_BASE_URL` (`gitiempo-api.itsua.dev` / `api.gitiempo.com`), Firebase Auth REST endpoints (`identitytoolkit`, `securetoken`), SDK telemetry |
| `frame-src` | `'self'`, the environment's `authDomain` origin | the Firebase Auth iframe under `VITE_FIREBASE_AUTH_DOMAIN` |
| `object-src` | `'none'` | no plugin content |
| `base-uri` | `'self'` | prevents injected `<base>` hijack |
| `form-action` | `'self'` | no HTML form cross-origin posts (auth goes through Firebase SDK requests) |
| `frame-ancestors` | `'none'` | embedding guard (enforcement-only directive; header-only) |

The exact final list is settled empirically: staging walkthrough of email/password + Google sign-in, bootstrap restore with token rotation, logout, workspace switch, cross-app links, avatar and invoice-logo rendering, GitHub org avatar views, and the extension install link — any observed violation is resolved by widening only for that observed origin, then `docs/deployment.md` records the settled list. `VITE_FIREBASE_AUTH_DOMAIN` actual values live in GitHub Environment secrets (not in the repo), so the values are confirmed from the environments or from a staging network trace during implementation.

### D4: Enforce immediately, gated by staging

No `Content-Security-Policy-Report-Only` phase: with no reporting collector configured it would produce no signal, and the flow set is small enough to verify manually in staging. Order of operations: staging first, walkthrough clean, then production. Alternative rejected because it adds deploy plumbing without evidence.

### D5: Refresh-token storage stays in browser localStorage

The decision required by issue #649: **keep** the refresh token in `localStorage` via `packages/web-shared/src/session-storage.ts` and rely on the enforced CSP as the XSS mitigation. Migrating to an `HttpOnly` cookie is a separate future change because it spans all layers — API cookie issuance (`Set-Cookie`, `SameSite`/`HttpOnly`, CSRF protection), frontend fetch/refresh flows, the chrome extension's GitHub sign-in flow, and Cloudflare/VPS domain topology — and cannot ride along with a header-only fix. This keeps `packages/web-shared` untouched in this change (consistent with `packages/web-shared/AGENTS.md`; shared leave `session-storage.ts` is behavior-identical). Residual risk is explicit: any script that defeats CSP can still read the persisted token; CSP reduces that likelihood materially (no `unsafe-eval`, no third-party scripts, no plugin content) but does not eliminate it.

**Backend/frontend coordination:** none in this change — headers only, no API surface touches. The future cookie migration would need coordinated `apps/api` + `packages/web-shared` + both SPAs work.

## Planned file changes (grouped)

- **`apps/user-web`** (see `apps/user-web/AGENTS.md`; frontend conventions apply, no UI rules triggered):
  - build-time `_headers` generation in `apps/user-web/vite.config.ts` (the `cloudflare-static-assets-headers` plugin with the policy from D3; app origin `gitiempo.itsua.dev` / `app.gitiempo.com` resolves via `'self'`). No committed `_headers` remains.
  - no `src/` changes; verification is lint/typecheck/build, plus confirm `dist/_headers` exists after the build and lists only the build environment's origins.
- **`apps/admin-web`** (see `apps/admin-web/AGENTS.md`; same auth model as user-web):
  - same generator in `apps/admin-web/vite.config.ts` with admin origins (`gitiempo-admin.itsua.dev` / `admin.gitiempo.com`). No committed `_headers` remains.
  - no `src/` changes; same verification.
- **`packages/web-shared`**: no changes — `session-storage.ts` intentionally untouched (D5).
- **`apps/api`, `packages/shared`**: no changes.
- **`docs/`**: `docs/deployment.md` gains a security-headers section (what is shipped, where the origins come from, post-deploy header checks, rollback), linked next to the existing deploy and rollback guidance.

## Risks / Trade-offs

- [A Firebase/Google SDK origin is missing from the allowlist and staging flows break] → empirical staging walkthrough before production; widen only observed origins; record the settled list in `docs/deployment.md`.
- [An untested flow breaks in production] → staging deployment precedes production in the task order; header smoke checks with `curl` on all four hostnames; rollback is an independent per-app redeploy of the previous Worker version (existing rollback procedure).
- [The `_headers` file silently stops shipping (e.g., a Vite `publicDir` change)] → every deploy task asserts `dist/_headers` exists locally, and post-deploy `curl` checks assert the header is present.
- [`'unsafe-inline'` in `style-src` weakens the policy] → required by PrimeVue/Tailwind runtime style injection; inline styles cannot execute script; documented rather than fought.
- [A deploy build runs without `VITE_API_BASE_URL` / `VITE_FIREBASE_AUTH_DOMAIN` and ships a CSP without the app's own API/auth origins] → every frontend deploy workflow `require_env`-checks both variables before building, the generator logs a warning and omits the origin (fail-closed), and post-deploy `curl` checks assert the header is present.
- [`img-src https:` is broader than a fixed host list] → behavior-preserving for user-set and provider avatar URLs; narrowing requires avatar-URL normalization first — recorded as a possible follow-up, not this change.
- [A deploy build ships the wrong environment's origins] → the generator substitutes only the build environment's variables; verify with a staging build + `curl` before production (task order below).
- [XSS still reads the localStorage token if CSP is circumvented] → explicit residual risk of D5; the cookie-migration follow-up is the durable fix.

## Migration Plan

1. Implement the build-time `_headers` generator in both `vite.config.ts` files; run app gates (`lint`, `typecheck`, `build`) and confirm `dist/_headers` in both apps lists only the build environment's origins (with no env vars set: no API/auth origins and a logged warning).
2. Deploy staging via the existing dispatcher; `curl`-assert CSP + `frame-ancestors 'none'` on `gitiempo.itsua.dev` and `gitiempo-admin.itsua.dev`; run the browser walkthrough and clear any violations.
3. Update `docs/deployment.md` with the settled policy.
4. Deploy production; `curl`-assert `app.gitiempo.com` and `admin.gitiempo.com`; spot-check the same flows.
5. Rollback at any point: redeploy the previously published Worker version for the affected app only (headers and app revert together).

## Open Questions

- Exact `VITE_FIREBASE_AUTH_DOMAIN` values for staging and production (GitHub Environment secrets, not in the repo) — confirm during implementation from the environments or a staging network trace; if a custom auth domain is used, substitute it instead of `*.firebaseapp.com`.
- Whether any Firebase-SDK script or font host beyond D3's candidates appears in real traffic — settled empirically in staging, not by more source reading.
