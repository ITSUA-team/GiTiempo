import {
  completeRegistrationRequestSchema,
  githubSessionRequestSchema,
  loginRequestSchema,
  registerRequestSchema,
  refreshRequestSchema,
  switchWorkspaceRequestSchema,
  type CompleteRegistrationRequest,
  type RegisterRequest,
  registrationVerificationResponseSchema,
  type RegistrationVerificationResponse,
  tokenPairResponseSchema,
  type TokenPairResponse,
} from "@gitiempo/shared";
import {
  createResponseError,
  getDefaultFetchFn,
  getRequestUrl,
  requestJson,
} from "../http";


interface AuthHttpClientOptions {
  apiBaseUrl?: string;
  fetchFn?: typeof fetch;
}

export interface AuthHttpClient {
  loginWithFirebaseToken(
    firebaseIdToken: string,
    googleIdToken?: string,
  ): Promise<TokenPairResponse>;
  exchangeGithubSession(code: string): Promise<TokenPairResponse>;
  logoutAuthSession(accessToken: string, refreshToken: string): Promise<void>;
  requestRegistrationEmail(input: RegisterRequest): Promise<void>;
  getRegistrationVerification(
    token: string,
  ): Promise<RegistrationVerificationResponse>;
  completeRegistration(
    input: CompleteRegistrationRequest,
  ): Promise<TokenPairResponse>;
  refreshAuthSession(refreshToken: string): Promise<TokenPairResponse>;
  switchWorkspace(
    accessToken: string,
    refreshToken: string,
    workspaceId: string,
  ): Promise<TokenPairResponse>;
}


export function createAuthHttpClient({
  apiBaseUrl,
  fetchFn = getDefaultFetchFn(),
}: AuthHttpClientOptions = {}): AuthHttpClient {
  return {
    loginWithFirebaseToken(firebaseIdToken, googleIdToken) {
      return requestJson({
        apiBaseUrl,
        body: loginRequestSchema.parse({
          firebaseIdToken,
          ...(googleIdToken ? { googleIdToken } : {}),
        }),
        fetchFn,
        method: "POST",
        path: "/auth/login",
        responseSchema: tokenPairResponseSchema,
      });
    },
    exchangeGithubSession(code) {
      return requestJson({
        apiBaseUrl,
        body: githubSessionRequestSchema.parse({ code }),
        fetchFn,
        method: "POST",
        path: "/auth/github/session",
        responseSchema: tokenPairResponseSchema,
      });
    },
    async logoutAuthSession(accessToken, refreshToken) {
      const response = await fetchFn(getRequestUrl(apiBaseUrl, "/auth/logout"), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ refreshToken }),
      });

      if (!response.ok) {
        throw await createResponseError(response);
      }
    },
    // Step 1 answers 202 with a fixed empty body, so there is no response
    // schema to parse; a body parse would fail on the empty payload.
    async requestRegistrationEmail(input) {
      const response = await fetchFn(getRequestUrl(apiBaseUrl, "/auth/register"), {
        body: JSON.stringify(registerRequestSchema.parse(input)),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });

      if (!response.ok) {
        throw await createResponseError(response);
      }
    },
    getRegistrationVerification(token) {
      return requestJson({
        apiBaseUrl,
        fetchFn,
        path: `/auth/registration/verification/${encodeURIComponent(token)}`,
        responseSchema: registrationVerificationResponseSchema,
      });
    },
    completeRegistration(input) {
      return requestJson({
        apiBaseUrl,
        body: completeRegistrationRequestSchema.parse(input),
        fetchFn,
        method: "POST",
        path: "/auth/complete-registration",
        responseSchema: tokenPairResponseSchema,
      });
    },
    refreshAuthSession(refreshToken) {
      return requestJson({
        apiBaseUrl,
        body: refreshRequestSchema.parse({ refreshToken }),
        fetchFn,
        method: "POST",
        path: "/auth/refresh",
        responseSchema: tokenPairResponseSchema,
      });
    },
    switchWorkspace(accessToken, refreshToken, workspaceId) {
      return requestJson({
        accessToken,
        apiBaseUrl,
        body: switchWorkspaceRequestSchema.parse({ refreshToken, workspaceId }),
        fetchFn,
        method: "POST",
        path: "/auth/switch-workspace",
        responseSchema: tokenPairResponseSchema,
      });
    },
  };
}
