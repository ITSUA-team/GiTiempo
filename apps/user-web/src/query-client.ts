import { QueryCache, QueryClient, type VueQueryPluginOptions } from "@tanstack/vue-query";
import { isApiErrorStatus } from "@gitiempo/web-shared/http";
import { trackProjectVisibility } from "@/lib/project-visibility-cache";
import { readProjectTasksQueryKey, timerGithubKeys, timerKeys } from "@/lib/query-keys";

export function createAppQueryClient(): QueryClient {
  const client = new QueryClient({
    queryCache: new QueryCache({
      onError(error, query) {
        const project = readProjectTasksQueryKey(query.queryKey);
        if (project && isApiErrorStatus(error, [403, 404])) {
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
  trackProjectVisibility(client);
  return client;
}

export const queryClient = createAppQueryClient();

export const vueQueryPluginOptions: VueQueryPluginOptions = {
  queryClient,
};
