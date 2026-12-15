import { appEnv } from '@/config/env';

// External navigation from admin-web is limited to the GitHub App flow and the
// counterpart user workspace. Callers may pass an explicit allow-list to add
// other destinations; anything else must never navigate silently.
const GITHUB_EXTERNAL_ORIGIN = 'https://github.com';

function trustedCrossAppOrigin(): string | null {
  const configuredUrl = appEnv.userAppUrl?.trim();

  if (!configuredUrl) {
    return null;
  }

  try {
    return new URL(configuredUrl).origin;
  } catch {
    return null;
  }
}

function buildDefaultAllowedOrigins(): string[] {
  const origins = [GITHUB_EXTERNAL_ORIGIN];
  const crossAppOrigin = trustedCrossAppOrigin();

  if (typeof window !== 'undefined') {
    origins.push(window.location.origin);
  }

  if (crossAppOrigin) {
    origins.push(crossAppOrigin);
  }

  return origins;
}

export function navigateToExternalHref(
  href: string,
  allowedOrigins?: string[],
): void {
  if (typeof window === 'undefined') {
    console.warn('Skipping external navigation outside of the browser:', href);
    return;
  }

  let target: URL;
  try {
    target = new URL(href, window.location.origin);
  } catch {
    console.warn('Skipping external navigation to an invalid href:', href);
    return;
  }

  const resolvedOrigins = allowedOrigins ?? buildDefaultAllowedOrigins();

  if (!resolvedOrigins.includes(target.origin)) {
    console.warn(
      'Skipping external navigation to a non-allow-listed origin:',
      target.origin,
    );
    return;
  }

  window.location.assign(href);
}
