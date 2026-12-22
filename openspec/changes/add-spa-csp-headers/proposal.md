# Proposal

## Why

The static builds of `apps/user-web` and `apps/admin-web` are served from Cloudflare Workers Static Assets with no security response headers: there is no `Content-Security-Policy`, so any injected script executes unrestricted, and there is no `frame-ancestors`, so the admin SPA (and user SPA) can be embedded in arbitrary third-party iframes. This compounds an existing XSS-residue risk: the refresh token is persisted in `localStorage` (`packages/web-shared/src/session-storage.ts`), so a single successful XSS yields a long-lived session, not just a short-lived access token.

GitHub issue: [#649 — Add Content-Security-Policy and frame-ancestors to the SPAs](https://github.com/ITSUA-team/GiTiempo/issues/649) (parent: [#641](https://github.com/ITSUA-team/GiTiempo/issues/641))

## What Changes

- **Per-app `_headers` file shipped with the static assets** for both `apps/user-web` and `apps/admin-web`, applied to every served asset (including the SPA fallback) in staging and production Workers. Cloudflare Workers Static Assets parses `_headers` from the assets directory at deploy time, so this changes only what is served, not how apps are deployed.
- **`Content-Security-Policy` with `frame-ancestors 'none'`** on both SPAs, with `X-Frame-Options: DENY` as a companion for legacy clients. The policy allowlists only what the apps need: the app origin itself, the API origin (`VITE_API_BASE_URL`), Firebase Auth origins (`VITE_FIREBASE_AUTH_DOMAIN` plus the Firebase SDK service endpoints), and image/avatar origins (including `data:` for base64 invoice logos in admin-web and `https:` image hosts for user/GitHub/Google-provided avatar URLs).
- **Documented refresh-token storage decision**: this change keeps the refresh token in browser `localStorage` via the existing shared helper and treats CSP as the XSS mitigation layer. Migrating the refresh token to an `HttpOnly` cookie is explicitly out of scope and becomes a candidate follow-up change; the decision and its residual risk are recorded in the spec delta and design.
- **Verification of deployed behavior, not just files**: post-deploy response-header checks on the staging and production hostnames, and a browser walkthrough of the critical flows (login, Google sign-in, session restore with refresh-token rotation, logout, workspace switch, cross-app links, avatar/invoice-logo rendering) confirming no CSP violation errors.
- **Operator documentation** updated so the security headers, their origins, and the verification routine are documented next to the existing staging/production deploy guidance.

No source code of the SPAs changes; no backend or API changes; no change to how tokens are stored or rotated.

## Capabilities

### New Capabilities

(none — the new behavior extends existing deployment and auth capabilities)

### Modified Capabilities

- `frontend-staging-deploys`: adds response-header requirements for the user-web and admin-web Workers (staging and production): a `Content-Security-Policy` with `frame-ancestors 'none'` on every served response, embedding blocked, and functional flows unaffected by the policy.
- `frontend-auth`: records the refresh-token storage decision as a requirement — refresh tokens continue to be persisted in browser storage through the shared session helper, with CSP as the XSS mitigation; a cookie-based migration is a separate future change.

## Impact

- **Layer affected**: frontend, at the deployment/delivery level. No backend, shared-contract, or API-surface changes.
- **Apps**: `apps/user-web` (new `public/_headers` → build output), `apps/admin-web` (new `public/_headers` → build output). No `src/` changes in either app.
- **Deployment behavior**: served responses of `gitiempo.itsua.dev`, `gitiempo-admin.itsua.dev`, `app.gitiempo.com`, and `admin.gitiempo.com` gain security headers. Wrangler deploy flow and CI gates are otherwise unchanged.
- **Authentication behavior**: unchanged. Storage mechanism, rotation, bootstrap, and logout behavior remain as specified in `frontend-auth`; only the mitigation posture (CSP instead of nothing) changes, and that decision is normatively recorded.
- **Contracts**: no Zod contracts, OpenAPI definitions, or request/response shapes change.
- **UI**: no visual or interaction changes; `docs/ui/*` and `.pen` parity rules do not apply to this change.
- **Documentation**: `docs/deployment.md` needs a security-headers section tied to the existing deploy guidance.
