# Deployment

This document describes the deployment workflow for GI Tiempo. It is the source of truth for deployment intent; implementation files such as Dockerfiles, Compose files, Wrangler configs, and GitHub Actions workflows must stay aligned with it.

## Deployment Targets

| Component | Target | Deployment unit |
|---|---|---|
| `apps/landing-web` | Cloudflare Workers Static Assets | Separate Worker/static asset deployment |
| `apps/user-web` | Cloudflare Workers Static Assets | Separate Worker/static asset deployment |
| `apps/admin-web` | Cloudflare Workers Static Assets | Separate Worker/static asset deployment |
| `apps/api` | VPS | Docker image started by Docker Compose |
| PostgreSQL | VPS | Docker Compose service with persistent volume |
| Chrome Extension | Chrome Web Store | Manual publish |

Frontend and backend deploy independently. A landing-only change must not redeploy either SPA or restart the API. A change limited to one SPA must not redeploy the landing or the other SPA, and an API-only change must not redeploy any frontend.

## Frontend Deploys

`apps/landing-web`, `apps/user-web`, and `apps/admin-web` deploy as separate Cloudflare Workers Static Assets projects. The landing is a static Astro site; the authenticated apps are Vite SPAs.

Each frontend app owns its own Wrangler configuration. The existing GitHub Actions workflow deploys the two SPAs through the shared `deploy-frontend-staging.yml` workflow and reusable deploy job. The landing deploys through its own `deploy-landing-staging.yml` workflow so its static build and public-only configuration stay isolated from SPA requirements.

All three frontend builds output `dist/`. Only `user-web` and `admin-web` use SPA fallback so unknown routes return `index.html`; the Astro landing must preserve static route semantics.

Frontend builds use build-time environment values. The existing SPAs use `VITE_*`; the landing must use Astro-compatible public environment values for browser-visible URLs.

| App | Required deployment values |
|---|---|
| `landing-web` | Public site URL/canonical origin, user-app entry URL, admin-app entry URL, required privacy controller name and contact email, and optional GA4 Measurement ID |
| `user-web` | `VITE_API_BASE_URL`, Firebase client variables, `VITE_ADMIN_APP_URL`, and optionally `VITE_EXTENSION_INSTALL_URL` (browser-extension install page; the login extension link is hidden when unset) |
| `admin-web` | `VITE_API_BASE_URL`, Firebase client variables, `VITE_USER_APP_URL` |

Landing origins and CTA targets:

| Environment | Landing origin | User app entry | Admin app entry |
|---|---|---|---|
| Local | `http://localhost:4321` | `http://localhost:5173/login` | `http://localhost:5174` |
| Staging | `https://gitiempo-landing.itsua.dev` | `https://gitiempo.itsua.dev/login` | `https://gitiempo-admin.itsua.dev` |

The landing implementation must receive all three values from environment-aware configuration. Do not hard-code the staging origins in Astro components.

Do not read production frontend config from repository `.env` files. GitHub Actions must inject environment-specific values from GitHub Environments or repository secrets/variables. The staging Environment example at `deploy/github-environment.staging.example.env` documents the frontend and API values.

For Cloudflare staging deployment, `CLOUDFLARE_ACCOUNT_ID` and the landing `PUBLIC_*` values are GitHub Environment variables. `CLOUDFLARE_API_TOKEN` is a GitHub Environment secret. The example file separates those categories so operators do not duplicate the account ID as a secret. `PUBLIC_GA_MEASUREMENT_ID` is optional: set a valid `G-...` value to compile the consent-gated GA4 integration, or leave it blank to compile no analytics prompt or Google tag. `PUBLIC_PRIVACY_CONTROLLER_NAME` and `PUBLIC_PRIVACY_CONTACT_EMAIL` are required public values: use the legal controller name and a monitored mailbox, because they render on `https://gitiempo.com/privacy`.

### Frontend Manual Triggers

The staging frontend deploy workflow supports `workflow_dispatch` with:

| Input | Values | Purpose |
|---|---|---|
| `target` | `user-web`, `admin-web`, `both` | Choose which existing SPA deployment to run |
| `ref` | branch, tag, or SHA | Optional source revision |

Landing uses the separate `deploy-landing-staging` workflow with an optional `ref` input (branch, tag, or SHA). It verifies and deploys only `landing-web`; it does not accept the SPA `target` input. Production frontend deploys are not configured yet. When added, they should require GitHub Environment approval.

### Frontend Automatic Triggers

Automatic frontend deploys run from the `staging` branch. The SPA matrix workflow detects changed files and deploys only the affected SPA targets; the landing workflow uses its own landing-only path filters.

Recommended path filters:

| Workflow | Trigger paths |
|---|---|
| `deploy-frontend-staging` | `apps/user-web/**`, `apps/admin-web/**`, `packages/shared/**`, `packages/web-config/**`, `packages/web-shared/**`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `turbo.json`, shared CI/deploy workflow files |
| `deploy-landing-staging` | `apps/landing-web/**`, `packages/web-config/**`, workspace manifests, Turbo configuration, workspace check action, landing target detector, and landing workflow files |

Landing-only changes do not enter the two-SPA deployment matrix. The landing workflow validates `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `PUBLIC_SITE_URL`, `PUBLIC_USER_APP_URL`, `PUBLIC_ADMIN_APP_URL`, `PUBLIC_PRIVACY_CONTROLLER_NAME`, and `PUBLIC_PRIVACY_CONTACT_EMAIL`, then runs the landing lint, typecheck, test, and build gates before invoking Wrangler. It does not require Firebase or API values. It passes optional `PUBLIC_GA_MEASUREMENT_ID` through without making it a deployment prerequisite.

### Chrome Web Store privacy-policy release gate

Before publishing or updating the extension, deploy the landing with its real production privacy controller and contact values, then use `https://gitiempo.com/privacy` as the Chrome Web Store Dashboard privacy-policy URL. Verify that the page is public without sign-in, appears in `sitemap-index.xml`, and matches the Dashboard privacy disclosures and the extension’s actual permissions and data flow. Legal review must confirm the controller identity, retention period, processor/recipient wording, international-transfer wording where applicable, and the current effective date before the first production submission.

The package-specific [Chrome Web Store privacy and release checklist](chrome-web-store-privacy.md) is the required record for the final package hash, permission/host and remote-code inspection, candidate data categories, publisher certifications, and Dashboard review. It deliberately distinguishes source-derived facts from publisher-confirmed and Dashboard-verified values.

Each deployment workflow runs lint/typecheck/tests/build for its affected app before deployment. Shared frontend package changes deploy both SPAs after both app gates pass.

Implementation and local verification do not invoke a live deployment; publishing occurs only through an authorized GitHub Actions staging workflow run.

### Landing GA4 verification and rollback

The landing uses GA4 only when a valid optional `PUBLIC_GA_MEASUREMENT_ID` is present at build time and a visitor grants analytics consent. Before consent, Consent Mode v2 defaults storage and advertising fields to denied and the page does not request `gtag.js`. The integration sends one manual `page_view` with the document title and a location limited to the origin, path, and approved campaign parameters; CTA events are named `landing_cta_click` and contain only fixed `cta_location` (`header`, `hero`, or `final_cta`) and `destination_app` (`user_app` or `admin_app`) values. It must not send account, workspace, project, task, repository, form, URL-query, click-label, or other personal data.

After an authorized non-production deployment, verify a non-personal test URL in Google Tag Assistant and GA4 DebugView: confirm no tag request before consent, then confirm one sanitized `page_view` and the fixed CTA event fields after consent. Record the result with the deployment. Do not use production visitor data for this check. To disable analytics, remove `PUBLIC_GA_MEASUREMENT_ID` from the GitHub Environment and redeploy the landing; alternatively redeploy the prior landing Worker version. Neither path changes the API or authenticated applications.

### SPA Security Headers

Both authenticated apps ship security response headers with every served asset response, including the SPA fallback document for unknown routes. There is no committed `public/_headers` file: each SPA build generates `dist/_headers` through the `cloudflareStaticAssetsHeadersPlugin` Vite plugin from `@gitiempo/web-config/csp-headers` (`packages/web-config/src/csp-headers.ts`, wired into each app's `vite.config.ts`). Cloudflare Workers Static Assets applies the generated file at the edge; the file itself is not served, the landing and the API are unaffected, and every origin in the generated policy is GiTiempo-controlled. The generated file opens with provenance comments and is rebuild-only: change the policy through the plugin, never by editing the artifact.

Two build-time environment variables, supplied by the deploying GitHub Environment (`.github/workflows/deploy-frontend-staging-reusable.yml` and `deploy-frontend-production-reusable.yml`), determine the per-environment origins:

- `VITE_API_BASE_URL` supplies the API origin listed in `connect-src`
- `VITE_FIREBASE_AUTH_DOMAIN` supplies the Firebase auth origin listed in `connect-src` and `frame-src`

If either variable is missing or malformed at build time the plugin warns and omits that origin (fail-closed); both deploy workflows require both variables.

The origins follow the deployment environments:

- App origins (where `'self'` resolves): the Wrangler routes of each app — `gitiempo.itsua.dev` (staging) and `app.gitiempo.com` (production) for `user-web`; `gitiempo-admin.itsua.dev` (staging) and `admin.gitiempo.com` (production) for `admin-web`
- API origin (from `VITE_API_BASE_URL`): `gitiempo-api.itsua.dev` (staging) and `api.gitiempo.com` (production), matching `deploy/github-environment.staging.example.env` and `deploy/github-environment.production.example.env`
- Firebase auth domain (from `VITE_FIREBASE_AUTH_DOMAIN`): `gitiempo.firebaseapp.com` (staging project) and `gitiempo-main.firebaseapp.com` (production project); the real values live in GitHub Environment configuration, not in the repository

The generated policy is therefore per-environment. A production `user-web` build generates:

```
Content-Security-Policy: default-src 'self'; script-src 'self' https://apis.google.com https://www.gstatic.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'; connect-src 'self' https://api.gitiempo.com https://gitiempo-main.firebaseapp.com https://*.googleapis.com https://apis.google.com; frame-src 'self' https://gitiempo-main.firebaseapp.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
X-Frame-Options: DENY
```

A staging build of the same app substitutes `https://gitiempo-api.itsua.dev` and `https://gitiempo.firebaseapp.com`, and `admin-web` builds list the same API and Firebase origins with the admin app routes resolving through `'self'`. Each environment's policy lists only the origins of the environment the bundle was built for, so production never carries staging origins and staging never carries production origins.

Notable deliberate openings: `style-src 'unsafe-inline'` is required by the PrimeVue styled mode and Tailwind runtime style injection and cannot execute script; `img-src data: https:` keeps base64 invoice logos and provider- or user-set HTTPS avatar URLs (Google and GitHub avatar hosts included) working; the Google and Firebase endpoints (`apis.google.com`, `www.gstatic.com`, `*.googleapis.com`, and the deployed environment's Firebase auth domain) cover Firebase Auth script loading, REST calls, and the auth iframe. `frame-ancestors 'none'` together with `X-Frame-Options: DENY` forbids embedding either SPA in third-party frames.

After any SPA deploy, verify the headers with `curl -sI` on all four hostnames:

```bash
curl -sI https://gitiempo.itsua.dev | grep -iE 'content-security-policy|x-frame-options'
curl -sI https://gitiempo-admin.itsua.dev | grep -iE 'content-security-policy|x-frame-options'
curl -sI https://app.gitiempo.com | grep -iE 'content-security-policy|x-frame-options'
curl -sI https://admin.gitiempo.com | grep -iE 'content-security-policy|x-frame-options'
```

Each response must show `Content-Security-Policy` containing `frame-ancestors 'none'` and `X-Frame-Options: DENY`, plus the deploying environment's origins — on production, `https://api.gitiempo.com` in `connect-src` and `https://gitiempo-main.firebaseapp.com` in `connect-src` and `frame-src`; on staging, their staging counterparts.

Then explicitly confirm the per-environment exclusion. A production deployment must not list the staging API origin (`gitiempo-api.itsua.dev`) or the staging Firebase origin (`gitiempo.firebaseapp.com`) anywhere in its policy — each of these checks must print nothing:

```bash
curl -sI https://app.gitiempo.com | grep -iE 'gitiempo-api\.itsua\.dev|gitiempo\.firebaseapp\.com'
curl -sI https://admin.gitiempo.com | grep -iE 'gitiempo-api\.itsua\.dev|gitiempo\.firebaseapp\.com'
```

The mirrored staging check (`gitiempo.itsua.dev` and `gitiempo-admin.itsua.dev` against `api\.gitiempo\.com|gitiempo-main\.firebaseapp\.com`) must also print nothing. Repeat each check against an unknown route path (for example `/nonexistent`): the SPA fallback document must carry the same headers as the entry document.

The headers ship inside each app's static asset deployment, so there is no separate header rollback: roll back by redeploying the previously published Cloudflare Worker version for the affected app only, as described in [Rollback](#rollback). Headers and application revert together, and one SPA's rollback never touches the other SPA, the landing, or the API.

Related security decision: refresh tokens remain stored in browser `localStorage` (`packages/web-shared/src/session-storage.ts`), and this enforced CSP is the XSS mitigation for that storage choice. Migrating refresh-token transport to `HttpOnly` cookies is a separate future change spanning the API, the shared frontend session storage, and both SPAs; it does not ride along with these headers.

## API Deploys

`@gitiempo/api` deploys to a VPS as a Docker image. GitHub Actions owns release orchestration; the VPS only runs Docker and Docker Compose.

The production Compose stack must include:

| Service | Responsibility |
|---|---|
| `api` | Runs the compiled NestJS application |
| `postgres` | PostgreSQL 16 database with persistent named volume |
| `migrate` | One-shot schema migration step before API rollout (data-only migration 0039 is applied after rollout by the invite token hashing backfill) |

Ingress and TLS stay outside the portable API Compose stack. Staging currently uses external nginx to proxy `gitiempo-api.itsua.dev` to the configured localhost API bind, but production can use a different ingress implementation without changing the API image or Compose contract.

PostgreSQL must stay on an internal Docker network. Do not publish the database port to the public internet.

### API Staging Ingress

The optional staging nginx example lives at `deploy/api/nginx.staging.example.conf`. It is a production-like baseline for the current VPS ingress and includes:

- port 80 ACME challenge handling and HTTP to HTTPS redirect
- port 443 TLS with Let's Encrypt-style certificate placeholders
- reverse proxying to the Compose-published localhost API port
- standard forwarded headers and websocket upgrade headers
- request body limit and proxy timeout defaults
- common API security headers

This file is not the complete production readiness checklist. Operators still need to configure DNS, certificate issuance and renewal, firewall rules, host patching, monitoring/alerting, log retention, database backups, rollback runbooks, and real client IP handling if a CDN or load balancer sits in front of nginx.

Do not add nginx, Caddy, Traefik, or TLS automation to `deploy/api/compose.yml`; ingress remains an environment concern.

### API Staging

Staging API public URL: `https://gitiempo-api.itsua.dev`.

The staging VPS Compose stack lives in the path configured by `API_DEPLOY_PATH`; the current staging value is `/root/gitiempo`. The repository must not hard-code that path as a global constant because production may use a different directory.

The runtime environment file is created on the VPS from `deploy/api/.env.example` as `.env` next to `compose.yml`. Real values and secrets must not be committed.

The Compose stack passes `.env` to the `api` and one-shot `migrate` services with `env_file`. For repository-side Compose validation only, set `API_ENV_FILE=.env.example` so Compose renders against the checked-in template. The API container listens on internal port `3000`; `API_HOST_BIND` and `API_HOST_PORT` only control the host-side port exposed for nginx or another ingress.

`DATABASE_URL` is the application and migration connection string. `POSTGRES_DB`, `POSTGRES_USER`, and `POSTGRES_PASSWORD` initialize the official PostgreSQL container when its data volume is empty, so they must match the database, user, and password encoded in `DATABASE_URL`.

`APP_URL` is an API runtime value used when the backend builds its own OAuth callback URL. `PUBLIC_API_URL` is a GitHub Environment variable used by the deploy workflow for the final public readiness check; it does not belong in the VPS runtime `.env` unless a future runtime feature needs it.

`GITHUB_SIGNIN_CLIENT_ID` and `GITHUB_SIGNIN_CLIENT_SECRET` configure backend GitHub sign-in. They belong to a dedicated, identity-only GitHub **OAuth App** (not the GitHub App integration) whose authorization callback is `<APP_URL>/auth/github/callback`; the `user:email` scope is requested in code. They are independent of `GITHUB_APP_*`. The frontend button is gated by `VITE_GITHUB_SIGNIN_ENABLED`; keep that flag off in any environment where these two values are not set, so the button never shows a flow that cannot complete.

`OAUTH_STATE_SECRET` is required and must be at least 32 characters. It is the dedicated secret signing GitHub sign-in state tokens; it must not be shared with the JWT secrets.

`GITHUB_SIGNIN_EXTENSION_REDIRECT_URL` is optional and extends that same flow to the browser extension. It holds the extension's redirect URL (`https://<extension-id>.chromiumapp.org/`), which is where the callback returns the browser — carrying either the one-time handoff code or an error indicator — instead of a web app route. Three things to know before a release:

- The value is **per-environment**, because the extension id of an unpacked development build differs from a published one. There is deliberately no localhost default: a stale default would silently misroute a handoff code rather than fail.
- Unset leaves extension GitHub sign-in unavailable and the flow fails closed before the browser leaves for GitHub. Keep the extension's own `VITE_EXTENSION_GITHUB_SIGNIN_ENABLED` off in that case, so the popup never offers an action that cannot complete.
- Keep the matching `chrome-extension://<extension-id>` origin in `ALLOWED_ORIGINS` alongside the web origins, as `deploy/github-environment.staging.example.env` already shows. The session exchange runs in the extension's service worker against a host in `host_permissions`, so it is not the CORS path a web page would take; listing the origin is belt-and-braces rather than a verified prerequisite.

The extension's transaction is **not** bound by the `gh_oauth_state` cookie the web flow uses. Chrome's authorization window was measured not to carry that cookie through to the callback, so the extension instead sends a challenge when starting and proves possession of the matching verifier when redeeming the handoff code. Nothing to configure, but it explains why the extension may work while a cookie-related change breaks the web flow, or the reverse: the two targets are bound by different mechanisms.

Seed users are optional runtime env values consumed only by the seed command. `SEED_ADMIN_EMAIL` and `SEED_ADMIN_FIREBASE_UID` create or update the initial admin membership. `SEED_MEMBER_EMAIL` and `SEED_MEMBER_FIREBASE_UID` create or update a member and assign that user to the seeded `Demo Client` project so the user app has visible project/task data. These values must match real Firebase Auth users; seed does not create Firebase Auth accounts or passwords.

`deploy/api/.env.example` and the API Dockerfile default to `NODE_ENV=production`; staging deployments opt into development explicitly by setting `NODE_ENV=development` in the VPS runtime `.env`.

`SWAGGER_ENABLED` defaults to `false` for production safety; enable it only transiently when a development environment needs the Swagger UI.

The email-verified registration flow adds its own delivery keys next to the invite email settings: `REGISTRATION_VERIFICATION_TOKEN_TTL` (default `24h`; any duration string such as `24h`, `3600s`, or bare seconds) sets how long the single-use completion link stays valid, `REGISTRATION_VERIFICATION_RESEND_COOLDOWN_SECONDS` (default `60`) is the per-address resend cooldown enforced by the delivery worker with no client-visible difference, and `REGISTRATION_VERIFICATION_RETENTION_DAYS` (default `30`) sets how long processed and failed registration email jobs and consumed or expired verification records survive before the worker's retention purge removes them. These keys complement the existing `SMTP_*` and `EMAIL_FROM` keys: registration verification email is sent through the same transport and sender configuration. `REGISTRATION_EMAIL_CONSOLE_FALLBACK` (default `false`) logs the token-redacted completion link to console instead of SMTP and, like `INVITES_EMAIL_CONSOLE_FALLBACK`, never wins over `NODE_ENV=production`.

Run seed locally after migrations with:

```bash
pnpm --filter @gitiempo/api db:seed
```

Run seed on the VPS after migrations from `API_DEPLOY_PATH` with:

```bash
API_IMAGE=<selected-image> docker compose run --rm api node dist/src/db/seed.js
```

### API Manual Triggers

API deploy workflows must support `workflow_dispatch` with:

| Input | Values | Purpose |
|---|---|---|
| `environment` | `staging`, `production` | Choose VPS, secrets, and compose project |
| `run_seed` | `true`, `false` | Default `false`; run only for explicit bootstrap or seed refresh |
| `ref` | branch, tag, or SHA | Optional source revision |
| `image_tag` | API image tag or digest | Optional prebuilt image; must resolve to this repository's `ghcr.io/<owner>/<repo>/api` image |

Manual production deploys should require GitHub Environment approval once environments are configured.

### API Automatic Triggers

Automatic API deploys run from the `staging` branch.

Recommended path filters:

| Workflow | Trigger paths |
|---|---|
| `deploy-api` | `apps/api/**`, `packages/shared/**`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `turbo.json`, `.dockerignore`, API Docker/Compose files, deployment files, API helper scripts, shared check action/script files, and API workflow files |

### API Release Order

The API deploy workflow must follow this order:

1. Resolve the selected API image under `ghcr.io/<owner>/<repo>/api`.
2. For newly built images, run lint, typecheck, and unit tests through the shared API workspace check gate.
3. For newly built images, run API integration/e2e tests against an ephemeral PostgreSQL database through the same gate.
4. For newly built images, build the API Docker image.
5. Log in to GHCR on the GitHub runner.
6. Smoke-test the selected image against ephemeral PostgreSQL with `scripts/api-smoke-docker.sh`.
7. Push the image to GHCR as `ghcr.io/<owner>/<repo>/api:<tag>` only when the workflow built it.
8. Connect to the VPS over SSH.
9. Update environment and Compose files if needed.
10. Perform temporary GHCR login on the VPS and pull the selected image.
11. Run schema migrations explicitly and unconditionally before API rollout.
   The deploy workflow always invokes the one-shot `migrate` Compose service; there is no opt-out input. If a committed migration intentionally invalidates persisted sessions because legacy rows cannot be upgraded safely, treat that forced logout as planned release behavior and communicate it before rollout. For an emergency image rollback against a database schema that the target image cannot migrate, deploy the previous image manually out-of-band rather than disabling migrations through the workflow.
   The one exception is a data-only migration that must run after rollout: the invite token hashing conversion (0039) is deliberately not journaled, so `db:migrate` never applies it, and step 15 applies it only once the new dual-format image is already serving.
12. Run the idempotent seed script only when `run_seed=true`.
13. Recreate the API service with Docker Compose.
14. Check `GET /commons/health/ready` through the public API URL.
15. Run the invite token hashing backfill only after the readiness check passes.
   The backfill replays the actual 0039 statements (`node dist/src/invites/scripts/backfill-invite-token-hashes.js` through the one-shot `api` service), which re-hash every stored invite token that is not already a SHA-256 digest. The statements are idempotent, so this step is the conversion pass on the first deploy and the catch-up pass on later deploys, including any plaintext row the replaced image wrote during the rollout overlap window. The previous image never serves against converted rows: if the rollout fails before this step, the still-serving image reads every row; if this step fails, the new image is already serving and reads both formats, so the next deploy retries the pass.

Production deploys must not run destructive e2e tests against the production database. Only health and smoke checks are allowed after production rollout.

The shared implementation for PR and deploy package gates is `.github/actions/workspace-check/action.yml`. Do not duplicate install/lint/typecheck/test/build steps in deployment workflows.

## Secrets And Runtime Config

GitHub Actions stores deploy credentials and environment-specific values.

| Secret or variable | Owner | Notes |
|---|---|---|
| Cloudflare API token/account/zone data | GitHub Environment | Used by Wrangler deploys |
| `VITE_*` frontend values | GitHub Environment | Injected at frontend build time |
| `PUBLIC_SITE_URL`, `PUBLIC_USER_APP_URL`, `PUBLIC_ADMIN_APP_URL` | GitHub Environment | Injected at landing build time; canonical origin and direct user/admin app entry URLs |
| `PUBLIC_PRIVACY_CONTROLLER_NAME`, `PUBLIC_PRIVACY_CONTACT_EMAIL` | GitHub Environment | Required public legal controller name and monitored privacy contact, rendered on `/privacy` |
| `PUBLIC_GA_MEASUREMENT_ID` | GitHub Environment variable (optional) | Valid public GA4 `G-...` Measurement ID; enables consent-gated landing analytics at build time |
| `PUBLIC_API_URL` | GitHub Environment variable | Public API base URL used for readiness checks |
| `API_DEPLOY_PATH` | GitHub Environment variable | Remote VPS deploy directory |
| `ALLOWED_ORIGINS` | GitHub Environment variable / VPS runtime env | Comma-separated CORS allow-list written into the VPS `.env`; include web app origins and exact Chrome extension origins such as `chrome-extension://<extension-id>` |
| `VPS_HOST`, `VPS_USER` | GitHub Environment variables | SSH target used by API deploy workflow |
| `VPS_SSH_KEY` | GitHub Environment secret | SSH private key used only by SSH validation/configuration steps |
| `API_IMAGE` | VPS runtime env / workflow env | Selected GHCR image for Compose rollout and Compose interpolation |
| `APP_URL` | VPS runtime env | Public API URL used by backend OAuth callback generation |
| `USER_SPA_URL`, `ADMIN_SPA_URL` | VPS runtime env | Canonical SPA origins used by the API when generating app return links and cross-app redirects |
| `OAUTH_STATE_SECRET` | VPS runtime env | Required dedicated secret (minimum 32 characters) signing GitHub sign-in state tokens; must not be shared with the JWT secrets |
| Firebase Authorized Domains / action-code config | Firebase project settings | Must include each deployed `USER_SPA_URL` origin required by invite password setup/reset flows |
| `INVITES_EMAIL_CONSOLE_FALLBACK_SHOW_SECRETS` | Development only | Optional debug flag for full invite/setup URLs in console fallback; rejected outside `NODE_ENV=development` |
| Registry credentials | GitHub Actions / GHCR integration | The runner logs into GHCR to push and smoke-test images; the workflow also performs a temporary VPS GHCR login with an ephemeral Docker config only for `docker compose pull` |
| `GHCR_READ_TOKEN`, `GHCR_USERNAME` | Optional GitHub Environment secret/variable | Only needed if the default `GITHUB_TOKEN` cannot read the private GHCR package; the token is passed over SSH stdin and not stored in the VPS default Docker config |
| API runtime env | VPS secret store or Compose `.env` on server | Not committed to git |
| `DATABASE_URL` and `POSTGRES_*` | VPS secret store or Compose `.env` on server | `POSTGRES_*` initializes the database container on first start; `DATABASE_URL` connects API/migrations to that database |
| `SEED_ADMIN_*`, `SEED_MEMBER_*` | VPS runtime env | Optional DB seed users matched to existing Firebase Auth UIDs |
| `REGISTRATION_VERIFICATION_TOKEN_TTL` | VPS runtime env | Duration string (default `24h`) bounding the validity of single-use registration completion links |
| `REGISTRATION_VERIFICATION_RESEND_COOLDOWN_SECONDS` | VPS runtime env | Per-address resend cooldown in seconds (default `60`), enforced by the registration email worker with no client-visible difference |
| `REGISTRATION_VERIFICATION_RETENTION_DAYS` | VPS runtime env | Days processed/failed registration email jobs and consumed/expired verification records survive the worker retention purge (default `30`) |
| `REGISTRATION_EMAIL_CONSOLE_FALLBACK` | VPS runtime env | Default `false`; non-production console fallback that logs the token-redacted registration completion link instead of SMTP; complements `SMTP_*`/`EMAIL_FROM` |

Repository `.env.example` files document names and safe placeholders only. They must not contain real credentials. The VPS runtime example lives in `deploy/api/.env.example`; the shared staging GitHub Environment example lives in `deploy/github-environment.staging.example.env`.

### Landing GA4 verification

Before assigning `PUBLIC_GA_MEASUREMENT_ID` to a staging or production environment, disable every GA4 Enhanced Measurement option for that web data stream and disable automatic event detection for its Google tag. The landing application sends only manual `page_view` events with `page_title` and a sanitized `page_location`, plus `landing_cta_click` with fixed `cta_location` and `destination_app` values. Verify this in a non-production environment with a non-personal URL using Google Tag Assistant and GA4 DebugView; do not deploy solely to perform this check. To disable landing analytics, remove `PUBLIC_GA_MEASUREMENT_ID` and rebuild the landing application, or roll back the landing Worker version.

## Health Checks

The API exposes:

| Endpoint | Purpose |
|---|---|
| `GET /commons/health/live` | Liveness probe; no external dependency check |
| `GET /commons/health/ready` | Readiness probe; verifies database connectivity |
| `GET /commons/health` | Backwards-compatible readiness alias |

Docker Compose health checks and external deployment smoke checks should use `/commons/health/ready` for traffic readiness.

## Rollback

Rollback deploys should redeploy a previously published Docker image or Cloudflare Worker version.

Database migrations are not automatically reversible. Any schema rollback requires an explicit migration plan before production rollout.

Every hand-written SQL migration must ship a matching snapshot in the drizzle chain — `apps/api/drizzle/meta/<NNNN>_snapshot.json` named after the migration's `NNNN` prefix, with its `prevId` chaining to the id of the snapshot that preceded it (see `0040_snapshot.json`, which chains to `0038_snapshot.json`) — otherwise the next `drizzle-kit generate` diffs the schema against a stale snapshot and re-emits the hand-written changes as a duplicate migration that breaks `db:migrate` on every database that already applied them. When hand-writing the SQL, produce the snapshot through a controlled `drizzle-kit generate` run against a scratch copy of `apps/api/drizzle` and the schema, and discard the emitted SQL file.

Migration 0039 re-hashes stored invite tokens in place as SHA-256 digests. Hashing is one-way, so there is no data rollback. The deploy order keeps rollouts safe: schema migrations run before the image swap, and the 0039 conversion runs only after the new dual-format API image (reads digests and legacy plaintext tokens) passes its readiness check. Before the backfill runs, every stored token is still in its original shape and both the previous image and the new image read all rows, so rolling back to any previously published image is safe. After the backfill runs, converted rows hold digests only and the previous plaintext-only image cannot resolve them, so the supported rollback target becomes the previously published dual-format image (this release or newer). Invite links never need to be resent: an already-delivered raw token keeps resolving through the digest reader of the dual-format image. If a deploy used the pre-dual-reader ordering, run the backfill once (`node dist/src/invites/scripts/backfill-invite-token-hashes.js` through the one-shot `api` service) to convert any rows the overlap window left behind, because a plaintext-only image cannot read hashed rows.

Frontend rollback is independent per app. Roll back `landing-web` by redeploying a previously published landing Cloudflare Worker version only; do not redeploy `user-web`, `admin-web`, or the API. Rolling back `user-web` must not roll back `admin-web` unless both were part of the same incident.
