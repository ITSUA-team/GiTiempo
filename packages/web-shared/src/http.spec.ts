import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { SessionContextChangedError } from "./auth/session-context-changed-error";
import type { ApiError } from "./http";
import { createAuthenticatedApiClient, DiscardedMutationSuccess, requestJson } from "./http";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status,
  });
}

describe("createAuthenticatedApiClient", () => {
  it.each([
    { retry: false, switchSession: true },
    { retry: true, switchSession: true },
    { retry: false, switchSession: false },
    { retry: true, switchSession: false },
  ])("withholds a successful body if the caller changes while reading it (retry=$retry, session=$switchSession)", async ({
    retry, switchSession,
  }) => {
    let version = 1;
    let token = "original";
    const response = jsonResponse({ id: "private-id" });
    const readBody = response.json.bind(response);
    vi.spyOn(response, "json").mockImplementationOnce(async () => {
      const body: unknown = await readBody();
      if (switchSession) version += 1;
      else token = "different-workspace";
      return body;
    });
    const fetchFn = vi.fn<typeof fetch>();
    if (retry) fetchFn.mockResolvedValueOnce(jsonResponse({}, 401));
    fetchFn.mockResolvedValueOnce(response);
    const client = createAuthenticatedApiClient({
      fetchFn, getSessionVersion: () => version, getToken: () => token,
      onRefreshFailed: vi.fn(),
      refreshAccessToken: async () => (token = "renewed"),
    });

    await expect(client.requestJson({
      method: "POST", path: "/organizations/1/unarchive",
      responseSchema: z.object({ id: z.string() }), reportDiscardedSuccess: true,
    })).rejects.toBeInstanceOf(DiscardedMutationSuccess);
    expect(fetchFn).toHaveBeenCalledTimes(retry ? 2 : 1);
  });

  it.each([
    { session: 2, user: "admin", role: "admin", workspace: "A" },
    { session: 1, user: "other", role: "admin", workspace: "A" },
    { session: 1, user: "admin", role: "member", workspace: "A" },
    { session: 1, user: "admin", role: "admin", workspace: "B" },
  ])("withholds a retried write after a session or scope change ($session, $user, $role, $workspace)", async ({
    session, user, role, workspace,
  }) => {
    const tokenFor = (sub: string, role: string, workspaceId: string, nonce: number) =>
      `header.${btoa(JSON.stringify({ sub, role, workspaceId, nonce }))}.signature`;
    let version = 1;
    let token = tokenFor("admin", "admin", "A", 0);
    const client = createAuthenticatedApiClient({
      fetchFn: vi.fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse({}, 401))
        .mockImplementationOnce(async () => {
          version = session;
          token = tokenFor(user, role, workspace, 2);
          return jsonResponse({ id: "private-id" });
        }),
      getSessionVersion: () => version,
      getToken: () => token,
      onRefreshFailed: vi.fn(),
      refreshAccessToken: async () => (token = tokenFor("admin", "admin", "A", 1)),
    });
    await expect(client.requestJson({
      method: "POST", path: "/tasks", responseSchema: z.object({ id: z.string() }),
      reportDiscardedSuccess: true,
    })).rejects.toBeInstanceOf(DiscardedMutationSuccess);
  });

  it.each([
    { optIn: true, body: '{"id":"private-id"}', confirmed: true },
    { optIn: false, body: '{"id":"private-id"}', confirmed: false },
    { optIn: true, body: '{"id":123}', confirmed: false },
    { optIn: true, body: 'invalid', confirmed: false },
  ])("withholds stale retry payloads and reports only valid opted-in writes ($optIn, $body)", async ({ optIn, body, confirmed }) => {
    let token = "expired";
    const fetchFn = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({}, 401))
      .mockImplementationOnce(async () => {
        token = "another-session";
        return new Response(body);
      });
    const onRefreshFailed = vi.fn();
    const client = createAuthenticatedApiClient({
      fetchFn, getToken: () => token, onRefreshFailed,
      refreshAccessToken: async () => (token = "renewed"),
    });
    const pending = client.requestJson({
      method: "POST", path: "/tasks", responseSchema: z.object({ id: z.string() }),
      reportDiscardedSuccess: optIn,
    });
    await expect(pending).rejects.toBeInstanceOf(SessionContextChangedError);
    if (confirmed) {
      await expect(pending).rejects.toBeInstanceOf(DiscardedMutationSuccess);
    } else {
      await expect(pending).rejects.not.toBeInstanceOf(DiscardedMutationSuccess);
    }
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(onRefreshFailed).not.toHaveBeenCalled();
  });

  it("does not retry or sign out a changed session after a stale refresh", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ message: "Unauthorized" }, 401));
    const onRefreshFailed = vi.fn();
    const changed = new SessionContextChangedError();
    const client = createAuthenticatedApiClient({
      fetchFn,
      getToken: () => "old-access",
      refreshAccessToken: vi.fn(async () => { throw changed; }),
      onRefreshFailed,
    });
    await expect(client.request({ path: "/tasks", method: "POST", body: { title: "old user task" } })).rejects.toBe(changed);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(onRefreshFailed).not.toHaveBeenCalled();
  });

  it("does not refresh a late unauthorized response under a new account", async () => {
    let token = "old-access";
    let respond!: (response: Response) => void;
    const fetchFn = vi.fn(() => new Promise<Response>((resolve) => { respond = resolve; }));
    const refreshAccessToken = vi.fn();
    const onRefreshFailed = vi.fn();
    const client = createAuthenticatedApiClient({ fetchFn, getToken: () => token, refreshAccessToken, onRefreshFailed });
    const rejected = expect(client.request({ path: "/tasks" })).rejects.toBeInstanceOf(SessionContextChangedError);
    token = "new-account-access";
    respond(jsonResponse({ message: "Unauthorized" }, 401));
    await rejected;
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(refreshAccessToken).not.toHaveBeenCalled();
    expect(onRefreshFailed).not.toHaveBeenCalled();
  });

  it("does not sign out a new account when the previous retry is rejected", async () => {
    let token = "old-access";
    let respond!: (response: Response) => void;
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { respond = resolve; }));
    const onRefreshFailed = vi.fn();
    const client = createAuthenticatedApiClient({ fetchFn, getToken: () => token,
      refreshAccessToken: vi.fn(async () => (token = "refreshed-access")), onRefreshFailed });
    const rejected = expect(client.request({ path: "/tasks" })).rejects.toBeInstanceOf(SessionContextChangedError);
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2));
    token = "new-account-access";
    respond(jsonResponse({ message: "Unauthorized" }, 401));
    await rejected;
    expect(onRefreshFailed).not.toHaveBeenCalled();
  });

  it("preserves the app session and does not retry a GitHub authorization failure", async () => {
    const body = {
      code: "github_authorization_required",
      message: "GitHub authorization is required",
    };
    const fetchFn = vi.fn(async () => jsonResponse(body, 401));
    const refreshAccessToken = vi.fn(async () => "fresh-app-token");
    const onRefreshFailed = vi.fn();
    const client = createAuthenticatedApiClient({
      fetchFn,
      getToken: () => "valid-app-token",
      refreshAccessToken,
      onRefreshFailed,
    });

    await expect(client.request({ path: "/github/repos" })).rejects.toMatchObject({
      body,
      code: body.code,
      status: 401,
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(refreshAccessToken).not.toHaveBeenCalled();
    expect(onRefreshFailed).not.toHaveBeenCalled();
  });

  it("preserves a refreshed app session when the retry needs GitHub authorization", async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse({
        code: "github_authorization_required",
        message: "Reconnect GitHub",
      }, 401));
    let token = "expired-app-token";
    const refreshAccessToken = vi.fn(async () => (token = "fresh-app-token"));
    const onRefreshFailed = vi.fn();
    const client = createAuthenticatedApiClient({
      fetchFn,
      getToken: () => token,
      refreshAccessToken,
      onRefreshFailed,
    });

    await expect(client.request({ path: "/github/repos" })).rejects.toMatchObject({
      code: "github_authorization_required",
      message: "Reconnect GitHub",
      status: 401,
    });
    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(onRefreshFailed).not.toHaveBeenCalled();
  });

  it("still expires the app session when its refreshed token is rejected", async () => {
    const onRefreshFailed = vi.fn();
    let token = "expired-app-token";
    const client = createAuthenticatedApiClient({
      fetchFn: vi.fn(async () => jsonResponse({ message: "Unauthorized" }, 401)),
      getToken: () => token,
      refreshAccessToken: vi.fn(async () => (token = "rejected-app-token")),
      onRefreshFailed,
    });

    await expect(client.request({ path: "/protected" })).rejects.toMatchObject({ status: 401 });
    expect(onRefreshFailed).toHaveBeenCalledTimes(1);
  });

  it("preserves response status and code on requestJson failures", async () => {
    const body = {
      code: "time_entry_conflict",
      message: "Stop the timer before updating it",
    };

    await expect(
      requestJson({
        fetchFn: vi.fn(async () =>
          jsonResponse(body, 409),
        ),
        method: "PATCH",
        path: "/time-entries/entry-1",
        responseSchema: z.object({ ok: z.boolean() }),
      }),
    ).rejects.toMatchObject({
      body,
      code: "time_entry_conflict",
      message: "Stop the timer before updating it",
      name: "ApiError",
      status: 409,
    } satisfies Partial<ApiError>);
  });

  it("adds the current bearer token and parses JSON responses", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ ok: true }));
    const apiClient = createAuthenticatedApiClient({
      fetchFn,
      getToken: () => "access-token",
      onRefreshFailed: vi.fn(),
      refreshAccessToken: vi.fn(),
    });

    await expect(
      apiClient.requestJson({
        path: "/protected",
        responseSchema: z.object({ ok: z.boolean() }),
      }),
    ).resolves.toEqual({ ok: true });

    expect(fetchFn).toHaveBeenCalledWith("/protected", {
      body: undefined,
      headers: { Authorization: "Bearer access-token" },
      method: "GET",
    });
  });

  it("refreshes once for concurrent 401 responses and retries requests", async () => {
    let token = "stale-token";
    let refreshResolve!: (_value: string) => void;
    const refreshPromise = new Promise<string>((resolve) => {
      refreshResolve = resolve;
    });
    const refreshAccessToken = vi.fn(async () => {
      token = await refreshPromise;
      return token;
    });
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse({ message: "Unauthorized" }, 401))
      .mockResolvedValueOnce(jsonResponse({ id: 1 }))
      .mockResolvedValueOnce(jsonResponse({ id: 2 }));
    const apiClient = createAuthenticatedApiClient({
      fetchFn,
      getToken: () => token,
      onRefreshFailed: vi.fn(),
      refreshAccessToken,
    });
    const schema = z.object({ id: z.number() });
    const first = apiClient.requestJson({ path: "/one", responseSchema: schema });
    const second = apiClient.requestJson({ path: "/two", responseSchema: schema });

    refreshResolve("fresh-token");

    await expect(Promise.all([first, second])).resolves.toEqual([
      { id: 1 },
      { id: 2 },
    ]);
    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchFn).toHaveBeenNthCalledWith(3, "/one", {
      body: undefined,
      headers: { Authorization: "Bearer fresh-token" },
      method: "GET",
    });
    expect(fetchFn).toHaveBeenNthCalledWith(4, "/two", {
      body: undefined,
      headers: { Authorization: "Bearer fresh-token" },
      method: "GET",
    });
  });

  it("forwards abort signals to fetch requests", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ ok: true }));
    const apiClient = createAuthenticatedApiClient({
      fetchFn,
      getToken: () => "access-token",
      onRefreshFailed: vi.fn(),
      refreshAccessToken: vi.fn(),
    });
    const controller = new AbortController();

    await apiClient.requestJson({
      path: "/protected",
      responseSchema: z.object({ ok: z.boolean() }),
      signal: controller.signal,
    });

    expect(fetchFn).toHaveBeenCalledWith("/protected", {
      body: undefined,
      headers: { Authorization: "Bearer access-token" },
      method: "GET",
      signal: controller.signal,
    });
  });

  it("expires the session when refresh fails", async () => {
    const onRefreshFailed = vi.fn();
    const apiClient = createAuthenticatedApiClient({
      fetchFn: vi.fn(async () => jsonResponse({ message: "Unauthorized" }, 401)),
      getToken: () => "stale-token",
      onRefreshFailed,
      refreshAccessToken: vi.fn(async () => {
        throw new Error("refresh failed");
      }),
    });

    await expect(
      apiClient.requestJson({
        path: "/protected",
        responseSchema: z.object({ ok: z.boolean() }),
      }),
    ).rejects.toThrow("Your session has expired. Please sign in again.");
    expect(onRefreshFailed).toHaveBeenCalledTimes(1);
  });

  it("preserves response status on authenticated request failures", async () => {
    const apiClient = createAuthenticatedApiClient({
      fetchFn: vi.fn(async () => jsonResponse({ message: "No scope" }, 403)),
      getToken: () => "access-token",
      onRefreshFailed: vi.fn(),
      refreshAccessToken: vi.fn(),
    });

    await expect(
      apiClient.requestJson({
        path: "/protected",
        responseSchema: z.object({ ok: z.boolean() }),
      }),
    ).rejects.toMatchObject({
      message: "No scope",
      name: "ApiError",
      status: 403,
    } satisfies Partial<ApiError>);
  });
});
