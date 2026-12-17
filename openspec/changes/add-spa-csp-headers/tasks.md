# Tasks

## 1. Preparation

- [ ] 1.1 Confirm the actual `VITE_FIREBASE_AUTH_DOMAIN` values for staging and production from the GitHub Environments (or from a staging DevTools network trace), noting whether custom auth domains are used; record both values for the `_headers` origin list. Verify: both domains are known and written into the planned origin list before authoring the files.

## 2. user-web

- [ ] 2.1 Create `apps/user-web/public/_headers` implementing the design policy (CSP with `frame-ancestors 'none'`, plus `X-Frame-Options: DENY`; origins per design D3/D1). Verify: `pnpm --filter user-web build` succeeds and `dist/_headers` exists at the build root with the intended content.
- [ ] 2.2 Run `pnpm --filter user-web lint && pnpm --filter user-web typecheck` and verify no new errors are introduced.

## 3. admin-web

- [ ] 3.1 Create `apps/admin-web/public/_headers` implementing the same policy shape as user-web with admin origins (staging `gitiempo-admin.itsua.dev`, production `admin.gitiempo.com`). Verify: `pnpm --filter admin-web build` succeeds and `dist/_headers` exists at the build root with the intended content.
- [ ] 3.2 Run `pnpm --filter admin-web lint && pnpm --filter admin-web typecheck` and verify no new errors are introduced.

## 4. shared

- [ ] 4.1 Verify `packages/web-shared` (including `src/session-storage.ts`) has no changes in this change's diff. Verify: the change's `git status`/diff shows no file under `packages/web-shared`; refresh-token storage remains browser localStorage per the recorded decision.
- [ ] 4.2 Run `pnpm --filter user-web test && pnpm --filter admin-web test` and verify the auth store/router suites pass unchanged, confirming session bootstrap, token rotation, and logout behavior are untouched.

## 5. Staging deployment verification

- [ ] 5.1 Deploy staging via the existing frontend staging dispatcher (both apps), then assert with `curl -sI` that responses from `https://gitiempo.itsua.dev` and `https://gitiempo-admin.itsua.dev` — both the entry document and an unknown SPA route — carry `Content-Security-Policy` containing `frame-ancestors 'none'` and `X-Frame-Options: DENY`. Verify: expected headers present on all four probed responses.
- [ ] 5.2 Browser walkthrough of user-web staging (`https://gitiempo.itsua.dev`): email/password login, Google sign-in, bootstrap session restore with refresh-token rotation, logout, workspace switch, cross-app link opening admin, and avatar rendering. Verify: every flow completes and the DevTools console shows no `Content-Security-Policy` violations.
- [ ] 5.3 Browser walkthrough of admin-web staging (`https://gitiempo-admin.itsua.dev`): login flows, dashboard, members/projects tables, invoice flows including a base64 (data:) invoice logo image, GitHub organization avatar images, and the extension install link. Verify: every flow completes and the console shows no CSP violations.
- [ ] 5.4 Embedding guard check: attempt to embed both staging SPAs in an iframe on a third-party origin. Verify: both are refused to render, demonstrating enforced `frame-ancestors 'none'`.
- [ ] 5.5 If any flow revealed a violation: widen the policy only for each observed, legitimate origin in both `_headers` files, rebuild, redeploy staging, and repeat 5.1–5.4 for the affected flow. Verify: the walkthrough completes with zero violations and the finally settled directive list is recorded for the docs task.

## 6. docs

- [ ] 6.1 Update `docs/deployment.md` with a security-headers section: that headers ship via each app's `_headers`, the origin derivation (env-configured API/Firebase origins plus known image hosts), the settled policy from 5.5, the post-deploy `curl` checks, and the per-app rollback behavior. Verify: the section matches the deployed policy exactly and sits next to the existing deploy/rollback guidance the staging-deploys spec points to.

## 7. Production deployment verification

- [ ] 7.1 After the staging walkthrough passes with zero violations, deploy production (both apps) via the existing frontend production dispatcher. Verify: `curl -sI` shows the same headers on entry documents and SPA fallback routes of `https://app.gitiempo.com` and `https://admin.gitiempo.com`.
- [ ] 7.2 Spot-check production flows on both apps: login, one authenticated page load with avatar/invoice-logo rendering, and one cross-app link navigation. Verify: flows complete with no CSP violations in the console.
- [ ] 7.3 Run the root verification gates as Definition of Done: `pnpm typecheck && pnpm lint` at the monorepo root. Verify: both complete with no new errors, and all tasks above are checked.

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied (openspec archive).
- Track the refresh-token cookie migration as its own future OpenSpec change (the decision to keep localStorage with CSP mitigation is recorded in this change's `frontend-auth` delta and `design.md`).
