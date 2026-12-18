import type { TimeEntryListQuery } from "@gitiempo/shared";

export interface UserServerStateScope {
  role?: string | null;
  userId?: string | null;
  workspaceId?: string | null;
}

type QueryKey = readonly unknown[];
type ProjectTaskAccessScope = "project" | "own-time" | null | undefined;

export interface EligibleLastEntryRefreshWave {
  /**
   * A wave may reuse dependency results only after its one authoritative
   * current-timer refresh. Any additional current-timer update invalidates
   * reuse so the eligibility resolver performs its own reads.
   */
  currentRawDataUpdateCount: number;
  authoritativeReadRevision: number;
  waveId: number;
  queryVersions: Record<string, number>;
  preexistingFetches?: Record<string, Promise<unknown>>;
  capturesAllDependencies?: boolean;
}

function normalizeString(value: string | null | undefined): string | null {
  const next = value?.trim();
  return next ? next : null;
}

function normalizeScope(scope: UserServerStateScope = {}) {
  const role = normalizeString(scope.role);
  return {
    ...(role ? { role } : {}),
    userId: normalizeString(scope.userId),
    workspaceId: normalizeString(scope.workspaceId),
  };
}

export function getScopeKey(scope: UserServerStateScope = {}): string {
  return JSON.stringify(normalizeScope(scope));
}

export function normalizeTimeEntryListQuery(
  query: Partial<TimeEntryListQuery> = {},
) {
  return {
    dateFrom: query.dateFrom ?? null,
    dateTo: query.dateTo ?? null,
    limit: query.limit ?? null,
    page: query.page ?? null,
    projectId: query.projectId ?? null,
    search: query.search ?? null,
    taskId: query.taskId ?? null,
  };
}

export type NormalizedTimeEntryListQuery = ReturnType<
  typeof normalizeTimeEntryListQuery
>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function readVisibleProjectsQueryKey(queryKey: QueryKey): UserServerStateScope | null {
  const [app, scope, feature, resource] = queryKey;
  if (
    queryKey.length !== 4 ||
    app !== "user-web" || feature !== "projects" || resource !== "visible-projects" ||
    !isRecord(scope)
  ) return null;

  return scope as UserServerStateScope;
}

export function readProjectTasksQueryKey(queryKey: QueryKey): {
  scope: UserServerStateScope;
  projectId: string;
  accessScope: ProjectTaskAccessScope;
} | null {
  const [app, scope, feature, resource, projectId, accessScope] = queryKey;
  if (
    queryKey.length !== 6 ||
    app !== "user-web" || feature !== "projects" || resource !== "project-tasks" ||
    !isRecord(scope) || typeof projectId !== "string" ||
    (accessScope !== "project" && accessScope !== "own-time" && accessScope !== null && accessScope !== undefined)
  ) return null;

  return { scope: scope as UserServerStateScope, projectId, accessScope };
}

export function readProjectTaskDetailQueryKey(queryKey: QueryKey) {
  const [app, scope, feature, resource, taskId] = queryKey;
  if (
    queryKey.length !== 5 ||
    app !== "user-web" || feature !== "projects" || resource !== "task" ||
    !isRecord(scope) || typeof taskId !== "string"
  ) return null;

  return { scope: scope as UserServerStateScope, taskId };
}

export function readTimeEntryListQueryKey(
  queryKey: QueryKey,
): NormalizedTimeEntryListQuery | null {
  const [, , feature, queryType, maybeQuery] = queryKey;

  if (
    feature !== "time-entries" ||
    (queryType !== "list" && queryType !== "list-all") ||
    !isRecord(maybeQuery)
  ) {
    return null;
  }

  return normalizeTimeEntryListQuery(maybeQuery as Partial<TimeEntryListQuery>);
}

export const profileGithubKeys = {
  connection: (scope: UserServerStateScope) =>
    ["user-web", normalizeScope(scope), "profile-github", "connection"] as const,
};

export const timeEntriesKeys = {
  all: (scope?: UserServerStateScope) =>
    ["user-web", normalizeScope(scope), "time-entries"] as const,
  allList: (scope: UserServerStateScope, query?: Partial<TimeEntryListQuery>) =>
    [
      ...timeEntriesKeys.all(scope),
      "list-all",
      normalizeTimeEntryListQuery(query),
    ] as const,
  detail: (scope: UserServerStateScope, entryId: string | null | undefined) =>
    [
      ...timeEntriesKeys.all(scope),
      "detail",
      normalizeString(entryId),
    ] as const,
  list: (scope: UserServerStateScope, query?: Partial<TimeEntryListQuery>) =>
    [
      ...timeEntriesKeys.all(scope),
      "list",
      normalizeTimeEntryListQuery(query),
    ] as const,
};

export const timerKeys = {
  all: (scope?: UserServerStateScope) =>
    ["user-web", normalizeScope(scope), "top-bar-timer"] as const,
  currentRaw: (scope: UserServerStateScope) =>
    [...timerKeys.all(scope), "current", "raw"] as const,
  current: (scope: UserServerStateScope) =>
    [...timerKeys.all(scope), "current"] as const,
  eligibleLastEntry: (
    scope: UserServerStateScope,
    query?: Partial<TimeEntryListQuery>,
  ) =>
    [
      ...timerKeys.all(scope),
      "eligible-last-entry",
      normalizeTimeEntryListQuery(query),
    ] as const,
  eligibleLastEntryAll: (scope: UserServerStateScope) =>
    [...timerKeys.all(scope), "eligible-last-entry"] as const,
  eligibleLastEntryWave: (scope: UserServerStateScope) =>
    [...timerKeys.all(scope), "eligible-last-entry-wave"] as const,
  projectTaskOptions: (
    scope: UserServerStateScope,
    projectId: string | null | undefined,
    accessScope: ProjectTaskAccessScope = null,
  ) =>
    [
      ...timerKeys.all(scope),
      "project-task-options",
      normalizeString(projectId),
      accessScope,
    ] as const,
  projectTaskOptionsAll: (
    scope: UserServerStateScope,
    projectId: string | null | undefined,
  ) =>
    [
      ...timerKeys.all(scope),
      "project-task-options",
      normalizeString(projectId),
    ] as const,
};

export const timerGithubKeys = {
  all: (scope?: UserServerStateScope) =>
    ["user-web", normalizeScope(scope), "top-bar-timer-github"] as const,
  boardIssues: (
    scope: UserServerStateScope,
    githubProjectId: string | null | undefined,
  ) =>
    [
      ...timerGithubKeys.all(scope),
      "board-issues",
      normalizeString(githubProjectId),
    ] as const,
  boards: (scope: UserServerStateScope) =>
    [...timerGithubKeys.all(scope), "boards"] as const,
  owners: (scope: UserServerStateScope) =>
    [...timerGithubKeys.all(scope), "owners"] as const,
  repositoryIssuePagesAll: (
    scope: UserServerStateScope,
    projectId: string | null | undefined,
  ) =>
    [
      ...timerGithubKeys.all(scope),
      "repository-issue-page",
      normalizeString(projectId),
    ] as const,
  repositoryIssuePage: (
    scope: UserServerStateScope,
    projectId: string | null | undefined,
    pageToken: string | null | undefined,
  ) =>
    [
      ...timerGithubKeys.repositoryIssuePagesAll(scope, projectId),
      normalizeString(pageToken),
    ] as const,
};

export const userProjectsKeys = {
  // Visibility transitions belong to the session, independently of project
  // collection invalidation and the normal route cache lifetime.
  visibilityHistory: (scope: UserServerStateScope) =>
    ["user-web", normalizeScope(scope), "project-visibility-history"] as const,
  all: (scope?: UserServerStateScope) =>
    ["user-web", normalizeScope(scope), "projects"] as const,
  taskLookupAccess: (scope: UserServerStateScope) =>
    ["user-web", normalizeScope(scope), "task-lookup-access"] as const,
  taskDetail: (scope: UserServerStateScope, taskId: string | null) =>
    [...userProjectsKeys.all(scope), "task", taskId] as const,
  projectTasks: (
    scope: UserServerStateScope,
    projectId: string | null | undefined,
    accessScope: ProjectTaskAccessScope,
  ) =>
    [
      ...userProjectsKeys.all(scope),
      "project-tasks",
      normalizeString(projectId),
      accessScope,
    ] as const,
  projectTasksAll: (
    scope: UserServerStateScope,
    projectId: string | null | undefined,
  ) =>
    [
      ...userProjectsKeys.all(scope),
      "project-tasks",
      normalizeString(projectId),
    ] as const,
  visibleProjects: (scope: UserServerStateScope) =>
    [...userProjectsKeys.all(scope), "visible-projects"] as const,
};

export const userMutationInvalidationKeys = {
  afterTaskMutation(
    scope: UserServerStateScope,
    projectId: string,
    refreshCurrentTimer = true,
  ): QueryKey[] {
    const keys: QueryKey[] = [
      userProjectsKeys.projectTasksAll(scope, projectId),
      timerKeys.projectTaskOptionsAll(scope, projectId),
    ];

    if (refreshCurrentTimer) {
      keys.push(timerKeys.current(scope));
    }

    return keys;
  },
  afterTimeEntryMutation(
    scope: UserServerStateScope,
    projectIds: readonly string[] = [],
    hasUnknownProject = false,
  ): QueryKey[] {
    const keys: QueryKey[] = [
      timeEntriesKeys.all(scope),
      timerKeys.current(scope),
      timerKeys.eligibleLastEntryAll(scope),
      userProjectsKeys.visibleProjects(scope),
    ];

    if (hasUnknownProject) {
      keys.push(userProjectsKeys.all(scope), timerKeys.all(scope));
    } else {
      keys.push(
        ...[...new Set(projectIds)].map((projectId) =>
          userProjectsKeys.projectTasksAll(scope, projectId),
        ),
        ...[...new Set(projectIds)].map((projectId) =>
          timerKeys.projectTaskOptionsAll(scope, projectId),
        ),
      );
    }

    return keys;
  },
  afterTimerMutation(
    scope: UserServerStateScope,
    projectIds: readonly string[] = [],
    hasUnknownProject = false,
  ): QueryKey[] {
    const keys: QueryKey[] = [
      timerKeys.current(scope),
      timerKeys.eligibleLastEntryAll(scope),
      timeEntriesKeys.all(scope),
      userProjectsKeys.visibleProjects(scope),
    ];

    if (hasUnknownProject) {
      keys.push(userProjectsKeys.all(scope), timerKeys.all(scope));
    } else {
      keys.push(
        ...[...new Set(projectIds)].map((projectId) =>
          userProjectsKeys.projectTasksAll(scope, projectId),
        ),
        ...[...new Set(projectIds)].map((projectId) =>
          timerKeys.projectTaskOptionsAll(scope, projectId),
        ),
      );
    }

    return keys;
  },
};
