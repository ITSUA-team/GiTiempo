import { createHash, generateKeyPairSync } from 'node:crypto';
import { Logger, UnauthorizedException } from '@nestjs/common';
import jwt, { type JwtPayload } from 'jsonwebtoken';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthGithubService, type GithubLoginApp } from './auth-github.service';
import { GithubAccountOauthClientService } from '../../github/services/github-account-oauth-client.service';
import { GithubEncryptionService } from '../../github/services/github-encryption.service';

const env: Record<string, string> = {
  GITHUB_SIGNIN_CLIENT_ID: 'signin-client',
  GITHUB_SIGNIN_CLIENT_SECRET: 'signin-secret',
  APP_URL: 'https://api.example.test',
  USER_SPA_URL: 'http://localhost:5173',
  ADMIN_SPA_URL: 'http://localhost:5174',
  GITHUB_SIGNIN_EXTENSION_REDIRECT_URL: 'https://abcdef.chromiumapp.org/',
  // JWT_ACCESS_SECRET stays set here on purpose: state handling must not read
  // it, and the rejection tests below prove that a state signed with it fails.
  JWT_ACCESS_SECRET: 'test-secret-value',
  OAUTH_STATE_SECRET: 'test-state-secret-value',
  NODE_ENV: 'test',
};
const config = { get: (key: string) => env[key] } as never;

/** A service whose environment omits the listed keys, to prove fail-closed paths. */
function createServiceWithout(...omitted: string[]) {
  const partial = { ...env };
  for (const key of omitted) delete partial[key];
  const auth = createAuthStub();
  const accounts = createAccountsStub();
  const localConfig = { get: (key: string) => partial[key] } as never;
  return new AuthGithubService(
    localConfig,
    auth as never,
    accounts as never,
    new GithubAccountOauthClientService(localConfig),
    new GithubEncryptionService(localConfig),
  );
}

const pair = { accessToken: 'a', refreshToken: 'r', accessTokenExpiresIn: 900 };

function createAuthStub() {
  const auth = {
    resolveActiveMemberIdsByEmails: vi.fn(async () => ['member-1']),
    resolveUserIdsByEmails: vi.fn(async () => [] as string[]),
    assertVerifiedEmailOwnership: vi.fn(async () => undefined),
    assertActiveMember: vi.fn(async () => undefined),
    provisionSocialSession: vi.fn(
      async (
        input: { userId?: string },
        persist: (tx: unknown, user: { id: string }) => Promise<void>,
      ) => {
        // The real flow persists OAuth data and issues the session
        // atomically; the stub mirrors that persistence hand-off.
        await persist({}, { id: input.userId ?? 'new-user' });
        return pair;
      },
    ),
  };
  return auth;
}

function createAccountsStub() {
  return {
    findByGithubId: vi.fn().mockResolvedValue(null),
    findByUserId: vi.fn().mockResolvedValue(null),
    getVersion: vi.fn(async () => ({ generation: 0, disconnectedAt: null })),
    assertLoginCurrent: vi.fn(async () => undefined),
    saveOAuthInTransaction: vi.fn(async () => undefined),
  };
}

function createService() {
  const auth = createAuthStub();
  const accounts = createAccountsStub();
  return {
    svc: new AuthGithubService(
      config,
      auth as never,
      accounts as never,
      new GithubAccountOauthClientService(config),
      new GithubEncryptionService(config),
    ),
    auth,
    accounts,
  };
}

function mockGithub(emails: unknown) {
  return vi.fn(async (url: string) => {
    if (String(url).includes('access_token')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'gh-token',
          scope: 'user:email read:org read:project',
        }),
      } as Response;
    }
    if (String(url).endsWith('/user')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 123, login: 'octocat', avatar_url: null }),
      } as Response;
    }
    if (String(url).includes('user/emails')) {
      return { ok: true, status: 200, json: async () => emails } as Response;
    }
    throw new Error(`unexpected fetch ${url}`);
  });
}

// Mirrors the controller: start a transaction and keep both the signed state
// and the nonce the browser would hold in its HttpOnly cookie.
const VERIFIER = 'v'.repeat(64);
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('hex');

function startTransaction(
  svc: AuthGithubService,
  app: GithubLoginApp = 'user',
): { state: string; stateNonce: string } {
  // The extension target refuses to start without a challenge, so every
  // extension transaction here carries the one matching VERIFIER.
  const { url, stateNonce } = svc.startAuthorization(
    app,
    undefined,
    app === 'extension' ? CHALLENGE : undefined,
  );
  const state = new URL(url).searchParams.get('state')!;
  return { state, stateNonce };
}

/** Claims indistinguishable from a genuine state token, bound to the given nonce. */
function boundStateClaims(nonce: string) {
  return {
    purpose: 'gh-login-state',
    startedAt: Date.now(),
    app: 'user',
    nonceHash: createHash('sha256').update(nonce).digest('hex'),
  };
}

/** Hand-minted token declaring `alg` with a signature that proves nothing. */
function forgedStateToken(
  alg: string,
  signature: string,
  claims: object,
): string {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg, typ: 'JWT' })}.${encode(claims)}.${signature}`;
}

describe('AuthGithubService', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('builds a start URL with client_id, redirect_uri, a signed state, and no PKCE', () => {
    const { svc } = createService();
    const { url: startUrl, stateNonce } = svc.startAuthorization('user');
    const url = new URL(startUrl);

    expect(url.origin + url.pathname).toBe(
      'https://github.com/login/oauth/authorize',
    );
    expect(url.searchParams.get('client_id')).toBe('signin-client');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://api.example.test/auth/github/callback',
    );
    expect(url.searchParams.get('scope')).toBe(
      'user:email read:org read:project',
    );
    expect(url.searchParams.get('state')).toBeTruthy();
    expect(url.searchParams.get('code_challenge')).toBeNull();
    // The browser-bound nonce is returned for the caller's cookie and never
    // travels inside the state (which carries only its hash).
    expect(stateNonce).toMatch(/^[0-9a-f]{64}$/);
    expect(url.searchParams.get('state')).not.toContain(stateNonce);
  });

  it('binds the state to an HttpOnly, SameSite=Lax cookie, Secure only in production', () => {
    const { svc } = createService();
    expect(svc.stateCookieOptions()).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      path: '/auth/github',
      secure: false,
    });

    const prodConfig = {
      get: (key: string) => (key === 'NODE_ENV' ? 'production' : env[key]),
    } as never;
    const prod = new AuthGithubService(
      prodConfig,
      createAuthStub() as never,
      createAccountsStub() as never,
      new GithubAccountOauthClientService(prodConfig),
      new GithubEncryptionService(prodConfig),
    );
    expect(prod.stateCookieOptions().secure).toBe(true);
  });

  it('completes the callback for a primary verified email and hands off a code', async () => {
    const { svc, auth } = createService();
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([{ email: 'me@example.com', primary: true, verified: true }]),
    );

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );

    expect(redirect.origin + redirect.pathname).toBe(
      'http://localhost:5173/auth/github/callback',
    );
    expect(redirect.searchParams.get('code')).toBeTruthy();
    expect(auth.assertVerifiedEmailOwnership).toHaveBeenCalledWith('member-1', [
      'me@example.com',
    ]);
  });

  it('does not stage an email-matched account without Firebase ownership proof', async () => {
    const { svc, auth } = createService();
    auth.assertVerifiedEmailOwnership.mockRejectedValueOnce(
      new UnauthorizedException({ code: 'identity_proof_required' }),
    );
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([
        { email: 'claimed@example.com', primary: true, verified: true },
      ]),
    );

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );

    expect(redirect.pathname).toBe('/login');
    expect(redirect.searchParams.get('githubError')).toBe(
      'identity_proof_required',
    );
    expect(auth.provisionSocialSession).not.toHaveBeenCalled();
    expect(auth.resolveUserIdsByEmails).not.toHaveBeenCalled();
  });

  it('filters unproven candidates before applying the primary-email tie-break', async () => {
    const { svc, auth } = createService();
    auth.resolveActiveMemberIdsByEmails
      .mockResolvedValueOnce(['unproven', 'proven'])
      .mockResolvedValueOnce(['proven']);
    auth.assertVerifiedEmailOwnership
      .mockRejectedValueOnce(
        new UnauthorizedException({ code: 'identity_proof_required' }),
      )
      .mockResolvedValueOnce(undefined);
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([
        { email: 'other@example.com', verified: true },
        { email: 'primary@example.com', primary: true, verified: true },
      ]),
    );

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );
    await svc.exchangeSession(redirect.searchParams.get('code')!);

    expect(auth.assertVerifiedEmailOwnership).toHaveBeenCalledTimes(2);
    expect(auth.provisionSocialSession).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'proven' }),
      expect.any(Function),
    );
  });

  it('prefers an existing GitHub identity and does not consult email ownership', async () => {
    const { svc, auth, accounts } = createService();
    accounts.findByGithubId.mockResolvedValueOnce({
      userId: 'linked-member',
      githubUserId: '123',
    });
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([
        { email: 'other@example.com', primary: true, verified: true },
      ]),
    );

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );

    expect(redirect.searchParams.get('code')).toBeTruthy();
    expect(auth.assertActiveMember).not.toHaveBeenCalled();
    expect(auth.assertVerifiedEmailOwnership).not.toHaveBeenCalled();
    expect(auth.resolveActiveMemberIdsByEmails).not.toHaveBeenCalled();
  });

  it('stages the linked zero-membership owner without falling back to email', async () => {
    const { svc, auth, accounts } = createService();
    accounts.findByGithubId.mockResolvedValueOnce({
      userId: 'former-member',
      githubUserId: '123',
    });
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([
        { email: 'active@example.com', primary: true, verified: true },
      ]),
    );

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );

    expect(redirect.searchParams.get('code')).toBeTruthy();
    await svc.exchangeSession(redirect.searchParams.get('code')!);
    expect(auth.provisionSocialSession).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'former-member', linked: true }),
      expect.any(Function),
    );
    expect(auth.resolveActiveMemberIdsByEmails).not.toHaveBeenCalled();
  });

  it("rejects a sign-in identity that conflicts with the user's existing GitHub link", async () => {
    const { svc, accounts } = createService();
    accounts.findByUserId.mockResolvedValueOnce({
      userId: 'member-1',
      githubUserId: 'other-github-user',
    });
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([{ email: 'me@example.com', primary: true, verified: true }]),
    );

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );

    expect(redirect.searchParams.get('githubError')).toBe(
      'github_identity_mismatch',
    );
  });

  it('stages an encrypted OAuth grant and persists it only when the handoff is redeemed', async () => {
    const { svc, accounts } = createService();
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([{ email: 'me@example.com', primary: true, verified: true }]),
    );

    const callback = await svc.completeCallback({
      code: 'abc',
      state,
      stateNonce,
    });
    const handoff = new URL(callback).searchParams.get('code')!;

    expect(accounts.saveOAuthInTransaction).not.toHaveBeenCalled();
    expect(callback).not.toContain('gh-token');
    await svc.exchangeSession(handoff);
    expect(accounts.saveOAuthInTransaction).toHaveBeenCalledOnce();
  });

  it('rejects a sign-in when its authorization generation is no longer current', async () => {
    const { svc, accounts } = createService();
    accounts.assertLoginCurrent.mockRejectedValueOnce(new Error('stale'));
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([{ email: 'me@example.com', primary: true, verified: true }]),
    );

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );

    expect(redirect.searchParams.get('githubError')).toBe('failed');
    expect(accounts.assertLoginCurrent).toHaveBeenCalledOnce();
  });

  it('does not block sign-in when GitHub returns a partial OAuth scope grant', async () => {
    const { svc } = createService();
    const { state, stateNonce } = startTransaction(svc);
    const fetch = mockGithub([
      { email: 'me@example.com', primary: true, verified: true },
    ]);
    fetch.mockImplementation(async (url: string) => {
      const response = await mockGithub([
        { email: 'me@example.com', primary: true, verified: true },
      ])(url);
      if (String(url).includes('access_token')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ access_token: 'gh-token', scope: 'user:email' }),
        } as Response;
      }
      return response;
    });
    vi.stubGlobal('fetch', fetch);

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );

    expect(redirect.searchParams.get('code')).toBeTruthy();
  });

  it('round-trips a safe redirect target through the state to the SPA callback', async () => {
    const { svc } = createService();
    const { url, stateNonce } = svc.startAuthorization('user', '/time-entries');
    const state = new URL(url).searchParams.get('state')!;
    vi.stubGlobal(
      'fetch',
      mockGithub([{ email: 'me@example.com', primary: true, verified: true }]),
    );

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );

    expect(redirect.pathname).toBe('/auth/github/callback');
    expect(redirect.searchParams.get('code')).toBeTruthy();
    expect(redirect.searchParams.get('redirect')).toBe('/time-entries');
  });

  it('drops an unsafe redirect target so the callback cannot open-redirect', async () => {
    const { svc } = createService();
    const { url, stateNonce } = svc.startAuthorization(
      'user',
      '//evil.example/escape',
    );
    const state = new URL(url).searchParams.get('state')!;
    vi.stubGlobal(
      'fetch',
      mockGithub([{ email: 'me@example.com', primary: true, verified: true }]),
    );

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );

    expect(redirect.searchParams.get('code')).toBeTruthy();
    expect(redirect.searchParams.get('redirect')).toBeNull();
  });

  it('redirects with githubError=email when there is no verified primary email', async () => {
    const { svc } = createService();
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([{ email: 'me@example.com', primary: true, verified: false }]),
    );

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );

    expect(redirect.pathname).toBe('/login');
    expect(redirect.searchParams.get('githubError')).toBe('email');
  });

  it('matches on a verified address that is not the primary one', async () => {
    const { svc, auth } = createService();
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([
        { email: 'personal@gmail.com', primary: true, verified: true },
        { email: 'work@itsua.com', primary: false, verified: true },
      ]),
    );

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );

    expect(auth.resolveActiveMemberIdsByEmails).toHaveBeenCalledWith([
      'personal@gmail.com',
      'work@itsua.com',
    ]);
    expect(redirect.searchParams.get('code')).toBeTruthy();
  });

  it('never offers an unverified address for matching', async () => {
    const { svc, auth } = createService();
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([
        { email: 'work@itsua.com', primary: true, verified: true },
        { email: 'someone-elses@itsua.com', primary: false, verified: false },
      ]),
    );

    await svc.completeCallback({ code: 'abc', state, stateNonce });

    expect(auth.resolveActiveMemberIdsByEmails).toHaveBeenCalledWith([
      'work@itsua.com',
    ]);
  });

  it('stages a new account without provisioning until handoff exchange', async () => {
    const { svc, auth } = createService();
    auth.resolveActiveMemberIdsByEmails.mockResolvedValueOnce([]);
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([{ email: 'me@example.com', primary: true, verified: true }]),
    );

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );

    expect(redirect.pathname).toBe('/auth/github/callback');
    expect(auth.provisionSocialSession).not.toHaveBeenCalled();
    await svc.exchangeSession(redirect.searchParams.get('code')!);
    expect(auth.provisionSocialSession).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'me@example.com', provider: 'github' }),
      expect.any(Function),
    );
  });

  it('reuses a zero-membership email account before considering a new one', async () => {
    const { svc, auth } = createService();
    auth.resolveActiveMemberIdsByEmails.mockResolvedValue([]);
    auth.resolveUserIdsByEmails.mockResolvedValue(['without-workspace']);
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([
        { email: 'other@example.com', primary: true, verified: true },
        { email: 'existing@example.com', primary: false, verified: true },
      ]),
    );
    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );
    await svc.exchangeSession(redirect.searchParams.get('code')!);
    expect(auth.provisionSocialSession).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'without-workspace',
        verifiedEmails: ['other@example.com', 'existing@example.com'],
      }),
      expect.any(Function),
    );
  });

  it('rejects multiple unmatched verified emails without a primary instead of choosing by order', async () => {
    const { svc, auth } = createService();
    auth.resolveActiveMemberIdsByEmails.mockResolvedValue([]);
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([
        { email: 'first@example.com', verified: true },
        { email: 'second@example.com', verified: true },
      ]),
    );
    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );
    expect(redirect.searchParams.get('githubError')).toBe('ambiguous');
    expect(auth.provisionSocialSession).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'resolves zero-membership ambiguity only with a matching primary: %s',
    async (primaryMatches) => {
      const { svc, auth } = createService();
      auth.resolveActiveMemberIdsByEmails.mockResolvedValue([]);
      auth.resolveUserIdsByEmails
        .mockResolvedValueOnce(['zero-1', 'zero-2'])
        .mockResolvedValueOnce(primaryMatches ? ['zero-2'] : []);
      const { state, stateNonce } = startTransaction(svc);
      vi.stubGlobal(
        'fetch',
        mockGithub([
          { email: 'first@example.com', verified: true },
          { email: 'primary@example.com', verified: true, primary: true },
        ]),
      );
      const redirect = new URL(
        await svc.completeCallback({ code: 'abc', state, stateNonce }),
      );
      if (primaryMatches) {
        await svc.exchangeSession(redirect.searchParams.get('code')!);
        expect(auth.provisionSocialSession).toHaveBeenCalledWith(
          expect.objectContaining({ userId: 'zero-2' }),
          expect.any(Function),
        );
      } else {
        expect(redirect.searchParams.get('githubError')).toBe('ambiguous');
        expect(auth.provisionSocialSession).not.toHaveBeenCalled();
      }
    },
  );

  it('carries generation zero and original flow time into exchange for a new candidate', async () => {
    const { svc, auth, accounts } = createService();
    auth.resolveActiveMemberIdsByEmails.mockResolvedValue([]);
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([{ email: 'single@example.com', verified: true }]),
    );
    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );
    expect(accounts.getVersion).not.toHaveBeenCalled();
    accounts.saveOAuthInTransaction.mockRejectedValueOnce(
      new Error('stale after disconnect'),
    );
    await expect(
      svc.exchangeSession(redirect.searchParams.get('code')!),
    ).rejects.toThrow('stale after disconnect');
    expect(accounts.saveOAuthInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      'new-user',
      expect.objectContaining({ githubUserId: '123' }),
      expect.anything(),
      0,
      expect.any(Date),
    );
    await expect(
      svc.exchangeSession(redirect.searchParams.get('code')!),
    ).rejects.toThrow();
  });

  it('breaks a tie with the primary address instead of refusing', async () => {
    const { svc, auth, accounts } = createService();
    auth.resolveActiveMemberIdsByEmails
      .mockResolvedValueOnce(['member-1', 'member-2'])
      .mockResolvedValueOnce(['member-2']);
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([
        { email: 'personal@gmail.com', primary: true, verified: true },
        { email: 'work@itsua.com', primary: false, verified: true },
      ]),
    );

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );

    expect(auth.resolveActiveMemberIdsByEmails).toHaveBeenLastCalledWith([
      'personal@gmail.com',
    ]);
    expect(redirect.searchParams.get('code')).toBeTruthy();
    expect(redirect.searchParams.get('githubError')).toBeNull();

    await svc.exchangeSession(redirect.searchParams.get('code')!);

    expect(auth.provisionSocialSession).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'member-2' }),
      expect.any(Function),
    );
    expect(accounts.saveOAuthInTransaction).toHaveBeenCalledWith(
      expect.anything(),
      'member-2',
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
  });

  it('does not consult the primary address while a single member matches', async () => {
    const { svc, auth } = createService();
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([
        { email: 'personal@gmail.com', primary: true, verified: true },
        { email: 'work@itsua.com', primary: false, verified: true },
      ]),
    );

    await svc.completeCallback({ code: 'abc', state, stateNonce });

    expect(auth.resolveActiveMemberIdsByEmails).toHaveBeenCalledTimes(1);
  });

  it('redirects with githubError=ambiguous when the primary address settles nothing', async () => {
    const { svc, auth } = createService();
    auth.resolveActiveMemberIdsByEmails
      .mockResolvedValueOnce(['member-1', 'member-2'])
      .mockResolvedValueOnce([]);
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([
        { email: 'personal@gmail.com', primary: true, verified: true },
        { email: 'work@itsua.com', primary: false, verified: true },
      ]),
    );

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );

    expect(redirect.pathname).toBe('/login');
    expect(redirect.searchParams.get('githubError')).toBe('ambiguous');
    expect(redirect.searchParams.get('code')).toBeNull();
    expect(auth.provisionSocialSession).not.toHaveBeenCalled();
  });

  it('refuses rather than picking when there is no primary address at all', async () => {
    const { svc, auth } = createService();
    auth.resolveActiveMemberIdsByEmails.mockResolvedValueOnce([
      'member-1',
      'member-2',
    ]);
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([
        { email: 'one@example.com', primary: false, verified: true },
        { email: 'two@example.com', primary: false, verified: true },
      ]),
    );

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );

    expect(redirect.searchParams.get('githubError')).toBe('ambiguous');
    expect(auth.resolveActiveMemberIdsByEmails).toHaveBeenCalledTimes(1);
  });

  it('redirects with githubError=state on a bad state, defaulting to the user app', async () => {
    const { svc } = createService();

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state: 'not-a-jwt' }),
    );

    expect(redirect.origin).toBe('http://localhost:5173');
    expect(redirect.searchParams.get('githubError')).toBe('state');
  });

  it('rejects a callback whose state is not bound to the browser (login CSRF)', async () => {
    const { svc } = createService();
    const { state } = startTransaction(svc);
    // A state minted (and GitHub-authorized) in the attacker's browser, replayed
    // in the victim's: without the initiating browser's cookie — or with a
    // different nonce — the login must not complete. No token exchange is even
    // attempted, so fetch is never called.
    const withoutCookie = new URL(
      await svc.completeCallback({ code: 'abc', state }),
    );
    const wrongCookie = new URL(
      await svc.completeCallback({
        code: 'abc',
        state,
        stateNonce: 'a'.repeat(64),
      }),
    );

    expect(withoutCookie.searchParams.get('githubError')).toBe('state');
    expect(wrongCookie.searchParams.get('githubError')).toBe('state');
  });

  it('signs state with the dedicated OAuth state secret, not a session secret', () => {
    const { svc } = createService();
    const { state, stateNonce } = startTransaction(svc);

    const claims = jwt.verify(state, env.OAUTH_STATE_SECRET) as JwtPayload;
    expect(claims).toMatchObject({
      purpose: 'gh-login-state',
      app: 'user',
      nonceHash: createHash('sha256').update(stateNonce).digest('hex'),
    });
    expect(() => jwt.verify(state, env.JWT_ACCESS_SECRET)).toThrow();
  });

  it('rejects a state token signed with the session access secret', async () => {
    const { svc } = createService();
    const nonce = 'c'.repeat(64);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const redirect = new URL(
      await svc.completeCallback({
        code: 'abc',
        state: jwt.sign(boundStateClaims(nonce), env.JWT_ACCESS_SECRET),
        stateNonce: nonce,
      }),
    );

    expect(redirect.searchParams.get('githubError')).toBe('state');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['the session refresh secret', 'test-refresh-secret-value'],
    ['a foreign unrelated secret', 'attacker-held-signing-secret'],
  ])('rejects a state token signed with %s', async (_label, secret) => {
    const { svc } = createService();
    const nonce = 'c'.repeat(64);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const redirect = new URL(
      await svc.completeCallback({
        code: 'abc',
        state: jwt.sign(boundStateClaims(nonce), secret),
        stateNonce: nonce,
      }),
    );

    expect(redirect.searchParams.get('githubError')).toBe('state');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['RS256', 'f'.repeat(64)],
    ['none', ''],
  ])(
    'rejects a state token declaring the %s algorithm',
    async (alg, signature) => {
      const { svc } = createService();
      const nonce = 'd'.repeat(64);
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      const redirect = new URL(
        await svc.completeCallback({
          code: 'abc',
          state: forgedStateToken(alg, signature, boundStateClaims(nonce)),
          stateNonce: nonce,
        }),
      );

      expect(redirect.searchParams.get('githubError')).toBe('state');
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('rejects a state token that is a cryptographically valid RS256 JWT, not only a spoofed header', async () => {
    const { svc } = createService();
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const nonce = 'e'.repeat(64);
    const state = jwt.sign(boundStateClaims(nonce), privateKey, {
      algorithm: 'RS256',
    });

    // The signature is genuinely valid RS256 against the attacker's own key;
    // only the pinned HS256 algorithm can exclude it.
    expect(() =>
      jwt.verify(state, publicKey, { algorithms: ['RS256'] }),
    ).not.toThrow();

    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce: nonce }),
    );

    expect(redirect.searchParams.get('githubError')).toBe('state');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns a GitHub denial to the app named in the state, not always the user app', async () => {
    const { svc } = createService();
    const { state } = startTransaction(svc, 'admin');

    // GitHub echoes the state on a denial; the flow began in admin-web, so the
    // denial must reopen the admin SPA — no session, so no cookie is required.
    const redirect = new URL(
      await svc.completeCallback({ error: 'access_denied', state }),
    );

    expect(redirect.origin).toBe('http://localhost:5174');
    expect(redirect.pathname).toBe('/login');
    expect(redirect.searchParams.get('githubError')).toBe('denied');
  });

  it('falls back to the user app for a denial with no resolvable state', async () => {
    const { svc } = createService();

    const redirect = new URL(
      await svc.completeCallback({ error: 'access_denied' }),
    );

    expect(redirect.origin).toBe('http://localhost:5173');
    expect(redirect.searchParams.get('githubError')).toBe('denied');
  });

  it('exchanges a handoff code into a session for the resolved member', async () => {
    const { svc, auth } = createService();
    const { state, stateNonce } = startTransaction(svc, 'admin');
    vi.stubGlobal(
      'fetch',
      mockGithub([
        { email: 'admin@example.com', primary: true, verified: true },
      ]),
    );
    const redirect = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    );
    expect(redirect.origin).toBe('http://localhost:5174');
    const handoff = redirect.searchParams.get('code')!;

    const result = await svc.exchangeSession(handoff);

    expect(auth.resolveActiveMemberIdsByEmails).toHaveBeenCalledWith([
      'admin@example.com',
    ]);
    expect(auth.provisionSocialSession).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'member-1' }),
      expect.any(Function),
    );
    expect(result).toEqual(pair);
  });

  it('rejects an invalid handoff code', async () => {
    const { svc } = createService();
    await expect(svc.exchangeSession('garbage')).rejects.toThrow();
  });

  it('rejects a replayed handoff code (single-use)', async () => {
    const { svc } = createService();
    const { state, stateNonce } = startTransaction(svc);
    vi.stubGlobal(
      'fetch',
      mockGithub([
        { email: 'admin@example.com', primary: true, verified: true },
      ]),
    );
    const handoff = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    ).searchParams.get('code')!;

    await svc.exchangeSession(handoff);
    await expect(svc.exchangeSession(handoff)).rejects.toThrow();
  });

  it('tells a failed proof of possession apart from an unknown code in logs', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const { svc } = createService();
    const { state, stateNonce } = startTransaction(svc, 'extension');
    vi.stubGlobal(
      'fetch',
      mockGithub([{ email: 'me@example.com', primary: true, verified: true }]),
    );
    const handoff = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    ).searchParams.get('code')!;

    await expect(svc.exchangeSession('never-issued')).rejects.toThrow();
    await expect(
      svc.exchangeSession(handoff, 'w'.repeat(64)),
    ).rejects.toThrow();

    // A wrong verifier is the one rejection that indicates someone redeeming a
    // handoff they did not start, so it must not be indistinguishable from a
    // stale or invented code. The client still sees the same opaque 401.
    expect(warn.mock.calls.map(([payload]) => payload)).toEqual([
      { event: 'auth.github_login.handoff_invalid', reason: 'unknown' },
      { event: 'auth.github_login.handoff_invalid', reason: 'verifier' },
    ]);
  });

  it('issues an opaque handoff code that does not embed the email', async () => {
    const { svc } = createService();
    const { state, stateNonce } = startTransaction(svc, 'admin');
    vi.stubGlobal(
      'fetch',
      mockGithub([
        { email: 'admin@example.com', primary: true, verified: true },
      ]),
    );
    const code = new URL(
      await svc.completeCallback({ code: 'abc', state, stateNonce }),
    ).searchParams.get('code')!;

    // Opaque random code: no JWT payload to decode and the email never appears,
    // so the redirect URL, history, or logs cannot leak it.
    expect(code).toMatch(/^[0-9a-f]{64}$/);
    expect(code).not.toContain('admin@example.com');
    expect(code.includes('.')).toBe(false);
  });

  describe('extension login target', () => {
    const EXT_ORIGIN = 'https://abcdef.chromiumapp.org';

    it('builds the authorization URL exactly as the web targets do', () => {
      const { svc } = createService();
      const web = new URL(svc.startAuthorization('user').url);
      const ext = new URL(
        svc.startAuthorization('extension', undefined, CHALLENGE).url,
      );

      for (const param of ['client_id', 'redirect_uri', 'scope']) {
        expect(ext.searchParams.get(param)).toBe(web.searchParams.get(param));
      }
      // The GitHub OAuth App's registered callback is unchanged: only the final
      // hop back out of the API differs, so no second OAuth App is needed.
      expect(ext.searchParams.get('redirect_uri')).toBe(
        'https://api.example.test/auth/github/callback',
      );
    });

    it('delivers the handoff code to the configured extension destination', async () => {
      const { svc } = createService();
      const { state, stateNonce } = startTransaction(svc, 'extension');
      vi.stubGlobal(
        'fetch',
        mockGithub([
          { email: 'me@example.com', primary: true, verified: true },
        ]),
      );

      const redirect = new URL(
        await svc.completeCallback({ code: 'abc', state, stateNonce }),
      );

      expect(redirect.origin).toBe(EXT_ORIGIN);
      expect(redirect.searchParams.get('code')).toMatch(/^[0-9a-f]{64}$/);
      // No web app route is involved, and the extension has no path to load: the
      // outcome rides on the intercepted redirect URL itself.
      expect(redirect.pathname).toBe('/');
    });

    it('returns every failure to the extension rather than a web login page', async () => {
      const noEmail = [
        { email: 'me@example.com', primary: true, verified: false },
      ];
      const verified = [
        { email: 'me@example.com', primary: true, verified: true },
      ];

      const cases: Array<{
        reason: string;
        emails: unknown;
        input: Record<string, string | undefined>;
      }> = [
        {
          reason: 'denied',
          emails: verified,
          input: { error: 'access_denied' },
        },
        { reason: 'state', emails: verified, input: { code: undefined } },
        { reason: 'email', emails: noEmail, input: { code: 'abc' } },
      ];

      for (const { reason, emails, input } of cases) {
        const { svc } = createService();
        const { state, stateNonce } = startTransaction(svc, 'extension');
        vi.stubGlobal('fetch', mockGithub(emails));

        const redirect = new URL(
          await svc.completeCallback({ state, stateNonce, ...input }),
        );

        // An authorization window resolves only once the navigation reaches the
        // extension's redirect URL, so a web login page would strand it.
        expect(redirect.origin).toBe(EXT_ORIGIN);
        expect(redirect.searchParams.get('githubError')).toBe(reason);
        expect(redirect.searchParams.get('code')).toBeNull();
      }
    });

    it('returns a failed code exchange to the extension too', async () => {
      const { svc } = createService();
      const { state, stateNonce } = startTransaction(svc, 'extension');
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({
          ok: false,
          status: 500,
          json: async () => ({ error: 'bad_verification_code' }),
        })) as never,
      );

      const redirect = new URL(
        await svc.completeCallback({ code: 'abc', state, stateNonce }),
      );

      expect(redirect.origin).toBe(EXT_ORIGIN);
      expect(redirect.searchParams.get('githubError')).toBe('failed');
    });

    it('ignores a caller-supplied redirect target for the extension', async () => {
      const { svc } = createService();
      const { url, stateNonce } = svc.startAuthorization(
        'extension',
        '/time-entries',
        CHALLENGE,
      );
      const state = new URL(url).searchParams.get('state')!;
      vi.stubGlobal(
        'fetch',
        mockGithub([
          { email: 'me@example.com', primary: true, verified: true },
        ]),
      );

      const redirect = new URL(
        await svc.completeCallback({ code: 'abc', state, stateNonce }),
      );

      // The destination is configuration-only. A code delivered to a
      // caller-named host would be an exfiltration primitive, so nothing from
      // the request may influence where the outcome lands.
      expect(redirect.origin).toBe(EXT_ORIGIN);
      expect(redirect.searchParams.get('redirect')).toBeNull();
    });

    it('fails closed before leaving for GitHub when no destination is configured', () => {
      const svc = createServiceWithout('GITHUB_SIGNIN_EXTENSION_REDIRECT_URL');

      expect(() => svc.startAuthorization('extension')).toThrow();
      // The web targets stay available: the extension destination gates only
      // the extension flow.
      expect(() => svc.startAuthorization('user')).not.toThrow();
    });

    it('refuses to start without a challenge, so no transaction is unbound', () => {
      const { svc } = createService();

      expect(() => svc.startAuthorization('extension')).toThrow();
      expect(() =>
        svc.startAuthorization('extension', undefined, 'short'),
      ).toThrow();
    });

    it('redeems the handoff only for the client holding the verifier', async () => {
      const { svc } = createService();
      const { state, stateNonce } = startTransaction(svc, 'extension');
      vi.stubGlobal(
        'fetch',
        mockGithub([
          { email: 'me@example.com', primary: true, verified: true },
        ]),
      );
      const code = new URL(
        await svc.completeCallback({ code: 'abc', state, stateNonce }),
      ).searchParams.get('code')!;

      await expect(svc.exchangeSession(code, VERIFIER)).resolves.toEqual(pair);
    });

    it('rejects a challenged handoff presented without a verifier', async () => {
      const { svc } = createService();
      const { state, stateNonce } = startTransaction(svc, 'extension');
      vi.stubGlobal(
        'fetch',
        mockGithub([
          { email: 'me@example.com', primary: true, verified: true },
        ]),
      );
      const code = new URL(
        await svc.completeCallback({ code: 'abc', state, stateNonce }),
      ).searchParams.get('code')!;

      // The binding cannot be dropped by simply omitting the field.
      await expect(svc.exchangeSession(code)).rejects.toThrow();
    });

    it('rejects a wrong verifier and burns the code on the failed attempt', async () => {
      const { svc } = createService();
      const { state, stateNonce } = startTransaction(svc, 'extension');
      vi.stubGlobal(
        'fetch',
        mockGithub([
          { email: 'me@example.com', primary: true, verified: true },
        ]),
      );
      const code = new URL(
        await svc.completeCallback({ code: 'abc', state, stateNonce }),
      ).searchParams.get('code')!;

      await expect(svc.exchangeSession(code, 'w'.repeat(64))).rejects.toThrow();
      // One guess only: a wrong verifier consumes the code rather than leaving it
      // available for another attempt.
      await expect(svc.exchangeSession(code, VERIFIER)).rejects.toThrow();
    });

    it('leaves web handoffs redeemable without a verifier', async () => {
      const { svc } = createService();
      const { state, stateNonce } = startTransaction(svc, 'user');
      vi.stubGlobal(
        'fetch',
        mockGithub([
          { email: 'me@example.com', primary: true, verified: true },
        ]),
      );
      const code = new URL(
        await svc.completeCallback({ code: 'abc', state, stateNonce }),
      ).searchParams.get('code')!;

      // Web clients stay bound by the cookie at the callback, so requiring a
      // verifier of them would be a breaking change for no gain.
      await expect(svc.exchangeSession(code)).resolves.toEqual(pair);
    });

    it('completes the callback without the state cookie, since the window drops it', async () => {
      const { svc } = createService();
      const { state } = startTransaction(svc, 'extension');
      vi.stubGlobal(
        'fetch',
        mockGithub([
          { email: 'me@example.com', primary: true, verified: true },
        ]),
      );

      // Measured, not assumed: Chrome's authorization window does not carry the
      // HttpOnly cookie to the callback, so the extension target must not require
      // it here. The binding lives at the session exchange instead.
      const redirect = new URL(
        await svc.completeCallback({ code: 'abc', state }),
      );

      expect(redirect.origin).toBe(EXT_ORIGIN);
      expect(redirect.searchParams.get('code')).toMatch(/^[0-9a-f]{64}$/);
    });

    it('resolves an unrecognized target to the user app, never the extension', async () => {
      const { svc } = createService();

      const redirect = new URL(
        await svc.completeCallback({ code: 'abc', state: 'not-a-jwt' }),
      );

      expect(redirect.origin).toBe('http://localhost:5173');
      expect(redirect.origin).not.toBe(EXT_ORIGIN);
    });
  });
});
