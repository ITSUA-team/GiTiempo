import type {
  GitHubRepositoryIssueListResponse,
  ProjectResponse,
  SyncedGitHubIssue,
  TaskResponse,
} from "@gitiempo/shared";
import { getErrorMessage } from "@gitiempo/web-shared";
import { isApiErrorStatus } from "@gitiempo/web-shared/http";
import type { QueryClient } from "@tanstack/vue-query";

import {
  timerGithubKeys,
  type UserServerStateScope,
} from "@/lib/query-keys";
import { TIMER_OPTIONS_STALE_TIME } from "@/lib/timer-options-cache";
import type { TimeEntriesClient } from "@/services/time-entries-client";

const PROJECT_GITHUB_ISSUE_PAGE_SIZE = 30;
const MAX_PROJECT_GITHUB_ISSUE_OPTION_COUNT = 30;
const MAX_PROJECT_GITHUB_ISSUE_PAGES = 5;

export interface UnsyncedProjectGitHubIssue {
  githubIssue: SyncedGitHubIssue;
  issueTitle: string;
  projectId: string;
  updatedAt: string;
}

export interface UnsyncedProjectGitHubIssueResult {
  errorMessage: string | null;
  issues: UnsyncedProjectGitHubIssue[];
}

export interface AppendedProjectTaskOptionsResult<TTaskOption> {
  errorMessage: string | null;
  taskOptions: TTaskOption[];
}

export type ProjectGitHubIssuePageFetcher = (input: {
  pageToken: string | undefined;
  projectId: string;
}) => Promise<GitHubRepositoryIssueListResponse>;

interface AppendUnsyncedProjectGitHubIssueOptionsInput<TTaskOption> {
  client: TimeEntriesClient;
  fetchPage?: ProjectGitHubIssuePageFetcher;
  knownSyncedGitHubIssues?: SyncedGitHubIssue[];
  localTaskOptions: TTaskOption[];
  localTasks: TaskResponse[];
  hasKnownGitHubIssueSource?: boolean;
  project: Pick<ProjectResponse, "accessScope" | "id" | "source" | "referenceProvenance"> | null;
  mapGitHubIssue(issue: UnsyncedProjectGitHubIssue): TTaskOption;
}

export function createProjectGitHubIssuePageFetcher(
  client: TimeEntriesClient,
): ProjectGitHubIssuePageFetcher {
  return ({ pageToken, projectId }) =>
    client.listProjectGitHubIssues(projectId, {
      limit: PROJECT_GITHUB_ISSUE_PAGE_SIZE,
      ...(pageToken ? { pageToken } : {}),
      state: "open",
    });
}

export function fetchCachedProjectGitHubIssuePage(input: {
  client: TimeEntriesClient;
  page: Parameters<ProjectGitHubIssuePageFetcher>[0];
  queryClient: QueryClient;
  scope: UserServerStateScope;
}): ReturnType<ProjectGitHubIssuePageFetcher> {
  return input.queryClient.fetchQuery({
    queryKey: timerGithubKeys.repositoryIssuePage(
      input.scope,
      input.page.projectId,
      input.page.pageToken ?? null,
    ),
    queryFn: () => createProjectGitHubIssuePageFetcher(input.client)(input.page),
    staleTime: TIMER_OPTIONS_STALE_TIME,
  });
}

export function supportsProjectGitHubIssueSuggestions(
  project: Pick<ProjectResponse, "accessScope" | "source" | "referenceProvenance"> | null,
  localTasks: Pick<TaskResponse, "githubIssue">[],
): boolean {
  if (project === null || project.accessScope !== "project") {
    return false;
  }

  // Extension-created projects (user-supplied provenance) were never verified
  // against the GitHub API and may belong to an organization that restricts
  // OAuth access. Skip the live issues fetch entirely for those projects.
  if (
    project.source === "github" &&
    project.referenceProvenance === "user-supplied"
  ) {
    return false;
  }

  return (
    project.source === "github" ||
    localTasks.some((task) => task.githubIssue !== null)
  );
}

export async function loadUnsyncedProjectGitHubIssues(input: {
  client: TimeEntriesClient;
  fetchPage?: ProjectGitHubIssuePageFetcher;
  knownSyncedGitHubIssues?: SyncedGitHubIssue[];
  localTasks: TaskResponse[];
  projectId: string;
}): Promise<UnsyncedProjectGitHubIssueResult> {
  const fetchPage =
    input.fetchPage ?? createProjectGitHubIssuePageFetcher(input.client);

  try {
    const issues: UnsyncedProjectGitHubIssue[] = [];
    const syncedLocalIssues = new Set(
      [
        ...input.localTasks.map((task) => task.githubIssue),
        ...(input.knownSyncedGitHubIssues ?? []),
      ]
        .filter((issue): issue is SyncedGitHubIssue => issue !== null)
        .map(toGitHubIssueKey),
    );
    let pageToken: string | undefined = undefined;
    let pagesLoaded = 0;

    do {
      const response = await fetchPage({
        pageToken,
        projectId: input.projectId,
      });

      for (const issue of response.items) {
        const issueKey = toRepositoryIssueKey(issue);

        if (syncedLocalIssues.has(issueKey)) {
          continue;
        }

        issues.push({
          githubIssue: {
            githubRepo: issue.repository.fullName,
            issueNumber: issue.number,
          },
          issueTitle: issue.title,
          projectId: input.projectId,
          updatedAt: issue.updatedAt,
        });

        if (issues.length >= MAX_PROJECT_GITHUB_ISSUE_OPTION_COUNT) {
          break;
        }
      }

      pagesLoaded += 1;
      pageToken =
        issues.length < MAX_PROJECT_GITHUB_ISSUE_OPTION_COUNT &&
        pagesLoaded < MAX_PROJECT_GITHUB_ISSUE_PAGES
          ? (response.pagination.nextPageToken ?? undefined)
          : undefined;
    } while (pageToken !== undefined);

    return { errorMessage: null, issues };
  } catch (error) {
    // A 404 from this endpoint means the repository is not browsable — the
    // organization is not allow-listed, restricts OAuth access, or the repo
    // was deleted. That is a permanent "no issues available" state, not a
    // transient error worth surfacing to the user.
    if (isApiErrorStatus(error, [404])) {
      return { errorMessage: null, issues: [] };
    }
    return {
      errorMessage: getErrorMessage(error),
      issues: [],
    };
  }
}

export async function appendUnsyncedProjectGitHubIssueOptions<TTaskOption>(
  input: AppendUnsyncedProjectGitHubIssueOptionsInput<TTaskOption>,
): Promise<AppendedProjectTaskOptionsResult<TTaskOption>> {
  const project = input.project;

  if (
    project === null ||
    project.accessScope !== "project" ||
    (!input.hasKnownGitHubIssueSource &&
      !supportsProjectGitHubIssueSuggestions(project, input.localTasks))
  ) {
    return {
      errorMessage: null,
      taskOptions: input.localTaskOptions,
    };
  }

  const { errorMessage, issues } = await loadUnsyncedProjectGitHubIssues({
    client: input.client,
    ...(input.fetchPage ? { fetchPage: input.fetchPage } : {}),
    knownSyncedGitHubIssues: input.knownSyncedGitHubIssues,
    localTasks: input.localTasks,
    projectId: project.id,
  });

  return {
    errorMessage,
    taskOptions: [
      ...input.localTaskOptions,
      ...issues.map((issue) => input.mapGitHubIssue(issue)),
    ],
  };
}

// Case-insensitive: GitHub owner/repo identity ignores casing (github.com
// treats "ITSUA-team" and "itsua-team" as the same owner), and the backend
// dedupes GitHub refs the same way via lower(external_key). Comparing
// case-sensitively here surfaced an already-synced issue as unsynced whenever
// its stored casing differed from the casing GitHub's issue list returns;
// re-selecting it then just returned the existing task without repairing the
// ref, so it stayed "unsynced" forever. Only the comparison key is lowercased —
// the issue's real casing is preserved for display and task creation.
function toGitHubIssueKey(issue: SyncedGitHubIssue): string {
  return `${issue.githubRepo}#${issue.issueNumber}`.toLowerCase();
}

function toRepositoryIssueKey(
  issue: GitHubRepositoryIssueListResponse["items"][number],
): string {
  return `${issue.repository.fullName}#${issue.number}`.toLowerCase();
}
