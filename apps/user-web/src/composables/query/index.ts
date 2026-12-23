import { readTaskVisibleProjects, refreshProjectTaskPage } from "@/lib/project-task-batch";
import { useMutation, useQuery, useQueryClient, type PlaceholderDataFunction } from "@tanstack/vue-query";
import type {
  CreateManualTimeEntryInput,
  CreateTaskInput,
  CurrentTimeEntryResponse,
  ProjectResponse,
  StartTimerFromGitHubInput,
  StartTimerInput,
  ConditionalStopTimerInput,
  TaskResponse,
  TimeEntryListQuery,
  TimeEntryListResponse,
  TimeEntryResponse,
  UpdateTaskInput,
  UpdateTimeEntryInput,
} from "@gitiempo/shared";
import { computed, toValue, watch, type MaybeRefOrGetter } from "vue";

import { captureAuthoritativeReadWave } from "@/lib/authoritative-query-read";
import {
  timeEntriesKeys,
  timerKeys,
  userMutationInvalidationKeys,
  userProjectsKeys,
  getScopeKey,
  type EligibleLastEntryRefreshWave,
  type UserServerStateScope,
} from "@/lib/query-keys";
import { USER_LIST_QUERY_POLICY } from "@/lib/query-policy";
import type { ProjectVisibilityHistory } from "@/lib/project-visibility-cache";
import { reconcileTimeEntryListCaches } from "@/lib/time-entry-query-cache";
import type { SelectedTaskContext } from "@/lib/top-bar-timer-helpers";

type QueryKey = readonly unknown[];

interface UserMutationContext {
  scope: UserServerStateScope;
}

function captureTaskMutationContext(
  client: ReturnType<typeof useQueryClient>,
  readScope: () => UserServerStateScope,
) {
  const scope = readScope();
  const key = userProjectsKeys.visibleProjects(scope);
  const visible = client.getQueryCache().find({ queryKey: key, exact: true });
  return {
    scope,
    isCurrent: () => getScopeKey(readScope()) === getScopeKey(scope) &&
      (!visible || client.getQueryCache().find({ queryKey: key, exact: true }) === visible),
  };
}

interface TimeEntryMutationContext extends UserMutationContext {
  hasUnknownSource: boolean;
  previousEntry: TimeEntryResponse | null;
}

interface CreateManualTimeEntryClient {
  createManualEntry(
    input: CreateManualTimeEntryInput,
  ): Promise<TimeEntryResponse>;
}

interface CreateTaskClient {
  createTask(projectId: string, input: CreateTaskInput): Promise<TaskResponse>;
}

interface CurrentTimerClient {
  getCurrentTimer(options?: {
    signal?: AbortSignal;
  }): Promise<CurrentTimeEntryResponse>;
}

interface DeleteTaskClient {
  deleteTask(taskId: string): Promise<void>;
}

interface DeleteTimeEntryClient {
  deleteEntry(entryId: string): Promise<void>;
}

interface OwnTimeEntriesClient {
  listOwnEntries(
    query?: Partial<TimeEntryListQuery>,
    options?: { signal?: AbortSignal },
  ): Promise<TimeEntryListResponse>;
}

interface StartTimerClient {
  startTimer(input: StartTimerInput): Promise<TimeEntryResponse>;
}

interface StartTimerFromGitHubClient {
  startTimerFromGitHub(
    input: StartTimerFromGitHubInput,
  ): Promise<TimeEntryResponse>;
}

interface StopTimerClient {
  stopTimer(input: ConditionalStopTimerInput): Promise<TimeEntryResponse>;
}

interface UpdateTaskClient {
  updateTask(taskId: string, input: UpdateTaskInput): Promise<TaskResponse>;
}

interface UpdateTimeEntryClient {
  updateEntry(
    entryId: string,
    input: UpdateTimeEntryInput,
  ): Promise<TimeEntryResponse>;
}

interface VisibleProjectsClient {
  listVisibleProjects(): Promise<ProjectResponse[]>;
}

interface UserScopedQueryOptions {
  enabled: MaybeRefOrGetter<boolean>;
  scope: MaybeRefOrGetter<UserServerStateScope>;
}

interface UserScopedMutationOptions {
  scope: MaybeRefOrGetter<UserServerStateScope>;
}

interface UseCurrentTimerQueryOptions extends UserScopedQueryOptions {
  client: CurrentTimerClient;
  queryKey?: MaybeRefOrGetter<QueryKey>;
}

interface UseOwnTimeEntriesQueryOptions extends UserScopedQueryOptions {
  client: OwnTimeEntriesClient;
  query: MaybeRefOrGetter<Partial<TimeEntryListQuery>>;
  queryKey?: MaybeRefOrGetter<QueryKey>;
  visibilityHistory?: MaybeRefOrGetter<ProjectVisibilityHistory | undefined>;
}

interface UseVisibleProjectsQueryOptions extends UserScopedQueryOptions {
  client: VisibleProjectsClient;
  queryKey?: MaybeRefOrGetter<QueryKey>;
}

interface UseCreateManualTimeEntryMutationOptions extends UserScopedMutationOptions {
  client: CreateManualTimeEntryClient;
}

interface UseCreateTaskMutationOptions extends UserScopedMutationOptions {
  client: CreateTaskClient;
}

interface UseDeleteTaskMutationOptions extends UserScopedMutationOptions {
  client: DeleteTaskClient;
}

interface UseDeleteTimeEntryMutationOptions extends UserScopedMutationOptions {
  client: DeleteTimeEntryClient;
}

interface UseStartTimerMutationOptions extends UserScopedMutationOptions {
  client: StartTimerClient;
}

interface UseStartTimerFromGitHubMutationOptions extends UserScopedMutationOptions {
  client: StartTimerFromGitHubClient;
}

interface UseStopTimerMutationOptions extends UserScopedMutationOptions {
  client: StopTimerClient;
}

interface UseUpdateTaskMutationOptions extends UserScopedMutationOptions {
  client: UpdateTaskClient;
}

interface UseUpdateTimeEntryMutationOptions extends UserScopedMutationOptions {
  client: UpdateTimeEntryClient;
}

const recentOwnTimeEntriesQuery = { limit: 10, page: 1 } as const;

function isQueryEnabled(options: UserScopedQueryOptions): boolean {
  return Boolean(toValue(options.enabled));
}

function isEntryInWorkspaceScope(
  scope: UserServerStateScope,
  entry: TimeEntryResponse,
): boolean {
  const workspaceId = scope.workspaceId?.trim();

  return !workspaceId || entry.workspaceId === workspaceId;
}

function belongsToScope(
  queryKey: QueryKey,
  scope: UserServerStateScope,
): boolean {
  return JSON.stringify(queryKey[1]) === getScopeKey(scope);
}

function readCachedEntry(
  queryClient: ReturnType<typeof useQueryClient>,
  scope: UserServerStateScope,
  entryId: string,
): TimeEntryResponse | null {
  for (const query of queryClient.getQueryCache().findAll({
    queryKey: timeEntriesKeys.all(scope),
  })) {
    const data = query.state.data;
    const entries = Array.isArray(data)
      ? data
      : data &&
          typeof data === "object" &&
          "items" in data &&
          Array.isArray(data.items)
        ? data.items
        : [];
    const entry = entries.find(
      (item): item is TimeEntryResponse =>
        typeof item === "object" &&
        item !== null &&
        "id" in item &&
        item.id === entryId,
    );

    if (entry) {
      return entry;
    }
  }

  return null;
}

function getAffectedProjectIds(
  previousEntry: TimeEntryResponse | null,
  entry: TimeEntryResponse | null,
): string[] {
  return [previousEntry?.projectId, entry?.projectId].filter(
    (projectId): projectId is string => Boolean(projectId),
  );
}

function hasUnknownAffectedProject(
  context: TimeEntryMutationContext,
  entry: TimeEntryResponse | null,
): boolean {
  return (
    context.hasUnknownSource &&
    getAffectedProjectIds(context.previousEntry, entry).length === 0
  );
}

function updateEntryTask(
  entry: TimeEntryResponse | null,
  task: TaskResponse,
): TimeEntryResponse | null {
  if (!entry || entry.taskId !== task.id) {
    return entry;
  }

  return {
    ...entry,
    task: {
      ...entry.task,
      title: task.title,
    },
  };
}

function updateSelectedTaskContext(
  context: SelectedTaskContext | null,
  task: TaskResponse,
): SelectedTaskContext | null {
  if (!context || context.source !== "local" || context.taskId !== task.id) {
    return context;
  }

  if (!task.isActive || task.status !== "open") {
    return null;
  }

  return {
    ...context,
    githubIssue: task.githubIssue,
    taskTitle: task.title,
  };
}

function reconcileTimerTaskCachesAfterTaskMutation(
  queryClient: ReturnType<typeof useQueryClient>,
  scope: UserServerStateScope,
  task: TaskResponse,
): void {
  queryClient.setQueryData<CurrentTimeEntryResponse>(
    timerKeys.currentRaw(scope),
    (current) => {
      if (!current) {
        return current;
      }

      const timeEntry = updateEntryTask(current.timeEntry, task);

      return timeEntry === current.timeEntry
        ? current
        : { ...current, timeEntry };
    },
  );
  queryClient.setQueriesData<SelectedTaskContext | null>(
    { queryKey: timerKeys.eligibleLastEntryAll(scope) },
    (current) => updateSelectedTaskContext(current ?? null, task),
  );
}

async function invalidateQueryKeys(
  queryClient: ReturnType<typeof useQueryClient>,
  keys: QueryKey[],
): Promise<void> {
  await Promise.all(
    keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}

export function createEligibleLastEntryRefreshWave(
  queryClient: ReturnType<typeof useQueryClient>,
  scope: UserServerStateScope,
  keys: QueryKey[],
  { captureAllDependencies = false, excludePending = false } = {},
): EligibleLastEntryRefreshWave | null {
  const currentQuery = queryClient.getQueryCache().find({
    exact: true,
    queryKey: timerKeys.currentRaw(scope),
  });

  if (!currentQuery || currentQuery.getObserversCount() === 0) {
    return null;
  }

  const queryVersions: Record<string, number> = {};
  const preexistingFetches: Record<string, Promise<unknown>> = {};

  for (const queryKey of keys) {
    for (const query of queryClient.getQueryCache().findAll({ queryKey })) {
      queryVersions[query.queryHash] = query.state.dataUpdateCount;
      if (excludePending && query.state.fetchStatus !== "idle" && query.promise) {
        preexistingFetches[query.queryHash] = query.promise;
      }
    }
  }

  // The consumer accepts exactly one subsequent currentRaw update. This is
  // the authoritative post-mutation read for this invalidation wave.
  return {
    currentRawDataUpdateCount: currentQuery.state.dataUpdateCount,
    ...captureAuthoritativeReadWave(queryClient),
    queryVersions,
    ...(captureAllDependencies ? { capturesAllDependencies: true } : {}),
    ...(Object.keys(preexistingFetches).length ? { preexistingFetches } : {}),
  };
}

async function invalidateEligibilityDependencies(
  queryClient: ReturnType<typeof useQueryClient>,
  scope: UserServerStateScope,
  keys: QueryKey[],
  createRefreshWave = false,
  deferEligibleRefresh = false,
): Promise<void> {
  await Promise.all(
    keys.map((queryKey) =>
      queryClient.cancelQueries({ queryKey }, { silent: true }),
    ),
  );

  const wave = createRefreshWave
    ? createEligibleLastEntryRefreshWave(queryClient, scope, keys)
    : null;

  if (wave) {
    queryClient.setQueryData(timerKeys.eligibleLastEntryWave(scope), wave);
  } else {
    queryClient.removeQueries({
      exact: true,
      queryKey: timerKeys.eligibleLastEntryWave(scope),
    });
  }

  await Promise.all(
    keys.map((queryKey) =>
      queryClient.invalidateQueries({ queryKey, refetchType: "none" }),
    ),
  );
  await Promise.all(
    keys
      .filter(
        (queryKey) =>
          !deferEligibleRefresh ||
          JSON.stringify(queryKey) !==
            JSON.stringify(timerKeys.eligibleLastEntryAll(scope)),
      )
      .map((queryKey) =>
        queryClient.refetchQueries(
          {
            queryKey,
            type: "active",
          },
          { cancelRefetch: false },
        ),
      ),
  );
}

async function invalidateTimeEntryMutation(
  queryClient: ReturnType<typeof useQueryClient>,
  context: TimeEntryMutationContext,
  entry: TimeEntryResponse | null,
): Promise<void> {
  await invalidateEligibilityDependencies(
    queryClient,
    context.scope,
    userMutationInvalidationKeys.afterTimeEntryMutation(
      context.scope,
      getAffectedProjectIds(context.previousEntry, entry),
      context.hasUnknownSource,
    ),
  );
}

async function invalidateTimerMutation(
  queryClient: ReturnType<typeof useQueryClient>,
  context: TimeEntryMutationContext,
  entry: TimeEntryResponse,
): Promise<void> {
  await invalidateEligibilityDependencies(
    queryClient,
    context.scope,
    userMutationInvalidationKeys.afterTimerMutation(
      context.scope,
      getAffectedProjectIds(context.previousEntry, entry),
      hasUnknownAffectedProject(context, entry),
    ),
    entry.endedAt !== null,
    entry.endedAt === null,
  );
}

async function reconcileTimeEntryCachesAfterTimeEntryMutation(
  queryClient: ReturnType<typeof useQueryClient>,
  scope: UserServerStateScope,
  entry: TimeEntryResponse,
): Promise<void> {
  if (!isEntryInWorkspaceScope(scope, entry)) {
    return;
  }

  await queryClient.cancelQueries(
    { queryKey: timeEntriesKeys.all(scope) },
    { silent: true },
  );

  try {
    reconcileTimeEntryListCaches(queryClient, scope, entry);
  } catch (error) {
    console.error(
      "Could not reconcile time-entry caches after time-entry mutation",
      {
        entryId: entry.id,
        error,
      },
    );
  }
}

export const useCurrentTimerQuery = (options: UseCurrentTimerQueryOptions) => {
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: computed(
      () =>
        toValue(options.queryKey) ??
        timerKeys.currentRaw(toValue(options.scope)),
    ),
    enabled: computed(() => isQueryEnabled(options)),
    queryFn: ({ signal }) => {
      const scope = toValue(options.scope);
      const waveKey = timerKeys.eligibleLastEntryWave(scope);
      const existingWave = queryClient.getQueryData<EligibleLastEntryRefreshWave>(waveKey);
      const wave = createEligibleLastEntryRefreshWave(queryClient, scope, [
        timeEntriesKeys.all(scope),
        userProjectsKeys.all(scope),
      ], { captureAllDependencies: true });

      if (
        wave &&
        existingWave?.currentRawDataUpdateCount !== wave.currentRawDataUpdateCount
      ) {
        queryClient.setQueryData(waveKey, wave);
      }

      return options.client.getCurrentTimer({ signal });
    },
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });
};

export const useOwnTimeEntriesQuery = (
  options: UseOwnTimeEntriesQueryOptions,
) => {
  const queryClient = useQueryClient();
  let scopeGeneration = 0;
  const scopeKey = computed(() => getScopeKey(toValue(options.scope)));
  const visibilityHistory = computed(() => {
    if (!options.visibilityHistory) return undefined;
    const history = toValue(options.visibilityHistory);
    return history?.scopeKey === scopeKey.value
      ? history
      : queryClient.getQueryData<ProjectVisibilityHistory>(
        userProjectsKeys.visibilityHistory(toValue(options.scope)),
      );
  });
  const visibilityRevision = computed(() => visibilityHistory.value?.revision ?? 0);

  watch(
    () => scopeKey.value,
    () => {
      scopeGeneration += 1;
    },
    { flush: "sync" },
  );
  const queryKey = computed(
    () =>
      [
        ...(toValue(options.queryKey) ??
          timeEntriesKeys.list(toValue(options.scope), toValue(options.query))),
        ...(options.visibilityHistory ? ["visibility-revision", visibilityRevision.value] : []),
      ] as const,
  );

  // Recompute the placeholder function when visibility changes: Vue Query
  // would otherwise reuse the filtered placeholder from a preceding revision.
  const retainPreviousData = computed<PlaceholderDataFunction<TimeEntryListResponse>>(() => {
    const currentScope = toValue(options.scope);
    const history = visibilityHistory.value;
    const revision = visibilityRevision.value;
    return (previousData, previousQuery) => {
      if (!previousData || !previousQuery ||
        !belongsToScope(previousQuery.queryKey, currentScope)) return undefined;
      if (!options.visibilityHistory) return previousData;

      const previousRevision = previousQuery.queryKey.at(-1);
      if (typeof previousRevision !== "number" || previousRevision > revision) return undefined;
      if (previousRevision === revision) return previousData;

      // Keep only the content that has not been revoked since this page was
      // read. The server owns pagination and the next own-entry page can
      // authoritatively include the member's historical records.
      const revokedAt = new Map(Object.entries(history?.revokedAt ?? {}));
      return {
        ...previousData,
        items: previousData.items.filter((entry) =>
          (revokedAt.get(entry.projectId) ?? 0) <= previousRevision,
        ),
      };
    };
  });

  const query = useQuery(computed(() => {
    const requestScopeKey = scopeKey.value;
    const requestQuery = toValue(options.query);
    return {
      queryKey: queryKey.value,
      enabled: isQueryEnabled(options),
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const requestGeneration = scopeGeneration;
        if (requestScopeKey !== scopeKey.value) {
          throw new DOMException("The request scope changed", "AbortError");
        }
        const result = await options.client.listOwnEntries(requestQuery, { signal });

        if (signal.aborted || requestGeneration !== scopeGeneration || requestScopeKey !== scopeKey.value) {
          throw new DOMException("The request scope changed", "AbortError");
        }

        return result;
      },
      // Tag observer results (including same-scope placeholders and cache hits),
      // not the shared cache. A scope change must never relabel the old data.
      select: (data: TimeEntryListResponse) => ({ scopeKey: requestScopeKey, data }),
      refetchOnWindowFocus: true,
      ...USER_LIST_QUERY_POLICY,
      placeholderData: retainPreviousData.value,
    };
  }));
  const isDataForCurrentScope = computed(() => query.data.value?.scopeKey === scopeKey.value);

  return {
    ...query,
    data: computed(() => isDataForCurrentScope.value ? query.data.value?.data : undefined),
    async refetch(...args: Parameters<typeof query.refetch>) {
      const result = await query.refetch(...args);
      return { ...result, data: result.data?.scopeKey === scopeKey.value ? result.data.data : undefined };
    },
    isDataForCurrentScope,
  };
};

export const useRecentOwnTimeEntriesQuery = (
  options: Omit<UseOwnTimeEntriesQueryOptions, "query">,
) =>
  useQuery({
    queryKey: computed(
      () =>
        toValue(options.queryKey) ??
        timeEntriesKeys.list(toValue(options.scope), recentOwnTimeEntriesQuery),
    ),
    enabled: computed(() => isQueryEnabled(options)),
    queryFn: ({ signal }) =>
      options.client.listOwnEntries(recentOwnTimeEntriesQuery, { signal }),
    ...USER_LIST_QUERY_POLICY,
  });

export const useVisibleProjectsQuery = (
  options: UseVisibleProjectsQueryOptions,
) => {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: computed(
      () =>
        toValue(options.queryKey) ??
        userProjectsKeys.visibleProjects(toValue(options.scope)),
    ),
    enabled: computed(() => isQueryEnabled(options)),
    queryFn: () => readTaskVisibleProjects(queryClient, toValue(options.scope), () => options.client.listVisibleProjects()),
    refetchOnWindowFocus: "always",
  });
};

export const useCreateManualTimeEntryMutation = (
  options: UseCreateManualTimeEntryMutationOptions,
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateManualTimeEntryInput) =>
      options.client.createManualEntry(input),
    onMutate: (): TimeEntryMutationContext => ({
      hasUnknownSource: false,
      previousEntry: null,
      scope: toValue(options.scope),
    }),
    onSuccess: async (entry, _input, context) => {
      await invalidateTimeEntryMutation(queryClient, context, entry);
    },
  });
};

export const useCreateTaskMutation = (
  options: UseCreateTaskMutationOptions,
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      projectId,
      input,
    }: {
      projectId: string;
      input: CreateTaskInput;
    }) => options.client.createTask(projectId, input),
    onMutate: () => captureTaskMutationContext(queryClient, () => toValue(options.scope)),
    onSuccess: async (_task, variables, context) => {
      if (!context.isCurrent()) return;
      await invalidateEligibilityDependencies(queryClient, context.scope, [
        ...userMutationInvalidationKeys.afterTaskMutation(
          context.scope,
          variables.projectId,
        ),
        timerKeys.eligibleLastEntryAll(context.scope),
      ]);
      if (context.isCurrent()) await refreshProjectTaskPage(queryClient, context.scope, [variables.projectId]);
    },
  });
};

export const useDeleteTaskMutation = (
  options: UseDeleteTaskMutationOptions,
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ taskId }: { projectId: string; taskId: string }) =>
      options.client.deleteTask(taskId),
    onMutate: () => captureTaskMutationContext(queryClient, () => toValue(options.scope)),
    onSuccess: async (_result, variables, context) => {
      if (!context.isCurrent()) return;
      await invalidateEligibilityDependencies(queryClient, context.scope, [
        ...userMutationInvalidationKeys.afterTaskMutation(
          context.scope,
          variables.projectId,
        ),
        timerKeys.eligibleLastEntryAll(context.scope),
      ]);
      if (context.isCurrent()) await refreshProjectTaskPage(queryClient, context.scope, [variables.projectId]);
    },
  });
};

export const useDeleteTimeEntryMutation = (
  options: UseDeleteTimeEntryMutationOptions,
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (entryId: string) => options.client.deleteEntry(entryId),
    onMutate: (entryId): TimeEntryMutationContext => {
      const scope = toValue(options.scope);

      const previousEntry = readCachedEntry(queryClient, scope, entryId);

      return { hasUnknownSource: previousEntry === null, previousEntry, scope };
    },
    onSuccess: async (_result, _entryId, context) => {
      await invalidateTimeEntryMutation(queryClient, context, null);
    },
  });
};

export const useStartTimerMutation = (
  options: UseStartTimerMutationOptions,
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: StartTimerInput) => options.client.startTimer(input),
    onMutate: (): TimeEntryMutationContext => ({
      hasUnknownSource: false,
      previousEntry: null,
      scope: toValue(options.scope),
    }),
    onSuccess: async (timer, _input, context) => {
      await reconcileTimeEntryCachesAfterTimeEntryMutation(
        queryClient,
        context.scope,
        timer,
      );
      await invalidateTimerMutation(queryClient, context, timer);
    },
  });
};

export const useStartTimerFromGitHubMutation = (
  options: UseStartTimerFromGitHubMutationOptions,
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: StartTimerFromGitHubInput) =>
      options.client.startTimerFromGitHub(input),
    onMutate: (): TimeEntryMutationContext => ({
      hasUnknownSource: false,
      previousEntry: null,
      scope: toValue(options.scope),
    }),
    onSuccess: async (timer, _input, context) => {
      await reconcileTimeEntryCachesAfterTimeEntryMutation(
        queryClient,
        context.scope,
        timer,
      );
      await invalidateTimerMutation(queryClient, context, timer);
    },
  });
};

export const useStopTimerMutation = (options: UseStopTimerMutationOptions) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: ConditionalStopTimerInput) =>
      options.client.stopTimer(input),
    onMutate: (input): TimeEntryMutationContext => {
      const scope = toValue(options.scope);

      const previousEntry = readCachedEntry(
        queryClient,
        scope,
        input.expectedTimerId,
      );

      return {
        hasUnknownSource: previousEntry === null,
        previousEntry,
        scope,
      };
    },
    onSuccess: async (timer, _input, context) => {
      await reconcileTimeEntryCachesAfterTimeEntryMutation(
        queryClient,
        context.scope,
        timer,
      );
      await invalidateTimerMutation(queryClient, context, timer);
    },
  });
};

export const useUpdateTaskMutation = (
  options: UseUpdateTaskMutationOptions,
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      taskId,
      input,
    }: {
      projectId: string;
      taskId: string;
      input: UpdateTaskInput;
    }) => options.client.updateTask(taskId, input),
    onMutate: () => captureTaskMutationContext(queryClient, () => toValue(options.scope)),
    onSuccess: async (task, variables, context) => {
      if (!context.isCurrent()) return;
      await queryClient.cancelQueries({ queryKey: userProjectsKeys.projectTasksAll(context.scope, variables.projectId) });
      if (!context.isCurrent()) return;
      reconcileTimerTaskCachesAfterTaskMutation(
        queryClient,
        context.scope,
        task,
      );
      await invalidateQueryKeys(
        queryClient,
        userMutationInvalidationKeys.afterTaskMutation(
          context.scope,
          variables.projectId,
          false,
        ),
      );
      if (context.isCurrent()) await refreshProjectTaskPage(queryClient, context.scope, [variables.projectId]);
    },
  });
};

export const useUpdateTimeEntryMutation = (
  options: UseUpdateTimeEntryMutationOptions,
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      entryId,
      input,
    }: {
      entryId: string;
      input: UpdateTimeEntryInput;
    }) => options.client.updateEntry(entryId, input),
    onMutate: (variables): TimeEntryMutationContext => {
      const scope = toValue(options.scope);

      const previousEntry = readCachedEntry(
        queryClient,
        scope,
        variables.entryId,
      );

      return {
        hasUnknownSource: previousEntry === null,
        previousEntry,
        scope,
      };
    },
    onSuccess: async (timer, _input, context) => {
      await reconcileTimeEntryCachesAfterTimeEntryMutation(
        queryClient,
        context.scope,
        timer,
      );
      await invalidateTimeEntryMutation(queryClient, context, timer);
    },
  });
};
