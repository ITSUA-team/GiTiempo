import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { navigateToExternalHref } from './external-navigation';

const originalLocation = window.location;

interface StubbedWindowLocation {
  assigns: string[];
}

function stubWindowLocation(origin: string): StubbedWindowLocation {
  const assigns: string[] = [];

  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      assign: (href: string) => {
        assigns.push(href);
      },
      origin,
    },
  });

  return { assigns };
}

afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: originalLocation,
  });
  vi.unstubAllEnvs();
});

describe('navigateToExternalHref', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USER_APP_URL', 'https://user.example.test/login');
  });

  it('navigates to an explicitly allow-listed origin', () => {
    const { assigns } = stubWindowLocation('https://admin.example.test');

    navigateToExternalHref('https://github.com/apps/gitiempo/installations/new', [
      'https://github.com',
    ]);

    expect(assigns).toEqual([
      'https://github.com/apps/gitiempo/installations/new',
    ]);
  });

  it('navigates to GitHub with the default allow-list', () => {
    const { assigns } = stubWindowLocation('https://admin.example.test');

    navigateToExternalHref('https://github.com/apps/gitiempo/installations/new');

    expect(assigns).toEqual([
      'https://github.com/apps/gitiempo/installations/new',
    ]);
  });

  it('navigates to the configured counterpart user app with the default allow-list', () => {
    const { assigns } = stubWindowLocation('https://admin.example.test');

    navigateToExternalHref('https://user.example.test/');

    expect(assigns).toEqual(['https://user.example.test/']);
  });

  it('navigates to the current origin with the default allow-list', () => {
    const { assigns } = stubWindowLocation('https://admin.example.test');

    navigateToExternalHref('/');

    expect(assigns).toEqual(['/']);
  });

  it('blocks navigation to a non-allow-listed origin and logs a warning', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { assigns } = stubWindowLocation('https://admin.example.test');

    navigateToExternalHref('https://attacker.example.test/callback');

    expect(assigns).toEqual([]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('blocks non-http URLs that resolve to a null origin', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { assigns } = stubWindowLocation('https://admin.example.test');

    navigateToExternalHref('javascript:alert(1)', ['https://github.com']);

    expect(assigns).toEqual([]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('blocks invalid hrefs without throwing', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { assigns } = stubWindowLocation('https://admin.example.test');

    navigateToExternalHref('https:///missing-host');

    expect(assigns).toEqual([]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('respects an explicit allow-list over the default destinations', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { assigns } = stubWindowLocation('https://admin.example.test');

    navigateToExternalHref('https://status.example.test/report', [
      'https://status.example.test',
    ]);

    expect(assigns).toEqual(['https://status.example.test/report']);
    expect(warnSpy).not.toHaveBeenCalled();
  });
});
