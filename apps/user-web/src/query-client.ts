import { QueryCache, QueryClient, type VueQueryPluginOptions } from "@tanstack/vue-query";
import { trackAuthoritativeReads } from "@/lib/authoritative-query-read";
import { isProjectTaskCollectionDenied } from "@/lib/project-task-batch";
import { trackProjectVisibility } from "@/lib/project-visibility-cache";
import { trackTaskLookupAccess } from "@/lib/task-lookup-access";
import { readProjectTasksQueryKey, readVisibleProjectsQueryKey, timerGithubKeys, timerKeys, userProjectsKeys } from "@/lib/query-keys";

export function createAppQueryClient(): QueryClient {
  const client = new QueryClient({
    queryCache: new QueryCache({
      onError(error, query) {
        if (!isProjectTaskCollectionDenied(error)) return;
        const scope = readVisibleProjectsQueryKey(query.queryKey);
        if (scope) {
          // A denied collection cannot authorize any of its cached child lookups.
          query.setState({ data: undefined, dataUpdatedAt: 0 });
          client.removeQueries({
            queryKey: userProjectsKeys.all(scope),
            predicate: (candidate) => candidate !== query,
          });
          client.removeQueries({
            queryKey: [...timerKeys.all(scope), "project-task-options"],
          });
          client.removeQueries({
            queryKey: [...timerGithubKeys.all(scope), "repository-issue-page"],
          });
          return;
        }
        const project = readProjectTasksQueryKey(query.queryKey);
        if (project) {
          // Retain the failed query's identity and error for active consumers,
          // but never allow its formerly authorized task data to be reused.
          if (query.state.data !== undefined) {
            query.setState({ data: undefined, dataUpdatedAt: 0 });
          }
          client.removeQueries({
            queryKey: timerKeys.projectTaskOptionsAll(project.scope, project.projectId),
          });
          client.removeQueries({
            queryKey: timerGithubKeys.repositoryIssuePagesAll(project.scope, project.projectId),
          });
        }
      },
    }),
    defaultOptions: {
      mutations: {
        retry: false,
      },
      queries: {
        refetchOnWindowFocus: false,
        retry: false,
        staleTime: 30_000,
      },
    },
  });
  trackAuthoritativeReads(client);
  trackProjectVisibility(client);
  trackTaskLookupAccess(client);
  return client;
}

export const queryClient = createAppQueryClient();

export const vueQueryPluginOptions: VueQueryPluginOptions = {
  queryClient,
};
