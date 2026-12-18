import type {
  TokenPairResponse,
  UpdateUserInput,
  UserResponse,
} from "@gitiempo/shared";
import { computed, ref, shallowRef } from "vue";

import { readAccessTokenServerStateScope } from "../query/scope";
import {
  clearRefreshToken,
  getRefreshToken,
  setRefreshToken,
} from "../session-storage";
import {
  getFirebaseSignInTokens,
  type AuthRuntime,
  type FirebaseSignInResult,
} from "./runtime";
import { SessionContextChangedError } from "./session-context-changed-error";

const SESSION_EXPIRED_MESSAGE =
  "Your session has expired. Please sign in again.";

function hasAccessScopeChanged(previousToken: string | null, nextToken: string): boolean {
  if (!previousToken) return false;
  const previous = readAccessTokenServerStateScope(previousToken);
  const next = readAccessTokenServerStateScope(nextToken);
  return previous.role !== next.role || previous.userId !== next.userId ||
    previous.workspaceId !== next.workspaceId;
}

interface AuthSessionCoreOptions {
  getAuthRuntime(): AuthRuntime;
  onLoginStarted?: () => void;
  onRefreshScopeChanged?: () => void;
  onClearSession?: () => void;
  onSessionContextChanged?: () => void;
}

export type WorkspaceSwitchSessionResult =
  | {
      profileReloaded: true;
      profileReloadError: null;
    }
  | {
      profileReloaded: false;
      profileReloadError: unknown;
    };

export function createAuthSessionCore({
  getAuthRuntime,
  onLoginStarted,
  onRefreshScopeChanged,
  onClearSession,
  onSessionContextChanged,
}: AuthSessionCoreOptions) {
  const accessToken = ref<string | null>(null);
  const bootstrapComplete = ref(false);
  const isBootstrapping = ref(false);
  const profile = shallowRef<UserResponse | null>(null);
  const isSubmitting = ref(false);

  let bootstrapPromise: Promise<void> | null = null;
  let bootstrapProfileReplacement: Promise<unknown> | null = null;
  let refreshAccessPromise: Promise<string> | null = null;
  let pendingWorkspaceSwitch: symbol | null = null;
  let activeLogin: symbol | null = null;

  let sessionGeneration = 0;
  let appliedRefreshToken: string | null = null;
  let localSessionInvalidated = false;

  function changeSessionContext({
    preserveWorkspaceSwitch = false,
    preserveLogin = false,
  } = {}): void {
    sessionGeneration += 1;
    refreshAccessPromise = null;
    bootstrapProfileReplacement = null;
    if (!preserveWorkspaceSwitch) pendingWorkspaceSwitch = null;
    if (!preserveLogin && activeLogin) {
      activeLogin = null;
      isSubmitting.value = false;
    }
  }

  function assertSessionContext(generation: number): void {
    if (generation !== sessionGeneration) {
      throw new SessionContextChangedError();
    }
  }

  const isAuthenticated = computed(() => accessToken.value !== null);

  function applyTokenPair(tokenPair: TokenPairResponse): void {
    localSessionInvalidated = false;
    appliedRefreshToken = tokenPair.refreshToken;
    setRefreshToken(tokenPair.refreshToken);
    accessToken.value = tokenPair.accessToken;
  }

  function storedSessionChanged(): boolean {
    return appliedRefreshToken !== null && appliedRefreshToken !== getRefreshToken();
  }

  function rejectReplacedCredential(): never {
    invalidateLocalSession();
    throw new SessionContextChangedError(true);
  }

  function assertRefreshContext(generation: number, refreshToken: string): void {
    assertSessionContext(generation);
    if (getRefreshToken() === refreshToken) return;
    if (appliedRefreshToken !== null && !storedSessionChanged()) {
      throw new SessionContextChangedError();
    }
    rejectReplacedCredential();
  }

  function assertStoredSessionOwnership(): void {
    if (storedSessionChanged()) rejectReplacedCredential();
  }

  function assertProfileContext(generation: number): void {
    assertSessionContext(generation);
    assertStoredSessionOwnership();
  }

  function clearSessionState(): void {
    changeSessionContext();
    appliedRefreshToken = null;
    accessToken.value = null;
    profile.value = null;
    onClearSession?.();
  }

  function invalidateLocalSession(): void {
    localSessionInvalidated = true;
    completeBootstrap();
    clearSessionState();
  }

  function clearSession(): void {
    clearRefreshToken();
    clearSessionState();
  }

  function completeBootstrap(): void {
    bootstrapComplete.value = true;
  }

  function clearSessionAndCompleteBootstrap(): void {
    clearSession();
    completeBootstrap();
  }

  function supersedeBootstrapProfileWith(replacement: Promise<unknown>): void {
    if (isBootstrapping.value) bootstrapProfileReplacement = replacement;
  }

  async function loadCurrentUser(nextAccessToken: string, fromBootstrap = false): Promise<void> {
    const generation = sessionGeneration;
    let nextProfile: UserResponse | null;
    try {
      nextProfile = await getAuthRuntime().getCurrentUser(nextAccessToken);
    } catch (error) {
      assertProfileContext(generation);
      if (error instanceof SessionContextChangedError) throw error;
      nextProfile = null;
    }
    assertProfileContext(generation);
    if (fromBootstrap && bootstrapProfileReplacement) return;
    profile.value = nextProfile;
  }

  async function restoreSessionFromRefreshToken(): Promise<void> {
    const refreshToken = getRefreshToken();

    if (!refreshToken) {
      clearSession();
      return;
    }

    const generation = sessionGeneration;
    let tokenPair: TokenPairResponse;
    try {
      tokenPair = await getAuthRuntime().refreshSession(refreshToken);
    } catch (error) {
      assertRefreshContext(generation, refreshToken);
      throw error;
    }
    assertRefreshContext(generation, refreshToken);
    applyTokenPair(tokenPair);
    await loadCurrentUser(tokenPair.accessToken, true);
    // A newer authorization check owns the profile even if the initial GET
    // finishes first. Do not release the initial route guard before it settles.
    while (bootstrapProfileReplacement) {
      const replacement = bootstrapProfileReplacement;
      await replacement;
      if (bootstrapProfileReplacement === replacement) break;
    }
  }

  async function runBootstrapSession(): Promise<void> {
    isBootstrapping.value = true;

    try {
      await restoreSessionFromRefreshToken();
    } catch (error) {
      if (!(error instanceof SessionContextChangedError)) clearSession();
    } finally {
      completeBootstrap();
      isBootstrapping.value = false;
      bootstrapPromise = null;
      bootstrapProfileReplacement = null;
    }
  }

  function bootstrapSession(): Promise<void> {
    if (bootstrapProfileReplacement && bootstrapPromise) return bootstrapPromise;
    if (bootstrapComplete.value) {
      return Promise.resolve();
    }

    bootstrapPromise ??= runBootstrapSession();

    return bootstrapPromise;
  }

  async function refreshStoredAccessToken(): Promise<string> {
    if (localSessionInvalidated || (activeLogin && !accessToken.value)) {
      throw new SessionContextChangedError();
    }
    if (storedSessionChanged()) rejectReplacedCredential();
    const refreshToken = getRefreshToken();

    if (!refreshToken) {
      if (activeLogin) throw new SessionContextChangedError();
      clearSessionAndCompleteBootstrap();
      throw new Error(SESSION_EXPIRED_MESSAGE);
    }

    const generation = sessionGeneration;
    let tokenPair: TokenPairResponse;
    try {
      tokenPair = await getAuthRuntime().refreshSession(refreshToken);
    } catch (error) {
      assertRefreshContext(generation, refreshToken);
      if (activeLogin) throw new SessionContextChangedError();
      clearSessionAndCompleteBootstrap();
      throw error;
    }
    assertRefreshContext(generation, refreshToken);
    if (hasAccessScopeChanged(accessToken.value, tokenPair.accessToken)) {
      onRefreshScopeChanged?.();
    }
    applyTokenPair(tokenPair);
    completeBootstrap();
    return tokenPair.accessToken;
  }

  function refreshAccessToken(): Promise<string> {
    // Old-workspace requests must not compete for the switch's refresh token
    // or retry with a token belonging to its destination.
    if (pendingWorkspaceSwitch) {
      return Promise.reject(new SessionContextChangedError());
    }
    if (!refreshAccessPromise) {
      const pendingRefresh = refreshStoredAccessToken().finally(() => {
        if (refreshAccessPromise === pendingRefresh) refreshAccessPromise = null;
      });
      refreshAccessPromise = pendingRefresh;
    }
    return refreshAccessPromise;
  }

  async function refreshAccessTokenForRequest(): Promise<string> {
    const previousToken = accessToken.value;
    const token = await refreshAccessToken();
    // A new permission scope owns its own requests. Do not replay an old
    // scope's failed read or mutation using its replacement credential.
    if (hasAccessScopeChanged(previousToken, token)) throw new SessionContextChangedError();
    return token;
  }

  function exchangeFirebaseIdToken(
    signInResult: FirebaseSignInResult,
  ): Promise<TokenPairResponse> {
    const { firebaseIdToken, googleIdToken } = getFirebaseSignInTokens(signInResult);
    return googleIdToken
      ? getAuthRuntime().loginWithFirebaseToken(firebaseIdToken, googleIdToken)
      : getAuthRuntime().loginWithFirebaseToken(firebaseIdToken);
  }

  async function establishSession(
    tokenPair: TokenPairResponse,
    preserveLogin = false,
  ): Promise<void> {
    changeSessionContext({ preserveLogin });
    const generation = sessionGeneration;
    onSessionContextChanged?.();
    applyTokenPair(tokenPair);
    await loadCurrentUser(tokenPair.accessToken);
    assertProfileContext(generation);
    completeBootstrap();
  }

  function establishSessionFromTokenPair(tokenPair: TokenPairResponse): Promise<void> {
    return establishSession(tokenPair);
  }

  async function switchWorkspace(
    workspaceId: string,
  ): Promise<WorkspaceSwitchSessionResult> {
    if (localSessionInvalidated || pendingWorkspaceSwitch) {
      throw new SessionContextChangedError();
    }
    if (storedSessionChanged()) rejectReplacedCredential();
    const generation = sessionGeneration;
    const operation = Symbol();
    pendingWorkspaceSwitch = operation;
    try {
      // Both endpoints rotate the same single-use credential. Let an existing
      // rotation finish before sending the switch with the current token pair.
      if (refreshAccessPromise) await refreshAccessPromise;
      assertProfileContext(generation);
      return await switchCurrentWorkspace(workspaceId, generation);
    } finally {
      if (pendingWorkspaceSwitch === operation) pendingWorkspaceSwitch = null;
    }
  }

  async function switchCurrentWorkspace(
    workspaceId: string,
    generation: number,
  ): Promise<WorkspaceSwitchSessionResult> {
    const currentAccessToken = accessToken.value;
    const currentRefreshToken = getRefreshToken();

    if (!currentAccessToken || !currentRefreshToken) {
      throw new Error(SESSION_EXPIRED_MESSAGE);
    }

    let tokenPair: TokenPairResponse;
    try {
      tokenPair = await getAuthRuntime().switchWorkspace(
        currentAccessToken,
        currentRefreshToken,
        workspaceId,
      );
    } catch (error) {
      assertRefreshContext(generation, currentRefreshToken);
      throw error;
    }
    assertRefreshContext(generation, currentRefreshToken);
    changeSessionContext({ preserveWorkspaceSwitch: true });
    const switchedGeneration = sessionGeneration;
    onSessionContextChanged?.();
    applyTokenPair(tokenPair);
    profile.value = null;

    try {
      let nextProfile: UserResponse;
      try {
        nextProfile = await getAuthRuntime().getCurrentUser(tokenPair.accessToken);
      } catch (profileReloadError) {
        assertProfileContext(switchedGeneration);
        return { profileReloaded: false, profileReloadError };
      }
      assertProfileContext(switchedGeneration);
      profile.value = nextProfile;
      return { profileReloaded: true, profileReloadError: null };
    } finally {
      completeBootstrap();
    }
  }

  async function runSubmittingLogin(
    exchange: (assertLoginContext: () => void) => Promise<TokenPairResponse>,
  ): Promise<void> {
    const startingCredential = getRefreshToken();
    const mayClearStartingCredential = !localSessionInvalidated && !storedSessionChanged();
    changeSessionContext({ preserveLogin: true });
    const generation = sessionGeneration;
    const operation = Symbol();
    activeLogin = operation;
    isSubmitting.value = true;
    onLoginStarted?.();

    function ownsStoredCredential(): boolean {
      return appliedRefreshToken !== null && !storedSessionChanged();
    }

    function assertLoginContext(): void {
      assertSessionContext(generation);
      if (getRefreshToken() !== startingCredential && !ownsStoredCredential()) {
        rejectReplacedCredential();
      }
    }

    try {
      let tokenPair: TokenPairResponse;
      try {
        assertLoginContext();
        tokenPair = await exchange(assertLoginContext);
      } catch (error) {
        if (error instanceof SessionContextChangedError && generation !== sessionGeneration) {
          throw error;
        }
        assertLoginContext();
        // A previously invalidated/replaced local session must not erase its
        // replacement even when that credential predated the login attempt.
        if (getRefreshToken() === null || mayClearStartingCredential || ownsStoredCredential()) {
          clearSessionAndCompleteBootstrap();
        } else {
          invalidateLocalSession();
        }
        throw error;
      }

      assertLoginContext();
      await establishSession(tokenPair, true);
      if (activeLogin !== operation) throw new SessionContextChangedError();
      assertStoredSessionOwnership();
    } finally {
      if (activeLogin === operation) {
        activeLogin = null;
        isSubmitting.value = false;
      }
    }
  }

  function loginWithGithubSession(code: string): Promise<void> {
    return runSubmittingLogin(() => getAuthRuntime().exchangeGithubSession(code));
  }

  function loginWithFirebaseToken(
    firebaseIdToken: string,
    googleIdToken?: string,
  ): Promise<void> {
    return runSubmittingLogin(() =>
      exchangeFirebaseIdToken({ firebaseIdToken, ...(googleIdToken ? { googleIdToken } : {}) }),
    );
  }

  function loginWithEmailPassword(
    email: string,
    password: string,
  ): Promise<void> {
    return runSubmittingLogin(async (assertLoginContext) => {
      const firebaseIdToken = await getAuthRuntime().signInWithEmailPassword(
        email,
        password,
      );
      assertLoginContext();

      return exchangeFirebaseIdToken(firebaseIdToken);
    });
  }

  function loginWithGoogle(): Promise<void> {
    return runSubmittingLogin(async (assertLoginContext) => {
      const signInResult = await getAuthRuntime().signInWithGoogle();
      assertLoginContext();

      return exchangeFirebaseIdToken(signInResult);
    });
  }

  function requestPasswordReset(email: string): Promise<void> {
    return getAuthRuntime().requestPasswordReset(email);
  }

  function verifyPasswordResetCode(oobCode: string): Promise<string> {
    return getAuthRuntime().verifyPasswordResetCode(oobCode);
  }

  function confirmPasswordReset(
    oobCode: string,
    newPassword: string,
  ): Promise<void> {
    return getAuthRuntime().confirmPasswordReset(oobCode, newPassword);
  }

  async function logoutApiSession(
    currentAccessToken: string,
    refreshToken: string,
  ): Promise<void> {
    try {
      await getAuthRuntime().logoutSession(currentAccessToken, refreshToken);
    } catch {
      // The local client session still needs to be cleared on logout.
    }
  }

  async function logoutIdentityProvider(): Promise<void> {
    try {
      await getAuthRuntime().signOutIdentityProvider();
    } catch {
      // The local API session is the source of truth for access control.
    }
  }

  async function logout(): Promise<void> {
    if (localSessionInvalidated || storedSessionChanged() ||
      (!accessToken.value && (bootstrapComplete.value || activeLogin) && getRefreshToken())) {
      invalidateLocalSession();
      return;
    }
    const refreshToken = getRefreshToken();
    const currentAccessToken = accessToken.value;
    clearSession();
    completeBootstrap();
    const generation = sessionGeneration;

    try {
      if (currentAccessToken && refreshToken) {
        await logoutApiSession(currentAccessToken, refreshToken);
      }
    } finally {
      if (generation === sessionGeneration && getRefreshToken() === null) {
        await logoutIdentityProvider();
      }
    }
  }

  async function updateProfile(input: UpdateUserInput): Promise<UserResponse> {
    if (storedSessionChanged()) rejectReplacedCredential();
    const requestToken = accessToken.value;
    if (!requestToken) {
      throw new Error(SESSION_EXPIRED_MESSAGE);
    }
    const generation = sessionGeneration;
    function assertUpdateContext(): void {
      assertProfileContext(generation);
      if (requestToken === accessToken.value) return;
      const previous = readAccessTokenServerStateScope(requestToken);
      const current = readAccessTokenServerStateScope(accessToken.value);
      if (!previous.userId || !previous.workspaceId || !previous.role ||
        previous.userId !== current.userId ||
        previous.workspaceId !== current.workspaceId ||
        previous.role !== current.role) {
        throw new SessionContextChangedError();
      }
    }

    let nextProfile: UserResponse;
    try {
      nextProfile = await getAuthRuntime().updateCurrentUser(requestToken, input);
    } catch (error) {
      assertUpdateContext();
      throw error;
    }
    assertUpdateContext();

    profile.value = nextProfile;

    return nextProfile;
  }

  const baseSession = {
    accessToken,
    bootstrapComplete,
    bootstrapSession,
    confirmPasswordReset,
    establishSessionFromTokenPair,
    isAuthenticated,
    isBootstrapping,
    isSubmitting,
    loginWithEmailPassword,
    loginWithGoogle,
    loginWithGithubSession,
    logout,
    profile,
    refreshAccessToken,
    refreshAccessTokenForRequest,
    requestPasswordReset,
    switchWorkspace,
    verifyPasswordResetCode,
  };

  return {
    ...baseSession,
    baseSession,
    supersedeBootstrapProfileWith,
    invalidateLocalSession,
    assertStoredSessionOwnership,
    clearSession,
    storedSessionChanged,
    loginWithFirebaseToken,
    updateProfile,
  };
}
