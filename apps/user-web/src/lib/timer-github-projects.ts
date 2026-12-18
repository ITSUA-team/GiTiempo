import type {
  GitHubProject,
  GitHubProjectIssueItem,
  SyncedGitHubIssue,
} from "@gitiempo/shared";
import { getErrorMessage } from "@gitiempo/web-shared";
import { isApiErrorStatus } from "@gitiempo/web-shared/http";

import type { TimeEntriesClient } from "@/services/time-entries-client";

const PROJECT_PAGE_SIZE = 50;
const MAX_PROJECT_OPTION_COUNT = 50;
const MAX_PROJECT_PAGES = 3;
const ISSUE_PAGE_SIZE = 30;
const MAX_ISSUE_OPTION_COUNT = 50;
const MAX_ISSUE_PAGES = 5;

export type GitHubProjectAvailability =
  | "available"
  | "no-connection"
  | "no-organization";

export interface GitHubProjectListResult {
  availability: GitHubProjectAvailability;
  errorMessage: string | null;
  isTruncated: boolean;
  projects: GitHubProject[];
}

export interface GitHubProjectIssueOption {
  githubIssue: SyncedGitHubIssue;
  issueTitle: string;
  updatedAt: string;
}

export interface GitHubProjectIssueResult {
  draftCount: number;
  errorMessage: string | null;
  isTruncated: boolean;
  issues: GitHubProjectIssueOption[];
}

const EMPTY_PROJECTS: GitHubProjectListResult = {
  availability: "available",
  errorMessage: null,
  isTruncated: false,
  projects: [],
};

interface GitHubReadContext {
  signal?: AbortSignal;
  isCurrentScope?: () => boolean;
}

function assertGitHubReadCurrent(context: GitHubReadContext): void {
  context.signal?.throwIfAborted();
  if (context.isCurrentScope?.() === false) {
    throw new DOMException("The authenticated scope changed.", "AbortError");
  }
}

export async function loadOrganizationGitHubProjects(input: {
  client: TimeEntriesClient;
} & GitHubReadContext): Promise<GitHubProjectListResult> {
  let owners;

  try {
    assertGitHubReadCurrent(input);
    owners = await input.client.listGitHubOwners();
    assertGitHubReadCurrent(input);
  } catch (error) {
    assertGitHubReadCurrent(input);
    if (isApiErrorStatus(error, [404])) {
      return { ...EMPTY_PROJECTS, availability: "no-connection" };
    }

    return { ...EMPTY_PROJECTS, errorMessage: getErrorMessage(error) };
  }

  const organizations = owners.items.filter(
    (owner) => owner.type === "organization",
  );

  if (organizations.length === 0) {
    return { ...EMPTY_PROJECTS, availability: "no-organization" };
  }

  const projects: GitHubProject[] = [];
  let isTruncated = false;

  try {
    for (const organization of organizations) {
      let pageToken: string | undefined = undefined;
      let pagesLoaded = 0;

      do {
        assertGitHubReadCurrent(input);
        const response = await input.client.listGitHubProjects(
          organization.login,
          {
            limit: PROJECT_PAGE_SIZE,
            ...(pageToken ? { pageToken } : {}),
          },
        );
        assertGitHubReadCurrent(input);

        for (const project of response.items) {
          if (project.state !== "open") {
            continue;
          }

          projects.push(project);
        }

        pagesLoaded += 1;
        const hasMore = response.pagination.nextPageToken !== null;
        const reachedCap =
          projects.length >= MAX_PROJECT_OPTION_COUNT ||
          pagesLoaded >= MAX_PROJECT_PAGES;

        if (reachedCap) {
          isTruncated = isTruncated || hasMore;
          pageToken = undefined;
        } else {
          pageToken = response.pagination.nextPageToken ?? undefined;
        }
      } while (pageToken !== undefined);

      if (projects.length >= MAX_PROJECT_OPTION_COUNT) {
        isTruncated = true;
        break;
      }
    }
  } catch (error) {
    assertGitHubReadCurrent(input);
    return { ...EMPTY_PROJECTS, errorMessage: getErrorMessage(error) };
  }

  return {
    availability: "available",
    errorMessage: null,
    isTruncated,
    projects: projects.slice(0, MAX_PROJECT_OPTION_COUNT),
  };
}

export async function loadGitHubProjectIssues(input: {
  client: TimeEntriesClient;
  githubProjectId: string;
} & GitHubReadContext): Promise<GitHubProjectIssueResult> {
  const issues: GitHubProjectIssueOption[] = [];
  let draftCount = 0;
  let isTruncated = false;

  try {
    let pageToken: string | undefined = undefined;
    let pagesLoaded = 0;

    do {
      assertGitHubReadCurrent(input);
      const response = await input.client.listGitHubProjectIssues(
        input.githubProjectId,
        {
          limit: ISSUE_PAGE_SIZE,
          ...(pageToken ? { pageToken } : {}),
          state: "open",
        },
      );
      assertGitHubReadCurrent(input);

      draftCount += response.skipped.draftIssues;

      for (const item of response.items) {
        if (item.isArchived) {
          continue;
        }

        issues.push(toIssueOption(item));
      }

      pagesLoaded += 1;
      const hasMore = response.pagination.nextPageToken !== null;
      const reachedCap =
        issues.length >= MAX_ISSUE_OPTION_COUNT ||
        pagesLoaded >= MAX_ISSUE_PAGES;

      if (reachedCap) {
        isTruncated = isTruncated || hasMore;
        pageToken = undefined;
      } else {
        pageToken = response.pagination.nextPageToken ?? undefined;
      }
    } while (pageToken !== undefined);
  } catch (error) {
    assertGitHubReadCurrent(input);
    return {
      draftCount: 0,
      errorMessage: getErrorMessage(error),
      isTruncated: false,
      issues: [],
    };
  }

  return {
    draftCount,
    errorMessage: null,
    isTruncated,
    issues: issues.slice(0, MAX_ISSUE_OPTION_COUNT),
  };
}

function toIssueOption(item: GitHubProjectIssueItem): GitHubProjectIssueOption {
  return {
    githubIssue: {
      githubRepo: item.issue.repository.fullName,
      issueNumber: item.issue.number,
    },
    issueTitle: item.issue.title,
    updatedAt: item.issue.updatedAt,
  };
}

