import type { QueryClient } from "@tanstack/vue-query";

import { readTaskVisibleProjects } from "@/lib/project-task-batch";
import { loadOrganizationGitHubProjects } from "@/lib/timer-github-projects";
import {
  timerGithubKeys,
  userProjectsKeys,
  type UserServerStateScope,
} from "@/lib/query-keys";
import type { TimeEntriesClient } from "@/services/time-entries-client";

export const TIMER_OPTIONS_STALE_TIME = 5 * 60 * 1000;

export interface PrefetchTimerOptionsInput {
  client: TimeEntriesClient;
  queryClient: QueryClient;
  scope: UserServerStateScope;
  isCurrentScope?: () => boolean;
}

export async function prefetchTimerOptions({
  client,
  queryClient,
  scope,
  isCurrentScope,
}: PrefetchTimerOptionsInput): Promise<void> {
  const projects = queryClient.prefetchQuery({
    queryKey: userProjectsKeys.visibleProjects(scope),
    queryFn: () => readTaskVisibleProjects(queryClient, scope, () => client.listVisibleProjects()),
    staleTime: TIMER_OPTIONS_STALE_TIME,
  });

  const githubProjects = queryClient.prefetchQuery({
    queryKey: timerGithubKeys.boards(scope),
    queryFn: ({ signal }) => loadOrganizationGitHubProjects({ client, signal, isCurrentScope }),
    staleTime: TIMER_OPTIONS_STALE_TIME,
  });

  await Promise.allSettled([projects, githubProjects]);
}
