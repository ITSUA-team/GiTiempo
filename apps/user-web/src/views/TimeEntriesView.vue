<script setup lang="ts">
import { isProjectTaskCollectionDenied, readScopedProjectTasks } from "@/lib/project-task-batch";
import type { ProjectResponse, TaskResponse, TimeEntryResponse } from "@gitiempo/shared";
import {
  createAppToast,
  EntryActionButton,
  ListPagination,
  RequestStateCard,
  filterAutocompleteOptions,
} from "@gitiempo/web-shared";
import { isApiErrorStatus } from "@gitiempo/web-shared/http";
import { skipToken, useQuery, useQueryClient } from "@tanstack/vue-query";
import { computed, ref, shallowRef, watch } from "vue";
import { useConfirm } from "primevue/useconfirm";
import { useToast } from "primevue/usetoast";
import { useRoute } from "vue-router";
import { PlusIcon } from "@heroicons/vue/24/outline";

import { routeNames } from "@/constants/routes";
import TimeEntriesDaySection from "@/components/time-entries/TimeEntriesDaySection.vue";
import TimeEntriesFilters from "@/components/time-entries/TimeEntriesFilters.vue";
import TimeEntriesLoadingState from "@/components/time-entries/TimeEntriesLoadingState.vue";
import TimeEntryDialogConnection from "@/components/time-entries/TimeEntryDialogConnection.vue";
import {
  toEntryTaskOption,
  isTaskLookupOption,
  toTaskLookupOption,
  type TaskLookupOption,
  type TaskLookupValue,
} from "@/composables/time-entries/time-entry-task-lookup";
import { useRunningEntryTicker } from "@/composables/time-entries/useRunningEntryTicker";
import { useTimeEntriesData } from "@/composables/time-entries/useTimeEntriesData";
import { useTimeEntriesDisplay } from "@/composables/time-entries/useTimeEntriesDisplay";
import { useTimeEntriesLoadErrorNotifications } from "@/composables/time-entries/useTimeEntriesLoadErrorNotifications";
import { useTimeEntriesPaginationSync } from "@/composables/time-entries/useTimeEntriesPaginationSync";
import { useTimeEntryDialog } from "@/composables/time-entries/useTimeEntryDialog";
import { useTimeEntryDialogWorkflow } from "@/composables/time-entries/useTimeEntryDialogWorkflow";
import { useTimeEntryDirectTimerActions } from "@/composables/time-entries/useTimeEntryDirectTimerActions";
import {
  useTimeEntryFilters,
  type TimeEntryDateRange,
} from "@/composables/time-entries/useTimeEntryFilters";
import { useTimeEntryMutations } from "@/composables/time-entries/useTimeEntryMutations";
import { useTimeEntryTaskOptions } from "@/composables/time-entries/useTimeEntryTaskOptions";
import { useTopBarTimerDialogController } from "@/composables/timer/useTopBarTimerDialogController";
import { createDefaultTimeEntriesClient } from "@/config/clients";
import { getScopeKey, userProjectsKeys } from "@/lib/query-keys";
import { USER_LIST_QUERY_POLICY } from "@/lib/query-policy";
import { getUserServerStateScope } from "@/lib/server-state-scope";
import { maySuggestHistoricalTask, recordTaskLookupOmission, type TaskLookupAccess } from "@/lib/task-lookup-access";
import { useAuthStore } from "@/stores/auth";

const authStore = useAuthStore();
const queryClient = useQueryClient();
const client = createDefaultTimeEntriesClient();
const confirm = useConfirm();
const toast = useToast();
const appToast = createAppToast(toast);
const topBarTimerDialogController = useTopBarTimerDialogController();
const isAuthenticated = computed(() => Boolean(authStore.accessToken));
const scope = computed(() => getUserServerStateScope(authStore.accessToken));
const route = useRoute();
const filters = useTimeEntryFilters();
const dialog = useTimeEntryDialog();
const data = useTimeEntriesData({
  client,
  enabled: computed(() => isAuthenticated.value && filters.isUrlHydrated.value),
  entryListQuery: filters.entryListQuery,
  scope,
});

watch(
  () => route.query,
  (query) => {
    if (route.name !== routeNames.timeEntries || filters.matchesUrlQuery(query)) {
      return;
    }

    filters.applyFiltersFromNavigation(query);
  },
);

useTimeEntriesPaginationSync({
  currentPage: filters.currentPage,
  isFetchingEntries: data.isFetchingEntries,
  pageMeta: data.entriesMeta,
  pageSize: filters.pageSize,
});
useTimeEntriesLoadErrorNotifications({
  entriesError: data.entriesError,
  onLoadEntriesError(error) {
    appToast.showErrorToast({
      detail: "Please try again.",
      error,
      logContext: { action: "load-entries", feature: "time-entries" },
      summary: "Could not load time entries",
    });
  },
  onLoadProjectsError(error) {
    appToast.showErrorToast({
      detail: "Please try again.",
      error,
      logContext: { action: "load-projects", feature: "time-entries" },
      summary: "Could not load visible projects",
    });
  },
  projectsError: data.projectsError,
});

const runningEntryTicker = useRunningEntryTicker({
  clearIntervalFn: clearInterval,
  entries: data.entries,
  now: () => Date.now(),
  setIntervalFn: setInterval,
});
const display = useTimeEntriesDisplay({
  entries: data.entries,
  hasLoadedEntries: data.hasLoadedEntries,
  isLoadingEntries: data.isLoadingEntries,
  nowMs: runningEntryTicker.nowMs,
  requestErrorMessage: data.requestErrorMessage,
});
const taskOptions = useTimeEntryTaskOptions({
  client,
  getProjectById(projectId) {
    return data.visibleProjects.value.find((project) => project.id === projectId) ?? null;
  },
  scope,
});
const mutations = useTimeEntryMutations({
  client,
  scope,
  toast,
});
const dialogWorkflow = useTimeEntryDialogWorkflow({
  client,
  confirm,
  dialog,
  ensureProjectsLoaded: data.ensureProjectsLoaded,
  mutations,
  projectsError: data.projectsError,
  scope,
  taskOptions,
  toast,
  visibleProjects: data.visibleProjects,
});
const directTimerActions = useTimeEntryDirectTimerActions({
  client,
  enabled: isAuthenticated,
  loadEntries: data.loadEntries,
  scope,
  toast,
});

const {
  currentPage,
  filterTaskSuggestions,
  pageSize,
  selectedDateRange,
  selectedProjectId,
  selectedTaskFilter,
} = filters;
const {
  entries,
  hasLoadedEntries,
  isInitialLoadingProjects,
  isLoadingProjects,
  isRefreshingEntries,
  isShowingPreviousEntries,
  projectsErrorMessage,
  requestErrorMessage,
  totalRecords,
  visibleProjects,
} = data;
const {
  formatDuration,
  formatTimeRange,
  groupedEntries,
  pageState,
} = display;
const {
  openCreateDialog: openCreateDialogWorkflow,
  openEditDialog: openEditDialogWorkflow,
  requestDeleteDialogEntry: requestDeleteDialogEntryWorkflow,
} = dialogWorkflow;
const {
  hasConfirmedActiveTimer,
  isDirectStartBlockedByCurrentTimer,
  startingTimerEntryId,
  startTimerForEntry: startTimerForEntryWorkflow,
  stoppingTimerEntryId,
  stopTimerForEntry: stopTimerForEntryWorkflow,
  verifyActiveTimerEntry,
} = directTimerActions;
const projectFilterSuggestions = ref<ProjectResponse[]>([]);
const pendingSelectedTask = shallowRef<{
  accessScope: ProjectResponse["accessScope"];
  scopeKey: string;
  task: TaskLookupOption;
}>();
const selectedProjectFilterOption = computed(
  () =>
    visibleProjects.value.find((project) => project.id === selectedProjectId.value) ??
    null,
);
const selectedTaskOption = computed(() => {
  const task = selectedTaskFilter.value;

  return isTaskLookupOption(task) ? task : null;
});
const taskIdWithoutProject = computed(() => {
  const task = selectedTaskOption.value;

  return task && !selectedProjectId.value && !task.projectId ? task.id : null;
});
const taskWithoutProjectQuery = useQuery(
  computed(() => {
    const taskId = taskIdWithoutProject.value;

    return {
      ...USER_LIST_QUERY_POLICY,
      enabled: isAuthenticated.value,
      queryKey: userProjectsKeys.taskDetail(scope.value, taskId),
      queryFn: taskId
        ? ({ signal }: { signal: AbortSignal }) => client.getTask(taskId, { signal })
        : skipToken,
    };
  }),
);
const selectedTaskProjectId = computed(
  () => selectedProjectId.value ||
    selectedTaskOption.value?.projectId ||
    taskWithoutProjectQuery.data.value?.projectId ||
    null,
);
const selectedTaskProject = computed(
  () => visibleProjects.value.find((project) => project.id === selectedTaskProjectId.value),
);
const selectedProjectTasksQuery = useQuery(
  computed(() => {
    const project = selectedTaskProject.value;
    const selectedTask = selectedTaskOption.value;
    const queryKey = userProjectsKeys.projectTasks(scope.value, project?.id, project?.accessScope);
    const cachedTasks = queryClient.getQueryData<TaskResponse[]>(queryKey);
    const needsLookup = selectedTask && cachedTasks &&
      !cachedTasks.some((task) => task.id === selectedTask.id);

    return {
      ...USER_LIST_QUERY_POLICY,
      // A new history entry can refer to a task absent from an older list.
      // Validate that selection instead of treating the older list as final.
      ...(needsLookup ? { staleTime: 0 } : {}),
      enabled: isAuthenticated.value,
      queryKey,
      queryFn: project && selectedTask
        ? () => readScopedProjectTasks(() => client.listProjectTasks(project.id), queryKey)
        : skipToken,
    };
  }),
);
watch(taskOptions.authoritativeProjectsRevision, () => {
  const project = selectedTaskProject.value;
  if (!isAuthenticated.value || !selectedTaskOption.value || project?.accessScope !== "own-time") return;
  // The open entry dialog and selected filter use one authoritative lookup.
  void taskOptions.refreshOwnTimeProjectTasks(project.id).catch(() => undefined);
});
const confirmedSelectedTask = computed(() =>
  selectedProjectTasksQuery.data.value?.find(
    (task) =>
      task.id === selectedTaskOption.value?.id &&
      task.projectId === selectedTaskProjectId.value,
  ),
);
const resolvedSelectedTaskFilter = computed<TaskLookupValue>(() => {
  if (!selectedTaskOption.value) {
    return selectedTaskFilter.value;
  }

  if (confirmedSelectedTask.value) {
    return toTaskLookupOption(confirmedSelectedTask.value);
  }

  const pending = pendingSelectedTask.value;

  if (
    selectedProjectTasksQuery.isPending.value &&
    pending?.task === selectedTaskOption.value &&
    pending.task.projectId === selectedTaskProject.value?.id &&
    pending.accessScope === selectedTaskProject.value.accessScope &&
    pending.scopeKey === getScopeKey(scope.value)
  ) {
    return pending.task;
  }

  return null;
});
const taskLookupAccess = useQuery<TaskLookupAccess>({
  queryKey: computed(() => userProjectsKeys.taskLookupAccess(scope.value)),
  queryFn: skipToken,
});
const filteredEntryTaskOptions = computed<TaskLookupOption[]>(() => {
  const optionsByTaskId = new Map<string, TaskLookupOption>();
  const visibleById = new Map(visibleProjects.value.map((project) => [project.id, project]));

  for (const entry of entries.value) {
    const project = visibleById.get(entry.projectId);
    if (project && !taskOptions.isOwnTimeAccessPending(project.id) && maySuggestHistoricalTask(taskLookupAccess.data.value, project, entry.task.id, entry.createdAt) && !optionsByTaskId.has(entry.task.id)) {
      optionsByTaskId.set(entry.task.id, toEntryTaskOption(entry));
    }
  }

  return [...optionsByTaskId.values()];
});

function handleProjectFilterComplete(query: string): void {
  projectFilterSuggestions.value = filterAutocompleteOptions(
    visibleProjects.value,
    query,
    (project) => project.name,
  );
}

function setDateRange(range: TimeEntryDateRange): void {
  filters.setDateRange(range);
  filters.resetPagination();
}

function setSelectedProjectFilterValue(
  value: ProjectResponse | string | null,
): void {
  filters.setProjectValue(value);
}

function setSelectedTaskFilter(value: TaskLookupValue): void {
  const project = isTaskLookupOption(value)
    ? visibleProjects.value.find(({ id }) => id === value.projectId)
    : undefined;
  if (project && taskOptions.isOwnTimeAccessPending(project.id)) return;
  pendingSelectedTask.value = project && isTaskLookupOption(value)
    ? { accessScope: project.accessScope, scopeKey: getScopeKey(scope.value), task: value }
    : undefined;
  filters.setTaskValue(value);
}

function handleFilterTaskSearch(query: string): void {
  filters.updateTaskSuggestions(query, filteredEntryTaskOptions.value);
}

watch(visibleProjects, (nextProjects) => {
  const nextProjectIds = new Set(nextProjects.map((project) => project.id));

  projectFilterSuggestions.value = projectFilterSuggestions.value.filter((project) =>
    nextProjectIds.has(project.id),
  );
});
watch(filteredEntryTaskOptions, (options) => {
  const allowedIds = new Set(options.map((task) => task.id));
  filterTaskSuggestions.value = filterTaskSuggestions.value.filter((task) => allowedIds.has(task.id));
});
watch(
  [
    isAuthenticated,
    isLoadingProjects,
    projectsErrorMessage,
    selectedProjectId,
    selectedProjectFilterOption,
    selectedTaskOption,
    selectedTaskProjectId,
    selectedTaskProject,
    taskWithoutProjectQuery.error,
    selectedProjectTasksQuery.error,
    selectedProjectTasksQuery.isSuccess,
    selectedProjectTasksQuery.isFetching,
    () => selectedTaskProjectId.value && taskOptions.isOwnTimeAccessPending(selectedTaskProjectId.value),
    confirmedSelectedTask,
  ],
  () => {
    if (!isAuthenticated.value || isLoadingProjects.value) {
      return;
    }

    if (isApiErrorStatus(data.projectsError.value, [403, 404])) {
      if (selectedProjectId.value) filters.setProjectValue(null);
      if (selectedTaskOption.value) filters.setTaskValue(null);
      return;
    }

    if (projectsErrorMessage.value) return;

    if (selectedProjectId.value && !selectedProjectFilterOption.value) {
      filters.setProjectValue(null);
      return;
    }

    if (!selectedTaskOption.value) {
      return;
    }
    if (selectedTaskProjectId.value && taskOptions.isOwnTimeAccessPending(selectedTaskProjectId.value)) return;

    const taskProjectUnavailable = selectedTaskProjectId.value && !selectedTaskProject.value;
    const taskLookupRejected =
      (taskIdWithoutProject.value && isApiErrorStatus(taskWithoutProjectQuery.error.value, [403, 404])) ||
      isProjectTaskCollectionDenied(selectedProjectTasksQuery.error.value);
    const taskMissingFromProject = selectedProjectTasksQuery.isSuccess.value &&
      !selectedProjectTasksQuery.isFetching.value && !confirmedSelectedTask.value;

    if (taskMissingFromProject && selectedTaskProject.value) {
      recordTaskLookupOmission(queryClient, scope.value, selectedTaskProject.value, selectedTaskOption.value.id);
    }

    if (taskProjectUnavailable || taskLookupRejected || taskMissingFromProject) {
      filters.setTaskValue(null);
    }
  },
  { immediate: true },
);

function setPage(page: number): void {
  filters.setPage(page);
}

async function openActiveTimerDialog(entryId: string): Promise<void> {
  if (!isShowingPreviousEntries.value) {
    const isStillActive = await verifyActiveTimerEntry(entryId);
    if (isStillActive) {
      topBarTimerDialogController.requestOpen();
    }
  }
}

function goToActiveTimer(): void {
  if (!isShowingPreviousEntries.value) {
    topBarTimerDialogController.requestOpen();
  }
}

async function retryLoadEntries(): Promise<void> {
  await data.loadEntries();
}

async function refreshVisibleProjects(): Promise<void> {
  try {
    await data.ensureProjectsLoaded(true);
  } catch {
    // The existing project query error watcher owns the feedback.
  }
}

function openCreateDialog(day?: string | null): void {
  if (!isShowingPreviousEntries.value) {
    openCreateDialogWorkflow(day);
  }
}

function openEditDialog(entry: TimeEntryResponse): void {
  if (!isShowingPreviousEntries.value) {
    openEditDialogWorkflow(entry);
  }
}

function requestDeleteDialogEntry(): void {
  if (!isShowingPreviousEntries.value) {
    requestDeleteDialogEntryWorkflow();
  }
}

async function startTimerForEntry(entry: TimeEntryResponse): Promise<void> {
  if (!isShowingPreviousEntries.value) {
    await startTimerForEntryWorkflow(entry);
  }
}

async function stopTimerForEntry(entry: TimeEntryResponse): Promise<void> {
  if (!isShowingPreviousEntries.value) {
    await stopTimerForEntryWorkflow(entry);
  }
}

</script>

<template>
  <section
    :aria-busy="isRefreshingEntries"
    class="flex flex-col gap-6 pb-20 sm:pb-0"
  >
    <TimeEntriesFilters
      :is-initial-loading-projects="isInitialLoadingProjects"
      :is-loading-projects="isLoadingProjects"
      :has-visible-projects="visibleProjects.length > 0"
      :project-suggestions="projectFilterSuggestions"
      :projects-error-message="projectsErrorMessage"
      :selected-date-range="selectedDateRange"
      :selected-project="selectedProjectFilterOption"
      :selected-task="resolvedSelectedTaskFilter"
      :task-suggestions="filterTaskSuggestions"
      @project-complete="handleProjectFilterComplete"
      @refresh-projects="void refreshVisibleProjects()"
      @task-search="handleFilterTaskSearch"
      @update:date-range="(value) => void setDateRange(value)"
      @update:project-value="(value) => void setSelectedProjectFilterValue(value)"
      @update:task-value="(value) => void setSelectedTaskFilter(value)"
    />

    <TimeEntriesLoadingState v-if="pageState === 'loading'" />

    <template v-else>
      <RequestStateCard
        v-if="requestErrorMessage && hasLoadedEntries"
        data-testid="time-entries-refresh-error"
        :description="requestErrorMessage"
        retry-label="Retry"
        title="Could not refresh time entries"
        @retry="void retryLoadEntries()"
      />

      <RequestStateCard
        v-if="pageState === 'request-error'"
        data-testid="time-entries-request-error"
        :description="requestErrorMessage"
        retry-label="Retry"
        title="Could not load time entries"
        @retry="void retryLoadEntries()"
      />

      <RequestStateCard
        v-else-if="pageState === 'empty'"
        data-testid="time-entries-empty-state"
        description="Add a new time entry or adjust the current filters."
        title="No time entries match these filters"
      >
        <template #actions>
          <EntryActionButton
            :disabled="isShowingPreviousEntries"
            :icon="PlusIcon"
            label="New time entry"
            @click="void openCreateDialog()"
          />
        </template>
      </RequestStateCard>

      <div
        v-else
        class="flex flex-col gap-6"
        data-testid="time-entries-groups"
      >
        <TimeEntriesDaySection
          v-for="group in groupedEntries"
          :key="group.dateKey"
          :format-duration="formatDuration"
          :format-time-range="formatTimeRange"
          :group="group"
          :is-interaction-disabled="isShowingPreviousEntries"
          :is-start-timer-disabled="isDirectStartBlockedByCurrentTimer"
          :show-stop-first-guidance="hasConfirmedActiveTimer"
          :show-header="false"
          :starting-timer-entry-id="startingTimerEntryId"
          :stopping-timer-entry-id="stoppingTimerEntryId"
          @create-for-day="(day) => void openCreateDialog(day)"
          @edit-entry="(entry) => void openEditDialog(entry)"
          @open-active-timer="(entryId) => void openActiveTimerDialog(entryId)"
          @go-to-active-timer="goToActiveTimer"
          @start-timer="(entry) => void startTimerForEntry(entry)"
          @stop-timer="(entry) => void stopTimerForEntry(entry)"
        />

        <ListPagination
          v-if="totalRecords > 0"
          always-show
          data-testid="time-entries-pagination"
          :current-page="currentPage"
          :rows-per-page="pageSize"
          :total-records="totalRecords"
          :disabled="isShowingPreviousEntries"
          @update:page="(page) => void setPage(page)"
        />
      </div>
    </template>

    <TimeEntryDialogConnection
      :dialog="dialog"
      :workflow="dialogWorkflow"
      :is-loading-projects="isLoadingProjects"
      :projects="visibleProjects"
      :projects-error-message="projectsErrorMessage"
      @delete-entry="requestDeleteDialogEntry"
      @refresh-projects="void refreshVisibleProjects()"
    />
  </section>
</template>
