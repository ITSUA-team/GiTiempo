import { GithubAccountService } from '../../github/services/github-account.service';
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type {
  CompleteRegistrationRequest,
  RegistrationVerificationResponse,
  RegisterRequest,
} from '@gitiempo/shared';
import type { Env } from '../../config/env.validation';
import { sha256Hex } from '../../commons/utils/crypto';
import { parseDurationToMs } from '../../commons/utils/duration';
import { normalizeEmail } from '../../commons/utils/normalize-email';
import { DRIZZLE } from '../../db/db.constants';
import type { DbTransaction, DrizzleDB } from '../../db/db.types';
import {
  MembersService,
  type ActiveMembership,
} from '../../members/services/members.service';
import { workspaceMembers } from '../../members/schemas/workspace-members.schema';
import { UsersService } from '../../users/services/users.service';
import { userRowSelection, users } from '../../users/schemas/users.schema';
import { firebaseIdentityReservations } from '../schemas/firebase-identity-reservations.schema';
import { firebaseSubjectBindings } from '../schemas/firebase-subject-bindings.schema';
import { pendingEmailVerifications } from '../schemas/pending-email-verifications.schema';
import { workspaceSettings } from '../../workspaces/schemas/workspace-settings.schema';
import { workspaces } from '../../workspaces/schemas/workspaces.schema';
import {
  RefreshTokenRepository,
  type RefreshTokenRow,
} from '../repositories/refresh-token.repository';
import {
  FIREBASE_ADMIN,
  type DecodedFirebaseToken,
  FirebaseAdminAuthError,
  type FirebaseAdminService,
} from './firebase-admin.interface';
import {
  createIdentityProofRequired,
  createEmailRegisteredElsewhere,
  createInvalidVerificationToken,
  createRegistrationBadRequest,
  createRegistrationUnavailable,
  RegistrationIdentityTakenError,
} from './registration-error-factories';
import { IdentityReservationCoordinator } from './identity-reservation-coordinator';
import type {
  AgedUnboundRegistrationReservation,
  ResolveRegistrationInput,
} from './identity-reservation-coordinator';
import { RegistrationEmailQueueService } from './registration-email-queue.service';
import { TokenService } from './token.service';
import { GoogleIdTokenVerifier } from './google-id-token-verifier.service';
import type { AuthUser } from '../types/auth-user';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresIn: number;
}

const POSTGRES_UNIQUE_VIOLATION = '23505';
const USERS_EMAIL_LOOKUP_UNIQUE_INDEX = 'users_email_lookup_unique';
/**
 * A pending registration reservation counts as an in-flight same-token
 * winner only while it is younger than this window; older holds belong to
 * finished attempts whose outcome only compensation or operator resolution
 * can settle. Must exceed the longest possible provisioning flight, which
 * the Firebase creation timeout bounds.
 */
const REGISTRATION_CONFLICT_IN_FLIGHT_WINDOW_MS = 15_000;

/**
 * Ceiling on the blocking `SELECT ... FOR UPDATE` inside one conflict
 * observation transaction. Deliberate trade-off: each waiting loser pins one
 * pooled connection for up to the winner's provisioning flight — that
 * pinning IS the F17 synchronization requirement, not a defect — so the
 * ceiling must exceed the winner's longest legitimate flight (the 10s
 * Firebase creation timeout plus a transaction tail) and stay far above the
 * ~2s delayed-winner e2e scenario; a shorter value would truncate the
 * loser's wait and break its specified 400 outcome. The volume of pinned
 * connections is capped by per-IP throttling and the pool size. It only
 * guards a pathologically stalled winner: `maxWaitMs` is checked between
 * loop iterations but not during the blocking read, so without this ceiling
 * a database stall beyond the normal flight would pin pooled connections
 * indefinitely. A lock-wait expiry surfaces as a database error, which the
 * observation maps to "unobservable", keeping the caller's original failure
 * mapping.
 */
export const REGISTRATION_CONFLICT_OBSERVATION_LOCK_TIMEOUT_MS = 15_000;

export type SocialIdentityProvider = 'google' | 'github' | 'invitation';

export interface ResolvedSocialUser {
  id: string;
  email: string;
  firebaseUid: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface ProvisionSocialSessionInput {
  provider: SocialIdentityProvider;
  /** A linked GitHub owner is authoritative and must not fall back to email. */
  userId?: string;
  /** A verified email for a new or email-matched social identity. */
  email?: string;
  /** Every verified GitHub email accepted for an email-matched existing user. */
  verifiedEmails?: string[];
  /** An immutable OAuth ownership link bypasses email revalidation. */
  linked?: boolean;
  displayName?: string | null;
  avatarUrl?: string | null;
  /** Compatibility aliases used by the GitHub OAuth profile. */
  name?: string | null;
  picture?: string | null;
  /** Firebase subject received from a verified Google ID token. */
  firebaseUid?: string;
  googleSubject?: string;
}

export type SocialProvisionPersistence = (
  tx: DbTransaction,
  user: ResolvedSocialUser,
) => Promise<void>;

function normalizeWorkspaceName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isKnownNonCreatingRegistrationError(
  error: FirebaseAdminAuthError,
): boolean {
  return [
    'auth/email-already-exists',
    'auth/invalid-email',
    'auth/invalid-password',
    'auth/password-does-not-meet-requirements',
    'auth/operation-not-allowed',
  ].includes(error.code);
}

function isRegistrationHttpException(error: unknown): boolean {
  return (
    error instanceof BadRequestException ||
    error instanceof ConflictException ||
    error instanceof ServiceUnavailableException
  );
}

function isRegistrationDuplicateEmailConstraint(error: unknown): boolean {
  if (
    typeof error !== 'object' ||
    error === null ||
    !('code' in error) ||
    !('constraint' in error)
  ) {
    return false;
  }

  const postgresCode = (error as { code?: unknown }).code;
  const constraint = (error as { constraint?: unknown }).constraint;
  if (
    postgresCode !== POSTGRES_UNIQUE_VIOLATION ||
    typeof constraint !== 'string'
  ) {
    return false;
  }

  return constraint === USERS_EMAIL_LOOKUP_UNIQUE_INDEX;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly refreshTtlMs: number;
  private readonly accessTtlMs: number;
  private readonly reservations: IdentityReservationCoordinator;
  private readonly agedReservationThresholdMs: number;
  /** Mutable only for deterministic tests; deliberately not an environment setting. */
  private registrationFirebaseCreationTimeoutMs = 10_000;
  /** Mutable only for deterministic tests; deliberately not an environment setting. */
  private registrationConflictRecheckMaxWaitMs = 12_000;

  constructor(
    config: ConfigService<Env, true>,
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(FIREBASE_ADMIN)
    private readonly firebase: FirebaseAdminService,
    private readonly tokens: TokenService,
    private readonly refreshRepo: RefreshTokenRepository,
    private readonly users: UsersService,
    private readonly members: MembersService,
    private readonly githubAccounts: GithubAccountService,
    private readonly googleIdTokens: GoogleIdTokenVerifier,
    private readonly registrationEmailQueue: RegistrationEmailQueueService,
  ) {
    this.refreshTtlMs = parseDurationToMs(
      config.get('JWT_REFRESH_TTL', { infer: true }),
    );
    this.accessTtlMs = parseDurationToMs(
      config.get('JWT_ACCESS_TTL', { infer: true }),
    );
    this.agedReservationThresholdMs = parseDurationToMs(
      config.get('AUTH_AGED_RESERVATION_THRESHOLD', { infer: true }),
    );
    this.reservations = new IdentityReservationCoordinator(
      this.db,
      this.firebase,
      {
        findUserByEmail: (email, db) => this.findUserByEmail(email, db),
        findUserByFirebaseSubject: (firebaseUid, db) =>
          this.findUserByFirebaseSubject(firebaseUid, db),
      },
    );
  }

  async login(
    firebaseIdToken: string,
    googleIdToken?: string,
  ): Promise<TokenPair> {
    const { decoded, googleSubject } = await this.verifyFirebaseIdentity(
      firebaseIdToken,
      googleIdToken,
    );
    if (!decoded.email) {
      this.logger.warn({
        event: 'auth.login.firebase_rejected',
        reason: 'missing_email',
        firebaseUid: decoded.uid,
      });
      throw new UnauthorizedException('Unauthorized');
    }

    const recoveredRegistration = await this.recoverPendingRegistration(
      decoded,
      googleSubject,
    );
    if (recoveredRegistration) return recoveredRegistration;

    if (decoded.signInProvider === 'google.com' && decoded.email_verified) {
      return this.provisionSocialSession({
        provider: 'google',
        email: decoded.email,
        name: decoded.name ?? null,
        picture: decoded.picture ?? null,
        firebaseUid: decoded.uid,
        googleSubject,
      });
    }

    const canonicalUser = await this.users.findRowByFirebaseUid(decoded.uid);
    const existingUser =
      canonicalUser ?? (await this.findAliasUserByFirebaseUid(decoded.uid));
    if (!existingUser) {
      throw new UnauthorizedException('Unauthorized');
    }
    const emailOwner = await this.findUserByEmail(
      normalizeEmail(decoded.email),
    );
    if (emailOwner && emailOwner.id !== existingUser.id) {
      throw new ConflictException({
        code: 'identity_conflict',
        error: 'Conflict',
        message: 'This identity is already linked to another account.',
      });
    }

    const membership = await this.members.requireActiveMembershipForUser(
      existingUser.id,
    );
    const row = await this.users.updateFromFirebase(existingUser.id, {
      firebaseUid: existingUser.firebaseUid,
      email: decoded.email,
      displayName: decoded.name ?? null,
      avatarUrl: decoded.picture ?? null,
    });

    const pair = await this.issueTokenPair(
      {
        sub: row.id,
        email: row.email,
        firebaseUid: row.firebaseUid,
        workspaceId: membership.workspaceId,
        role: membership.role,
      },
      membership.id,
      randomUUID(),
    );
    this.logger.log({
      event: 'auth.login.success',
      userId: row.id,
    });
    return pair;
  }

  /** Verifies a Firebase session and, when required, its paired Google proof. */
  async verifyFirebaseIdentity(
    firebaseIdToken: string,
    googleIdToken?: string,
  ): Promise<{ decoded: DecodedFirebaseToken; googleSubject?: string }> {
    let decoded: DecodedFirebaseToken;
    try {
      decoded = await this.firebase.verifyIdToken(firebaseIdToken);
    } catch (err) {
      this.logger.warn({
        event: 'auth.login.firebase_rejected',
        reason: (err as Error).message,
      });
      throw new UnauthorizedException('Unauthorized');
    }
    const firebaseEmail = decoded.email ? normalizeEmail(decoded.email) : null;
    if (
      decoded.signInProvider === 'google.com' &&
      (!firebaseEmail || !decoded.email_verified) &&
      googleIdToken
    ) {
      const proof = await this.googleIdTokens.verify(googleIdToken);
      if (
        (firebaseEmail && firebaseEmail !== proof.email) ||
        decoded.googleSubjects?.length !== 1 ||
        decoded.googleSubjects[0] !== proof.subject
      ) {
        throw new UnauthorizedException('Unauthorized');
      }
      return {
        decoded: { ...decoded, email: proof.email, email_verified: true },
        googleSubject: proof.subject,
      };
    }
    return { decoded };
  }

  /**
   * Issues an app session for an already externally-verified email (the
   * primary + verified GitHub email resolved by the backend GitHub OAuth flow).
   * Mirrors `login` but keyed on the email instead of a Firebase ID token, and
   * authenticates existing members only — it never provisions a user, so the
   * Firebase-UID identity model stays intact.
   */
  async resolveActiveMemberIdsByEmails(emails: string[]): Promise<string[]> {
    const normalized = [
      ...new Set(emails.map((email) => normalizeEmail(email))),
    ].filter((email) => email.length > 0);

    if (normalized.length === 0) {
      return [];
    }

    const rows = await this.db
      .select({ id: users.id })
      .from(users)
      .where(inArray(sql`lower(btrim(${users.email}))`, normalized));

    const memberIds: string[] = [];
    for (const row of rows) {
      const membership = await this.members.resolveActiveMembershipForUser(
        row.id,
      );

      if (membership) {
        memberIds.push(row.id);
      }
    }

    return memberIds;
  }

  /** Resolves all local users, including accounts that have no membership yet. */
  async resolveUserIdsByEmails(emails: string[]): Promise<string[]> {
    const normalized = [
      ...new Set(emails.map((email) => normalizeEmail(email))),
    ].filter((email) => email.length > 0);
    if (normalized.length === 0) return [];

    const rows = await this.db
      .select({ id: users.id })
      .from(users)
      .where(inArray(sql`lower(btrim(${users.email}))`, normalized));
    return rows.map((row) => row.id);
  }

  /**
   * Proves that an existing local account owns at least one of the supplied,
   * externally verified email addresses. Local email rows, invitations, and
   * reservations intentionally do not count as proof.
   */
  async assertVerifiedEmailOwnership(
    userId: string,
    verifiedEmails: readonly string[],
  ): Promise<void> {
    const emails = [...new Set(verifiedEmails.map(normalizeEmail))].filter(
      Boolean,
    );
    if (
      emails.length === 0 ||
      !(await this.hasVerifiedEmailOwnership(userId, emails))
    ) {
      throw createIdentityProofRequired();
    }
  }

  /** Reserves a deterministic Firebase subject before an invite sends setup mail. */
  async prepareInvitationIdentity(email: string): Promise<void> {
    const normalizedEmail = normalizeEmail(email);
    if (await this.findUserByEmail(normalizedEmail)) return;
    await this.reservations.reserveFirebaseIdentity(
      normalizedEmail,
      'invitation',
    );
  }

  /** Resolves an invitee's proved Firebase subject while the invite mutation is locked. */
  async acceptInviteIdentity(
    decoded: DecodedFirebaseToken,
    persist: (tx: DbTransaction, user: ResolvedSocialUser) => Promise<void>,
    googleSubject?: string,
  ): Promise<void> {
    if (!decoded.email) throw new UnauthorizedException('Unauthorized');
    const email = normalizeEmail(decoded.email);
    const existingSubject = await this.findUserByFirebaseSubject(decoded.uid);
    const existingEmail = await this.findUserByEmail(email);
    await this.db.transaction(async (tx) => {
      await this.reservations.lockIdentityReservationKeys(tx, [
        `email:${email}`,
        `uid:${decoded.uid}`,
        ...(existingSubject ? [`uid:${existingSubject.firebaseUid}`] : []),
        ...(existingEmail ? [`uid:${existingEmail.firebaseUid}`] : []),
      ]);
      await this.reservations.rejectPendingRegistrationReservation(tx, email);
      await this.firebase.assertActiveUserByUid(
        decoded.uid,
        email,
        googleSubject,
      );
      const user = await this.resolveSocialUserInTransaction(tx, {
        provider:
          decoded.signInProvider === 'google.com' && decoded.email_verified
            ? 'google'
            : 'invitation',
        email,
        verifiedEmails: [email],
        firebaseUid: decoded.uid,
        displayName: decoded.name ?? null,
        avatarUrl: decoded.picture ?? null,
      });
      await persist(tx, user);
      await this.reservations.bindSocialIdentityReservation(
        tx,
        decoded.uid,
        user.id,
      );
    });
  }

  /**
   * Resolves a verified social identity, ensures it has a membership and writes
   * the refresh session in the same transaction as any caller-supplied OAuth
   * persistence.
   */
  async provisionSocialSession(
    input: ProvisionSocialSessionInput,
    persist?: SocialProvisionPersistence,
  ): Promise<TokenPair> {
    // The GitHub OAuth profile carries `name`/`picture`; normalize the aliases
    // once here so resolution only ever sees the canonical fields.
    const displayName = input.displayName ?? input.name ?? null;
    const avatarUrl = input.avatarUrl ?? input.picture ?? null;
    const candidateEmail = input.email ? normalizeEmail(input.email) : null;
    const verifiedEmails = [
      ...new Set(
        (input.verifiedEmails ?? (candidateEmail ? [candidateEmail] : []))
          .map((email) => normalizeEmail(email))
          .filter(Boolean),
      ),
    ];
    if (!input.userId && verifiedEmails.length === 0) {
      throw new UnauthorizedException('Unauthorized');
    }

    let firebaseUid = input.firebaseUid;
    if (!firebaseUid) {
      if (input.userId) {
        const linked = await this.users.findRowById(input.userId);
        if (!linked) throw new UnauthorizedException('Unauthorized');
        firebaseUid = linked.firebaseUid;
      } else {
        const existing = await this.findUserByEmail(candidateEmail!);
        firebaseUid =
          existing?.firebaseUid ??
          (await this.reservations.reserveFirebaseIdentity(
            candidateEmail!,
            'github-signin',
          ));
      }
    }

    const familyId = randomUUID();
    const existingSubject = await this.findUserByFirebaseSubject(firebaseUid);
    const existingCandidate = input.userId
      ? await this.users.findRowById(input.userId)
      : await this.findUserByVerifiedEmails(verifiedEmails);

    return this.db.transaction(async (tx) => {
      await this.reservations.lockIdentityReservationKeys(tx, [
        ...verifiedEmails.map((email) => `email:${email}`),
        `uid:${firebaseUid}`,
        ...(input.userId ? [`user:${input.userId}`] : []),
        ...(existingSubject ? [`uid:${existingSubject.firebaseUid}`] : []),
        ...(existingCandidate ? [`uid:${existingCandidate.firebaseUid}`] : []),
      ]);
      await this.reservations.rejectPendingRegistrationReservation(
        tx,
        candidateEmail,
      );
      if (
        input.provider === 'google' ||
        (!input.userId && input.provider === 'github')
      ) {
        await this.firebase.assertActiveUserByUid(
          firebaseUid,
          candidateEmail!,
          input.googleSubject,
        );
      }

      const user = await this.resolveSocialUserInTransaction(tx, {
        ...input,
        displayName,
        avatarUrl,
        firebaseUid,
        verifiedEmails,
      });
      const membership = await this.ensureSocialMembership(tx, user.id);

      if (persist) await persist(tx, user);

      const pair = await this.issueSession(
        tx,
        {
          sub: user.id,
          email: user.email,
          firebaseUid: user.firebaseUid,
          workspaceId: membership.workspaceId,
          role: membership.role,
        },
        membership.id,
        familyId,
      );
      await this.reservations.bindSocialIdentityReservation(
        tx,
        firebaseUid,
        user.id,
      );
      return pair;
    });
  }

  async assertActiveMember(memberId: string): Promise<void> {
    const user = await this.users.findRowById(memberId);
    const membership = user
      ? await this.members.resolveActiveMembershipForUser(memberId)
      : null;
    if (!user || !membership) throw new UnauthorizedException('Unauthorized');
  }

  /**
   * Step 1 of email-verified registration: for every rate-limit-eligible
   * submission the email is durably enqueued off the response path and the
   * endpoint answers with a uniform acceptance, regardless of account state
   * (D1, D4). Validation failures never reach here; enqueue failures surface
   * as the shared registration-unavailable error for every address state.
   */
  async register(input: RegisterRequest): Promise<void> {
    await this.registrationEmailQueue.enqueue(normalizeEmail(input.email));
  }

  /**
   * Read-only preview of a pending registration verification (D3). Opening
   * the email link resolves the verified address and expiry without
   * consuming the token or changing any state, so completion stays possible
   * afterwards. Every unusable token — unknown, malformed, expired, consumed,
   * or superseded — fails with one generic identifier.
   */
  async getRegistrationVerification(
    rawToken: string,
  ): Promise<RegistrationVerificationResponse> {
    const pending = await this.findClaimablePendingVerification(
      sha256Hex(rawToken),
    );
    if (!pending) throw createInvalidVerificationToken();
    return {
      email: pending.normalizedEmail,
      expiresAt: pending.expiresAt.toISOString(),
    };
  }

  /**
   * Step 2 of email-verified registration (D4): the emailed token is claimed
   * atomically inside the same transaction that provisions the Firebase
   * identity, user, workspace, owner membership, and refresh family. The
   * verification record's normalized address is the single source of the
   * registration email — no request field can substitute it.
   *
   * The identity reservation is committed in its own transaction first so a
   * failed provisioning attempt keeps its indeterminate-outcome recovery
   * trail (compensation, late Firebase outcomes, operator resolution), while
   * every failed attempt rolls the token claim back and leaves the token
   * reusable for a retry. Database failures before that transaction — the
   * claimability lookup or the reservation itself — keep the generic 503,
   * except that a failed reservation whose verification token was consumed
   * by a concurrent completion of the same token surfaces as the generic
   * `invalid_verification_token` error, as the e-mail-verification spec
   * requires for the losing claimant of a two-claim race.
   */
  async completeRegistration(
    input: CompleteRegistrationRequest,
  ): Promise<TokenPair> {
    const tokenHash = sha256Hex(input.token);
    const pending = await this.findClaimablePendingVerification(
      tokenHash,
    ).catch((error) => {
      this.logger.error({
        event: 'auth.register.claimability_lookup_failed',
        error: messageOf(error),
      });
      throw createRegistrationUnavailable();
    });
    if (!pending) throw createInvalidVerificationToken();

    const email = pending.normalizedEmail;
    const displayName = input.fullName.trim();
    const workspaceName = normalizeWorkspaceName(input.workspaceName);
    if (workspaceName.length === 0) {
      throw createRegistrationBadRequest('invalid_workspace_name');
    }

    const reservation = await this.reservations
      .reserveRegistrationIdentity({
        displayName,
        email,
        ownerAcknowledgement: input.ownerAcknowledgement,
        workspaceName,
      })
      .catch(async (error) => {
        if (error instanceof ServiceUnavailableException) {
          // The reservation hold of a same-token winner is committed while
          // its account and token claim are not yet visible, so observe the
          // token row under a blocking lock: the loser waits out the winner's
          // commit however slow it is, then reports the verified claim state.
          if (
            await this.isTokenConsumedByConflictingCompletion(
              tokenHash,
              email,
              this.registrationConflictRecheckMaxWaitMs,
            )
          ) {
            throw createInvalidVerificationToken();
          }
          throw createRegistrationUnavailable();
        }
        if (error instanceof RegistrationIdentityTakenError) {
          // A committed local user and that user's token claim from a
          // same-token completion commit together, so one claimability
          // re-check resolves the race without waiting.
          if (
            await this.isTokenConsumedByConflictingCompletion(
              tokenHash,
              email,
              0,
            )
          ) {
            throw createInvalidVerificationToken();
          }
          throw createEmailRegisteredElsewhere();
        }
        this.logger.error({
          event: 'auth.register.reservation_failed',
          error: messageOf(error),
        });
        throw createRegistrationUnavailable();
      });

    let firebaseUid: string | null = null;
    let timedOutCreation: Promise<{ uid: string }> | null = null;
    try {
      return await this.db.transaction(async (tx) => {
        await this.reservations.lockIdentityReservationKeys(tx, [
          `email:${email}`,
          `uid:${reservation.firebaseUid}`,
        ]);
        const currentReservation = await this.reservations.findReservationByUid(
          reservation.firebaseUid,
          tx,
        );
        if (
          !currentReservation ||
          currentReservation.id !== reservation.id ||
          currentReservation.purpose !== 'registration' ||
          currentReservation.state !== 'reserved'
        ) {
          throw createRegistrationUnavailable();
        }

        await this.claimPendingVerificationToken(tx, tokenHash);

        const creation = this.firebase.createEmailPasswordUser({
          displayName,
          email,
          password: input.password,
          uid: reservation.firebaseUid,
        });
        const firebaseUser =
          await this.waitForRegistrationFirebaseCreation(creation);
        if (!firebaseUser) {
          timedOutCreation = creation;
          throw createRegistrationUnavailable();
        }
        if (firebaseUser.uid !== reservation.firebaseUid) {
          this.logger.warn({
            event: 'auth.register.firebase_uid_mismatch',
            uidValuesRedacted: true,
          });
          throw createRegistrationUnavailable();
        }
        firebaseUid = firebaseUser.uid;
        await this.reservations.confirmIdentityReservationInTransaction(
          tx,
          reservation.id,
        );
        const pair = await this.createRegisteredSessionInTransaction(tx, {
          displayName,
          email,
          firebaseUid,
          workspaceName,
        });
        this.logger.log({ event: 'auth.register.success', email, firebaseUid });
        return pair;
      });
    } catch (error) {
      if (timedOutCreation) {
        this.trackLateRegistrationFirebaseOutcome(
          reservation,
          timedOutCreation,
        );
      }
      if (firebaseUid) {
        try {
          const compensated =
            await this.reservations.compensateKnownRegistrationFailure(
              reservation,
              firebaseUid,
            );
          if (!compensated) throw createRegistrationUnavailable();
        } catch {
          throw createRegistrationUnavailable();
        }
      } else if (error instanceof FirebaseAdminAuthError) {
        if (isKnownNonCreatingRegistrationError(error)) {
          await this.reservations.deleteUnboundRegistrationReservation(
            reservation,
          );
        }
        if (error.code === 'auth/email-already-exists') {
          throw createEmailRegisteredElsewhere();
        }
        this.throwRegistrationFirebaseError(error);
      } else if (!timedOutCreation) {
        // No Firebase creation is observable and the token claim alone cannot
        // stand: release the reservation so the address stays serviceable.
        try {
          await this.reservations.deleteUnboundRegistrationReservation(
            reservation,
          );
        } catch {
          throw createRegistrationUnavailable();
        }
      }
      if (error instanceof RegistrationIdentityTakenError) {
        throw createEmailRegisteredElsewhere();
      }
      if (isRegistrationHttpException(error)) throw error;
      if (isRegistrationDuplicateEmailConstraint(error)) {
        throw createEmailRegisteredElsewhere();
      }
      throw createRegistrationUnavailable();
    }
  }

  /**
   * Atomically claims the verification token inside the provisioning
   * transaction. Losing the race against a concurrent completion holding the
   * same token surfaces as the generic `invalid_verification_token` error,
   * as the e-mail-verification spec requires: at most one attempt consumes
   * the token and the other observes the generic verification error. A
   * failed reservation cannot tell that race apart on its own — the winner
   * commits its token claim together with the account — so every
   * reservation failure is re-checked for claimability (see
   * `isTokenConsumedByConflictingCompletion`) before the stable
   * `email_registered_elsewhere` or transient-unavailable mappings apply.
   * The address-revealing code is only reachable after the pre-reservation
   * claimability check accepted the valid token, so the mapping cannot probe
   * unknown addresses. Reordering the claim ahead of the reservation would
   * collapse the loser's outcome more directly, but would also give up the
   * reserved-before-claim recovery trail this pipeline relies on.
   */
  private async claimPendingVerificationToken(
    tx: DbTransaction,
    tokenHash: string,
  ): Promise<void> {
    const now = new Date();
    const claimed = await tx
      .update(pendingEmailVerifications)
      .set({ consumedAt: now, updatedAt: now })
      .where(
        and(
          eq(pendingEmailVerifications.tokenHash, tokenHash),
          isNull(pendingEmailVerifications.consumedAt),
          gt(pendingEmailVerifications.expiresAt, now),
        ),
      )
      // token_hash is unique, so a matched row is necessarily the
      // verification the pre-reservation preview found; only the row count
      // matters here.
      .returning({ email: pendingEmailVerifications.normalizedEmail });
    if (claimed.length === 0) {
      throw createInvalidVerificationToken();
    }
  }

  private async findClaimablePendingVerification(tokenHash: string) {
    const [row] = await this.db
      .select({
        normalizedEmail: pendingEmailVerifications.normalizedEmail,
        expiresAt: pendingEmailVerifications.expiresAt,
      })
      .from(pendingEmailVerifications)
      .where(
        and(
          eq(pendingEmailVerifications.tokenHash, tokenHash),
          isNull(pendingEmailVerifications.consumedAt),
          gt(pendingEmailVerifications.expiresAt, new Date()),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /**
   * Decide, by claimability alone, whether a failed reservation lost a
   * concurrent completion race against the same token. The winner commits
   * its account and its token claim together inside one transaction, so the
   * token row is read under `FOR UPDATE`: while that transaction holds the
   * row through its claim, this blocks until its commit or rollback however
   * slow the winner is, and only then observes the final claim state. A row
   * that is gone, consumed, or expired reports the conflicting consumption;
   * a database failure during the observation keeps the caller's original
   * failure mapping (unobservable), as does a token that is still claimable
   * with no live conflicting completion.
   *
   * While the token is still claimable, a fresh pending registration
   * reservation for the address marks a same-token winner whose claim has
   * not landed yet, so the observation repeats until the winner's commit
   * makes the token unclaimable, the conflicting hold disappears, or
   * `maxWaitMs` — bounded above by the winner's own longest possible
   * provisioning flight — expires. A zero `maxWaitMs` performs a single
   * observation: its callers already know the conflicting completion's
   * account row committed, so its claim cannot still be uncommitted.
   *
   * Each observation transaction first raises `lock_timeout` to
   * `REGISTRATION_CONFLICT_OBSERVATION_LOCK_TIMEOUT_MS`: the blocking row
   * read is otherwise bounded by nothing, because `maxWaitMs` is checked
   * only between loop iterations, and a pathologically stalled winner (a
   * database stall beyond the normal provisioning flight) would pin the
   * pooled connection forever. That bounded pinning is the F17
   * synchronization requirement itself — each waiting loser deliberately
   * holds one pooled connection for up to the winner's flight, capped in
   * volume by per-IP throttling and the pool size; a shorter lock_timeout
   * would truncate the wait below the winner's flight and break the
   * spec'd delayed-winner loser outcome. An expiry surfaces as a database
   * error, mapping the observation to "unobservable" and preserving the
   * caller's original failure mapping.
   */
  private async isTokenConsumedByConflictingCompletion(
    tokenHash: string,
    email: string,
    maxWaitMs: number,
  ): Promise<boolean> {
    const deadline = Date.now() + maxWaitMs;
    let pollIntervalMs = 25;
    for (;;) {
      let outcome: boolean | 'conflict-in-flight';
      try {
        outcome = await this.db.transaction(async (tx) => {
          // Raw text because SET rejects bind parameters.
          await tx.execute(
            sql.raw(
              `SET LOCAL lock_timeout = ${REGISTRATION_CONFLICT_OBSERVATION_LOCK_TIMEOUT_MS}`,
            ),
          );
          const [tokenRow] = await tx
            .select({
              consumedAt: pendingEmailVerifications.consumedAt,
              expiresAt: pendingEmailVerifications.expiresAt,
            })
            .from(pendingEmailVerifications)
            .where(eq(pendingEmailVerifications.tokenHash, tokenHash))
            // Blocking here is the whole synchronization: the same-token
            // claimant's provisioning transaction holds this row from its
            // claim until commit, and this read waits it out.
            .for('update');
          const now = new Date();
          if (
            !tokenRow ||
            tokenRow.consumedAt !== null ||
            tokenRow.expiresAt.getTime() <= now.getTime()
          ) {
            return true;
          }
          const [hold] = await tx
            .select({ id: firebaseIdentityReservations.id })
            .from(firebaseIdentityReservations)
            .where(
              and(
                eq(firebaseIdentityReservations.normalizedEmail, email),
                eq(firebaseIdentityReservations.purpose, 'registration'),
                eq(firebaseIdentityReservations.state, 'reserved'),
                eq(firebaseIdentityReservations.creationOutcomePending, true),
                gt(
                  firebaseIdentityReservations.createdAt,
                  new Date(
                    now.getTime() - REGISTRATION_CONFLICT_IN_FLIGHT_WINDOW_MS,
                  ),
                ),
              ),
            )
            .limit(1);
          return hold ? 'conflict-in-flight' : false;
        });
      } catch {
        return false;
      }
      if (typeof outcome === 'boolean') return outcome;
      if (Date.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
      pollIntervalMs = Math.min(pollIntervalMs * 2, 200);
    }
  }

  /** Observability-only snapshot of stranded manual registrations. */
  async listAgedUnboundRegistrationReservations(): Promise<
    AgedUnboundRegistrationReservation[]
  > {
    return this.reservations.findAgedUnboundRegistrationReservations(
      this.agedReservationThresholdMs,
    );
  }

  /** Emits one redacted warn event per aged reservation; never mutates state. */
  reportAgedUnboundRegistrationReservations(
    aged: AgedUnboundRegistrationReservation[],
  ): void {
    const nowMs = Date.now();
    for (const reservation of aged) {
      this.logger.warn({
        event: 'auth.identity.aged_unbound_reservation',
        reservationId: reservation.id,
        normalizedEmail: reservation.normalizedEmail,
        firebaseUid: reservation.firebaseUid,
        ageMs: nowMs - reservation.createdAt.getTime(),
      });
    }
  }

  /** Operator recovery entry point; see the coordinator for the guarantees. */
  async resolveConclusivelyAbandonedRegistration(
    input: Omit<ResolveRegistrationInput, 'minAgeMs'>,
  ): Promise<void> {
    await this.reservations.resolveConclusivelyAbandonedRegistration({
      ...input,
      minAgeMs: this.agedReservationThresholdMs,
    });
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    const row = await this.requireRotatableRefreshToken(refreshToken);

    const user = await this.users.findRowById(row.userId);
    if (!user) {
      // Subject disappeared; clean up the family to be safe.
      await this.refreshRepo.deleteFamily(row.familyId);
      throw new UnauthorizedException('Unauthorized');
    }
    const membership = await this.members.requireActiveMembershipById(
      user.id,
      row.workspaceMemberId,
    );

    const pair = await this.rotateRefreshSession(row, user, membership);
    this.logger.log({
      event: 'auth.refresh.rotated',
      userId: user.id,
      familyId: row.familyId,
    });
    return pair;
  }

  async switchWorkspace(
    subjectUser: AuthUser,
    workspaceId: string,
    refreshToken: string,
  ): Promise<TokenPair> {
    const user = await this.users.findRowById(subjectUser.sub);
    if (!user) {
      throw new UnauthorizedException('Unauthorized');
    }

    const membership = await this.members.resolveActiveMembership(
      user.id,
      workspaceId,
    );
    if (!membership) {
      throw new ForbiddenException('Forbidden');
    }

    const row = await this.requireRotatableRefreshToken(refreshToken);
    if (row.userId !== user.id) {
      throw new UnauthorizedException('Unauthorized');
    }
    if (row.workspaceId !== subjectUser.workspaceId) {
      throw new UnauthorizedException('Unauthorized');
    }
    await this.members.requireActiveMembershipById(
      user.id,
      row.workspaceMemberId,
    );

    return this.rotateRefreshSession(row, user, membership);
  }

  async logout(refreshToken: string, subjectUserId: string): Promise<void> {
    const hash = this.tokens.hashRefreshToken(refreshToken);
    const row = await this.refreshRepo.findByHashIncludingRevoked(hash);
    await this.githubAccounts.invalidatePendingAuthorizations(subjectUserId);
    if (row && row.userId === subjectUserId) {
      await this.refreshRepo.deleteById(row.id);
      this.logger.log({
        event: 'auth.logout',
        userId: subjectUserId,
        familyId: row.familyId,
      });
    } else {
      // Do not leak existence/ownership. Still emit a generic audit line.
      this.logger.log({ event: 'auth.logout', userId: subjectUserId });
    }
  }

  private async issueTokenPair(
    user: AuthUser,
    membershipId: string,
    familyId: string,
    executor?: Pick<DrizzleDB, 'insert'>,
  ): Promise<TokenPair> {
    const { token, hash } = this.tokens.generateRefreshToken();
    const expiresAt = new Date(Date.now() + this.refreshTtlMs);
    await this.refreshRepo.create(
      {
        userId: user.sub,
        workspaceMemberId: membershipId,
        workspaceId: user.workspaceId,
        familyId,
        tokenHash: hash,
        expiresAt,
      },
      executor,
    );
    const accessToken = this.tokens.signAccess(user);
    return {
      accessToken,
      refreshToken: token,
      accessTokenExpiresIn: Math.floor(this.accessTtlMs / 1_000),
    };
  }

  /** Consolidated transactional issuance: token pair + refresh-row insert. */
  private async issueSession(
    tx: DbTransaction,
    user: AuthUser,
    membershipId: string,
    familyId: string,
  ): Promise<TokenPair> {
    return this.issueTokenPair(user, membershipId, familyId, tx);
  }

  private async requireRotatableRefreshToken(
    refreshToken: string,
  ): Promise<RefreshTokenRow> {
    const hash = this.tokens.hashRefreshToken(refreshToken);
    const row = await this.refreshRepo.findByHashIncludingRevoked(hash);
    if (!row) {
      throw new UnauthorizedException('Unauthorized');
    }

    if (row.revokedAt !== null) {
      if (row.replacedBy) {
        const replacement = await this.refreshRepo.findById(row.replacedBy);

        if (replacement && replacement.revokedAt === null) {
          throw new UnauthorizedException('Unauthorized');
        }
      }

      await this.refreshRepo.deleteFamily(row.familyId);
      this.logger.warn({
        event: 'auth.refresh.reuse_detected',
        userId: row.userId,
        familyId: row.familyId,
      });
      throw new UnauthorizedException('Unauthorized');
    }

    if (row.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('Unauthorized');
    }

    return row;
  }

  private async rotateRefreshSession(
    row: RefreshTokenRow,
    user: { id: string; email: string; firebaseUid: string },
    membership: ActiveMembership,
  ): Promise<TokenPair> {
    const { token, hash: newHash } = this.tokens.generateRefreshToken();
    const expiresAt = new Date(Date.now() + this.refreshTtlMs);
    const rotated = await this.refreshRepo.rotateIfActive(row.id, {
      userId: user.id,
      workspaceMemberId: membership.id,
      workspaceId: membership.workspaceId,
      familyId: row.familyId,
      tokenHash: newHash,
      expiresAt,
    });

    if (!rotated) {
      throw new UnauthorizedException('Unauthorized');
    }

    const accessToken = this.tokens.signAccess({
      sub: user.id,
      email: user.email,
      firebaseUid: user.firebaseUid,
      workspaceId: membership.workspaceId,
      role: membership.role,
    });
    return {
      accessToken,
      refreshToken: token,
      accessTokenExpiresIn: Math.floor(this.accessTtlMs / 1_000),
    };
  }

  private async recoverPendingRegistration(
    decoded: DecodedFirebaseToken,
    googleSubject?: string,
  ): Promise<TokenPair | null> {
    const reservation = await this.reservations.findReservationByUid(
      decoded.uid,
    );
    if (
      !reservation ||
      reservation.purpose !== 'registration' ||
      reservation.state === 'bound' ||
      reservation.state === 'resolved'
    ) {
      return null;
    }
    const email = normalizeEmail(decoded.email!);
    if (email !== reservation.normalizedEmail) {
      throw new UnauthorizedException('Unauthorized');
    }
    try {
      await this.firebase.assertActiveUserByUid(
        decoded.uid,
        email,
        googleSubject,
      );
    } catch {
      throw new UnauthorizedException('Unauthorized');
    }
    return this.db.transaction(async (tx) => {
      await this.reservations.lockIdentityReservationKeys(tx, [
        `email:${email}`,
        `uid:${decoded.uid}`,
      ]);
      const current = await this.reservations.findReservationByUid(
        decoded.uid,
        tx,
      );
      if (
        !current ||
        current.id !== reservation.id ||
        current.purpose !== 'registration' ||
        current.normalizedEmail !== email ||
        current.state === 'resolved'
      ) {
        throw new UnauthorizedException('Unauthorized');
      }
      try {
        await this.firebase.assertActiveUserByUid(
          decoded.uid,
          email,
          googleSubject,
        );
      } catch {
        throw new UnauthorizedException('Unauthorized');
      }
      if (current.state === 'bound') {
        const boundUser = await this.findUserByFirebaseSubject(decoded.uid, tx);
        if (!boundUser || normalizeEmail(boundUser.email) !== email) {
          throw new UnauthorizedException('Unauthorized');
        }
        return this.issueRegisteredSessionForExistingUser(
          tx,
          boundUser,
          current.registrationWorkspaceName ?? 'Workspace',
          false,
        );
      }
      if (
        !current.registrationDisplayName ||
        !current.registrationWorkspaceName ||
        current.registrationOwnerAcknowledgement !== true
      ) {
        throw new UnauthorizedException('Unauthorized');
      }
      await this.reservations.confirmIdentityReservationInTransaction(
        tx,
        current.id,
      );
      const existingUser = await this.findUserByEmail(email, tx);
      if (existingUser) {
        if (existingUser.firebaseUid !== decoded.uid) {
          throw new UnauthorizedException('Unauthorized');
        }
        const pair = await this.issueRegisteredSessionForExistingUser(
          tx,
          existingUser,
          current.registrationWorkspaceName,
        );
        await tx
          .update(firebaseIdentityReservations)
          .set({
            state: 'bound',
            userId: existingUser.id,
            updatedAt: new Date(),
          })
          .where(eq(firebaseIdentityReservations.id, current.id));
        return pair;
      }
      return this.createRegisteredSessionInTransaction(tx, {
        displayName: current.registrationDisplayName,
        email,
        firebaseUid: decoded.uid,
        workspaceName: current.registrationWorkspaceName,
      });
    });
  }

  private async createRegisteredSessionInTransaction(
    tx: DbTransaction,
    input: {
      displayName: string;
      email: string;
      firebaseUid: string;
      workspaceName: string;
    },
  ): Promise<TokenPair> {
    const existingUser = await this.findUserByEmail(input.email, tx);
    if (existingUser) {
      throw new RegistrationIdentityTakenError();
    }

    const userRow = (
      await tx
        .insert(users)
        .values({
          avatarUrl: null,
          displayName: input.displayName,
          email: input.email,
          firebaseUid: input.firebaseUid,
        })
        .returning()
    )[0]!;

    const membershipRow = await this.createWorkspaceMembershipInTransaction(
      tx,
      userRow.id,
      'admin',
      input.workspaceName,
    );

    const pair = await this.issueSession(
      tx,
      {
        sub: userRow.id,
        email: userRow.email,
        firebaseUid: userRow.firebaseUid,
        workspaceId: membershipRow.workspaceId,
        role: 'admin',
      },
      membershipRow.id,
      randomUUID(),
    );
    await tx
      .update(firebaseIdentityReservations)
      .set({ state: 'bound', userId: userRow.id, updatedAt: new Date() })
      .where(eq(firebaseIdentityReservations.firebaseUid, input.firebaseUid));

    return pair;
  }

  private async issueRegisteredSessionForExistingUser(
    tx: DbTransaction,
    user: { id: string; email: string; firebaseUid: string },
    workspaceName: string,
    createMembershipIfMissing = true,
  ): Promise<TokenPair> {
    const membership = await this.members.resolveActiveMembershipForUser(
      user.id,
      tx,
    );
    if (!membership && !createMembershipIfMissing) {
      throw new UnauthorizedException('Unauthorized');
    }
    const activeMembership =
      membership ??
      (await this.createWorkspaceMembershipInTransaction(
        tx,
        user.id,
        'admin',
        workspaceName,
      ));
    return this.issueSession(
      tx,
      {
        sub: user.id,
        email: user.email,
        firebaseUid: user.firebaseUid,
        workspaceId: activeMembership.workspaceId,
        role: activeMembership.role,
      },
      activeMembership.id,
      randomUUID(),
    );
  }

  private async waitForRegistrationFirebaseCreation<T>(
    creation: Promise<T>,
  ): Promise<T | null> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<null>((resolve) => {
      timeout = setTimeout(
        () => resolve(null),
        this.registrationFirebaseCreationTimeoutMs,
      );
    });
    try {
      return await Promise.race([creation, timedOut]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  private trackLateRegistrationFirebaseOutcome(
    originalReservation: {
      id: string;
      firebaseUid: string;
      normalizedEmail: string;
    },
    creation: Promise<{ uid: string }>,
  ): void {
    void creation
      .then(async (firebaseUser) => {
        await this.db.transaction(async (tx) => {
          await this.reservations.lockIdentityReservationKeys(tx, [
            `uid:${firebaseUser.uid}`,
          ]);
          const reservation = await this.reservations.findReservationByUid(
            firebaseUser.uid,
            tx,
          );
          if (
            reservation?.id === originalReservation.id &&
            reservation.state === 'reserved' &&
            reservation.purpose === 'registration'
          ) {
            await this.reservations.confirmIdentityReservationInTransaction(
              tx,
              originalReservation.id,
            );
            await this.reservations.clearCreationOutcomePending(
              originalReservation.id,
              tx,
            );
          }
        });
      })
      .catch((error: unknown) => {
        if (
          error instanceof FirebaseAdminAuthError &&
          isKnownNonCreatingRegistrationError(error)
        ) {
          void this.reservations
            .confirmRegistrationNonCreation(originalReservation)
            .catch(() => {
              this.logger.warn({
                event: 'auth.register.firebase_late_cleanup_failed',
              });
            });
        }
        this.logger.warn({
          event: 'auth.register.firebase_late_failure',
          reason: error instanceof Error ? error.message : 'unknown_error',
        });
      });
  }

  private async resolveSocialUserInTransaction(
    tx: DbTransaction,
    input: ProvisionSocialSessionInput & {
      firebaseUid: string;
      verifiedEmails: string[];
    },
  ): Promise<ResolvedSocialUser> {
    const byId = input.userId
      ? await this.findUserById(input.userId, tx)
      : null;
    if (input.userId && !byId) throw new UnauthorizedException('Unauthorized');

    const byUid = await this.findUserByFirebaseSubject(input.firebaseUid, tx);
    const byEmail =
      input.linked || input.userId
        ? null
        : await this.findUserByVerifiedEmails(input.verifiedEmails, tx);
    const distinct = new Set(
      [byId, byUid, byEmail].filter(Boolean).map((row) => row!.id),
    );
    if (distinct.size > 1) {
      throw new ConflictException({
        code: 'identity_conflict',
        error: 'Conflict',
        message: 'This identity is already linked to another account.',
      });
    }

    let row = byId ?? byUid ?? byEmail;
    if (
      byEmail &&
      !(await this.hasVerifiedEmailOwnership(
        byEmail.id,
        input.verifiedEmails,
        tx,
      ))
    ) {
      throw createIdentityProofRequired();
    }
    if (
      byId &&
      !input.linked &&
      (!(await this.hasVerifiedEmailOwnership(
        byId.id,
        input.verifiedEmails,
        tx,
      )) ||
        !input.verifiedEmails.includes(normalizeEmail(byId.email)))
    ) {
      throw createIdentityProofRequired();
    }
    if (!row) {
      const email = input.verifiedEmails[0];
      if (!email) throw new UnauthorizedException('Unauthorized');
      row = (
        await tx
          .insert(users)
          .values({
            email,
            firebaseUid: input.firebaseUid,
            displayName: input.displayName ?? null,
            avatarUrl: input.avatarUrl ?? null,
          })
          .returning(userRowSelection)
      )[0]!;
    } else if (!input.linked && input.verifiedEmails.length > 0) {
      const email = input.verifiedEmails[0]!;
      const [updated] = await tx
        .update(users)
        .set({
          email,
          displayName: input.displayName ?? row.displayName,
          avatarUrl:
            row.avatarSource === 'provider'
              ? (input.avatarUrl ?? row.avatarUrl)
              : row.avatarUrl,
          updatedAt: new Date(),
        })
        .where(eq(users.id, row.id))
        .returning(userRowSelection);
      row = updated!;
    }

    const verifiedEmail = input.verifiedEmails[0];
    if (
      verifiedEmail &&
      (input.provider === 'google' || input.provider === 'github')
    ) {
      await tx
        .insert(firebaseSubjectBindings)
        .values({
          firebaseUid: input.firebaseUid,
          userId: row.id,
          providerId: input.provider,
          verifiedEmail,
        })
        .onConflictDoNothing();
    }
    if (row.firebaseUid !== input.firebaseUid) {
      const [binding] = await tx
        .select({ userId: firebaseSubjectBindings.userId })
        .from(firebaseSubjectBindings)
        .where(eq(firebaseSubjectBindings.firebaseUid, input.firebaseUid))
        .limit(1);
      if (binding?.userId !== row.id) {
        throw new ConflictException({
          code: 'identity_conflict',
          error: 'Conflict',
          message: 'This identity is already linked to another account.',
        });
      }
    }
    return row;
  }

  private async ensureSocialMembership(tx: DbTransaction, userId: string) {
    const existing = await this.members.resolveActiveMembershipForUser(
      userId,
      tx,
    );
    if (existing) return existing;

    return this.createWorkspaceMembershipInTransaction(
      tx,
      userId,
      'admin',
      'Workspace',
    );
  }

  private async createWorkspaceMembershipInTransaction(
    tx: DbTransaction,
    userId: string,
    role: 'admin',
    name: string,
  ) {
    const workspace = (
      await tx.insert(workspaces).values({ name }).returning()
    )[0]!;
    await tx.insert(workspaceSettings).values({ workspaceId: workspace.id });
    return (
      await tx
        .insert(workspaceMembers)
        .values({ workspaceId: workspace.id, userId, role })
        .returning({
          id: workspaceMembers.id,
          workspaceId: workspaceMembers.workspaceId,
          role: workspaceMembers.role,
        })
    )[0]!;
  }

  private async findUserByEmail(
    email: string,
    db: Pick<DrizzleDB, 'select'> = this.db,
  ) {
    const [row] = await db
      .select(userRowSelection)
      .from(users)
      .where(sql`lower(btrim(${users.email})) = ${email}`)
      .limit(1);

    return row ?? null;
  }

  private async findUserById(
    id: string,
    db: Pick<DrizzleDB, 'select'> = this.db,
  ) {
    const [row] = await db
      .select(userRowSelection)
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return row ?? null;
  }

  private async findUserByVerifiedEmails(
    emails: string[],
    db: Pick<DrizzleDB, 'select'> = this.db,
  ) {
    if (emails.length === 0) return null;
    const [row] = await db
      .select(userRowSelection)
      .from(users)
      .where(inArray(sql`lower(btrim(${users.email}))`, emails))
      .limit(1);
    return row ?? null;
  }

  private async findUserByFirebaseSubject(
    firebaseUid: string,
    db: Pick<DrizzleDB, 'select'> = this.db,
  ) {
    const [canonical] = await db
      .select(userRowSelection)
      .from(users)
      .where(eq(users.firebaseUid, firebaseUid))
      .limit(1);
    if (canonical) return canonical;
    return this.findAliasUserByFirebaseUid(firebaseUid, db);
  }

  private async findAliasUserByFirebaseUid(
    firebaseUid: string,
    db: Pick<DrizzleDB, 'select'> = this.db,
  ) {
    const [binding] = await db
      .select({ user: userRowSelection })
      .from(firebaseSubjectBindings)
      .innerJoin(users, eq(firebaseSubjectBindings.userId, users.id))
      .where(eq(firebaseSubjectBindings.firebaseUid, firebaseUid))
      .limit(1);
    return binding?.user ?? null;
  }

  private async hasVerifiedEmailOwnership(
    userId: string,
    verifiedEmails: readonly string[],
    db: Pick<DrizzleDB, 'select'> = this.db,
  ): Promise<boolean> {
    const emails = [...new Set(verifiedEmails.map(normalizeEmail))].filter(
      Boolean,
    );
    if (emails.length === 0) return false;

    const [durableProof] = await db
      .select({ id: firebaseSubjectBindings.id })
      .from(firebaseSubjectBindings)
      .where(
        and(
          eq(firebaseSubjectBindings.userId, userId),
          inArray(firebaseSubjectBindings.providerId, ['google', 'github']),
          inArray(
            sql`lower(btrim(${firebaseSubjectBindings.verifiedEmail}))`,
            emails,
          ),
        ),
      )
      .limit(1);
    if (durableProof) return true;

    const user = await this.findUserById(userId, db);
    if (!user) return false;
    try {
      const firebaseUser = await this.firebase.getUserByUid(user.firebaseUid);
      return Boolean(
        firebaseUser &&
        !firebaseUser.disabled &&
        firebaseUser.emailVerified &&
        firebaseUser.email &&
        emails.includes(normalizeEmail(firebaseUser.email)),
      );
    } catch {
      return false;
    }
  }

  private throwRegistrationFirebaseError(error: unknown): never {
    if (error instanceof FirebaseAdminAuthError) {
      if (
        error.code === 'auth/invalid-password' ||
        error.code === 'auth/password-does-not-meet-requirements'
      ) {
        throw createRegistrationBadRequest('weak_password');
      }
    }

    this.logger.error({
      event: 'auth.register.firebase_failed',
      reason: error instanceof Error ? error.message : 'unknown_error',
    });
    throw createRegistrationUnavailable();
  }
}
