import type { GitHubProject } from "@gitiempo/shared";
import { ApiError } from "@gitiempo/web-shared/http";
import { describe, expect, it, vi } from "vitest";

import type { TimeEntriesClient } from "@/services/time-entries-client";
import { createTestQueryClient } from "@/test/query-client";

import {
  loadGitHubProjectIssues,
  loadOrganizationGitHubProjects,
} from "./timer-github-projects";
import { timerGithubKeys } from "./query-keys";
import { prefetchTimerOptions, TIMER_OPTIONS_STALE_TIME } from "./timer-options-cache";

function project(
  title: string,
  number: number,
  state: "open" | "closed" = "open",
): GitHubProject {
  return {
    id: `PVT_${title}`,
    number,
    title,
    owner: "ITSUA-team",
    state,
    description: null,
    url: `https://github.com/orgs/ITSUA-team/projects/${number}`,
    updatedAt: "2026-08-03T10:00:00.000Z",
  };
}

function issueItem(
  fullName: string,
  number: number,
  title: string,
  isArchived = false,
) {
  const [owner, name] = fullName.split("/");

  return {
    projectItemId: `PVTI_${number}`,
    isArchived,
    issue: {
      id: `issue-${number}`,
      nodeId: null,
      repository: { owner: owner!, name: name!, fullName },
      number,
      title,
      state: "open" as const,
      url: `https://github.com/${fullName}/issues/${number}`,
      updatedAt: "2026-08-03T10:00:00.000Z",
    },
  };
}

function ownersResponse(logins: string[]) {
  return {
    items: [
      {
        login: "akholod",
        label: "akholod",
        type: "personal" as const,
        avatarUrl: null,
        url: null,
      },
      ...logins.map((login) => ({
        login,
        label: login,
        type: "organization" as const,
        avatarUrl: null,
        url: null,
      })),
    ],
  };
}

function projectsResponse(
  items: GitHubProject[],
  nextPageToken: string | null = null,
) {
  return {
    items,
    pagination: { hasNextPage: nextPageToken !== null, limit: 50, nextPageToken },
  };
}

function issuesResponse(
  items: ReturnType<typeof issueItem>[],
  options: { draftIssues?: number; nextPageToken?: string | null } = {},
) {
  return {
    items,
    pagination: {
      hasNextPage: (options.nextPageToken ?? null) !== null,
      limit: 30,
      nextPageToken: options.nextPageToken ?? null,
    },
    skipped: {
      pullRequests: 0,
      draftIssues: options.draftIssues ?? 0,
      redacted: 0,
      unknown: 0,
    },
  };
}

function clientMock(
  overrides: Partial<
    Pick<
      TimeEntriesClient,
      "listGitHubOwners" | "listGitHubProjects" | "listGitHubProjectIssues"
    >
  >,
): TimeEntriesClient {
  return {
    listVisibleProjects: vi.fn().mockResolvedValue([]),
    listGitHubOwners:
      overrides.listGitHubOwners ?? vi.fn().mockResolvedValue({ items: [] }),
    listGitHubProjects:
      overrides.listGitHubProjects ??
      vi.fn().mockResolvedValue(projectsResponse([])),
    listGitHubProjectIssues:
      overrides.listGitHubProjectIssues ??
      vi.fn().mockResolvedValue(issuesResponse([])),
  } as unknown as TimeEntriesClient;
}

describe("loadOrganizationGitHubProjects", () => {
  it("lists open organization projects and ignores the personal owner", async () => {
    const listGitHubProjects = vi
      .fn()
      .mockResolvedValue(
        projectsResponse([project("GiTimpo", 7), project("Krvn", 9)]),
      );
    const client = clientMock({
      listGitHubOwners: vi
        .fn()
        .mockResolvedValue(ownersResponse(["ITSUA-team"])),
      listGitHubProjects,
    });

    const result = await loadOrganizationGitHubProjects({ client });

    expect(listGitHubProjects).toHaveBeenCalledTimes(1);
    expect(listGitHubProjects).toHaveBeenCalledWith(
      "ITSUA-team",
      expect.objectContaining({ limit: 50 }),
    );
    expect(result.availability).toBe("available");
    expect(result.projects.map((p) => p.title)).toEqual(["GiTimpo", "Krvn"]);
  });

  it("drops closed projects", async () => {
    const client = clientMock({
      listGitHubOwners: vi
        .fn()
        .mockResolvedValue(ownersResponse(["ITSUA-team"])),
      listGitHubProjects: vi
        .fn()
        .mockResolvedValue(
          projectsResponse([
            project("GiTimpo", 7),
            project("Archived board", 3, "closed"),
          ]),
        ),
    });

    const result = await loadOrganizationGitHubProjects({ client });

    expect(result.projects.map((p) => p.title)).toEqual(["GiTimpo"]);
  });

  it("reports a missing GitHub connection rather than a failure", async () => {
    const client = clientMock({
      listGitHubOwners: vi
        .fn()
        .mockRejectedValue(
          new ApiError("GitHub connection not found", { status: 404 }),
        ),
    });

    const result = await loadOrganizationGitHubProjects({ client });

    expect(result.availability).toBe("no-connection");
    expect(result.errorMessage).toBeNull();
  });

  it("reports an approved-organization-free workspace separately", async () => {
    const client = clientMock({
      listGitHubOwners: vi.fn().mockResolvedValue(ownersResponse([])),
    });

    const result = await loadOrganizationGitHubProjects({ client });

    expect(result.availability).toBe("no-organization");
  });

  it("keeps a request failure distinct from an empty list", async () => {
    const client = clientMock({
      listGitHubOwners: vi
        .fn()
        .mockResolvedValue(ownersResponse(["ITSUA-team"])),
      listGitHubProjects: vi
        .fn()
        .mockRejectedValue(new Error("GitHub is temporarily unavailable")),
    });

    await expect(loadOrganizationGitHubProjects({ client })).rejects.toThrow(
      "GitHub is temporarily unavailable",
    );
  });

  it("stops at the page cap and reports truncation", async () => {
    const listGitHubProjects = vi
      .fn()
      .mockResolvedValue(projectsResponse([project("GiTimpo", 7)], "next"));
    const client = clientMock({
      listGitHubOwners: vi
        .fn()
        .mockResolvedValue(ownersResponse(["ITSUA-team"])),
      listGitHubProjects,
    });

    const result = await loadOrganizationGitHubProjects({ client });

    expect(listGitHubProjects).toHaveBeenCalledTimes(3);
    expect(result.isTruncated).toBe(true);
  });
});

describe("loadGitHubProjectIssues", () => {
  it("maps project items to trackable issues carrying their repository", async () => {
    const client = clientMock({
      listGitHubProjectIssues: vi
        .fn()
        .mockResolvedValue(
          issuesResponse([
            issueItem("ITSUA-team/GiTiempo", 343, "Timer pulls projects"),
          ]),
        ),
    });

    const result = await loadGitHubProjectIssues({
      client,
      githubProjectId: "PVT_GiTimpo",
    });

    expect(result.issues).toEqual([
      {
        githubIssue: {
          githubRepo: "ITSUA-team/GiTiempo",
          issueNumber: 343,
        },
        issueTitle: "Timer pulls projects",
        updatedAt: "2026-08-03T10:00:00.000Z",
      },
    ]);
  });

  it("requests only open issues", async () => {
    const listGitHubProjectIssues = vi
      .fn()
      .mockResolvedValue(issuesResponse([]));
    const client = clientMock({ listGitHubProjectIssues });

    await loadGitHubProjectIssues({
      client,
      githubProjectId: "PVT_GiTimpo",
    });

    expect(listGitHubProjectIssues).toHaveBeenCalledWith(
      "PVT_GiTimpo",
      expect.objectContaining({ state: "open" }),
    );
  });

  it("reports draft items a board holds instead of hiding them", async () => {
    const client = clientMock({
      listGitHubProjectIssues: vi
        .fn()
        .mockResolvedValue(issuesResponse([], { draftIssues: 4 })),
    });

    const result = await loadGitHubProjectIssues({
      client,
      githubProjectId: "PVT_TestProjectWithoutRepository",
    });

    expect(result.issues).toEqual([]);
    expect(result.draftCount).toBe(4);
    expect(result.errorMessage).toBeNull();
  });

  it("skips archived project items", async () => {
    const client = clientMock({
      listGitHubProjectIssues: vi.fn().mockResolvedValue(
        issuesResponse([
          issueItem("ITSUA-team/GiTiempo", 1, "Live"),
          issueItem("ITSUA-team/GiTiempo", 2, "Archived", true),
        ]),
      ),
    });

    const result = await loadGitHubProjectIssues({
      client,
      githubProjectId: "PVT_GiTimpo",
    });

    expect(result.issues.map((i) => i.issueTitle)).toEqual(["Live"]);
  });

  it("keeps a request failure distinct from a board with no issues", async () => {
    const client = clientMock({
      listGitHubProjectIssues: vi
        .fn()
        .mockRejectedValue(new Error("Project items unavailable")),
    });

    await expect(loadGitHubProjectIssues({
      client,
      githubProjectId: "PVT_GiTimpo",
    })).rejects.toThrow("Project items unavailable");
  });
});

describe("timer GitHub query recovery", () => {
  const scope = { userId: "user", workspaceId: "workspace" };

  it.each(["owners", "boards"] as const)(
    "retries a failed %s prefetch on opening the picker and reuses only successful results",
    async (resource) => {
      const queryClient = createTestQueryClient();
      const unavailable = new ApiError("Temporarily unavailable", { status: 503 });
      const listGitHubOwners = vi.fn().mockResolvedValue(ownersResponse(["ITSUA-team"]));
      const listGitHubProjects = vi.fn().mockResolvedValue(projectsResponse([project("Board", 7)]));
      const failingRead = resource === "owners" ? listGitHubOwners : listGitHubProjects;
      failingRead.mockRejectedValueOnce(unavailable);
      const client = clientMock({ listGitHubOwners, listGitHubProjects });
      const queryKey = timerGithubKeys.boards(scope);

      try {
        await prefetchTimerOptions({ client, queryClient, scope });
        expect(queryClient.getQueryState(queryKey)?.status).toBe("error");
        expect(queryClient.getQueryData(queryKey)).toBeUndefined();
        expect(failingRead).toHaveBeenCalledTimes(1);

        const options = {
          queryKey,
          queryFn: () => loadOrganizationGitHubProjects({ client }),
          staleTime: TIMER_OPTIONS_STALE_TIME,
        };
        const recovered = await queryClient.fetchQuery(options);
        expect(recovered.projects.map(({ title }) => title)).toEqual(["Board"]);
        expect(queryClient.getQueryState(queryKey)?.status).toBe("success");
        expect(await queryClient.fetchQuery(options)).toBe(recovered);
        expect(failingRead).toHaveBeenCalledTimes(2);
      } finally {
        queryClient.clear();
      }
    },
  );

  it("retries a failed board issues request on reselection and reuses the recovered response", async () => {
    const queryClient = createTestQueryClient();
    const githubProjectId = "PVT_Board";
    const listGitHubProjectIssues = vi.fn()
      .mockRejectedValueOnce(new ApiError("Temporarily unavailable", { status: 503 }))
      .mockResolvedValue(issuesResponse([issueItem("ITSUA-team/GiTiempo", 7, "Recovered issue")]));
    const client = clientMock({ listGitHubProjectIssues });
    const options = {
      queryKey: timerGithubKeys.boardIssues(scope, githubProjectId),
      queryFn: () => loadGitHubProjectIssues({ client, githubProjectId }),
      staleTime: TIMER_OPTIONS_STALE_TIME,
    };

    try {
      await expect(queryClient.fetchQuery(options)).rejects.toThrow("Temporarily unavailable");
      expect(queryClient.getQueryState(options.queryKey)?.status).toBe("error");
      expect(queryClient.getQueryData(options.queryKey)).toBeUndefined();
      const recovered = await queryClient.fetchQuery(options);
      expect(recovered.issues.map(({ issueTitle }) => issueTitle)).toEqual(["Recovered issue"]);
      expect(await queryClient.fetchQuery(options)).toBe(recovered);
      expect(listGitHubProjectIssues).toHaveBeenCalledTimes(2);
    } finally {
      queryClient.clear();
    }
  });
});

