import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import type { LocationQuery } from "vue-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import type { GitHubConnectionStatusResponse, GitHubDisconnectResponse } from "@gitiempo/shared";

import { useProfileGithubConnection } from "./useProfileGithubConnection";
import { profileGithubKeys, timerGithubKeys, timerKeys, userProjectsKeys, type UserServerStateScope } from "@/lib/query-keys";
import { useAuthStore } from "@/stores/auth";
import { createTestQueryClient, createTestQueryPlugin } from "@/test/query-client";
import type { ProfileGitHubClient } from "@/services/profile-github-client";

function createConnectedStatus(avatarUrl: string | null = "https://avatars.example.test/octo.png"): GitHubConnectionStatusResponse {
  return {
    account: {
      avatarUrl,
      connectedAt: "2026-05-01T10:15:00.000Z",
      githubUserId: "123456",
      login: "alexeytsukanov",
      updatedAt: "2026-05-04T08:45:00.000Z",
    },
    capabilities: {
      organizationDiscovery: "ready",
      personalData: "ready",
    },
    disconnect: "allowed",
    oauth: {
      missingScopes: [],
      status: "authorized",
    },
    status: "connected",
  };
}

function createClientMock(): ProfileGitHubClient & {
  disconnect: ReturnType<typeof vi.fn<ProfileGitHubClient["disconnect"]>>;
  getAccountAuthUrl: ReturnType<typeof vi.fn<ProfileGitHubClient["getAccountAuthUrl"]>>;
  getAuthUrl: ReturnType<typeof vi.fn<ProfileGitHubClient["getAuthUrl"]>>;
  getConnectionStatus: ReturnType<
    typeof vi.fn<ProfileGitHubClient["getConnectionStatus"]>
  >;
} {
  return {
    disconnect: vi.fn<ProfileGitHubClient["disconnect"]>(async () => ({
      disconnected: true,
      providerRevocation: "confirmed",
    })),
    getAccountAuthUrl: vi.fn<ProfileGitHubClient["getAccountAuthUrl"]>(async () => ({
      authorizationUrl: "https://github.com/login/oauth/authorize",
    })),
    getAuthUrl: vi.fn<ProfileGitHubClient["getAuthUrl"]>(async () => ({
      authorizationUrl: "https://github.com/login/oauth/authorize",
    })),
    getConnectionStatus: vi.fn<ProfileGitHubClient["getConnectionStatus"]>(
      async () => ({
        account: null,
        capabilities: {
          organizationDiscovery: "authorization_required",
          personalData: "authorization_required",
        },
        disconnect: "allowed",
        oauth: { missingScopes: [], status: "not_authorized" },
        status: "disconnected",
      }),
    ),
  };
}

const mountedWrappers: Array<{ unmount(): void }> = [];
const testClients = new Set<ReturnType<typeof createTestQueryClient>>();
const scope: UserServerStateScope = { userId: "user-1", workspaceId: "workspace-1" };

function createToken(userId = scope.userId, workspaceId = scope.workspaceId) {
  return "test." + btoa(JSON.stringify({ sub: userId, workspaceId })) + ".signature";
}

function mountProfileGithub(options?: {
  client?: ReturnType<typeof createClientMock>;
  query?: LocationQuery;
  queryClient?: ReturnType<typeof createTestQueryClient>;
  userId?: string;
}) {
  const pinia = createPinia();

  setActivePinia(pinia);
  const authStore = useAuthStore();
  authStore.accessToken = createToken(options?.userId);
  const queryClient = options?.queryClient ?? createTestQueryClient();
  testClients.add(queryClient);

  const client = options?.client ?? createClientMock();
  const confirm = { require: vi.fn() };
  const toast = { add: vi.fn() };
  const locationAssign = vi.fn();
  const route = { query: options?.query ?? {} };
  const router = { replace: vi.fn(async () => undefined) };
  let profileGithub!: ReturnType<typeof useProfileGithubConnection>;

  const Harness = defineComponent({
    setup() {
      profileGithub = useProfileGithubConnection({
        client,
        confirm,
        locationAssign,
        route,
        router,
        toast,
      });

      return () => h("div");
    },
  });

  const wrapper = mount(Harness, {
    global: {
      plugins: [pinia, createTestQueryPlugin(queryClient)],
    },
  });
  mountedWrappers.push(wrapper);

  return {
    authStore,
    client,
    confirm,
    locationAssign,
    profileGithub,
    queryClient,
    wrapper,
    router,
    toast,
  };
}

describe("useProfileGithubConnection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount();
    for (const client of testClients) client.clear();
    testClients.clear();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("renders the loading state before the initial GitHub request settles", () => {
    const client = createClientMock();
    client.getConnectionStatus.mockImplementation(
      () => new Promise<GitHubConnectionStatusResponse>(() => undefined),
    );

    const { profileGithub } = mountProfileGithub({ client });

    expect(profileGithub.state.value).toBe("loading");
  });

  it("settles into the disconnected state after a successful load", async () => {
    const { client, profileGithub } = mountProfileGithub();

    await flushPromises();

    expect(client.getConnectionStatus).toHaveBeenCalledWith();
    expect(profileGithub.state.value).toBe("disconnected");
  });

  it("renders the connected state from the API contract fields", async () => {
    const client = createClientMock();
    client.getConnectionStatus.mockResolvedValueOnce(createConnectedStatus());

    const { profileGithub } = mountProfileGithub({ client });

    await flushPromises();

    expect(profileGithub.state.value).toBe("connected");
    expect(profileGithub.connection.value?.status).toBe("connected");
  });

  it("keeps request failures distinct from disconnected and shows an error toast", async () => {
    const client = createClientMock();
    client.getConnectionStatus.mockRejectedValueOnce(
      new Error("GitHub connection could not be loaded"),
    );

    const { profileGithub, toast } = mountProfileGithub({ client });

    await flushPromises();

    expect(profileGithub.state.value).toBe("request-error");
    expect(profileGithub.requestErrorMessage.value).toBe(
      "GitHub connection could not be loaded",
    );
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: "Refresh and try again.",
        severity: "error",
        summary: "Could not load GitHub connection",
      }),
    );
    expect(console.error).toHaveBeenCalledWith("Could not load GitHub connection", {
      context: { action: "load-connection", feature: "profile-github" },
      error: expect.any(Error),
    });
  });

  it("quietly consumes a success callback and renders the authoritative connected card state", async () => {
    const client = createClientMock();
    client.getConnectionStatus.mockResolvedValueOnce(createConnectedStatus());
    const { profileGithub, router, toast } = mountProfileGithub({
      client,
      query: { github: "connected", code: "handled", keep: "1" },
    });

    await flushPromises();

    expect(client.getConnectionStatus).toHaveBeenCalledTimes(1);
    expect(profileGithub.state.value).toBe("connected");
    expect(profileGithub.connection.value?.account?.login).toBe("alexeytsukanov");
    expect(router.replace).toHaveBeenCalledWith({ query: { keep: "1" } });
    expect(toast.add).not.toHaveBeenCalled();
  });

  it("handles a quiet success callback, cleans the URL, and preserves status-load errors", async () => {
    const client = createClientMock();
    client.getConnectionStatus.mockRejectedValueOnce(new Error("network down"));

    const { profileGithub, router, toast } = mountProfileGithub({
      client,
      query: { github: "connected", keep: "1" },
    });

    await flushPromises();

    expect(router.replace).toHaveBeenCalledWith({ query: { keep: "1" } });
    expect(toast.add).not.toHaveBeenCalledWith(
      expect.objectContaining({
        severity: "success",
        summary: "GitHub connected",
      }),
    );
    expect(profileGithub.state.value).toBe("request-error");
    expect(client.getConnectionStatus).toHaveBeenCalledTimes(1);
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({ severity: "error", summary: "Could not load GitHub connection" }),
    );
  });

  it("handles callback error toasts and removes handled query params", async () => {
    const { router, toast } = mountProfileGithub({
      query: { code: "invalid_state", github: "error", redirect: "/timer" },
    });

    await flushPromises();

    expect(router.replace).toHaveBeenCalledWith({ query: { redirect: "/timer" } });
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        detail:
          "The GitHub callback could not be validated. Start the connection again.",
        severity: "error",
        summary: "GitHub connection failed",
      }),
    );
  });

  it.each([
    ["github_account_conflict", "This GitHub account is already connected to another GiTiempo account."],
    ["github_identity_mismatch", "A different GitHub account is already connected. Disconnect it before connecting another account."],
  ])("explains %s, retains disconnected state, and cleans the callback URL", async (code, detail) => {
    const { client, profileGithub, router, toast } = mountProfileGithub({
      query: { code, github: "error", keep: "1" },
    });

    await flushPromises();

    expect(toast.add).toHaveBeenCalledWith({
      detail,
      severity: "error",
      summary: "GitHub connection failed",
    });
    expect(router.replace).toHaveBeenCalledWith({ query: { keep: "1" } });
    expect(profileGithub.state.value).toBe("disconnected");
    expect(profileGithub.connection.value?.account).toBeNull();
    expect(client.getAccountAuthUrl).not.toHaveBeenCalled();
    expect(client.getAuthUrl).not.toHaveBeenCalled();
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it("falls back to a generic error toast for unknown callback codes", async () => {
    const { router, toast } = mountProfileGithub({
      query: { code: "unexpected_code", github: "error", redirect: "/timer" },
    });

    await flushPromises();

    expect(router.replace).toHaveBeenCalledWith({ query: { redirect: "/timer" } });
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: "GitHub could not complete the connection flow.",
        severity: "error",
        summary: "GitHub connection failed",
      }),
    );
  });

  it("uses the generic callback error when the error code is missing", async () => {
    const { router, toast } = mountProfileGithub({ query: { github: "error", keep: "1" } });

    await flushPromises();

    expect(router.replace).toHaveBeenCalledWith({ query: { keep: "1" } });
    expect(toast.add).toHaveBeenCalledWith({
      detail: "GitHub could not complete the connection flow.",
      severity: "error",
      summary: "GitHub connection failed",
    });
  });

  it.each([
    { github: "unsupported", code: "keep" },
    { github: ["connected", "error"], code: "keep" },
    { code: "keep" },
  ] as LocationQuery[])("leaves unsupported callback query values untouched: %j", async (query) => {
    const { client, router, toast } = mountProfileGithub({ query });

    await flushPromises();

    expect(client.getConnectionStatus).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
    expect(toast.add).not.toHaveBeenCalled();
  });

  it("requests the GitHub auth URL and navigates away on connect", async () => {
    const { client, locationAssign, profileGithub } = mountProfileGithub();

    await flushPromises();

    const connectPromise = profileGithub.connect();

    expect(profileGithub.state.value).toBe("connecting");
    await connectPromise;

    expect(client.getAccountAuthUrl).toHaveBeenCalledWith();
    expect(locationAssign).toHaveBeenCalledWith(
      "https://github.com/login/oauth/authorize",
    );
  });

  it("returns to a retryable state when connect fails before redirect", async () => {
    const client = createClientMock();
    client.getAccountAuthUrl.mockRejectedValueOnce(new Error("GitHub auth flow failed"));

    const { profileGithub, toast } = mountProfileGithub({ client });

    await flushPromises();
    await profileGithub.connect();

    expect(profileGithub.state.value).toBe("disconnected");
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: "Please try again.",
        severity: "error",
        summary: "Could not start GitHub connection",
      }),
    );
    expect(console.error).toHaveBeenCalledWith("Could not start GitHub connection", {
      context: { action: "start-connection", feature: "profile-github" },
      error: expect.any(Error),
    });
  });

  it("starts the personal GitHub App authorization independently from OAuth linking", async () => {
    const { client, locationAssign, profileGithub } = mountProfileGithub();

    await flushPromises();
    await profileGithub.authorizePersonalData();

    expect(client.getAuthUrl).toHaveBeenCalledWith();
    expect(client.getAccountAuthUrl).not.toHaveBeenCalled();
    expect(locationAssign).toHaveBeenCalledWith(
      "https://github.com/login/oauth/authorize",
    );
  });

  it("does not open disconnect confirmation when an alternative sign-in is required", async () => {
    const client = createClientMock();
    client.getConnectionStatus.mockResolvedValueOnce({
      ...createConnectedStatus(),
      disconnect: "alternative_signin_required",
    });
    const { confirm, profileGithub, toast } = mountProfileGithub({ client });

    await flushPromises();
    profileGithub.requestDisconnect();

    expect(confirm.require).not.toHaveBeenCalled();
    expect(client.disconnect).not.toHaveBeenCalled();
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        summary: "Another sign-in method is required",
      }),
    );
  });

  it("disconnects GitHub after confirmation and refetches the authoritative state", async () => {
    const client = createClientMock();
    client.getConnectionStatus.mockResolvedValueOnce(createConnectedStatus());

    const { confirm, profileGithub, toast } = mountProfileGithub({ client });

    await flushPromises();
    profileGithub.requestDisconnect();

    const confirmOptions = confirm.require.mock.calls[0]?.[0];
    expect(confirmOptions).toBeTruthy();

    await confirmOptions.accept();

    expect(client.disconnect).toHaveBeenCalledWith();
    expect(client.getConnectionStatus).toHaveBeenCalledTimes(2);
    expect(profileGithub.state.value).toBe("disconnected");
    expect(toast.add).not.toHaveBeenCalledWith(
      expect.objectContaining({
        severity: "success",
        summary: "GitHub disconnected",
      }),
    );
  });

  it("keeps the previous connected state when disconnect fails", async () => {
    const client = createClientMock();
    client.getConnectionStatus.mockResolvedValueOnce(createConnectedStatus());
    client.disconnect.mockRejectedValueOnce(new Error("Disconnect failed"));

    const { confirm, profileGithub, toast } = mountProfileGithub({ client });

    await flushPromises();
    profileGithub.requestDisconnect();

    const confirmOptions = confirm.require.mock.calls[0]?.[0];
    await confirmOptions.accept();

    expect(profileGithub.state.value).toBe("connected");
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: "Please try again.",
        severity: "error",
        summary: "Could not disconnect GitHub",
      }),
    );
    expect(console.error).toHaveBeenCalledWith("Could not disconnect GitHub", {
      context: { action: "disconnect", feature: "profile-github" },
      error: expect.any(Error),
    });
  });

  it("reports an unconfirmed provider revocation after local disconnect", async () => {
    const client = createClientMock();
    client.getConnectionStatus.mockResolvedValueOnce(createConnectedStatus());
    client.disconnect.mockResolvedValueOnce({
      disconnected: true,
      providerRevocation: "unconfirmed",
    });
    const { confirm, profileGithub, toast } = mountProfileGithub({ client });

    await flushPromises();
    profileGithub.requestDisconnect();
    await confirm.require.mock.calls[0]?.[0].accept();

    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({
        summary: "GitHub revocation needs review",
      }),
    );
  });

  it("drops cached timer options when the connection status changes", async () => {
    const client = createClientMock();

    client.getConnectionStatus
      .mockResolvedValueOnce(createConnectedStatus())
      .mockResolvedValueOnce({
        account: null,
        capabilities: {
          organizationDiscovery: "authorization_required",
          personalData: "authorization_required",
        },
        disconnect: "allowed",
        oauth: { missingScopes: [], status: "not_authorized" },
        status: "disconnected",
      });

    const queryClient = createTestQueryClient();
    const boardsKey = timerGithubKeys.boards(scope);
    const issuesKey = timerGithubKeys.boardIssues(scope, "board-1");
    const unrelatedKey = userProjectsKeys.visibleProjects(scope);
    const otherScopeKey = timerGithubKeys.boards({ ...scope, userId: "another-user" });
    for (const key of [boardsKey, issuesKey, otherScopeKey, unrelatedKey]) {
      queryClient.setQueryData(key, []);
    }
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { profileGithub } = mountProfileGithub({ client, queryClient });

    await flushPromises();
    expect(invalidate).not.toHaveBeenCalled();

    await profileGithub.refreshConnectionStatus();

    expect(invalidate).toHaveBeenCalledWith({ queryKey: timerKeys.all(scope) });
    expect(queryClient.getQueryState(boardsKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(issuesKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(otherScopeKey)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(unrelatedKey)?.isInvalidated).toBe(false);
  });

  it("leaves cached timer options alone when the status is unchanged", async () => {
    const client = createClientMock();

    client.getConnectionStatus.mockResolvedValue(createConnectedStatus());

    const queryClient = createTestQueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { profileGithub } = mountProfileGithub({ client, queryClient });

    await flushPromises();
    await profileGithub.refreshConnectionStatus();

    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: timerKeys.all(scope) });
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: timerGithubKeys.all(scope) });
  });

  it("reconciles timer options when provider capabilities change without changing connection status", async () => {
    const client = createClientMock();
    client.getConnectionStatus
      .mockResolvedValueOnce(createConnectedStatus())
      .mockResolvedValueOnce({
        ...createConnectedStatus(),
        capabilities: { organizationDiscovery: "permission_required", personalData: "authorization_required" },
      });

    const queryClient = createTestQueryClient();
    const key = timerGithubKeys.boards(scope);
    queryClient.setQueryData(key, []);
    const { profileGithub } = mountProfileGithub({ client, queryClient });

    await flushPromises();
    await profileGithub.refreshConnectionStatus();
    expect(profileGithub.state.value).toBe("connected");
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it("reconciles a successful callback even without cached status and when the status read fails", async () => {
    const client = createClientMock();
    client.getConnectionStatus.mockRejectedValueOnce(new Error("Network down"));
    const queryClient = createTestQueryClient();
    const key = timerGithubKeys.boards(scope);
    queryClient.setQueryData(key, []);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    const { profileGithub } = mountProfileGithub({
      client, queryClient, query: { github: "connected" },
    });
    await flushPromises();

    expect(client.getConnectionStatus).toHaveBeenCalledTimes(1);
    expect(profileGithub.state.value).toBe("request-error");
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
    expect(invalidate.mock.calls.filter(([options]) =>
      typeof options !== "function" &&
      JSON.stringify(options?.queryKey) === JSON.stringify(timerGithubKeys.all(scope)),
    )).toHaveLength(1);
  });

  it("cancels a pre-disconnect provider read so a late result cannot restore its freshness", async () => {
    const client = createClientMock();
    client.getConnectionStatus.mockResolvedValueOnce(createConnectedStatus());
    const queryClient = createTestQueryClient();
    const key = timerGithubKeys.boards(scope);
    queryClient.setQueryData(key, ["old-board"]);
    let resolveOldBoards!: (result: string[]) => void;
    const oldBoards = new Promise<string[]>(resolve => { resolveOldBoards = resolve; });
    const pending = queryClient.fetchQuery({ queryKey: key, queryFn: () => oldBoards, staleTime: 0 })
      .catch(() => undefined);
    const { profileGithub, confirm } = mountProfileGithub({ client, queryClient });
    await flushPromises();

    profileGithub.requestDisconnect();
    await confirm.require.mock.calls[0]?.[0].accept();
    await pending;
    resolveOldBoards(["late-board"]);
    await flushPromises();

    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryData(key)).toEqual(["old-board"]);
    const fresh = vi.fn(async () => []);
    await expect(queryClient.fetchQuery({ queryKey: key, queryFn: fresh, staleTime: 300_000 }))
      .resolves.toEqual([]);
    expect(fresh).toHaveBeenCalledTimes(1);
  });
  it("reuses the same authenticated profile status on fresh return, but bypasses cache on callback and retry", async () => {
    vi.useFakeTimers();
    const queryClient = createTestQueryClient();
    const client = createClientMock();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    let mounted = mountProfileGithub({ client, queryClient });
    await flushPromises();
    expect(client.getConnectionStatus).toHaveBeenCalledTimes(1);
    expect(mounted.profileGithub.state.value).toBe("disconnected");
    mounted.wrapper.unmount();

    await vi.advanceTimersByTimeAsync(29_999);
    mounted = mountProfileGithub({ client, queryClient });
    await flushPromises();
    expect(client.getConnectionStatus).toHaveBeenCalledTimes(1);
    expect(mounted.profileGithub.state.value).toBe("disconnected");
    mounted.wrapper.unmount();

    client.getConnectionStatus.mockResolvedValueOnce(createConnectedStatus());
    mounted = mountProfileGithub({
      client,
      queryClient,
      query: { github: "connected", keep: "1" },
    });
    await flushPromises();
    expect(client.getConnectionStatus).toHaveBeenCalledTimes(2);
    expect(mounted.profileGithub.state.value).toBe("connected");
    expect(mounted.router.replace).toHaveBeenCalledWith({ query: { keep: "1" } });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: timerKeys.all(scope) });

    client.getConnectionStatus.mockRejectedValueOnce(new Error("Network down"));
    await mounted.profileGithub.refreshConnectionStatus();
    expect(mounted.profileGithub.state.value).toBe("request-error");
    expect(client.getConnectionStatus).toHaveBeenCalledTimes(3);
    await mounted.profileGithub.refreshConnectionStatus();
    expect(mounted.profileGithub.state.value).toBe("disconnected");
    expect(client.getConnectionStatus).toHaveBeenCalledTimes(4);
  });

  it("replaces a stale remount read when Refresh status is pressed and shares the explicit read", async () => {
    vi.useFakeTimers();
    const client = createClientMock();
    const queryClient = createTestQueryClient();
    const first = mountProfileGithub({ client, queryClient });
    await flushPromises();
    const disconnected = first.profileGithub.connection.value!;
    expect(disconnected.status).toBe("disconnected");
    first.wrapper.unmount();
    await vi.advanceTimersByTimeAsync(30_001);

    let resolveOld!: (status: GitHubConnectionStatusResponse) => void;
    let resolveFresh!: (status: GitHubConnectionStatusResponse) => void;
    client.getConnectionStatus
      .mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }))
      .mockReturnValueOnce(new Promise(resolve => { resolveFresh = resolve; }));
    const reopened = mountProfileGithub({ client, queryClient });
    await flushPromises();
    expect(client.getConnectionStatus).toHaveBeenCalledTimes(2);
    expect(reopened.profileGithub.state.value).toBe("disconnected");

    const timerKey = timerGithubKeys.boards(scope);
    queryClient.setQueryData(timerKey, ["old-board"]);
    const refresh = reopened.profileGithub.refreshConnectionStatus();
    const overlapping = reopened.profileGithub.refreshConnectionStatus();
    await flushPromises();
    expect(client.getConnectionStatus).toHaveBeenCalledTimes(3);

    resolveFresh(createConnectedStatus());
    await Promise.all([refresh, overlapping]);
    expect(reopened.profileGithub.state.value).toBe("connected");
    expect(queryClient.getQueryState(timerKey)?.isInvalidated).toBe(true);

    resolveOld(disconnected);
    await flushPromises();
    expect(reopened.profileGithub.state.value).toBe("connected");
    expect(reopened.toast.add).not.toHaveBeenCalled();
    expect(client.getConnectionStatus).toHaveBeenCalledTimes(3);
  });

  it("does not reuse fresh status from another authenticated scope", async () => {
    const queryClient = createTestQueryClient();
    const client = createClientMock();
    client.getConnectionStatus.mockResolvedValueOnce(createConnectedStatus());
    const first = mountProfileGithub({ client, queryClient });
    await flushPromises();
    expect(first.profileGithub.state.value).toBe("connected");
    first.wrapper.unmount();

    const second = mountProfileGithub({ client, queryClient, userId: "user-2" });
    await flushPromises();
    expect(client.getConnectionStatus).toHaveBeenCalledTimes(2);
    expect(second.profileGithub.state.value).toBe("disconnected");
  });

  it("reconciles a successful disconnect even if a new Profile mounts before the mutation completes", async () => {
    const queryClient = createTestQueryClient();
    const client = createClientMock();
    client.getConnectionStatus.mockResolvedValueOnce(createConnectedStatus());
    let resolveDisconnect!: (result: GitHubDisconnectResponse) => void;
    client.disconnect.mockReturnValueOnce(new Promise(resolve => { resolveDisconnect = resolve; }));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    const first = mountProfileGithub({ client, queryClient });
    await flushPromises();
    expect(first.profileGithub.state.value).toBe("connected");
    first.profileGithub.requestDisconnect();
    const pending = first.confirm.require.mock.calls[0]?.[0].accept();
    first.wrapper.unmount();

    const reopened = mountProfileGithub({ client, queryClient });
    await flushPromises();
    expect(reopened.profileGithub.state.value).toBe("connected");
    expect(client.getConnectionStatus).toHaveBeenCalledTimes(1);
    resolveDisconnect({ disconnected: true, providerRevocation: "confirmed" });
    await pending;
    await flushPromises();

    expect(reopened.profileGithub.state.value).toBe("disconnected");
    expect(client.getConnectionStatus).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: timerKeys.all(scope) });
  });

  it("does not reconcile a late disconnect against a replacement session cache", async () => {
    const queryClient = createTestQueryClient();
    const client = createClientMock();
    client.getConnectionStatus.mockResolvedValue(createConnectedStatus());
    let resolveDisconnect!: (result: GitHubDisconnectResponse) => void;
    client.disconnect.mockReturnValueOnce(new Promise(resolve => { resolveDisconnect = resolve; }));
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    const first = mountProfileGithub({ client, queryClient });
    await flushPromises();
    first.profileGithub.requestDisconnect();
    const pending = first.confirm.require.mock.calls[0]?.[0].accept();
    first.wrapper.unmount();
    queryClient.clear();

    const replacement = mountProfileGithub({ client, queryClient });
    await flushPromises();
    expect(client.getConnectionStatus).toHaveBeenCalledTimes(2);
    resolveDisconnect({ disconnected: true, providerRevocation: "confirmed" });
    await pending;
    await flushPromises();

    expect(client.getConnectionStatus).toHaveBeenCalledTimes(2);
    expect(replacement.profileGithub.state.value).toBe("connected");
    expect(invalidate).not.toHaveBeenCalled();
  });

  it.each(["success", "failure"] as const)(
    "clears disconnect loading on stale %s after same-scope query replacement",
    async (outcome) => {
      const client = createClientMock();
      client.getConnectionStatus.mockResolvedValue(createConnectedStatus());
      let resolveDisconnect!: (result: GitHubDisconnectResponse) => void;
      let rejectDisconnect!: (reason: Error) => void;
      client.disconnect.mockReturnValueOnce(new Promise((resolve, reject) => {
        resolveDisconnect = resolve;
        rejectDisconnect = reject;
      }));
      const { profileGithub, confirm, toast, queryClient } = mountProfileGithub({ client });
      const invalidate = vi.spyOn(queryClient, "invalidateQueries");
      const queryKey = profileGithubKeys.connection(scope);
      await flushPromises();
      profileGithub.requestDisconnect();
      const pending = confirm.require.mock.calls[0]?.[0].accept();
      expect(profileGithub.isDisconnecting.value).toBe(true);

      const originalQuery = queryClient.getQueryCache().find({ queryKey, exact: true });
      queryClient.removeQueries({ queryKey, exact: true });
      const replacement = createConnectedStatus(null);
      queryClient.setQueryData(queryKey, replacement);
      expect(queryClient.getQueryCache().find({ queryKey, exact: true })).not.toBe(originalQuery);

      if (outcome === "success") {
        resolveDisconnect({ disconnected: true, providerRevocation: "unconfirmed" });
      } else {
        rejectDisconnect(new Error("Old disconnect failed"));
      }
      await pending;
      expect(profileGithub.isDisconnecting.value).toBe(false);
      expect(queryClient.getQueryData(queryKey)).toEqual(replacement);
      expect(client.getConnectionStatus).toHaveBeenCalledTimes(1);
      expect(invalidate).not.toHaveBeenCalled();
      expect(toast.add).not.toHaveBeenCalled();
    },
  );

  it("keeps a newer disconnect busy when the older request settles after a scope round-trip", async () => {
    const client = createClientMock();
    client.getConnectionStatus.mockResolvedValue(createConnectedStatus());
    let resolveOld!: (result: GitHubDisconnectResponse) => void;
    let resolveNew!: (result: GitHubDisconnectResponse) => void;
    client.disconnect
      .mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; }))
      .mockReturnValueOnce(new Promise(resolve => { resolveNew = resolve; }));
    const { authStore, profileGithub, confirm, toast, queryClient } = mountProfileGithub({ client });
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await flushPromises();
    profileGithub.requestDisconnect();
    const old = confirm.require.mock.calls[0]?.[0].accept();
    expect(profileGithub.isDisconnecting.value).toBe(true);

    authStore.accessToken = createToken("user-2");
    await flushPromises();
    expect(profileGithub.isDisconnecting.value).toBe(false);
    authStore.accessToken = createToken();
    await flushPromises();
    profileGithub.requestDisconnect();
    const current = confirm.require.mock.calls[1]?.[0].accept();
    expect(client.disconnect).toHaveBeenCalledTimes(2);
    expect(profileGithub.isDisconnecting.value).toBe(true);

    resolveOld({ disconnected: true, providerRevocation: "unconfirmed" });
    await old;
    expect(profileGithub.isDisconnecting.value).toBe(true);
    expect(invalidate).not.toHaveBeenCalled();
    expect(toast.add).not.toHaveBeenCalled();

    resolveNew({ disconnected: true, providerRevocation: "confirmed" });
    await current;
    expect(profileGithub.isDisconnecting.value).toBe(false);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: timerKeys.all(scope) });
  });

  it.each(["different-scope", "same-scope-login", "route-disposal"] as const)(
    "does not send a delayed disconnect confirmation after %s",
    async (transition) => {
      const queryClient = createTestQueryClient();
      const client = createClientMock();
      client.getConnectionStatus.mockResolvedValue(createConnectedStatus());
      const mounted = mountProfileGithub({ client, queryClient });
      await flushPromises();
      mounted.profileGithub.requestDisconnect();
      const confirmation = mounted.confirm.require.mock.calls[0]?.[0];
      expect(confirmation).toBeTruthy();

      if (transition === "different-scope") {
        mounted.authStore.accessToken = createToken("user-2");
      } else if (transition === "same-scope-login") {
        queryClient.clear();
        mounted.authStore.accessToken = null;
        await flushPromises();
        mounted.authStore.accessToken = createToken();
      } else {
        mounted.wrapper.unmount();
      }
      await flushPromises();
      await confirmation.accept();

      expect(client.disconnect).not.toHaveBeenCalled();
    },
  );

  it("accepts the confirmation after an ordinary token rotation in the same session", async () => {
    const client = createClientMock();
    client.getConnectionStatus.mockResolvedValueOnce(createConnectedStatus());
    const mounted = mountProfileGithub({ client });
    await flushPromises();
    mounted.profileGithub.requestDisconnect();
    mounted.authStore.accessToken = createToken().replace(".signature", ".rotated-signature");
    await flushPromises();
    await mounted.confirm.require.mock.calls[0]?.[0].accept();
    expect(client.disconnect).toHaveBeenCalledTimes(1);
  });

});
