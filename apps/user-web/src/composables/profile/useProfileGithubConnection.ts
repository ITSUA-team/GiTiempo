import { computed, onMounted, onScopeDispose, ref, watch } from "vue";
import { useQuery, useQueryClient, type QueryFunctionContext } from "@tanstack/vue-query";
import type {
  RouteLocationNormalizedLoaded,
  Router,
} from "vue-router";
import { useRoute, useRouter } from "vue-router";
import { useConfirm } from "primevue/useconfirm";
import { useToast } from "primevue/usetoast";
import type { GitHubConnectionStatusResponse } from "@gitiempo/shared";
import {
  createAppConfirm,
  createAppToast,
  getErrorMessage,
  type ConfirmLike,
  type ToastLike,
} from "@gitiempo/web-shared";

import { createDefaultProfileGitHubClient } from "@/config/clients";
import { getScopeKey, profileGithubKeys, timerGithubKeys, timerKeys, type UserServerStateScope } from "@/lib/query-keys";
import { getUserServerStateScope } from "@/lib/server-state-scope";
import { useAuthStore } from "@/stores/auth";
import type { ProfileGitHubClient } from "@/services/profile-github-client";

import { useProfileGithubAuthorizationRedirect } from "./useProfileGithubAuthorizationRedirect";
import { useProfileGithubCallbackQuery } from "./useProfileGithubCallbackQuery";


interface UseProfileGithubConnectionOptions {
  client?: ProfileGitHubClient;
  confirm?: ConfirmLike;
  locationAssign?: (url: string) => void;
  route?: Pick<RouteLocationNormalizedLoaded, "query">;
  router?: Pick<Router, "replace">;
  toast?: ToastLike;
}

function connectionAccessChanged(
  previous: GitHubConnectionStatusResponse,
  next: GitHubConnectionStatusResponse,
): boolean {
  return previous.status !== next.status ||
    previous.account?.githubUserId !== next.account?.githubUserId ||
    previous.oauth.status !== next.oauth.status ||
    previous.capabilities.organizationDiscovery !== next.capabilities.organizationDiscovery ||
    previous.capabilities.personalData !== next.capabilities.personalData;
}

export function useProfileGithubConnection(
  options: UseProfileGithubConnectionOptions = {},
) {
  const client = options.client ?? createDefaultProfileGitHubClient();
  const queryClient = useQueryClient();
  const authStore = useAuthStore();
  const scope = computed(() => getUserServerStateScope(authStore.accessToken));
  const confirm = options.confirm ?? useConfirm();
  const route = options.route ?? useRoute();
  const router = options.router ?? useRouter();
  const toast = options.toast ?? useToast();
  const appConfirm = createAppConfirm(confirm);
  const appToast = createAppToast(toast);
  const locationAssign =
    options.locationAssign ?? ((url: string) => window.location.assign(url));
  const authorizationRedirect = useProfileGithubAuthorizationRedirect({
    getAuthorizationUrl: () => client.getAccountAuthUrl(),
    locationAssign,
    toast,
  });
  const personalDataAuthorizationRedirect = useProfileGithubAuthorizationRedirect({
    getAuthorizationUrl: () => client.getAuthUrl(),
    locationAssign,
    toast,
  });
  const callbackQuery = useProfileGithubCallbackQuery({
    route,
    router,
    toast,
  });

  const isReady = ref(false);
  const activeDisconnect = ref<symbol | null>(null);
  const isDisconnecting = computed(() => activeDisconnect.value !== null);
  let disposed = false;
  let reconciledCallbackScope: string | null = null;
  let explicitRefresh: { query: object; promise: Promise<void> } | null = null;
  type ConnectionQueryKey = ReturnType<typeof profileGithubKeys.connection>;

  async function reconcileTimerCaches(
    requestScope: UserServerStateScope,
    isCurrent: () => boolean,
  ): Promise<void> {
    if (!isCurrent()) return;
    const keys = [timerKeys.all(requestScope), timerGithubKeys.all(requestScope)];
    // A pending provider read may have started under the old connection.
    await Promise.all(keys.map((queryKey) => queryClient.cancelQueries({ queryKey })));
    if (!isCurrent()) return;
    await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  }

  async function fetchConnectionStatus(
    { queryKey, signal }: QueryFunctionContext<ConnectionQueryKey>,
    reconcileTimer = true,
  ): Promise<GitHubConnectionStatusResponse> {
    const requestScope = queryKey[1];
    const previousStatus = queryClient.getQueryData<GitHubConnectionStatusResponse>(queryKey);
    const originalQuery = queryClient.getQueryCache().find({ queryKey, exact: true });
    const isCurrent = () =>
      !signal.aborted &&
      Boolean(authStore.accessToken) &&
      getScopeKey(requestScope) === getScopeKey(scope.value) &&
      originalQuery === queryClient.getQueryCache().find({ queryKey, exact: true });
    const status = await client.getConnectionStatus();

    if (
      reconcileTimer &&
      isCurrent() &&
      previousStatus &&
      connectionAccessChanged(previousStatus, status)
    ) {
      await reconcileTimerCaches(requestScope, isCurrent);
    }

    return status;
  }

  const connectionQuery = useQuery({
    queryKey: computed(() => profileGithubKeys.connection(scope.value)),
    enabled: computed(() => isReady.value && Boolean(authStore.accessToken)),
    queryFn: (context) => {
      const reconcileTimer = reconciledCallbackScope !== getScopeKey(context.queryKey[1]);
      reconciledCallbackScope = null;
      return fetchConnectionStatus(context, reconcileTimer);
    },
  });
  const connection = computed(() => connectionQuery.data.value ?? null);
  const requestErrorMessage = computed(() =>
    connectionQuery.error.value && !connectionQuery.isFetching.value
      ? getErrorMessage(connectionQuery.error.value)
      : null,
  );
  const state = computed(() => {
    if (authorizationRedirect.isConnecting.value) {
      return "connecting" as const;
    }

    if (connection.value === null && (!isReady.value || connectionQuery.isPending.value)) {
      return "loading" as const;
    }

    if (requestErrorMessage.value) {
      return "request-error" as const;
    }

    return connection.value?.status === "connected"
      ? ("connected" as const)
      : ("disconnected" as const);
  });

  watch(
    connectionQuery.error,
    (error) => {
      if (!error) {
        return;
      }
      appToast.showErrorToast({
        detail: "Refresh and try again.",
        error,
        logContext: { action: "load-connection", feature: "profile-github" },
        summary: "Could not load GitHub connection",
      });
    },
  );

  async function refreshConnectionStatus(): Promise<void> {
    const requestScope = scope.value;
    const queryKey = profileGithubKeys.connection(requestScope);
    const originalQuery = queryClient.getQueryCache().find({ queryKey, exact: true });
    const isCurrent = () =>
      !disposed && Boolean(authStore.accessToken) &&
      getScopeKey(requestScope) === getScopeKey(scope.value) &&
      originalQuery === queryClient.getQueryCache().find({ queryKey, exact: true });
    if (!originalQuery || !isCurrent()) return;
    if (explicitRefresh?.query === originalQuery) return explicitRefresh.promise;

    const promise = (async () => {
      // A background read may have captured provider state before the user's refresh.
      await queryClient.cancelQueries({ queryKey, exact: true });
      if (!isCurrent()) return;
      await queryClient.invalidateQueries({ queryKey, exact: true, refetchType: "none" });
      if (isCurrent()) await connectionQuery.refetch({ cancelRefetch: false });
    })();
    explicitRefresh = { query: originalQuery, promise };
    try {
      await promise;
    } finally {
      if (explicitRefresh?.promise === promise) explicitRefresh = null;
    }
  }

  async function disconnect(): Promise<void> {
    if (!authStore.accessToken || isDisconnecting.value) {
      return;
    }
    const requestScope = scope.value;
    const requestScopeKey = getScopeKey(requestScope);
    const queryKey = profileGithubKeys.connection(requestScope);
    const originalQuery = queryClient.getQueryCache().find({ queryKey, exact: true });
    const operation = Symbol();
    const isCurrent = () =>
      activeDisconnect.value === operation &&
      Boolean(authStore.accessToken) &&
      requestScopeKey === getScopeKey(scope.value) &&
      originalQuery === queryClient.getQueryCache().find({ queryKey, exact: true });

    activeDisconnect.value = operation;

    try {
      const result = await client.disconnect();
      if (!isCurrent()) {
        return;
      }
      if (result.providerRevocation === "unconfirmed" && !disposed) {
        appToast.showErrorToast({
          detail: "GiTiempo removed the connection, but GitHub could not confirm revocation. Review GitHub authorized applications if needed.",
          error: new Error("GitHub provider revocation could not be confirmed"),
          logContext: { action: "disconnect", feature: "profile-github" },
          summary: "GitHub revocation needs review",
        });
      }

      await queryClient.cancelQueries({ queryKey, exact: true });
      if (!isCurrent()) {
        return;
      }
      await queryClient.invalidateQueries({ queryKey, exact: true, refetchType: "none" });
      if (!isCurrent()) {
        return;
      }
      // The mutation confirmed the change even if the following status read fails.
      await Promise.allSettled([
        reconcileTimerCaches(requestScope, isCurrent),
        queryClient.fetchQuery({
          queryKey,
          queryFn: (context) => fetchConnectionStatus(context, false),
          staleTime: 0,
        }),
      ]);
    } catch (error) {
      if (!disposed && isCurrent()) {
        appToast.showErrorToast({
          detail: "Please try again.",
          error,
          logContext: { action: "disconnect", feature: "profile-github" },
          summary: "Could not disconnect GitHub",
        });
      }
    } finally {
      if (activeDisconnect.value === operation) {
        activeDisconnect.value = null;
      }
    }
  }

  function requestDisconnect(): void {
    const eligibility = connection.value?.disconnect;

    if (eligibility === "alternative_signin_required") {
      appToast.showErrorToast({
        detail: "Add another sign-in method before disconnecting GitHub so you do not lose access to GiTiempo.",
        error: new Error("Alternative sign-in required"),
        logContext: { action: "disconnect", feature: "profile-github" },
        summary: "Another sign-in method is required",
      });
      return;
    }

    if (eligibility === "verification_unavailable") {
      appToast.showErrorToast({
        detail: "GiTiempo could not verify another sign-in method. Retry when verification is available.",
        error: new Error("Alternative sign-in verification unavailable"),
        logContext: { action: "disconnect", feature: "profile-github" },
        summary: "Could not verify sign-in methods",
      });
      return;
    }

    const requestScopeKey = getScopeKey(scope.value);
    const queryKey = profileGithubKeys.connection(scope.value);
    const originalQuery = queryClient.getQueryCache().find({ queryKey, exact: true });
    const accountId = connection.value?.account?.githubUserId;
    appConfirm.confirmDestructive({
      accept: async () => {
        if (
          disposed ||
          !authStore.accessToken ||
          requestScopeKey !== getScopeKey(scope.value) ||
          !originalQuery ||
          originalQuery !== queryClient.getQueryCache().find({ queryKey, exact: true }) ||
          !accountId ||
          connection.value?.account?.githubUserId !== accountId ||
          connection.value?.disconnect !== "allowed"
        ) return;
        await disconnect();
      },
      acceptLabel: "Disconnect",
      header: "Disconnect GitHub?",
      message: "This removes your GitHub identity and personal GitHub access from GiTiempo. Workspace installations, projects, tasks, and time history remain available.",
    });
  }

  watch(() => getScopeKey(scope.value), () => {
    activeDisconnect.value = null;
  }, { flush: "sync" });

  onScopeDispose(() => {
    disposed = true;
  });

  onMounted(async () => {
    const successfulCallback = route.query.github === "connected";
    const hasCallback = successfulCallback || route.query.github === "error";
    const queryKey = profileGithubKeys.connection(scope.value);
    const originalQuery = queryClient.getQueryCache().find({ queryKey, exact: true });
    const isCurrent = () =>
      Boolean(authStore.accessToken) &&
      getScopeKey(queryKey[1]) === getScopeKey(scope.value) &&
      originalQuery === queryClient.getQueryCache().find({ queryKey, exact: true });
    await callbackQuery.handleCallbackQuery();
    if (hasCallback && isCurrent()) {
      await queryClient.cancelQueries({ queryKey, exact: true });
      if (isCurrent()) {
        await queryClient.invalidateQueries({ queryKey, exact: true, refetchType: "none" });
      }
      if (successfulCallback && isCurrent()) {
        reconciledCallbackScope = getScopeKey(queryKey[1]);
        await reconcileTimerCaches(queryKey[1], isCurrent);
      }
    }
    if (!disposed) isReady.value = true;
  });

  return {
    connect: authorizationRedirect.connect,
    authorizePersonalData: personalDataAuthorizationRedirect.connect,
    connection,
    isConnecting: authorizationRedirect.isConnecting,
    isAuthorizingPersonalData: personalDataAuthorizationRedirect.isConnecting,
    isDisconnecting,
    refreshConnectionStatus,
    requestDisconnect,
    requestErrorMessage,
    state,
  };
}
