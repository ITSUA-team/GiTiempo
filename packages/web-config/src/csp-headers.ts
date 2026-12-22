import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Plugin } from "vite";

const PLUGIN_NAME = "cloudflare-static-assets-headers";

// CSP treats ';' and newline as meta characters; without this guard a malformed
// env var could inject arbitrary directives into the generated policy.
const CSP_DISALLOWED_ORIGIN_CHARS = /[\s;]/;

export interface CloudflareStaticAssetsHeadersOptions {
  /** Vite build env (result of loadEnv); supplies VITE_API_BASE_URL and VITE_FIREBASE_AUTH_DOMAIN. */
  buildEnv: Record<string, string>;
  /** Origins covered by 'self', rendered into the generated file's provenance comment. */
  appOrigins: string;
}

export function toCspOrigin(value: string | undefined): string | null {
  const trimmed = value?.trim();

  if (!trimmed) {
    return null;
  }

  if (CSP_DISALLOWED_ORIGIN_CHARS.test(trimmed)) {
    return null;
  }

  return /^https?:\/\//.test(trimmed)
    ? trimmed.replace(/\/+$/, "")
    : `https://${trimmed}`;
}

function buildCsp(apiOrigin: string | null, authOrigin: string | null): string {
  return [
    "default-src 'self'",
    "script-src 'self' https://apis.google.com https://www.gstatic.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self'",
    `connect-src 'self'`
      + `${apiOrigin ? ` ${apiOrigin}` : ""}`
      + `${authOrigin ? ` ${authOrigin}` : ""}`
      + " https://*.googleapis.com https://apis.google.com",
    `frame-src 'self'${authOrigin ? ` ${authOrigin}` : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

function resolveCspOrigin(
  buildEnv: Record<string, string>,
  envName: string,
  missingWarning: string,
): string | null {
  const origin = toCspOrigin(buildEnv[envName]);

  if (origin) {
    return origin;
  }

  console.warn(
    buildEnv[envName]
      ? `[${PLUGIN_NAME}] Ignoring ${envName} ("${buildEnv[envName]}"): CSP origins must not contain spaces, ';', or newline characters.`
      : missingWarning,
  );

  return null;
}

export function buildHeadersFile(
  buildEnv: Record<string, string>,
  appOrigins: string,
): string {
  const apiOrigin = resolveCspOrigin(
    buildEnv,
    "VITE_API_BASE_URL",
    `[${PLUGIN_NAME}] VITE_API_BASE_URL is not set; generating _headers without an API origin in connect-src. Deploy builds must provide it.`,
  );
  const authOrigin = resolveCspOrigin(
    buildEnv,
    "VITE_FIREBASE_AUTH_DOMAIN",
    `[${PLUGIN_NAME}] VITE_FIREBASE_AUTH_DOMAIN is not set; generating _headers without a Firebase auth origin in connect-src/frame-src. Deploy builds must provide it.`,
  );

  return [
    "# Generated at build time by the cloudflare-static-assets-headers Vite plugin; rebuild instead of editing.",
    "# Applied by Cloudflare Workers Static Assets to every served asset response,",
    "# including the SPA fallback; this file itself is not served.",
    "#",
    `# App origins ('self'): ${appOrigins}.`,
    "# Per-environment policy: the API origin comes from VITE_API_BASE_URL and the",
    "# Firebase auth origin from VITE_FIREBASE_AUTH_DOMAIN, so the policy lists only",
    "# the origins of the environment this bundle was built and deployed for.",
    "/*",
    `  Content-Security-Policy: ${buildCsp(apiOrigin, authOrigin)}`,
    "  X-Frame-Options: DENY",
    "",
  ].join("\n");
}

export function cloudflareStaticAssetsHeadersPlugin(
  options: CloudflareStaticAssetsHeadersOptions,
): Plugin {
  const { buildEnv, appOrigins } = options;
  let headersPath = "dist/_headers";

  return {
    name: PLUGIN_NAME,
    apply: "build",
    configResolved(config) {
      headersPath = resolve(config.root, config.build.outDir, "_headers");
    },
    closeBundle() {
      mkdirSync(dirname(headersPath), { recursive: true });
      writeFileSync(headersPath, buildHeadersFile(buildEnv, appOrigins), "utf8");
      console.log(`[${PLUGIN_NAME}] wrote ${headersPath}`);
    },
  };
}
