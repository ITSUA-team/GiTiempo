import { afterEach, describe, expect, it, vi } from "vitest";
import { buildHeadersFile, toCspOrigin } from "./csp-headers";

const APP_ORIGINS = "gitiempo.itsua.dev / app.gitiempo.com";

const EXPECTED_CSP_WITHOUT_ENV_ORIGINS = [
  "default-src 'self'",
  "script-src 'self' https://apis.google.com https://www.gstatic.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self'",
  "connect-src 'self' https://*.googleapis.com https://apis.google.com",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

function cspPolicy(headersFile: string): string {
  const line =
    headersFile
      .split("\n")
      .find((entry) => entry.startsWith("  Content-Security-Policy:")) ?? "";

  return line.replace("  Content-Security-Policy: ", "");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("toCspOrigin", () => {
  it("prepends https:// to a host without a scheme", () => {
    expect(toCspOrigin("api.gitiempo.com")).toBe("https://api.gitiempo.com");
    expect(toCspOrigin("  api.gitiempo.com  ")).toBe("https://api.gitiempo.com");
  });

  it("keeps http and https schemes and strips trailing slashes", () => {
    expect(toCspOrigin("https://api.gitiempo.com/")).toBe("https://api.gitiempo.com");
    expect(toCspOrigin("https://api.gitiempo.com///")).toBe("https://api.gitiempo.com");
    expect(toCspOrigin("http://localhost:3000")).toBe("http://localhost:3000");
  });

  it("returns null for empty, whitespace-only, and missing values", () => {
    expect(toCspOrigin(undefined)).toBeNull();
    expect(toCspOrigin("")).toBeNull();
    expect(toCspOrigin("   ")).toBeNull();
  });

  it("rejects origins containing spaces, semicolons, or newlines", () => {
    expect(toCspOrigin("https://api.gitiempo.com; default-src 'none'")).toBeNull();
    expect(toCspOrigin("https://api.gitiempo.com;script-src 'self'")).toBeNull();
    expect(toCspOrigin("https://api.gitiempo.com\ndefault-src *")).toBeNull();
    expect(toCspOrigin("api gitiempo.com")).toBeNull();
  });
});

describe("buildHeadersFile", () => {
  it("generates a fail-closed policy with no env origins when env vars are missing", () => {
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const headersFile = buildHeadersFile({}, APP_ORIGINS);

    expect(cspPolicy(headersFile)).toBe(EXPECTED_CSP_WITHOUT_ENV_ORIGINS);
    expect(headersFile).toContain("frame-ancestors 'none'");
    expect(headersFile).toContain("X-Frame-Options: DENY");
    expect(headersFile).toContain(`# App origins ('self'): ${APP_ORIGINS}.`);
    expect(headersFile).toContain(
      "# Generated at build time by the cloudflare-static-assets-headers Vite plugin; rebuild instead of editing.",
    );

    const warnings = consoleWarn.mock.calls.map((call) => call.join(" "));
    expect(warnings).toEqual([
      expect.stringContaining("VITE_API_BASE_URL is not set"),
      expect.stringContaining("VITE_FIREBASE_AUTH_DOMAIN is not set"),
    ]);
  });

  it("substitutes env origins into connect-src and frame-src", () => {
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const headersFile = buildHeadersFile(
      {
        VITE_API_BASE_URL: "https://api.gitiempo.com",
        VITE_FIREBASE_AUTH_DOMAIN: "gitiempo.firebaseapp.com",
      },
      APP_ORIGINS,
    );

    expect(cspPolicy(headersFile)).toContain(
      "connect-src 'self' https://api.gitiempo.com https://gitiempo.firebaseapp.com https://*.googleapis.com https://apis.google.com",
    );
    expect(cspPolicy(headersFile)).toContain(
      "frame-src 'self' https://gitiempo.firebaseapp.com",
    );
    expect(consoleWarn).not.toHaveBeenCalled();
  });

  it("skips blank env values instead of emitting an empty origin", () => {
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const headersFile = buildHeadersFile(
      { VITE_API_BASE_URL: "   " },
      APP_ORIGINS,
    );

    expect(cspPolicy(headersFile)).toBe(EXPECTED_CSP_WITHOUT_ENV_ORIGINS);

    const warnings = consoleWarn.mock.calls.map((call) => call.join(" "));
    expect(warnings).toEqual([
      expect.stringContaining("Ignoring VITE_API_BASE_URL"),
      expect.stringContaining("VITE_FIREBASE_AUTH_DOMAIN is not set"),
    ]);
  });

  it("keeps the policy fail-closed when an env value tries to inject CSP directives", () => {
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const headersFile = buildHeadersFile(
      {
        VITE_FIREBASE_AUTH_DOMAIN: "https://gitiempo.firebaseapp.com;default-src 'none'",
      },
      APP_ORIGINS,
    );

    expect(cspPolicy(headersFile)).toBe(EXPECTED_CSP_WITHOUT_ENV_ORIGINS);
    expect(cspPolicy(headersFile)).not.toContain("gitiempo.firebaseapp.com");

    const warnings = consoleWarn.mock.calls.map((call) => call.join(" "));
    expect(warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Ignoring VITE_FIREBASE_AUTH_DOMAIN"),
      ]),
    );
  });
});
