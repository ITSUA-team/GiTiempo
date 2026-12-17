import { z } from "zod";

/**
 * Body for `POST /auth/login`.
 *
 * Client sends a Firebase ID token obtained from the Firebase JS SDK.
 * Strict mode rejects unknown keys so clients cannot smuggle claims.
 */
export const loginRequestSchema = z
  .object({
    firebaseIdToken: z.string().min(1),
    // A short-lived Google OpenID Connect proof is only used when Firebase's
    // signed token cannot provide a verified email address.
    googleIdToken: z.string().min(1).max(16_384).optional(),
  })
  .strict();

/** Body for `POST /auth/refresh`. */
export const refreshRequestSchema = z
  .object({
    refreshToken: z.string().min(1),
  })
  .strict();

/** Body for `POST /auth/logout`. */
export const logoutRequestSchema = z
  .object({
    refreshToken: z.string().min(1),
  })
  .strict();

/**
 * Body for `POST /auth/github/session`: the one-time GitHub sign-in handoff code,
 * plus the proof of possession required of a public client.
 *
 * Web clients omit `verifier`: their transaction is bound to the browser by an
 * HttpOnly cookie the callback can read. The browser extension cannot rely on
 * that — its authorization window does not carry the cookie through to the
 * callback — so it instead sends a challenge when starting the flow and redeems
 * the handoff with the matching verifier (RFC 9700 proof of possession for
 * public clients).
 *
 * `verifier` is an opaque secret, not a formatted value. The server only hashes
 * it and compares the digest with the challenge signed into the state, so the
 * encoding is the client's to choose — today's extension sends 64 lowercase hex
 * characters, but base64url would work identically, because the challenge is
 * always the hex digest regardless. The bounds are therefore not the PKCE
 * `code_verifier` character range they resemble: `min` is an entropy floor that
 * holds in either encoding (168 bits as hex, 256 as base64url) and `max` only
 * keeps junk out.
 */
export const githubSessionRequestSchema = z
  .object({
    code: z.string().min(1).max(4096),
    verifier: z.string().min(43).max(128).optional(),
  })
  .strict();

/** Body for `POST /auth/switch-workspace`. */
export const switchWorkspaceRequestSchema = z
  .object({
    refreshToken: z.string().min(1),
    workspaceId: z.uuid(),
  })
  .strict();

/**
 * Body for `POST /auth/register` (step 1): an email-only payload accepted
 * uniformly for new, existing, and already-pending addresses. The uniform 202
 * response carries no tokens and no account-state signal; owner details are
 * collected only in the email-verified completion step.
 */
export const registerRequestSchema = z
  .object({
    email: z.string().trim().pipe(z.email()),
  })
  .strict();

/**
 * Body for `POST /auth/complete-registration` (step 2): the emailed
 * verification token plus the workspace-owner payload that used to live on the
 * one-shot register. The token is opaque to clients; server-side it must claim
 * a pending verification. `ownerAcknowledgement` must be literally `true`.
 */
export const completeRegistrationRequestSchema = z
  .object({
    token: z.string().min(1),
    fullName: z.string().trim().min(1).max(255),
    workspaceName: z.string().trim().min(1).max(255),
    password: z.string().min(8),
    ownerAcknowledgement: z.literal(true),
  })
  .strict();

/**
 * Response for `GET /auth/registration/verification/:token`: the non-consuming
 * preview of a pending verification. The email address comes from its stored
 * normalized form and `expiresAt` is ISO, so the completion page can pre-fill
 * and warn without claiming the token.
 */
export const registrationVerificationResponseSchema = z
  .object({
    email: z.string(),
    expiresAt: z.iso.datetime(),
  })
  .strict();

/** Stable frontend-visible registration error identifiers. */
export const registrationErrorCodeSchema = z.enum([
  // Deprecated for API responses and kept for frontend mapping compatibility
  // until a dedicated cleanup change: step 1 answers every address state with
  // a uniform 202, and a duplicate seen at step 2 is reported as
  // email_registered_elsewhere only to a valid completion-token holder.
  "duplicate_email",
  "weak_password",
  "invalid_workspace_name",
  "rate_limited",
  "registration_service_unavailable",
  "invalid_verification_token",
  "email_registered_elsewhere",
]);

/**
 * Item of `GET /auth/identity-recovery/assess`: one aged, unbound registration
 * reservation as visible to a platform operator.
 *
 * Redacted by construction — never carries the registration password or other
 * foundation secrets, so assessors can inspect identity state safely.
 */
export const identityRecoveryAssessResponseSchema = z
  .object({
    reservationId: z.uuid(),
    normalizedEmail: z.string(),
    firebaseUid: z.string(),
    purpose: z.literal("registration"),
    state: z.literal("reserved"),
    registrationDisplayName: z.string().nullable(),
    registrationWorkspaceName: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .strict();

/**
 * Body for `POST /auth/identity-recovery/resolve`.
 *
 * `operatorDecision` records why the operator concluded the registration is
 * abandoned; the acting operator identity is taken from the access token,
 * never from the body.
 */
export const identityRecoveryResolveRequestSchema = z
  .object({
    reservationId: z.uuid(),
    operatorDecision: z.string().trim().min(1).max(255),
  })
  .strict();

/**
 * Response shape for `/auth/login` and `/auth/refresh`.
 *
 * `accessTokenExpiresIn` is seconds-until-expiry for the access token,
 * matching the `exp - iat` claim so clients do not need to decode the JWT.
 */
export const tokenPairResponseSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  accessTokenExpiresIn: z.number().int().positive(),
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type RefreshRequest = z.infer<typeof refreshRequestSchema>;
export type LogoutRequest = z.infer<typeof logoutRequestSchema>;
export type GithubSessionRequest = z.infer<typeof githubSessionRequestSchema>;
export type SwitchWorkspaceRequest = z.infer<typeof switchWorkspaceRequestSchema>;
export type RegisterRequest = z.infer<typeof registerRequestSchema>;
export type CompleteRegistrationRequest = z.infer<
  typeof completeRegistrationRequestSchema
>;
export type RegistrationVerificationResponse = z.infer<
  typeof registrationVerificationResponseSchema
>;
export type RegistrationErrorCode = z.infer<typeof registrationErrorCodeSchema>;
export type TokenPairResponse = z.infer<typeof tokenPairResponseSchema>;
export type IdentityRecoveryAssessResponse = z.infer<
  typeof identityRecoveryAssessResponseSchema
>;
export type IdentityRecoveryResolveRequest = z.infer<
  typeof identityRecoveryResolveRequestSchema
>;
