import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import jwt from 'jsonwebtoken';
import type { Env } from '../../config/env.validation';
import { AuthService, type TokenPair } from './auth.service';
import { GithubAccountService } from '../../github/services/github-account.service';
import {
  GithubAccountOauthClientService,
  type GithubAccountTokenSet,
} from '../../github/services/github-account-oauth-client.service';
import { GithubEncryptionService } from '../../github/services/github-encryption.service';
import type { GithubUserProfile } from '../../github/services/github-oauth-client.service';

export type GithubLoginApp = 'user' | 'admin' | 'extension';

/**
 * Which browser's extension began the flow. It selects among destinations the
 * operator configured — never a caller-supplied URL — so the exact-match
 * guarantee `redirectBase` documents still holds. Firefox needs its own entry
 * because its `identity.getRedirectURL()` host is derived from the extension id
 * by the browser and cannot be computed server side.
 */
export type GithubExtensionBrowser = 'chrome' | 'firefox';

const GITHUB_EXTENSION_BROWSERS: readonly GithubExtensionBrowser[] = [
  'chrome',
  'firefox',
];

export function parseGithubExtensionBrowser(
  value: string | undefined,
): GithubExtensionBrowser {
  return GITHUB_EXTENSION_BROWSERS.includes(value as GithubExtensionBrowser)
    ? (value as GithubExtensionBrowser)
    : 'chrome';
}

export interface GithubRedirectTarget {
  app: GithubLoginApp;
  browser: GithubExtensionBrowser;
}

const GITHUB_LOGIN_APPS: readonly GithubLoginApp[] = [
  'user',
  'admin',
  'extension',
];

/**
 * Resolves the `app` query value to a login target. Deliberately an explicit
 * match rather than "anything that is not admin is user": with a third target, a
 * typo would otherwise deliver a handoff code to the web app, where the
 * extension's authorization window never sees it and the user waits on a window
 * that will never resolve. An unrecognized or absent value is the user app.
 */
export function parseGithubLoginApp(value: string | undefined): GithubLoginApp {
  return GITHUB_LOGIN_APPS.find((app) => app === value) ?? 'user';
}

/**
 * Name of the HttpOnly cookie that binds a login transaction to the browser
 * that started it. The signed `state` carries only the hash of this cookie's
 * nonce, so a callback is honored only when the same browser presents it.
 */
export const GITHUB_OAUTH_STATE_COOKIE = 'gh_oauth_state';

/** Handoff codes are exchanged within seconds; a short TTL bounds the store. */
const HANDOFF_TTL_MS = 60_000;

/**
 * Outcome of redeeming a handoff code. The rejection reasons are for logs only:
 * the caller turns every one of them into the same opaque 401, so nothing here
 * tells a client which of them applied.
 */
type GithubLoginCandidate =
  | { kind: 'linked'; userId: string }
  | { kind: 'email'; userId: string; verifiedEmails: string[] }
  | { kind: 'new'; email: string };

type HandoffClaim =
  | { staged: string; generation: number; startedAt: Date }
  | { reason: 'unknown' | 'expired' | 'verifier' };

interface VerifiedGithubEmails {
  emails: string[];
  primaryEmail: string | null;
}

/** A challenge is the hex SHA-256 of the client's verifier, so its shape is fixed. */
function isChallenge(value: string | undefined): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

interface GithubStateClaims {
  purpose: 'gh-login-state';
  startedAt: number;
  app: GithubLoginApp;
  nonceHash: string;
  /**
   * SHA-256 of a secret held by a public client, present only for the extension
   * target. See `startAuthorization` for why that target cannot use the cookie.
   */
  challenge?: string;
  /** Same-app absolute path to return to after login (protected-route redirect). */
  redirect?: string;
  /**
   * Present only when the extension flow began in a browser other than Chrome.
   * Absent means Chrome, which keeps states signed before Firefox support valid.
   */
  browser?: GithubExtensionBrowser;
}

interface GithubEmailEntry {
  email?: string;
  primary?: boolean;
  verified?: boolean;
}

/** OAuth sign-in stages an encrypted grant until the initiator redeems the
 * single-use handoff. Identity ownership, OAuth credentials and the application
 * refresh session commit together; personal App credentials remain separate. */
@Injectable()
export class AuthGithubService {
  private readonly logger = new Logger(AuthGithubService.name);

  // Opaque handoff codes: the encrypted staged authorization is keyed by an
  // unguessable random code, so it never travels in the redirect URL (where it
  // could leak via history, proxy logs, or telemetry — RFC 9700 §§4.2-4.3).
  // Codes are single-use and short-lived. In-memory is sufficient for a single
  // API instance; a shared store would be needed once the API is scaled out.
  private readonly pendingHandoffs = new Map<
    string,
    {
      expiresAt: number;
      challenge?: string;
      staged: string;
      generation: number;
      startedAt: Date;
    }
  >();

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly auth: AuthService,
    private readonly accounts: GithubAccountService,
    private readonly oauthClient: GithubAccountOauthClientService,
    private readonly encryption: GithubEncryptionService,
  ) {}

  /**
   * Starts a login transaction. The returned `stateNonce` MUST be stored by the
   * caller in an HttpOnly, SameSite=Lax cookie (see `stateCookieOptions`): the
   * signed `state` carries only the nonce's hash, so `completeCallback` accepts
   * a callback only when the browser presents a cookie whose nonce matches. This
   * binds the flow to the user agent that began it (RFC 9700 §4.7.1) — a state
   * minted in one browser cannot complete a login in another (login CSRF).
   */
  startAuthorization(
    app: GithubLoginApp,
    redirect?: string,
    challenge?: string,
    browser: GithubExtensionBrowser = 'chrome',
  ): { url: string; stateNonce: string } {
    // Fail before the browser leaves for GitHub rather than at the callback: an
    // unconfigured destination would otherwise surface as a 503 on an API page
    // the user never asked to see, after they had already authorized.
    if (app === 'extension') {
      this.redirectBase({ app, browser });
      // Chrome's extension authorization window does not carry the HttpOnly
      // state cookie through to the callback, measured rather than assumed, so
      // the cookie cannot bind this target. The extension instead proves
      // possession of a secret at the session exchange, and refusing to start
      // without a challenge keeps every extension transaction bound to someone.
      if (!isChallenge(challenge)) {
        throw new UnauthorizedException('challenge_required');
      }
    }
    const stateNonce = randomBytes(32).toString('hex');
    const state = this.signState(
      app,
      this.hashNonce(stateNonce),
      // The extension has no in-app route to return to — its outcome is read off
      // the intercepted redirect URL — so a post-login target is meaningless
      // there and is dropped rather than signed into the state.
      app === 'extension' ? undefined : this.sanitizeRedirect(redirect),
      app === 'extension' ? challenge : undefined,
      app === 'extension' ? browser : undefined,
    );
    const url = new URL('https://github.com/login/oauth/authorize');
    url.searchParams.set(
      'client_id',
      this.requireConfig('GITHUB_SIGNIN_CLIENT_ID'),
    );
    url.searchParams.set('redirect_uri', this.callbackUrl());
    url.searchParams.set('state', state);
    url.searchParams.set('scope', 'user:email read:org read:project');
    return { url: url.toString(), stateNonce };
  }

  /**
   * Cookie options for the state-binding nonce. `SameSite=Lax` so the top-level
   * GET redirect back from GitHub still carries it (Strict would drop it);
   * `HttpOnly` so script cannot read it; scoped to `/auth/github` and expiring
   * with the 10-minute state; `Secure` in production (HTTPS).
   */
  stateCookieOptions(): {
    httpOnly: true;
    secure: boolean;
    sameSite: 'lax';
    path: string;
    maxAge: number;
  } {
    return {
      httpOnly: true,
      secure: this.config.get('NODE_ENV', { infer: true }) === 'production',
      sameSite: 'lax',
      path: '/auth/github',
      maxAge: 10 * 60 * 1000,
    };
  }

  async completeCallback(input: {
    code?: string;
    state?: string;
    error?: string;
    /** Nonce from the browser-bound HttpOnly cookie set at `startAuthorization`. */
    stateNonce?: string;
  }): Promise<string> {
    // The state is echoed on every GitHub redirect (including a denial), so its
    // signed `app` claim — not a hardcoded 'user' — decides which app to return
    // to; a denial from an admin-started flow must reopen the admin app. For the
    // extension this is load-bearing rather than cosmetic: its authorization
    // window resolves only once the navigation reaches the extension's own
    // redirect URL, so an outcome sent to a web login page would leave that
    // window pending forever. The user app is only a fallback for an absent or
    // unverifiable state, which by definition cannot be attributed to any client.
    const app = this.resolveStateApp(input.state);

    if (input.error) {
      return this.appRedirect(app, '/login', { githubError: 'denied' });
    }
    if (!input.code || !input.state) {
      return this.appRedirect(app, '/login', { githubError: 'state' });
    }

    // Minting a session additionally requires the state to be bound to THIS
    // browser: its nonce hash must match the HttpOnly cookie, so a state minted
    // (and GitHub-authorized) by an attacker cannot log a victim into the
    // attacker's account (login CSRF). A missing/mismatched cookie is a state error.
    let claims: GithubStateClaims;
    try {
      claims = this.verifyBoundState(input.state, input.stateNonce);
    } catch {
      return this.appRedirect(app, '/login', { githubError: 'state' });
    }

    try {
      const tokens = await this.oauthClient.exchangeCode(input.code);
      const profile = await this.oauthClient.getCurrentUser(tokens.accessToken);
      const linked = await this.accounts.findByGithubId(profile.githubUserId);
      let candidate: GithubLoginCandidate;
      if (linked) {
        candidate = { kind: 'linked', userId: linked.userId };
      } else {
        const { emails, primaryEmail } = await this.fetchVerifiedEmails(
          tokens.accessToken,
        );
        if (emails.length === 0) {
          return this.appRedirect(app, '/login', { githubError: 'email' });
        }
        const activeIds =
          await this.auth.resolveActiveMemberIdsByEmails(emails);
        const matchedIds =
          activeIds.length > 0
            ? activeIds
            : await this.auth.resolveUserIdsByEmails(emails);
        if (matchedIds.length > 0) {
          const provenIds: string[] = [];
          for (const candidateId of matchedIds) {
            try {
              await this.auth.assertVerifiedEmailOwnership(candidateId, emails);
              provenIds.push(candidateId);
            } catch (error) {
              if (!isIdentityProofRequired(error)) throw error;
            }
          }
          if (provenIds.length === 0) {
            return this.appRedirect(app, '/login', {
              githubError: 'identity_proof_required',
            });
          }
          const userId =
            provenIds.length === 1
              ? provenIds[0]!
              : await this.resolvePreferredMemberId(
                  provenIds,
                  primaryEmail,
                  activeIds.length > 0,
                );
          if (!userId) {
            return this.appRedirect(app, '/login', {
              githubError: 'ambiguous',
            });
          }
          candidate = { kind: 'email', userId, verifiedEmails: emails };
        } else {
          const email =
            primaryEmail ?? (emails.length === 1 ? emails[0] : null);
          if (!email) {
            return this.appRedirect(app, '/login', {
              githubError: 'ambiguous',
            });
          }
          candidate = { kind: 'new', email };
        }
      }
      const startedAt = new Date(claims.startedAt);
      let generation = 0;
      if (candidate.kind !== 'new') {
        const existing = await this.accounts.findByUserId(candidate.userId);
        if (existing && existing.githubUserId !== profile.githubUserId) {
          return this.appRedirect(app, '/login', {
            githubError: 'github_identity_mismatch',
          });
        }
        const version = await this.accounts.getVersion(candidate.userId);
        generation = version.generation;
        await this.accounts.assertLoginCurrent(
          candidate.userId,
          startedAt,
          generation,
        );
      }
      const staged = this.encryption.encrypt(
        JSON.stringify({ profile, tokens, candidate }),
      );
      const handoff = this.createHandoff(
        staged,
        generation,
        startedAt,
        claims.challenge,
      );
      // Round-trip the protected-route redirect (signed into the state at /start)
      // to the SPA callback so it can return the user where they were headed; the
      // SPA re-validates it before navigating (email/Google `?redirect=` parity).
      const query: Record<string, string> = { code: handoff };
      if (claims.redirect) query.redirect = claims.redirect;
      return this.appRedirect(app, '/auth/github/callback', query);
    } catch (error) {
      this.logger.warn({
        event: 'auth.github_login.callback_failed',
        reason: error instanceof Error ? error.name : 'unknown',
      });
      return this.appRedirect(app, '/login', { githubError: 'failed' });
    }
  }

  async exchangeSession(code: string, verifier?: string): Promise<TokenPair> {
    const claim = this.claimHandoff(code, verifier);
    if (!('staged' in claim)) {
      // The reason never reaches the client — every rejection is an opaque 401 —
      // but `verifier` is the one value here that indicates an attempt to redeem
      // someone else's handoff, and it is worth telling apart from a slow client
      // or a stale code in logs.
      this.logger.warn({
        event: 'auth.github_login.handoff_invalid',
        reason: claim.reason,
      });
      throw new UnauthorizedException('Unauthorized');
    }
    const staged = JSON.parse(this.encryption.decrypt(claim.staged)) as {
      profile: GithubUserProfile;
      tokens: GithubAccountTokenSet;
      candidate: GithubLoginCandidate;
    };
    // Date values serialize as strings in the encrypted staged envelope.
    if (staged.tokens.tokenExpiresAt)
      staged.tokens.tokenExpiresAt = new Date(staged.tokens.tokenExpiresAt);
    if (staged.tokens.refreshTokenExpiresAt)
      staged.tokens.refreshTokenExpiresAt = new Date(
        staged.tokens.refreshTokenExpiresAt,
      );
    const { candidate } = staged;
    return this.auth.provisionSocialSession(
      {
        provider: 'github',
        ...(candidate.kind === 'new'
          ? { email: candidate.email }
          : {
              userId: candidate.userId,
              ...(candidate.kind === 'email'
                ? { verifiedEmails: candidate.verifiedEmails }
                : { linked: true }),
            }),
        name: staged.profile.login,
        picture: staged.profile.avatarUrl ?? undefined,
      },
      async (tx, user) => {
        await this.accounts.saveOAuthInTransaction(
          tx,
          user.id,
          staged.profile,
          staged.tokens,
          claim.generation,
          claim.startedAt,
        );
      },
    );
  }

  // --- OAuth mechanics -------------------------------------------------------

  private async resolvePreferredMemberId(
    matchedMemberIds: string[],
    primaryEmail: string | null,
    activeOnly = true,
  ): Promise<string | null> {
    if (!primaryEmail) {
      return null;
    }

    const primaryMemberIds = activeOnly
      ? await this.auth.resolveActiveMemberIdsByEmails([primaryEmail])
      : await this.auth.resolveUserIdsByEmails([primaryEmail]);
    const [preferred] = primaryMemberIds;

    return preferred && matchedMemberIds.includes(preferred) ? preferred : null;
  }

  private async fetchVerifiedEmails(
    accessToken: string,
  ): Promise<VerifiedGithubEmails> {
    const response = await fetch('https://api.github.com/user/emails', {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${accessToken}`,
        'User-Agent': 'gitiempo-api',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    if (!response.ok) {
      this.logger.warn({
        event: 'auth.github_login.email_fetch_failed',
        status: response.status,
      });
      throw new ServiceUnavailableException('GitHub API request failed');
    }
    const entries = (await response.json()) as GithubEmailEntry[];
    if (!Array.isArray(entries)) {
      return { emails: [], primaryEmail: null };
    }

    const verified = entries.filter(
      (entry) =>
        entry.verified === true &&
        typeof entry.email === 'string' &&
        entry.email.trim(),
    );
    const normalize = (email: string) => email.trim().toLowerCase();
    const primary = verified.find((entry) => entry.primary === true)?.email;
    return {
      emails: [...new Set(verified.map((entry) => normalize(entry.email!)))],
      primaryEmail: primary ? normalize(primary) : null,
    };
  }

  // --- Signed tokens ---------------------------------------------------------

  private signState(
    app: GithubLoginApp,
    nonceHash: string,
    redirect?: string,
    challenge?: string,
    browser?: GithubExtensionBrowser,
  ): string {
    const claims: GithubStateClaims = {
      purpose: 'gh-login-state',
      startedAt: Date.now(),
      app,
      nonceHash,
    };
    if (redirect) claims.redirect = redirect;
    if (challenge) claims.challenge = challenge;
    if (browser && browser !== 'chrome') claims.browser = browser;
    return jwt.sign(claims, this.stateSecret(), { expiresIn: '10m' });
  }

  /**
   * A post-login redirect target carried through the signed state. It originates
   * from the browser, so only a same-app absolute path is kept — never a
   * protocol-relative (`//host`) or absolute URL — and it is length-bounded. The
   * SPA still re-validates it (`normalizeRedirectTargetValue`) before navigating.
   */
  private sanitizeRedirect(redirect: string | undefined): string | undefined {
    if (
      typeof redirect !== 'string' ||
      redirect.length === 0 ||
      redirect.length > 2048 ||
      !redirect.startsWith('/') ||
      redirect.startsWith('//')
    ) {
      return undefined;
    }
    return redirect;
  }

  private verifyBoundState(
    token: string,
    cookieNonce: string | undefined,
  ): GithubStateClaims {
    const decoded = jwt.verify(token, this.stateSecret(), {
      algorithms: ['HS256'],
    }) as GithubStateClaims;
    if (
      decoded.purpose !== 'gh-login-state' ||
      typeof decoded.nonceHash !== 'string' ||
      !Number.isSafeInteger(decoded.startedAt) ||
      decoded.startedAt > Date.now() ||
      !GITHUB_LOGIN_APPS.includes(decoded.app)
    ) {
      throw new UnauthorizedException('invalid_state');
    }
    // The extension is bound by proof of possession at the session exchange
    // instead of by cookie here, because its authorization window does not carry
    // the cookie. The binding is not skipped, only moved: a state without a
    // challenge cannot be redeemed, and `exchangeSession` demands the verifier.
    if (decoded.app === 'extension') {
      if (!isChallenge(decoded.challenge)) {
        throw new UnauthorizedException('invalid_state');
      }
      return decoded;
    }
    if (!cookieNonce || !this.nonceMatches(cookieNonce, decoded.nonceHash)) {
      throw new UnauthorizedException('state_not_bound');
    }
    return decoded;
  }

  /**
   * The client to return to, read from the state's signature-verified `app` claim.
   * This is a redirect target, not a security decision, so — unlike
   * `verifyBoundState` — it does not require the browser-nonce binding: a denial
   * or a failed exchange still lands the user in the app they started from.
   * Falls back to the user app when the state is absent or unverifiable.
   */
  private resolveStateApp(state: string | undefined): GithubRedirectTarget {
    if (!state) return { app: 'user', browser: 'chrome' };
    try {
      const decoded = jwt.verify(state, this.stateSecret(), {
        algorithms: ['HS256'],
      }) as GithubStateClaims;
      if (
        decoded.purpose === 'gh-login-state' &&
        GITHUB_LOGIN_APPS.includes(decoded.app)
      ) {
        return {
          app: decoded.app,
          browser: parseGithubExtensionBrowser(decoded.browser),
        };
      }
    } catch {
      // Unverifiable state → user-app fallback below.
    }
    return { app: 'user', browser: 'chrome' };
  }

  private hashNonce(nonce: string): string {
    return createHash('sha256').update(nonce).digest('hex');
  }

  /** Constant-time compare of a cookie nonce against the state's stored hash. */
  private nonceMatches(nonce: string, expectedHash: string): boolean {
    const actual = Buffer.from(this.hashNonce(nonce), 'hex');
    const expected = Buffer.from(expectedHash, 'hex');
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    );
  }

  /**
   * Issues an opaque single-use handoff code for the encrypted authorization.
   * The code carries no payload, so decoding it (from the URL, history, or
   * logs) reveals nothing — staged credentials stay server-side.
   */
  private createHandoff(
    staged: string,
    generation: number,
    startedAt: Date,
    challenge?: string,
  ): string {
    this.purgeExpiredHandoffs();
    const code = randomBytes(32).toString('hex');
    this.pendingHandoffs.set(code, {
      staged,
      generation,
      startedAt,
      expiresAt: Date.now() + HANDOFF_TTL_MS,
      ...(challenge ? { challenge } : {}),
    });
    const expiry = setTimeout(
      () => this.pendingHandoffs.delete(code),
      HANDOFF_TTL_MS,
    );
    expiry.unref();
    return code;
  }

  /**
   * Consumes a handoff code, returning its staged authorization once when valid.
   * Deleting on read makes it single-use, so a replayed
   * callback URL cannot mint a second session.
   */
  private claimHandoff(code: string, verifier?: string): HandoffClaim {
    const entry = this.pendingHandoffs.get(code);
    // Purged after the lookup rather than before it: purging first would delete
    // this code as well and report it as `unknown`, collapsing "arrived too late"
    // into "never existed". The store is still swept on every claim either way.
    this.purgeExpiredHandoffs();
    if (!entry) return { reason: 'unknown' };
    // Delete before any further check, so a wrong verifier burns the code rather
    // than leaving it available for another guess.
    this.pendingHandoffs.delete(code);
    if (entry.expiresAt <= Date.now()) return { reason: 'expired' };
    if (entry.challenge && !this.verifierMatches(verifier, entry.challenge)) {
      return { reason: 'verifier' };
    }
    return {
      staged: entry.staged,
      generation: entry.generation,
      startedAt: entry.startedAt,
    };
  }

  /**
   * Constant-time check that the caller holds the secret whose hash was signed
   * into the state. A challenged handoff without a verifier fails here, so the
   * extension's binding cannot be dropped by simply omitting the field.
   */
  private verifierMatches(
    verifier: string | undefined,
    expectedChallenge: string,
  ): boolean {
    if (!verifier) return false;
    const actual = Buffer.from(
      createHash('sha256').update(verifier).digest('hex'),
      'hex',
    );
    const expected = Buffer.from(expectedChallenge, 'hex');
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    );
  }

  private purgeExpiredHandoffs(): void {
    const now = Date.now();
    for (const [code, entry] of this.pendingHandoffs) {
      if (entry.expiresAt <= now) this.pendingHandoffs.delete(code);
    }
  }

  // --- Config helpers --------------------------------------------------------

  private callbackUrl(): string {
    return new URL(
      '/auth/github/callback',
      this.requireConfig('APP_URL'),
    ).toString();
  }

  /**
   * Where a flow's outcome is delivered. Read only from configuration — never
   * from the request — because the handoff code rides in this URL, so a
   * caller-supplied destination would let anyone who can reach `/start` have a
   * code delivered to a host they control (RFC 9700 §4.1 exact-match redirects).
   */
  private redirectBase(target: GithubRedirectTarget): string {
    if (target.app === 'extension') {
      return this.requireConfig(
        target.browser === 'firefox'
          ? 'GITHUB_SIGNIN_EXTENSION_FIREFOX_REDIRECT_URL'
          : 'GITHUB_SIGNIN_EXTENSION_REDIRECT_URL',
      );
    }
    const app = target.app;
    return this.requireConfig(
      app === 'admin' ? 'ADMIN_SPA_URL' : 'USER_SPA_URL',
    );
  }

  private appRedirect(
    target: GithubRedirectTarget,
    path: string,
    query: Record<string, string>,
  ): string {
    const base = this.redirectBase(target);
    // The extension has no route to load: Chrome intercepts the navigation as
    // soon as it matches the extension's redirect URL, so the outcome rides on
    // that URL's own query rather than on a path inside an app.
    const url =
      target.app === 'extension' ? new URL(base) : new URL(path, base);
    for (const [key, value] of Object.entries(query)) {
      url.searchParams.set(key, value);
    }
    return url.toString();
  }

  // State is its own signing contract, separate from the session JWT secrets:
  // the key that minted sessions or refresh tokens must not be able to forge
  // OAuth state, and vice versa.
  private stateSecret(): string {
    return this.config.get('OAUTH_STATE_SECRET', { infer: true });
  }

  private requireConfig(key: keyof Env): string {
    const value = this.config.get(key, { infer: true });
    if (typeof value === 'string' && value.length > 0) return value;
    throw new ServiceUnavailableException('GitHub sign-in is not configured');
  }
}

function isIdentityProofRequired(error: unknown): boolean {
  if (!(error instanceof UnauthorizedException)) return false;
  const response = error.getResponse();
  return (
    response === 'identity_proof_required' ||
    (typeof response === 'object' &&
      response !== null &&
      'code' in response &&
      response.code === 'identity_proof_required')
  );
}
