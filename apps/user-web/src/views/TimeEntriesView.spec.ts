import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { defineComponent, nextTick, readonly, shallowRef } from "vue";
import { createMemoryHistory, createRouter, type Router } from "vue-router";
import type {
  ProjectResponse,
  TaskResponse,
  TimeEntryListResponse,
  TimeEntryResponse,
} from "@gitiempo/shared";
import { ApiError } from "@gitiempo/web-shared/http";

import { INPUT_DEBOUNCE_MS } from "@gitiempo/web-shared";
import {
  timeEntriesKeys,
  userProjectsKeys,
} from "@/lib/query-keys";
import { reconcileTimeEntryListCaches } from "@/lib/time-entry-query-cache";
import { TIME_ENTRY_NEW_TASK_ID } from "@/composables/time-entries/time-entry-task-lookup";
import { topBarTimerDialogControllerKey } from "@/composables/timer/useTopBarTimerDialogController";
import { nextLocalDay, startOfLocalDay } from "@gitiempo/web-shared/time";
import type { TimeEntriesClient } from "@/services/time-entries-client";
import { useAuthStore } from "@/stores/auth";
import { routeNames } from "@/constants/routes";
import {
  createTestQueryClient,
  createTestQueryPlugin,
} from "@/test/query-client";
import { mockMatchMedia } from "@/test/mockMatchMedia";

import TimeEntriesView from "./TimeEntriesView.vue";

const clientRef = vi.hoisted(() => ({
  current: null as unknown,
}));
const primeVueMocks = vi.hoisted(() => ({
  confirmRequire: vi.fn(),
  toastAdd: vi.fn(),
}));

vi.mock("@/config/clients", () => ({
  createDefaultTimeEntriesClient: () => clientRef.current,
}));

vi.mock("primevue/useconfirm", () => ({
  useConfirm: () => ({ require: primeVueMocks.confirmRequire }),
}));

vi.mock("primevue/usetoast", () => ({
  useToast: () => ({ add: primeVueMocks.toastAdd }),
}));

const TEST_IDS = {
  completedEntry: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f3002",
  createdEntry: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f3003",
  githubProject: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f1003",
  githubTaskIssueOne: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2003",
  githubTaskIssueTwo: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2004",
  projectAdmin: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f1002",
  projectOrion: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f1001",
  runningEntry: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f3001",
  taskAdmin: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2002",
  taskCreated: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2003",
  taskReports: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2001",
  updatedEntry: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f3004",
  user: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f4001",
  workspace: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f5001",
} as const;

const mountedWrappers: VueWrapper[] = [];

function createViewRouter(initialUrl?: string): Router {
  const RouteStub = defineComponent({ template: "<div />" });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", name: routeNames.dashboard, component: RouteStub },
      { path: "/time-entries", name: routeNames.timeEntries, component: RouteStub },
    ],
  });

  if (initialUrl !== undefined) {
    void router.push(initialUrl);
  }

  return router;
}

function createTopBarTimerDialogControllerMock() {
  const openRequestId = shallowRef(0);

  return {
    openRequestId: readonly(openRequestId),
    requestOpen: vi.fn(() => {
      openRequestId.value += 1;
    }),
  };
}

beforeAll(() => {
  vi.stubEnv("TZ", "Europe/Kiev");
});

afterAll(() => {
  vi.unstubAllEnvs();
});

function createProject(overrides: Partial<ProjectResponse> = {}): ProjectResponse {
  return {
    accessScope: "project",
    capabilities: { canManageTasks: true },
    color: null,
    createdAt: "2026-04-20T12:00:00.000Z",
    defaultBillableForTasks: true,
    description: null,
    id: TEST_IDS.projectOrion,
    isActive: true,
    members: [],
    name: "Project Orion",
    source: "manual",
    referenceProvenance: null,
    timeRoundingStepMinutes: null,
    trackingMode: "managed",
    totalSeconds: 43200,
    updatedAt: "2026-04-20T12:00:00.000Z",
    visibility: "public",
    workspaceId: TEST_IDS.workspace,
    ...overrides,
  };
}

function createTask(overrides: Partial<TaskResponse> = {}): TaskResponse {
  return {
    accessScope: "project",
    capabilities: { canManageTasks: true },
    createdAt: "2026-04-20T12:00:00.000Z",
    defaultBillableForTimeEntries: true,
    githubIssue: null,
    id: TEST_IDS.taskReports,
    isActive: true,
    projectId: TEST_IDS.projectOrion,
    status: "open",
    title: "Improve reports filters",
    updatedAt: "2026-04-20T12:00:00.000Z",
    workspaceId: TEST_IDS.workspace,
    ...overrides,
  };
}

function createEntry(overrides: Partial<TimeEntryResponse> = {}): TimeEntryResponse {
  const { githubIssue = null, ...entryOverrides } = overrides;

  return {
    createdAt: "2026-04-21T10:30:00.000Z",
    description: null,
    durationSeconds: 5400,
    endedAt: "2026-04-21T10:30:00.000Z",
    id: TEST_IDS.completedEntry,
    isBillable: false,
    project: {
      id: TEST_IDS.projectOrion,
      name: "Project Orion",
    },
    projectId: TEST_IDS.projectOrion,
    source: "manual",
    startedAt: "2026-04-21T09:00:00.000Z",
    task: {
      id: TEST_IDS.taskReports,
      title: "Improve reports filters",
    },
    taskId: TEST_IDS.taskReports,
    updatedAt: "2026-04-21T10:30:00.000Z",
    user: {
      avatarUrl: null,
      displayName: "Alexey Tsukanov",
      email: "alexey@example.com",
      id: TEST_IDS.user,
    },
    userId: TEST_IDS.user,
    workspace: {
      id: TEST_IDS.workspace,
      name: "Workspace Alpha",
    },
    workspaceId: TEST_IDS.workspace,
    githubIssue,
    invoiceId: null,
    ...entryOverrides,
  };
}

function formatLocalWallClock(value: Date | string | null | undefined): string {
  if (!value) {
    return "none";
  }

  const date = value instanceof Date ? value : new Date(value);

  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function createEntryListResponse(
  items: TimeEntryResponse[],
  meta: TimeEntryListResponse["meta"] = {
    limit: 20,
    page: 1,
    total: items.length,
    totalPages: 1,
  },
): TimeEntryListResponse {
  return { items, meta };
}

function createClientMock(options: {
  entriesResponse?: TimeEntryListResponse;
  tasksByProject?: Record<string, TaskResponse[]>;
  visibleProjects?: ProjectResponse[];
} = {}): TimeEntriesClient & {
  backfillTaskBillableDefault: ReturnType<typeof vi.fn<TimeEntriesClient["backfillTaskBillableDefault"]>>;
  createManualEntry: ReturnType<typeof vi.fn<TimeEntriesClient["createManualEntry"]>>;
  createTask: ReturnType<typeof vi.fn<TimeEntriesClient["createTask"]>>;
  deleteEntry: ReturnType<typeof vi.fn<TimeEntriesClient["deleteEntry"]>>;
  deleteTask: ReturnType<typeof vi.fn<TimeEntriesClient["deleteTask"]>>;
  ensureGitHubIssueTask: ReturnType<typeof vi.fn<TimeEntriesClient["ensureGitHubIssueTask"]>>;
  getCurrentTimer: ReturnType<typeof vi.fn<TimeEntriesClient["getCurrentTimer"]>>;
  getTask: ReturnType<typeof vi.fn<TimeEntriesClient["getTask"]>>;
  listProjectGitHubIssues: ReturnType<typeof vi.fn<TimeEntriesClient["listProjectGitHubIssues"]>>;
  listOwnEntries: ReturnType<typeof vi.fn<TimeEntriesClient["listOwnEntries"]>>;
  listProjectTimeEntries: ReturnType<typeof vi.fn<TimeEntriesClient["listProjectTimeEntries"]>>;
  listProjectTasks: ReturnType<typeof vi.fn<TimeEntriesClient["listProjectTasks"]>>;
  listVisibleProjects: ReturnType<typeof vi.fn<TimeEntriesClient["listVisibleProjects"]>>;
  startTimer: ReturnType<typeof vi.fn<TimeEntriesClient["startTimer"]>>;
  stopTimer: ReturnType<typeof vi.fn<TimeEntriesClient["stopTimer"]>>;
  updateEntry: ReturnType<typeof vi.fn<TimeEntriesClient["updateEntry"]>>;
  updateTask: ReturnType<typeof vi.fn<TimeEntriesClient["updateTask"]>>;
} {
  const entriesResponse = options.entriesResponse ?? createEntryListResponse([
    createEntry({
      durationSeconds: null,
      endedAt: null,
      id: TEST_IDS.runningEntry,
      source: "web",
    }),
    createEntry({
      endedAt: "2026-04-20T10:30:00.000Z",
      id: TEST_IDS.completedEntry,
      startedAt: "2026-04-20T09:00:00.000Z",
    }),
  ], { limit: 20, page: 1, total: 2, totalPages: 1 });
  const tasksByProject: Record<string, TaskResponse[]> = {
    [TEST_IDS.projectOrion]: [createTask()],
    [TEST_IDS.projectAdmin]: [
      createTask({
        id: TEST_IDS.taskAdmin,
        projectId: TEST_IDS.projectAdmin,
        title: "Ship admin polish",
      }),
    ],
    ...options.tasksByProject,
  };

  return {
    backfillTaskBillableDefault: vi.fn(async () => ({
      timeEntriesUpdated: 0,
    })),
    createManualEntry: vi.fn(async () => createEntry({ id: TEST_IDS.createdEntry })),
    createTask: vi.fn(async () => createTask()),
    deleteEntry: vi.fn(async () => undefined),
    deleteTask: vi.fn(async () => undefined),
    ensureGitHubIssueTask: vi.fn(async () => createTask()),
    getCurrentTimer: vi.fn(async () => ({ timeEntry: null })),
    getTask: vi.fn(async (taskId) => {
      const task = Object.values(tasksByProject).flat().find((item) => item.id === taskId);

      if (!task) {
        throw new ApiError("Task not found", { status: 404 });
      }

      return task;
    }),
    listGitHubOwners: vi.fn(),
    listGitHubProjectIssues: vi.fn(),
    listGitHubProjects: vi.fn(),
    listProjectGitHubIssues: vi.fn(async () => ({
      items: [],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
    })),
    listOwnEntries: vi.fn(async (query) => ({
      ...entriesResponse,
      meta: {
        ...entriesResponse.meta,
        limit: query?.limit ?? entriesResponse.meta.limit,
        page: query?.page ?? entriesResponse.meta.page,
      },
    })),
    listProjectTimeEntries: vi.fn(async () => createEntryListResponse([])),
    listProjectTasks: vi.fn(async (projectId) => tasksByProject[projectId] ?? []),
    listProjectTasksBatch: vi.fn(),
    listVisibleProjects: vi.fn(async () => options.visibleProjects ?? [
      createProject(),
      createProject({
        id: TEST_IDS.projectAdmin,
        name: "Admin Web",
      }),
    ]),
    startTimerFromGitHub: vi.fn(),
    startTimer: vi.fn(async () => createEntry({ endedAt: null, id: TEST_IDS.runningEntry })),
    stopTimer: vi.fn(async () => createEntry()),
    updateEntry: vi.fn(async () => createEntry({ id: TEST_IDS.updatedEntry })),
    updateTask: vi.fn(async () => createTask()),
  };
}

async function mountView(
  client = createClientMock(),
  options: {
    initialUrl?: string;
    pinia?: ReturnType<typeof createPinia>;
    queryClient?: ReturnType<typeof createTestQueryClient>;
    topBarTimerDialogController?: ReturnType<typeof createTopBarTimerDialogControllerMock>;
  } = {},
) {
  const pinia = options.pinia ?? createPinia();
  const queryClient = options.queryClient ?? createTestQueryClient();
  const topBarTimerDialogController =
    options.topBarTimerDialogController ?? createTopBarTimerDialogControllerMock();

  setActivePinia(pinia);
  useAuthStore().accessToken = "access-token";
  clientRef.current = client;

  const wasFakeTimers = vi.isFakeTimers();
  const systemTimeMs = Date.now();

  if (wasFakeTimers) {
    vi.useRealTimers();
    vi.setSystemTime(new Date(systemTimeMs));
  }

  const router = createViewRouter(options.initialUrl ?? "/");
  await router.isReady();

  if (wasFakeTimers) {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(systemTimeMs));
  }

  const wrapper = mount(TimeEntriesView, {
    global: {
      plugins: [pinia, createTestQueryPlugin(queryClient), router],
      provide: {
        [topBarTimerDialogControllerKey]: topBarTimerDialogController,
      },
      stubs: {
        AutoComplete: {
          emits: ["complete", "update:modelValue"],
          props: [
            "appendTo",
            "completeOnFocus",
            "dropdownMode",
            "inputId",
            "minLength",
            "modelValue",
            "optionLabel",
            "pt",
            "suggestions",
          ],
          template: `
            <div
              :data-append-to="appendTo ?? ''"
              :data-complete-on-focus="String(completeOnFocus === true || completeOnFocus === '')"
              :data-dropdown-mode="dropdownMode ?? ''"
              :data-min-length="String(minLength)"
              :data-model-id="typeof modelValue === 'object' && modelValue ? modelValue.id : ''"
              :data-model-title="typeof modelValue === 'object' && modelValue ? String(modelValue.title ?? modelValue.name ?? '') : ''"
              :data-model-value="typeof modelValue === 'string' ? modelValue : ''"
              :data-testid="inputId === 'time-entries-project-filter' ? 'project-filter-autocomplete' : inputId === 'time-entry-task' ? 'dialog-task-autocomplete' : 'filter-task-autocomplete'"
            >
              <p v-for="suggestion in suggestions" :key="suggestion.id">
                {{ suggestion[optionLabel] }}
              </p>
              <template v-if="inputId === 'time-entries-project-filter'">
                <button data-testid="project-filter-search" type="button" @click="$emit('complete', { query: 'Project' })">Search project</button>
                <button data-testid="project-filter-clear-typing" type="button" @click="$emit('update:modelValue', '')">Clear project text</button>
                <button data-testid="project-filter-select" type="button" @click="$emit('update:modelValue', {
                  id: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f1002',
                  name: 'Project Orion'
                })">Select project</button>
              </template>
              <template v-else>
                <button data-testid="filter-task-focus" type="button" @click="$emit('complete', { query: '' })">Focus task</button>
                <button data-testid="filter-task-search" type="button" @click="$emit('complete', { query: 'ship' })">Search task</button>
                <button data-testid="filter-task-type" type="button" @click="$emit('update:modelValue', 'shi')">Type task</button>
                <button data-testid="filter-task-select" type="button" @click="$emit('update:modelValue', {
                  id: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2002',
                  isActive: true,
                  projectId: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f1002',
                  title: 'Ship admin polish'
                })">Select task</button>
              </template>
            </div>
          `,
        },
        Button: {
          emits: ["click"],
          props: ["label"],
          template: '<button type="button" @click="$emit(\'click\')">{{ label }}</button>',
        },
        DatePicker: {
          emits: ["update:modelValue", "show", "hide"],
          props: [
            "dateFormat",
            "inputId",
            "manualInput",
            "modelValue",
            "placeholder",
            "pt",
            "selectionMode",
            "showButtonBar",
            "showClear",
            "showIcon",
          ],
          methods: {
            formatRange(
              value: Date | (Date | null)[] | null | undefined,
            ): string {
              if (!value) {
                return "";
              }

              const dates = value instanceof Date ? [value] : value;

              return dates
                .filter((date): date is Date => date instanceof Date)
                .map((date) => [
                  date.getFullYear(),
                  String(date.getMonth() + 1).padStart(2, "0"),
                  String(date.getDate()).padStart(2, "0"),
                ].join("-"))
                .join(" - ");
            },

          },
          template: `
            <div>
              <button
                :data-testid="inputId === 'time-entries-date-range' ? 'date-range-filter' : 'date-picker-other'"
                :data-date-format="dateFormat ?? ''"
                :data-manual-input="String(manualInput === true || manualInput === '')"
                :data-placeholder="placeholder ?? ''"
                :data-pt-input-class="pt?.pcInputText?.root?.class ?? ''"
                :data-pt-panel-class="pt?.panel?.class ?? ''"
                :data-pt-root-class="pt?.root?.class ?? ''"
                :data-selection-mode="selectionMode ?? ''"
                :data-show-button-bar="String(showButtonBar === true || showButtonBar === '')"
                :data-show-clear="String(showClear === true || showClear === '')"
                :data-show-icon="String(showIcon === true || showIcon === '')"
                type="button"
                @click="$emit('show')"
              >{{ formatRange(modelValue) }}</button>
              <button
                v-if="inputId === 'time-entries-date-range'"
                data-testid="date-range-filter-select-range"
                type="button"
                @click="$emit('update:modelValue', [new Date(2026, 3, 1, 0, 0, 0, 0), new Date(2026, 3, 21, 0, 0, 0, 0)])"
              >Select full range</button>
              <button
                v-if="inputId === 'time-entries-date-range'"
                data-testid="date-range-filter-start-only"
                type="button"
                @click="$emit('update:modelValue', new Date(2026, 3, 1, 0, 0, 0, 0))"
              >Select start only</button>
              <slot name="clearicon" />
              <slot
                v-if="inputId === 'time-entries-date-range'"
                name="buttonbar"
              />
            </div>
          `,
        },
        ListPagination: {
          emits: ["update:page"],
          props: [
            "currentPage",
            "rowsPerPage",
            "totalRecords",
            "disabled",
            "alwaysShow",
          ],
          template: `
            <div
              :data-current-page="currentPage ?? 1"
              :data-rows-per-page="rowsPerPage ?? 0"
              :data-total-records="totalRecords ?? 0"
              data-testid="time-entries-pagination"
            >
              <button
                :disabled="disabled"
                data-testid="paginator-page-2"
                type="button"
                @click="$emit('update:page', 2)"
              >Page 2</button>
            </div>
          `,
        },
        Skeleton: {
          props: ["height", "shape", "size", "width"],
          template: `
            <span
              :data-height="height ?? ''"
              :data-shape="shape ?? ''"
              :data-size="size ?? ''"
              :data-width="width ?? ''"
              data-testid="time-entries-skeleton"
            />
          `,
        },
        SurfaceCard: { template: "<section><slot /></section>" },
        TimeEntriesDaySection: {
          emits: ["createForDay", "editEntry", "goToActiveTimer", "openActiveTimer", "startTimer", "stopTimer"],
          props: [
            "formatDuration",
            "formatTimeRange",
            "group",
            "isInteractionDisabled",
            "isStartTimerDisabled",
            "showHeader",
            "startingTimerEntryId",
            "stoppingTimerEntryId",
          ],
          template: `
            <section :data-show-header="String(showHeader)">
              <p>{{ group.heading }}</p>
                <div v-for="entry in group.items" :key="entry.id">
                  <p>{{ entry.id }} {{ entry.task.title }}</p>
                  <p :data-testid="'time-entry-range-' + entry.id">{{ formatTimeRange(entry) }}</p>
                  <p>{{ formatDuration(entry) }}</p>
                  <button
                    v-if="entry.endedAt !== null"
                    :data-testid="'time-entry-start-timer-' + entry.id"
                    :disabled="isInteractionDisabled === true || isStartTimerDisabled === true || (startingTimerEntryId !== null && startingTimerEntryId !== undefined)"
                    type="button"
                    @click="!(isInteractionDisabled === true || isStartTimerDisabled === true || (startingTimerEntryId !== null && startingTimerEntryId !== undefined)) && $emit('startTimer', entry)"
                  >Start timer</button>
                  <button
                    v-if="entry.endedAt !== null"
                    data-testid="stub-go-to-timer"
                    type="button"
                    @click="$emit('goToActiveTimer')"
                  >Go to timer</button>
                  <button
                    v-if="entry.endedAt !== null"
                    data-testid="time-entry-edit-entry-completed"
                    :disabled="isInteractionDisabled === true"
                    type="button"
                    @click="isInteractionDisabled !== true && $emit('editEntry', entry)"
                  >Edit</button>
                  <button
                    v-else
                    :data-testid="'time-entry-open-timer-' + entry.id"
                    :disabled="isInteractionDisabled === true"
                    type="button"
                    @click="isInteractionDisabled !== true && $emit('openActiveTimer', entry.id)"
                  >Update timer</button>
                  <button
                    v-if="entry.endedAt === null"
                    :data-testid="'time-entry-stop-timer-' + entry.id"
                    :disabled="isInteractionDisabled === true || (stoppingTimerEntryId !== null && stoppingTimerEntryId !== undefined)"
                    type="button"
                    @click="!(isInteractionDisabled === true || (stoppingTimerEntryId !== null && stoppingTimerEntryId !== undefined)) && $emit('stopTimer', entry)"
                  >Stop timer</button>
                </div>
              <button :disabled="isInteractionDisabled === true" data-testid="time-entries-day-create-2026-04-21" type="button" @click="isInteractionDisabled !== true && $emit('createForDay', group.dateKey)">Create day</button>
            </section>
          `,
        },
        TimeEntryDialog: {
          emits: [
            "close",
            "deleteEntry",
            "refreshProjects",
            "save",
            "taskSearch",
            "update:description",
            "update:endedAt",
            "update:isBillable",
            "update:newTaskTitle",
            "update:projectId",
            "update:startedAt",
            "update:taskValue",
          ],
          props: [
            "dialogErrorMessage",
            "endedAt",
            "errors",
            "isDeleting",
            "isLoadingTasks",
            "isOpen",
            "isReconcilingTarget",
            "isSaving",
            "newTaskTitle",
            "startedAt",
            "taskSuggestions",
            "tasksErrorMessage",
            "taskValue",
            "valueDescription",
          ],
          methods: {
            formatDialogTime(value: Date | null | undefined): string {
              return formatLocalWallClock(value);
            },
          },
          template: `
            <div v-if="isOpen" data-testid="time-entry-dialog" :data-loading-tasks="String(isLoadingTasks)">
              <p data-testid="dialog-description-value">{{ valueDescription }}</p>
              <p data-testid="dialog-started-value">{{ formatDialogTime(startedAt) }}</p>
              <p data-testid="dialog-ended-value">{{ formatDialogTime(endedAt) }}</p>
              <p data-testid="dialog-new-task-title-error">{{ errors?.newTaskTitle }}</p>
              <p data-testid="dialog-new-task-title-value">{{ newTaskTitle }}</p>
              <p data-testid="dialog-task-value">{{ typeof taskValue === 'string' ? taskValue : taskValue?.title }}</p>
              <p data-testid="dialog-request-error">{{ dialogErrorMessage }}</p>
              <p data-testid="dialog-tasks-error">{{ tasksErrorMessage }}</p>
              <div data-testid="dialog-task-suggestions">
                <p v-for="suggestion in taskSuggestions" :key="suggestion.id">{{ suggestion.title }}</p>
              </div>
              <button data-testid="dialog-refresh-projects" type="button" @click="$emit('refreshProjects')">Refresh projects</button>
              <button data-testid="dialog-project-admin" type="button" @click="$emit('update:projectId', '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f1002')">Project</button>
              <button data-testid="dialog-project-github" type="button" @click="$emit('update:projectId', '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f1003')">GitHub project</button>
              <button data-testid="dialog-task-search-empty" type="button" @click="$emit('taskSearch', '')">Search all tasks</button>
              <button data-testid="dialog-task-search-polish" type="button" @click="$emit('taskSearch', 'polish')">Search polish tasks</button>
              <button data-testid="dialog-task-admin" type="button" @click="$emit('update:taskValue', {
                id: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2002',
                isActive: true,
                projectId: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f1002',
                title: 'Ship admin polish'
              })">Task</button>
              <button data-testid="dialog-task-original" type="button" @click="$emit('update:taskValue', {
                id: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2001',
                isActive: true,
                projectId: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f1002',
                title: 'Original own task'
              })">Original task</button>
              <button data-testid="dialog-task-github-issue" type="button" @click="$emit('update:taskValue', {
                defaultBillableForTimeEntries: true,
                githubIssue: {
                  githubRepo: 'My-test-org-for-clock/test-repo',
                  issueNumber: 2
                },
                id: '__top-bar-timer-github-issue__My-test-org-for-clock/test-repo#2',
                isActive: true,
                isGitHubIssueOption: true,
                issueTitle: 'second test issue',
                projectId: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f1003',
                title: 'second test issue'
              })">GitHub issue task</button>
              <button data-testid="dialog-task-new" type="button" @click="$emit('update:taskValue', {
                id: '${TIME_ENTRY_NEW_TASK_ID}',
                isActive: true,
                isNewTask: true,
                projectId: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f1002',
                title: 'New task'
              })">New task</button>
              <button data-testid="dialog-new-task-title" type="button" @click="$emit('update:newTaskTitle', 'Write release checklist')">New task title</button>
              <button data-testid="dialog-close" type="button" @click="$emit('close')">Close</button>
              <button data-testid="dialog-description" type="button" @click="$emit('update:description', 'Manual cleanup')">Description</button>
              <button data-testid="dialog-started" type="button" @click="$emit('update:startedAt', new Date('2026-04-21T09:15:00.000Z'))">Started</button>
              <button data-testid="dialog-ended" type="button" @click="$emit('update:endedAt', new Date('2026-04-21T10:45:00.000Z'))">Ended</button>
              <button data-testid="dialog-billable" type="button" @click="$emit('update:isBillable', true)">Billable</button>
              <button data-testid="dialog-delete" type="button" @click="$emit('deleteEntry')">Delete entry</button>
              <button :disabled="isReconcilingTarget" data-testid="dialog-save" type="button" @click="!isReconcilingTarget && $emit('save')">Save</button>
            </div>
          `,
        },
      },
    },
  });

  mountedWrappers.push(wrapper);

  return { client, pinia, queryClient, router, topBarTimerDialogController, wrapper };
}

describe("TimeEntriesView", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-21T11:00:05.000Z"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    primeVueMocks.confirmRequire.mockClear();
    primeVueMocks.toastAdd.mockClear();
  });

  afterEach(() => {
    while (mountedWrappers.length > 0) {
      mountedWrappers.pop()?.unmount();
    }

    clientRef.current = null;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("keeps the filters mounted and skeletons only the list while entries load", async () => {
    const client = createClientMock();

    client.listOwnEntries.mockReturnValue(
      new Promise<TimeEntryListResponse>(() => undefined),
    );

    const { wrapper } = await mountView(client);

    await flushPromises();

    expect(wrapper.find('[data-testid="time-entries-loading"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="time-entries-loading-filters"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="time-entries-loading-groups"]').exists()).toBe(true);
    expect(wrapper.findAll('[data-testid="time-entries-loading-day"]')).toHaveLength(2);
    expect(wrapper.findAll('[data-testid="time-entries-loading-entry-row"]')).toHaveLength(2);
    expect(wrapper.find('[data-testid="time-entries-loading-pagination"]').exists()).toBe(true);
    expect(wrapper.findAll('[data-testid="time-entries-skeleton"]').length).toBeGreaterThan(10);
    expect(wrapper.findAll('[data-testid="time-entries-skeleton"]').length).toBeLessThanOrEqual(20);
    expect(wrapper.find('[data-testid="date-range-filter"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="time-entries-loading-desktop-table"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="time-entries-loading-mobile-card"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="time-entries-groups"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("Loading your time entries.");
  });

  it("loads initial data, groups entries by day, and updates running durations", async () => {
    const client = createClientMock();
    const { wrapper } = await mountView(client);

    await flushPromises();

    expect(client.listVisibleProjects).toHaveBeenCalledWith();
    expect(client.listOwnEntries.mock.calls[0]?.[0]).toEqual({
      dateFrom: undefined,
      dateTo: undefined,
      limit: 20,
      page: 1,
      projectId: undefined,
      search: undefined,
      taskId: undefined,
    });
    expect(wrapper.get('[data-testid="date-range-filter"]').text()).toBe("");
    expect(wrapper.get('[data-testid="date-range-filter"]').attributes("data-show-clear")).toBe(
      "true",
    );
    expect(wrapper.get('[data-testid="date-range-filter"]').attributes("data-show-button-bar")).toBe(
      "true",
    );
    expect(wrapper.get('[data-testid="date-range-filter"]').attributes("data-show-icon")).toBe(
      "true",
    );
    expect(wrapper.text()).toContain("Today, Apr 21");
    expect(wrapper.text()).toContain("02:00:05");

    vi.advanceTimersByTime(3000);
    await flushPromises();

    expect(wrapper.text()).toContain("02:00:08");
  });

  it("wires day create and task-name edit actions through the real view", async () => {
    const { wrapper } = await mountView();

    await flushPromises();

    expect(wrapper.find('[data-testid="time-entries-header-create"]').exists()).toBe(false);

    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(true);

    const editButtons = wrapper.findAll('[data-testid="time-entry-edit-entry-completed"]');
    await editButtons[editButtons.length - 1]!.trigger("click");

    expect(wrapper.find(`[data-testid="time-entry-stop-timer-${TEST_IDS.runningEntry}"]`).exists()).toBe(true);
    expect(wrapper.text()).not.toContain("Stop from the top bar");
    expect(primeVueMocks.confirmRequire).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="time-entry-delete-entry-completed"]').exists()).toBe(false);
  });

  it("opens the active timer dialog instead of the time-entry edit dialog for running entries", async () => {
    const client = createClientMock();
    client.getCurrentTimer.mockResolvedValue({
      timeEntry: createEntry({
        durationSeconds: null,
        endedAt: null,
        id: TEST_IDS.runningEntry,
        source: "web",
      }),
    });
    const { topBarTimerDialogController, wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get(`[data-testid="time-entry-open-timer-${TEST_IDS.runningEntry}"]`).trigger("click");
    await flushPromises();

    expect(topBarTimerDialogController.requestOpen).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(false);
  });

  it("opens the active timer from the stopped-first guidance button without entry verification", async () => {
    const client = createClientMock();
    client.getCurrentTimer.mockResolvedValue({
      timeEntry: createEntry({
        durationSeconds: null,
        endedAt: null,
        id: TEST_IDS.updatedEntry,
        source: "web",
      }),
    });
    const { topBarTimerDialogController, wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="stub-go-to-timer"]').trigger("click");
    await flushPromises();

    expect(topBarTimerDialogController.requestOpen).toHaveBeenCalledTimes(1);
    expect(primeVueMocks.toastAdd).not.toHaveBeenCalledWith(
      expect.objectContaining({
        detail: "The running timer changed. Please try again.",
      }),
    );
  });

  it("stops the active timer from a running entry row", async () => {
    const client = createClientMock();
    client.getCurrentTimer.mockResolvedValue({
      timeEntry: createEntry({
        durationSeconds: null,
        endedAt: null,
        id: TEST_IDS.runningEntry,
        source: "web",
      }),
    });
    client.stopTimer.mockResolvedValueOnce(createEntry({
      endedAt: "2026-04-21T11:00:05.000Z",
      id: TEST_IDS.runningEntry,
    }));

    const { topBarTimerDialogController, wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get(`[data-testid="time-entry-stop-timer-${TEST_IDS.runningEntry}"]`).trigger("click");
    await flushPromises();
    await flushPromises();

    expect(client.getCurrentTimer).toHaveBeenCalled();
    expect(client.stopTimer).toHaveBeenCalledWith({
      expectedTimerId: TEST_IDS.runningEntry,
    });
    expect(topBarTimerDialogController.requestOpen).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(false);
    expect(primeVueMocks.toastAdd).not.toHaveBeenCalledWith(
      expect.objectContaining({
        detail: "Stopped tracking Improve reports filters.",
        severity: "success",
        summary: "Timer stopped",
      }),
    );
  });

  it("refreshes state without stopping when the clicked running row is stale", async () => {
    const client = createClientMock();
    client.getCurrentTimer.mockResolvedValue({
      timeEntry: createEntry({
        durationSeconds: null,
        endedAt: null,
        id: TEST_IDS.updatedEntry,
        source: "web",
        task: {
          id: TEST_IDS.taskAdmin,
          title: "Ship admin polish",
        },
        taskId: TEST_IDS.taskAdmin,
      }),
    });

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get(`[data-testid="time-entry-stop-timer-${TEST_IDS.runningEntry}"]`).trigger("click");
    await flushPromises();
    await flushPromises();

    expect(client.stopTimer).not.toHaveBeenCalled();
    expect(client.listOwnEntries).toHaveBeenCalledTimes(2);
    expect(primeVueMocks.toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: "The running timer changed. Please try again.",
        severity: "info",
        summary: "Timer status refreshed",
      }),
    );
  });

  it("keeps active timer stop failures retryable with the backend message visible", async () => {
    const client = createClientMock();
    client.getCurrentTimer.mockResolvedValue({
      timeEntry: createEntry({
        durationSeconds: null,
        endedAt: null,
        id: TEST_IDS.runningEntry,
        source: "web",
      }),
    });
    client.stopTimer.mockRejectedValueOnce(new Error("Timer is not running"));

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get(`[data-testid="time-entry-stop-timer-${TEST_IDS.runningEntry}"]`).trigger("click");
    await flushPromises();

    expect(client.stopTimer).toHaveBeenCalledWith({
      expectedTimerId: TEST_IDS.runningEntry,
    });
    expect(client.listOwnEntries).toHaveBeenCalledTimes(2);
    expect(primeVueMocks.toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: "Timer is not running",
        severity: "error",
        summary: "Could not stop timer",
      }),
    );
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(false);
  });

  it("starts a fresh timer from a completed entry row", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse([createEntry()]),
    });
    const { topBarTimerDialogController, wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get(`[data-testid="time-entry-start-timer-${TEST_IDS.completedEntry}"]`).trigger("click");
    await flushPromises();
    await flushPromises();

    expect(client.startTimer).toHaveBeenCalledWith({ taskId: TEST_IDS.taskReports });
    expect(topBarTimerDialogController.requestOpen).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(false);
    expect(primeVueMocks.toastAdd).not.toHaveBeenCalledWith(
      expect.objectContaining({
        detail: "Tracking Improve reports filters.",
        severity: "success",
        summary: "Timer started",
      }),
    );
  });

  it("disables completed-entry direct starts while the current timer is already running", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse([createEntry()]),
    });

    client.getCurrentTimer.mockResolvedValue({
      timeEntry: createEntry({
        durationSeconds: null,
        endedAt: null,
        id: TEST_IDS.runningEntry,
        source: "web",
      }),
    });

    const { wrapper } = await mountView(client);

    await flushPromises();

    const startTimerButton = wrapper.get(
      `[data-testid="time-entry-start-timer-${TEST_IDS.completedEntry}"]`,
    );

    expect(client.getCurrentTimer).toHaveBeenCalledWith(
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(startTimerButton.attributes("disabled")).toBeDefined();

    await startTimerButton.trigger("click");
    await flushPromises();

    expect(client.startTimer).not.toHaveBeenCalled();
    expect(primeVueMocks.toastAdd).not.toHaveBeenCalledWith(
      expect.objectContaining({ summary: "Could not start timer" }),
    );
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(false);
  });

  it("keeps direct timer start failures retryable with the backend message visible", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse([createEntry()]),
    });

    client.startTimer.mockRejectedValueOnce(new Error("A timer is already running"));

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get(`[data-testid="time-entry-start-timer-${TEST_IDS.completedEntry}"]`).trigger("click");
    await flushPromises();

    expect(client.startTimer).toHaveBeenCalledWith({ taskId: TEST_IDS.taskReports });
    expect(primeVueMocks.toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: "A timer is already running",
        severity: "error",
        summary: "Could not start timer",
      }),
    );
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(false);
  });

  it("shows the assignment remedy for a prior GitHub-task entry without a false timer start", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse([createEntry()]),
    });
    client.startTimer.mockRejectedValueOnce(
      new ApiError(
        "You are not assigned to this project. Contact your workspace administrator or project manager to get access and start tracking time.",
        { code: "project_assignment_required", status: 403 },
      ),
    );

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get(`[data-testid="time-entry-start-timer-${TEST_IDS.completedEntry}"]`).trigger("click");
    await flushPromises();

    expect(client.startTimer).toHaveBeenCalledWith({ taskId: TEST_IDS.taskReports });
    expect(primeVueMocks.toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        detail:
          "You are not assigned to this project. Contact your workspace administrator or project manager to get access and start tracking time.",
        severity: "error",
        summary: "Could not start timer",
      }),
    );
    expect(primeVueMocks.toastAdd).not.toHaveBeenCalledWith(
      expect.objectContaining({ summary: "Timer started" }),
    );
    expect(wrapper.get(`[data-testid="time-entry-start-timer-${TEST_IDS.completedEntry}"]`).attributes("disabled")).toBeUndefined();
  });

  it("opens edit with the same browser-local times shown in the table", async () => {
    const startedAt = new Date(2026, 3, 21, 9, 0, 0, 0).toISOString();
    const endedAt = new Date(2026, 3, 21, 10, 30, 0, 0).toISOString();
    const client = createClientMock({
      entriesResponse: createEntryListResponse([
        createEntry({
          endedAt,
          startedAt,
        }),
      ]),
    });
    const { wrapper } = await mountView(client);
    const expectedTimeRange = `${formatLocalWallClock(startedAt)} - ${formatLocalWallClock(endedAt)}`;

    await flushPromises();

    expect(startedAt).toBe("2026-04-21T06:00:00.000Z");
    expect(expectedTimeRange).toBe("09:00 - 10:30");
    expect(wrapper.get(`[data-testid="time-entry-range-${TEST_IDS.completedEntry}"]`).text()).toBe(
      expectedTimeRange,
    );

    await wrapper.get('[data-testid="time-entry-edit-entry-completed"]').trigger("click");
    await flushPromises();

    expect(wrapper.get('[data-testid="dialog-started-value"]').text()).toBe(
      formatLocalWallClock(startedAt),
    );
    expect(wrapper.get('[data-testid="dialog-ended-value"]').text()).toBe(
      formatLocalWallClock(endedAt),
    );
  });

  it("updates the table to the API-returned browser-local times after edit save", async () => {
    const startedAt = new Date(2026, 3, 21, 9, 0, 0, 0).toISOString();
    const endedAt = new Date(2026, 3, 21, 10, 30, 0, 0).toISOString();
    const updatedStartedAt = new Date(2026, 3, 21, 12, 15, 0, 0).toISOString();
    const updatedEndedAt = new Date(2026, 3, 21, 13, 45, 0, 0).toISOString();
    const initialEntry = createEntry({
      endedAt,
      startedAt,
    });
    const updatedEntry = createEntry({
      durationSeconds: 5400,
      endedAt: updatedEndedAt,
      id: TEST_IDS.completedEntry,
      startedAt: updatedStartedAt,
      updatedAt: updatedEndedAt,
    });
    const initialResponse = createEntryListResponse([initialEntry]);
    const updatedResponse = createEntryListResponse([updatedEntry]);
    const client = createClientMock({ entriesResponse: initialResponse });

    client.listOwnEntries.mockResolvedValueOnce(initialResponse).mockResolvedValue(updatedResponse);
    client.updateEntry.mockResolvedValueOnce(updatedEntry);

    const { wrapper } = await mountView(client);

    await flushPromises();

    expect(wrapper.get(`[data-testid="time-entry-range-${TEST_IDS.completedEntry}"]`).text()).toBe(
      `${formatLocalWallClock(startedAt)} - ${formatLocalWallClock(endedAt)}`,
    );

    await wrapper.get('[data-testid="time-entry-edit-entry-completed"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-started"]').trigger("click");
    await wrapper.get('[data-testid="dialog-ended"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();
    await flushPromises();

    expect(client.updateEntry).toHaveBeenCalledWith(
      TEST_IDS.completedEntry,
      expect.objectContaining({
        endedAt: "2026-04-21T10:45:00.000Z",
        startedAt: "2026-04-21T09:15:00.000Z",
      }),
    );
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(false);
    expect(wrapper.get(`[data-testid="time-entry-range-${TEST_IDS.completedEntry}"]`).text()).toBe(
      `${formatLocalWallClock(updatedStartedAt)} - ${formatLocalWallClock(updatedEndedAt)}`,
    );
    expect(primeVueMocks.toastAdd).not.toHaveBeenCalledWith(
      expect.objectContaining({ summary: "Time entry updated" }),
    );
  });

  it("deletes the editing entry from inside the dialog and closes after success", async () => {
    const client = createClientMock();
    const { wrapper } = await mountView(client);

    await flushPromises();
    const editButtons = wrapper.findAll('[data-testid="time-entry-edit-entry-completed"]');
    await editButtons[editButtons.length - 1]!.trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-delete"]').trigger("click");

    const confirmOptions = primeVueMocks.confirmRequire.mock.calls[0]?.[0];

    expect(confirmOptions).toMatchObject({
      acceptLabel: "Delete",
      acceptProps: { severity: "danger", variant: "outlined" },
      header: "Delete entry?",
      message: "This time entry will be permanently deleted.",
      pt: {
        footer: { class: "flex flex-row-reverse justify-between gap-2" },
      },
      rejectLabel: "Cancel",
      rejectProps: {
        severity: "secondary",
        variant: "outlined",
      },
    });

    await confirmOptions!.accept();
    await flushPromises();
    await flushPromises();

    expect(client.deleteEntry).toHaveBeenCalledWith(TEST_IDS.completedEntry);
    expect(client.listOwnEntries).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(false);
    expect(primeVueMocks.toastAdd).not.toHaveBeenCalledWith(
      expect.objectContaining({ summary: "Time entry deleted" }),
    );
  });

  it("updates grouped entry state after a top-bar stop reconciliation", async () => {
    const initialRunningResponse = createEntryListResponse([
      createEntry({
        durationSeconds: null,
        endedAt: null,
        id: TEST_IDS.runningEntry,
        source: "web",
      }),
    ]);
    const client = createClientMock({
      entriesResponse: initialRunningResponse,
    });
    const stoppedEntry = createEntry({
      id: TEST_IDS.runningEntry,
      updatedAt: "2026-04-21T10:30:00.000Z",
    });

    client.listOwnEntries
      .mockResolvedValueOnce(initialRunningResponse)
      .mockResolvedValue(createEntryListResponse([stoppedEntry]));

    const { queryClient, wrapper } = await mountView(client);

    await flushPromises();
    await flushPromises();

    expect(wrapper.text()).toContain("Running");
    expect(wrapper.text()).toContain("02:00:05");
    expect(wrapper.find(`[data-testid="time-entry-stop-timer-${TEST_IDS.runningEntry}"]`).exists()).toBe(true);
    expect(wrapper.text()).not.toContain("Stop from the top bar");
    expect(wrapper.find('[data-testid="time-entry-edit-entry-completed"]').exists()).toBe(false);

    reconcileTimeEntryListCaches(queryClient, { userId: null, workspaceId: null }, stoppedEntry);
    await flushPromises();
    await flushPromises();

    expect(wrapper.text()).not.toContain("Running");
    expect(wrapper.text()).toContain("1h 30m");
    expect(wrapper.find('[data-testid="time-entry-edit-entry-completed"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="time-entry-delete-entry-completed"]').exists()).toBe(false);

    vi.advanceTimersByTime(3000);
    await flushPromises();

    expect(wrapper.text()).toContain("1h 30m");
    expect(wrapper.text()).not.toContain("02:00:08");
  });

  it("keeps request-error and empty states distinct", async () => {
    const errorClient = createClientMock();

    errorClient.listOwnEntries.mockRejectedValueOnce(new Error("network down"));

    const { wrapper: errorWrapper } = await mountView(errorClient);

    await flushPromises();

    expect(errorWrapper.text()).toContain("Could not load time entries");
    expect(errorWrapper.text()).toContain("network down");
    expect(primeVueMocks.toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: "error",
        summary: "Could not load time entries",
      }),
    );

    const emptyClient = createClientMock({
      entriesResponse: createEntryListResponse([], {
        limit: 20,
        page: 1,
        total: 0,
        totalPages: 0,
      }),
    });
    const { wrapper: emptyWrapper } = await mountView(emptyClient);

    await flushPromises();

    expect(emptyWrapper.text()).toContain("No time entries match these filters");
    expect(emptyWrapper.text()).not.toContain("Could not load time entries");
  });

  it("applies filter and pagination changes through the scoped list query", async () => {
    const client = createClientMock();
    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="date-range-filter"]').trigger("click");
    await wrapper.get('[data-testid="date-range-filter-select-range"]').trigger("click");
    await wrapper.get('[data-testid="date-range-confirm"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="project-filter-select"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="filter-task-search"]').trigger("click");
    await wrapper.get('[data-testid="filter-task-select"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="paginator-page-2"]').trigger("click");
    await flushPromises();

    expect(client.listOwnEntries.mock.calls.map((call) => call[0])).toContainEqual({
      dateFrom: new Date(2026, 3, 1, 0, 0, 0, 0).toISOString(),
      dateTo: new Date(2026, 3, 22, 0, 0, 0, 0).toISOString(),
      limit: 20,
      page: 2,
      projectId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f1002",
      search: undefined,
      taskId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2002",
    });
  });

  it("hydrates filters from the URL and reflects them in every control", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse(
        [createEntry()],
        { limit: 20, page: 3, total: 45, totalPages: 3 },
      ),
    });
    const urlFilterParams = new URLSearchParams({
      dateFrom: startOfLocalDay(new Date(2026, 3, 1)).toISOString(),
      dateTo: nextLocalDay(new Date(2026, 3, 21)).toISOString(),
      page: "3",
      projectId: TEST_IDS.projectOrion,
      taskId: TEST_IDS.taskReports,
    }).toString();
    const { router, wrapper } = await mountView(client, {
      initialUrl: `/time-entries?${urlFilterParams}`,
    });

    await flushPromises();

    const entryQueries = client.listOwnEntries.mock.calls.map((call) => call[0]);

    expect(entryQueries).toHaveLength(1);
    expect(entryQueries[0]).toEqual({
      dateFrom: startOfLocalDay(new Date(2026, 3, 1)).toISOString(),
      dateTo: nextLocalDay(new Date(2026, 3, 21)).toISOString(),
      limit: 20,
      page: 3,
      projectId: TEST_IDS.projectOrion,
      search: undefined,
      taskId: TEST_IDS.taskReports,
    });
    expect(wrapper.get('[data-testid="date-range-filter"]').text()).toBe(
      "2026-04-01 - 2026-04-21",
    );
    expect(
      wrapper.get('[data-testid="project-filter-autocomplete"]').attributes("data-model-id"),
    ).toBe(TEST_IDS.projectOrion);
    expect(
      wrapper.get('[data-testid="project-filter-autocomplete"]').attributes("data-model-title"),
    ).toBe("Project Orion");
    expect(
      wrapper.get('[data-testid="filter-task-autocomplete"]').attributes("data-model-id"),
    ).toBe(TEST_IDS.taskReports);
    expect(
      wrapper.get('[data-testid="filter-task-autocomplete"]').attributes("data-model-title"),
    ).toBe("Improve reports filters");
    expect(
      wrapper.get('[data-testid="time-entries-pagination"]').attributes("data-current-page"),
    ).toBe("3");
    expect(
      wrapper.get('[data-testid="time-entries-pagination"]').attributes("data-rows-per-page"),
    ).toBe("20");
    expect(router.currentRoute.value.query).toEqual({
      dateFrom: startOfLocalDay(new Date(2026, 3, 1)).toISOString(),
      dateTo: nextLocalDay(new Date(2026, 3, 21)).toISOString(),
      page: "3",
      projectId: TEST_IDS.projectOrion,
      taskId: TEST_IDS.taskReports,
    });
  });

  it("clears URL project and task filters whose projects are no longer visible", async () => {
    const client = createClientMock({
      visibleProjects: [createProject()],
    });
    const { router, wrapper } = await mountView(client, {
      initialUrl:
        `/time-entries?projectId=${TEST_IDS.projectAdmin}` +
        `&taskId=${TEST_IDS.taskAdmin}&page=2`,
    });

    await flushPromises();

    const entryQueries = client.listOwnEntries.mock.calls.map((call) => call[0]);

    expect(entryQueries[0]?.projectId).toBe(TEST_IDS.projectAdmin);
    expect(entryQueries[0]?.taskId).toBe(TEST_IDS.taskAdmin);
    expect(entryQueries.at(-1)?.projectId).toBeUndefined();
    expect(entryQueries.at(-1)?.taskId).toBeUndefined();
    expect(entryQueries.at(-1)?.page).toBe(1);
    expect(
      wrapper.get('[data-testid="project-filter-autocomplete"]').attributes("data-model-id"),
    ).toBe("");
    expect(
      wrapper.get('[data-testid="filter-task-autocomplete"]').attributes("data-model-id"),
    ).toBe("");
    expect(router.currentRoute.value.query).toEqual({});
  });

  it.each([0, 30_000])("restores filters with the appropriate cache freshness when returning after %i ms", async (elapsed) => {
    const client = createClientMock();
    const { router, wrapper } = await mountView(client, {
      initialUrl: `/time-entries?projectId=${TEST_IDS.projectOrion}`,
    });

    await flushPromises();

    await router.push(`/time-entries?projectId=${TEST_IDS.projectAdmin}`);
    await flushPromises();

    expect(
      wrapper.get('[data-testid="project-filter-autocomplete"]').attributes("data-model-id"),
    ).toBe(TEST_IDS.projectAdmin);

    const calls = client.listOwnEntries.mock.calls.length;
    vi.setSystemTime(Date.now() + elapsed);
    await router.back();
    await flushPromises();

    expect(router.currentRoute.value.query).toEqual({
      projectId: TEST_IDS.projectOrion,
    });
    expect(
      wrapper.get('[data-testid="project-filter-autocomplete"]').attributes("data-model-id"),
    ).toBe(TEST_IDS.projectOrion);
    expect(client.listOwnEntries).toHaveBeenCalledTimes(calls + (elapsed === 0 ? 0 : 1));
    expect(client.listOwnEntries.mock.calls.at(-1)?.[0]).toMatchObject({
      projectId: elapsed === 0 ? TEST_IDS.projectAdmin : TEST_IDS.projectOrion,
      page: 1,
    });
  });

  it("clears filters when navigating back to an unfiltered history entry", async () => {
    const client = createClientMock();
    const { router, wrapper } = await mountView(client, {
      initialUrl: `/time-entries?projectId=${TEST_IDS.projectOrion}`,
    });

    await flushPromises();

    await router.push(`/time-entries`);
    await flushPromises();

    expect(
      wrapper.get('[data-testid="project-filter-autocomplete"]').attributes("data-model-id"),
    ).toBe("");

    expect(client.listOwnEntries.mock.calls.at(-1)?.[0]?.projectId).toBeUndefined();
    expect(client.listOwnEntries.mock.calls.at(-1)?.[0]).toMatchObject({
      page: 1,
    });
    expect(router.currentRoute.value.query).toEqual({});
  });

  it("rehydrates filters when the URL query changes for the current time-entries route", async () => {
    const client = createClientMock();
    const { router, wrapper } = await mountView(client);

    await flushPromises();

    await router.push(`/time-entries?projectId=${TEST_IDS.projectOrion}&taskId=${TEST_IDS.taskReports}`);
    await flushPromises();
    await flushPromises();

    expect(
      wrapper.get('[data-testid="project-filter-autocomplete"]').attributes("data-model-id"),
    ).toBe(TEST_IDS.projectOrion);
    expect(
      wrapper.get('[data-testid="filter-task-autocomplete"]').attributes("data-model-id"),
    ).toBe(TEST_IDS.taskReports);
    expect(client.listOwnEntries.mock.calls.at(-1)?.[0]).toMatchObject({
      projectId: TEST_IDS.projectOrion,
      taskId: TEST_IDS.taskReports,
    });
    expect(router.currentRoute.value.query).toEqual({
      projectId: TEST_IDS.projectOrion,
      taskId: TEST_IDS.taskReports,
    });
  });

  it("does not reload entries when navigating away and back with unchanged filters", async () => {
    const client = createClientMock();
    const { router, wrapper } = await mountView(client, {
      initialUrl: `/time-entries?projectId=${TEST_IDS.projectOrion}`,
    });

    await flushPromises();

    const callsBefore = client.listOwnEntries.mock.calls.length;

    await router.push("/");
    await flushPromises();
    await router.back();
    await flushPromises();

    expect(client.listOwnEntries.mock.calls.length).toBe(callsBefore);
    expect(
      wrapper.get('[data-testid="project-filter-autocomplete"]').attributes("data-model-id"),
    ).toBe(TEST_IDS.projectOrion);
  });

  it("drops a URL task filter whose task is not in the selected project", async () => {
    const unknownTaskId = "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2999";
    const client = createClientMock();
    const { wrapper } = await mountView(client, {
      initialUrl:
        `/time-entries?projectId=${TEST_IDS.projectOrion}` +
        `&taskId=${unknownTaskId}`,
    });

    await flushPromises();
    await flushPromises();

    expect(
      wrapper.get('[data-testid="project-filter-autocomplete"]').attributes("data-model-id"),
    ).toBe(TEST_IDS.projectOrion);
    expect(
      wrapper.get('[data-testid="filter-task-autocomplete"]').attributes("data-model-id"),
    ).toBe("");
    expect(client.listOwnEntries.mock.calls.at(-1)?.[0]).toMatchObject({
      projectId: TEST_IDS.projectOrion,
      page: 1,
    });
    expect(client.listOwnEntries.mock.calls.at(-1)?.[0]?.taskId).toBeUndefined();
    expect(client.listOwnEntries.mock.calls.at(-1)?.[0]).toMatchObject({
      projectId: TEST_IDS.projectOrion,
      page: 1,
    });
  });

  it("resolves a URL task filter label from the project task list when no entries match", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse(
        [],
        { limit: 20, page: 1, total: 0, totalPages: 0 },
      ),
    });
    const { wrapper } = await mountView(client, {
      initialUrl:
        `/time-entries?projectId=${TEST_IDS.projectOrion}` +
        `&taskId=${TEST_IDS.taskReports}`,
    });

    await flushPromises();
    await flushPromises();

    expect(
      wrapper.get('[data-testid="filter-task-autocomplete"]').attributes("data-model-id"),
    ).toBe(TEST_IDS.taskReports);
    expect(
      wrapper.get('[data-testid="filter-task-autocomplete"]').attributes("data-model-title"),
    ).toBe("Improve reports filters");
  });

  it("keeps an exact task-only link active when the selected period has no matching entries", async () => {
    const client = createClientMock({ entriesResponse: createEntryListResponse([]) });
    const { router, wrapper } = await mountView(client, {
      initialUrl: `/time-entries?taskId=${TEST_IDS.taskReports}`,
    });

    await flushPromises();

    const taskFilter = wrapper.get('[data-testid="filter-task-autocomplete"]');
    expect(taskFilter.attributes("data-model-title")).toBe("Improve reports filters");
    expect(router.currentRoute.value.query).toEqual({ taskId: TEST_IDS.taskReports });
    expect(client.listOwnEntries).toHaveBeenCalledTimes(1);
    expect(client.listOwnEntries.mock.calls[0]?.[0]).toMatchObject({
      projectId: undefined,
      search: undefined,
      taskId: TEST_IDS.taskReports,
    });
  });

  it("keeps a task-only filter active after a transient task lookup error", async () => {
    const client = createClientMock({ entriesResponse: createEntryListResponse([]) });
    client.getTask.mockRejectedValue(new ApiError("Service unavailable", { status: 503 }));
    const { router } = await mountView(client, {
      initialUrl: `/time-entries?taskId=${TEST_IDS.taskReports}`,
    });

    await flushPromises();

    expect(router.currentRoute.value.query).toEqual({ taskId: TEST_IDS.taskReports });
    expect(client.listOwnEntries).toHaveBeenCalledTimes(1);
    expect(client.listOwnEntries.mock.calls[0]?.[0]?.taskId).toBe(TEST_IDS.taskReports);
  });

  it("does not reuse a resolved task title when the next URL names a different project", async () => {
    const client = createClientMock({ entriesResponse: createEntryListResponse([]) });
    const { router, wrapper } = await mountView(client, {
      initialUrl: `/time-entries?projectId=${TEST_IDS.projectOrion}&taskId=${TEST_IDS.taskReports}`,
    });
    const taskFilter = wrapper.get('[data-testid="filter-task-autocomplete"]');

    await flushPromises();
    expect(taskFilter.attributes("data-model-title")).toBe("Improve reports filters");

    await router.push({
      name: routeNames.timeEntries,
      query: { projectId: TEST_IDS.projectAdmin, taskId: TEST_IDS.taskReports },
    });
    await flushPromises();

    expect(taskFilter.attributes("data-model-title")).toBe("");
    expect(router.currentRoute.value.query).toEqual({ projectId: TEST_IDS.projectAdmin });
    expect(client.listProjectTasks).toHaveBeenCalledWith(TEST_IDS.projectAdmin);
  });

  it("revalidates a task with a resolved label when project access narrows", async () => {
    const client = createClientMock({ entriesResponse: createEntryListResponse([]) });
    const { queryClient, router, wrapper } = await mountView(client, {
      initialUrl: `/time-entries?projectId=${TEST_IDS.projectOrion}&taskId=${TEST_IDS.taskReports}`,
    });
    const taskFilter = wrapper.get('[data-testid="filter-task-autocomplete"]');

    await flushPromises();
    expect(taskFilter.attributes("data-model-title")).toBe("Improve reports filters");

    client.listProjectTasks.mockResolvedValueOnce([]);
    queryClient.setQueryData(
      userProjectsKeys.visibleProjects({ userId: null, workspaceId: null }),
      [createProject({ accessScope: "own-time" })],
    );
    await flushPromises();

    expect(taskFilter.attributes("data-model-title")).toBe("");
    expect(router.currentRoute.value.query).toEqual({ projectId: TEST_IDS.projectOrion });
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
  });

  it("shows a selected task immediately and applies only its ID after a rename", async () => {
    const client = createClientMock();
    let resolveTasks!: (tasks: TaskResponse[]) => void;
    client.listProjectTasks.mockReturnValueOnce(
      new Promise((resolve) => { resolveTasks = resolve; }),
    );
    const { wrapper } = await mountView(client);
    const taskFilter = wrapper.get('[data-testid="filter-task-autocomplete"]');

    await flushPromises();
    await wrapper.get('[data-testid="filter-task-select"]').trigger("click");
    expect(taskFilter.attributes("data-model-title")).toBe("Ship admin polish");

    resolveTasks([createTask({
      id: TEST_IDS.taskAdmin,
      projectId: TEST_IDS.projectAdmin,
      title: "Ship renamed admin task",
    })]);
    await flushPromises();

    expect(taskFilter.attributes("data-model-title")).toBe("Ship renamed admin task");
    expect(client.listOwnEntries.mock.calls.at(-1)?.[0]).toMatchObject({
      search: undefined,
      taskId: TEST_IDS.taskAdmin,
    });
  });

  it("drops a URL task filter without a resolvable project", async () => {
    const unknownTaskId = "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2999";
    const client = createClientMock();
    const { wrapper } = await mountView(client, {
      initialUrl: `/time-entries?taskId=${unknownTaskId}`,
    });

    await flushPromises();
    await flushPromises();

    expect(
      wrapper.get('[data-testid="filter-task-autocomplete"]').attributes("data-model-id"),
    ).toBe("");
    expect(client.listOwnEntries.mock.calls.at(-1)?.[0]?.taskId).toBeUndefined();
  });

  it("applies the shared date range input and dropdown panel styling", async () => {
    const client = createClientMock();
    const { wrapper } = await mountView(client);

    await flushPromises();

    const dateRangeFilter = wrapper.get('[data-testid="date-range-filter"]');

    expect(dateRangeFilter.attributes("data-date-format")).toBe("M d, yy");
    expect(dateRangeFilter.attributes("data-manual-input")).toBe("true");
    expect(dateRangeFilter.attributes("data-placeholder")).toBe(
      "Select date range",
    );
    expect(dateRangeFilter.attributes("data-selection-mode")).toBe("range");
    expect(dateRangeFilter.attributes("data-show-button-bar")).toBe("true");
    expect(dateRangeFilter.attributes("data-show-clear")).toBe("true");
    expect(dateRangeFilter.attributes("data-show-icon")).toBe("true");
    expect(dateRangeFilter.attributes("data-pt-input-class")).toContain("h-[38px]");
    expect(dateRangeFilter.attributes("data-pt-input-class")).toContain("rounded-[6px]");
    expect(dateRangeFilter.attributes("data-pt-root-class")).toContain("h-[38px]");
    expect(dateRangeFilter.attributes("data-pt-panel-class")).toContain("shadow-popover");
    expect(dateRangeFilter.attributes("data-pt-panel-class")).toContain("rounded-md");
  });

  it("renders the ListPagination with correct props on desktop", async () => {
    const client = createClientMock();
    const { wrapper } = await mountView(client);

    await flushPromises();

    const pagination = wrapper.get('[data-testid="time-entries-pagination"]');

    expect(pagination.attributes("data-current-page")).toBe("1");
    expect(pagination.attributes("data-rows-per-page")).toBe("20");
    expect(pagination.attributes("data-total-records")).toBe("2");
    expect(wrapper.get('[data-testid="paginator-page-2"]').attributes("disabled")).toBeUndefined();
  });

  it("renders the ListPagination on mobile viewport", async () => {
    mockMatchMedia(true);

    const client = createClientMock();
    const { wrapper } = await mountView(client);

    await flushPromises();

    expect(wrapper.find('[data-testid="paginator-page-2"]').exists()).toBe(true);

    delete (window as Partial<Window>).matchMedia;
  });

  it("hides filter labels and table column headers in the time entries view", async () => {
    const client = createClientMock();
    const { wrapper } = await mountView(client);

    await flushPromises();

    expect(wrapper.get('label[for="time-entries-date-range"]').classes()).toContain("sr-only");
    expect(wrapper.get('label[for="time-entries-project-filter"]').classes()).toContain("sr-only");
    expect(wrapper.get('label[for="time-entries-task-filter"]').classes()).toContain("sr-only");
    expect(wrapper.findAll('[data-show-header="false"]')).toHaveLength(2);
  });

  it("clears the date range without dropping the other active filters", async () => {
    const client = createClientMock();
    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="date-range-filter"]').trigger("click");
    await wrapper.get('[data-testid="date-range-filter-select-range"]').trigger("click");
    await wrapper.get('[data-testid="date-range-confirm"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="project-filter-select"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="filter-task-search"]').trigger("click");
    await wrapper.get('[data-testid="filter-task-select"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="paginator-page-2"]').trigger("click");
    await flushPromises();
    // Live clear: the clear affordance emits the empty range immediately, so
    // no reopen or Confirm is needed before the entries query refreshes.
    await wrapper.get('[aria-label="Clear date range"]').trigger("click");
    await flushPromises();

    expect(client.listOwnEntries.mock.calls.at(-1)?.[0]).toEqual({
      dateFrom: undefined,
      dateTo: undefined,
      limit: 20,
      page: 1,
      projectId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f1002",
      search: undefined,
      taskId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2002",
    });
    expect(wrapper.get('[data-testid="date-range-filter"]').text()).toBe("");
  });

  it("clears a single-day date range without dropping the other active filters", async () => {
    const client = createClientMock();
    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="date-range-filter-start-only"]').trigger("click");
    await wrapper.get('[data-testid="date-range-confirm"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="project-filter-select"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="filter-task-search"]').trigger("click");
    await wrapper.get('[data-testid="filter-task-select"]').trigger("click");
    await flushPromises();

    expect(client.listOwnEntries.mock.calls.at(-1)?.[0]).toEqual({
      dateFrom: new Date(2026, 3, 1, 0, 0, 0, 0).toISOString(),
      dateTo: nextLocalDay(new Date(2026, 3, 1)).toISOString(),
      limit: 20,
      page: 1,
      projectId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f1002",
      search: undefined,
      taskId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2002",
    });

    await flushPromises();
    // Live clear of the flushed single day: the clear affordance emits null
    // immediately, so no reopen or Confirm is needed.
    await wrapper.get('[aria-label="Clear date range"]').trigger("click");
    await flushPromises();

    expect(client.listOwnEntries.mock.calls.at(-1)?.[0]).toEqual({
      dateFrom: undefined,
      dateTo: undefined,
      limit: 20,
      page: 1,
      projectId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f1002",
      search: undefined,
      taskId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2002",
    });
    expect(wrapper.get('[data-testid="date-range-filter"]').text()).toBe("");
  });

  it("shows task suggestions from the current filtered entries", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse([
        createEntry({
          id: TEST_IDS.completedEntry,
          project: {
            id: TEST_IDS.projectAdmin,
            name: "Admin Web",
          },
          projectId: TEST_IDS.projectAdmin,
          task: {
            id: TEST_IDS.taskAdmin,
            title: "Ship admin polish",
          },
          taskId: TEST_IDS.taskAdmin,
        }),
        createEntry({
          id: TEST_IDS.runningEntry,
        }),
      ]),
    });
    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="filter-task-search"]').trigger("click");
    await flushPromises();

    const filterSuggestions = wrapper.get('[data-testid="filter-task-autocomplete"]');

    expect(filterSuggestions.attributes("data-complete-on-focus")).toBe("true");
    expect(filterSuggestions.attributes("data-append-to")).toBe("self");
    expect(filterSuggestions.attributes("data-dropdown-mode")).toBe("blank");
    expect(filterSuggestions.attributes("data-min-length")).toBe("0");
    expect(client.listProjectTasks).not.toHaveBeenCalled();
    expect(filterSuggestions.text()).toContain("Ship admin polish");
    expect(filterSuggestions.text()).not.toContain("Improve reports filters");
  });

  it.each([403, 404])("does not reoffer a denied historical task after a %s", async (status) => {
    const task = createTask({
      id: TEST_IDS.taskAdmin,
      projectId: TEST_IDS.projectAdmin,
      title: "Ship admin polish",
    });
    const client = createClientMock({
      entriesResponse: createEntryListResponse([
        createEntry({
          project: { id: TEST_IDS.projectAdmin, name: "Admin Web" },
          projectId: TEST_IDS.projectAdmin,
          task: { id: task.id, title: task.title },
          taskId: task.id,
        }),
        createEntry({ id: TEST_IDS.runningEntry }),
      ]),
    });
    client.listProjectTasks.mockRejectedValueOnce(new ApiError("Task access denied", { status }));
    const { queryClient, wrapper } = await mountView(client);
    await flushPromises();

    const filter = wrapper.get('[data-testid="filter-task-autocomplete"]');
    await wrapper.get('[data-testid="filter-task-focus"]').trigger("click");
    expect(filter.text()).toContain(task.title);
    await wrapper.get('[data-testid="filter-task-select"]').trigger("click");
    await flushPromises();

    expect(filter.attributes("data-model-id")).toBe("");
    expect(filter.text()).not.toContain(task.title);
    await wrapper.get('[data-testid="filter-task-focus"]').trigger("click");
    expect(filter.text()).not.toContain(task.title);
    expect(filter.text()).toContain("Improve reports filters");
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);

    await queryClient.fetchQuery({
      queryKey: userProjectsKeys.projectTasks({ userId: null, workspaceId: null }, task.projectId, "project"),
      queryFn: async () => [task],
      staleTime: 0,
    });
    await flushPromises();
    await wrapper.get('[data-testid="filter-task-focus"]').trigger("click");
    expect(filter.text()).toContain(task.title);
  });

  it("does not reoffer a historical task omitted by a successful lookup even with server clock skew", async () => {
    const task = createTask({
      id: TEST_IDS.taskAdmin,
      projectId: TEST_IDS.projectAdmin,
      title: "Ship admin polish",
    });
    const client = createClientMock({
      entriesResponse: createEntryListResponse([
        createEntry({
          createdAt: new Date(Date.now() + 300_000).toISOString(),
          project: { id: TEST_IDS.projectAdmin, name: "Admin Web" },
          projectId: TEST_IDS.projectAdmin,
          task: { id: task.id, title: task.title },
          taskId: task.id,
        }),
      ]),
    });
    client.listProjectTasks.mockResolvedValueOnce([]);
    const { wrapper } = await mountView(client);
    await flushPromises();
    const filter = wrapper.get('[data-testid="filter-task-autocomplete"]');
    await wrapper.get('[data-testid="filter-task-focus"]').trigger("click");
    expect(filter.text()).toContain(task.title);
    await wrapper.get('[data-testid="filter-task-select"]').trigger("click");
    await flushPromises();
    expect(filter.attributes("data-model-id")).toBe("");
    await wrapper.get('[data-testid="filter-task-focus"]').trigger("click");
    expect(filter.text()).not.toContain(task.title);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
  });

  it("explicitly refreshes a successful empty project list without refetching entries", async () => {
    const client = createClientMock({ visibleProjects: [] });
    const { wrapper } = await mountView(client);
    await flushPromises();
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
    await wrapper.get('[data-testid="project-filter-search"]').trigger("click");
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);

    const refresh = () => wrapper.findAll("button").find((button) => button.text() === "Refresh projects");
    expect(refresh()).toBeDefined();
    const listReadsBeforeRefresh = client.listOwnEntries.mock.calls.length;
    client.listVisibleProjects.mockRejectedValueOnce(new ApiError("Temporarily unavailable", { status: 503 }));
    await refresh()!.trigger("click");
    await flushPromises();
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).toContain("Temporarily unavailable");

    client.listVisibleProjects.mockResolvedValueOnce([createProject()]);
    await refresh()!.trigger("click");
    await flushPromises();
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(3);
    expect(refresh()).toBeUndefined();
    await wrapper.get('[data-testid="project-filter-search"]').trigger("click");
    expect(wrapper.get('[data-testid="project-filter-autocomplete"]').text()).toContain("Project Orion");
    expect(client.listOwnEntries).toHaveBeenCalledTimes(listReadsBeforeRefresh);
  });

  it("filters closed tasks from manual entry selection without hiding historical filters", async () => {
    const closedTask = createTask({
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2999",
      projectId: TEST_IDS.projectAdmin,
      status: "closed",
      title: "Ship closed archive",
    });
    const client = createClientMock({
      entriesResponse: createEntryListResponse([
        createEntry({
          id: TEST_IDS.completedEntry,
          project: {
            id: TEST_IDS.projectAdmin,
            name: "Admin Web",
          },
          projectId: TEST_IDS.projectAdmin,
          task: {
            id: TEST_IDS.taskAdmin,
            title: "Ship admin polish",
          },
          taskId: TEST_IDS.taskAdmin,
        }),
        createEntry({
          id: TEST_IDS.runningEntry,
          project: {
            id: TEST_IDS.projectAdmin,
            name: "Admin Web",
          },
          projectId: TEST_IDS.projectAdmin,
          task: {
            id: closedTask.id,
            title: closedTask.title,
          },
          taskId: closedTask.id,
        }),
      ]),
      tasksByProject: {
        [TEST_IDS.projectAdmin]: [
          createTask({
            id: TEST_IDS.taskAdmin,
            projectId: TEST_IDS.projectAdmin,
            title: "Ship admin polish",
          }),
          closedTask,
        ],
      },
    });
    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="project-filter-select"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="filter-task-search"]').trigger("click");

    const filterSuggestions = wrapper.get('[data-testid="filter-task-autocomplete"]');

    expect(filterSuggestions.text()).toContain("Ship admin polish");
    expect(filterSuggestions.text()).toContain("Ship closed archive");

    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();

    const dialogSuggestions = wrapper.get('[data-testid="dialog-task-suggestions"]');

    expect(dialogSuggestions.text()).toContain("Ship admin polish");
    expect(dialogSuggestions.text()).not.toContain("Ship closed archive");
  });

  it("refreshes the empty project list from the open manual entry dialog", async () => {
    const client = createClientMock({ visibleProjects: [] });
    const { wrapper } = await mountView(client);
    await flushPromises();

    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await flushPromises();
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
    client.listVisibleProjects.mockResolvedValueOnce([createProject()]);
    await wrapper.get('[data-testid="dialog-refresh-projects"]').trigger("click");
    await flushPromises();
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(true);
  });

  it("shows all open project tasks in the create dialog after an empty task dropdown query", async () => {
    const secondOpenTask = createTask({
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f2998",
      projectId: TEST_IDS.projectAdmin,
      title: "Write release checklist",
    });
    const closedTask = createTask({
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f2999",
      projectId: TEST_IDS.projectAdmin,
      status: "closed",
      title: "Closed historical cleanup",
    });
    const client = createClientMock({
      entriesResponse: createEntryListResponse([createEntry()]),
      tasksByProject: {
        [TEST_IDS.projectAdmin]: [
          createTask({
            id: TEST_IDS.taskAdmin,
            projectId: TEST_IDS.projectAdmin,
            title: "Ship admin polish",
          }),
          secondOpenTask,
          closedTask,
        ],
      },
    });
    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();

    const dialogSuggestions = wrapper.get('[data-testid="dialog-task-suggestions"]');

    expect(client.listProjectTasks).toHaveBeenCalledWith(TEST_IDS.projectAdmin);
    expect(dialogSuggestions.text()).toContain("Ship admin polish");
    expect(dialogSuggestions.text()).toContain("Write release checklist");
    expect(dialogSuggestions.text()).not.toContain("Closed historical cleanup");

    await wrapper.get('[data-testid="dialog-task-search-polish"]').trigger("click");

    expect(dialogSuggestions.text()).toContain("Ship admin polish");
    expect(dialogSuggestions.text()).not.toContain("Write release checklist");

    await wrapper.get('[data-testid="dialog-task-search-empty"]').trigger("click");

    expect(dialogSuggestions.text()).toContain("Ship admin polish");
    expect(dialogSuggestions.text()).toContain("Write release checklist");
    expect(dialogSuggestions.text()).not.toContain("Closed historical cleanup");
  });

  it("shows all open project tasks in the edit dialog for an empty task dropdown query", async () => {
    const secondOpenTask = createTask({
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f2998",
      title: "Write release checklist",
    });
    const closedTask = createTask({
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f2999",
      status: "closed",
      title: "Closed historical cleanup",
    });
    const client = createClientMock({
      entriesResponse: createEntryListResponse([createEntry()]),
      tasksByProject: {
        [TEST_IDS.projectOrion]: [
          createTask(),
          secondOpenTask,
          closedTask,
        ],
      },
    });
    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entry-edit-entry-completed"]').trigger("click");
    await flushPromises();

    const dialogSuggestions = wrapper.get('[data-testid="dialog-task-suggestions"]');

    expect(client.listProjectTasks).toHaveBeenCalledWith(TEST_IDS.projectOrion);
    expect(dialogSuggestions.text()).toContain("Improve reports filters");
    expect(dialogSuggestions.text()).toContain("Write release checklist");
    expect(dialogSuggestions.text()).not.toContain("Closed historical cleanup");
  });

  it("appends unsynced GitHub issues in the manual dialog for a GitHub-backed project", async () => {
    const githubProject = createProject({
      id: TEST_IDS.githubProject,
      name: "My-test-org-for-clock/test-repo",
      source: "github",
    });
    const syncedTask = createTask({
      githubIssue: {
        githubRepo: "My-test-org-for-clock/test-repo",
        issueNumber: 1,
      },
      id: TEST_IDS.githubTaskIssueOne,
      projectId: TEST_IDS.githubProject,
      title: "some test issue",
    });
    const client = createClientMock({
      tasksByProject: {
        [TEST_IDS.githubProject]: [syncedTask],
      },
      visibleProjects: [createProject(), githubProject],
    });

    client.listProjectGitHubIssues.mockResolvedValue({
      items: [
        {
          id: "issue-1",
          nodeId: "node-1",
          number: 1,
          repository: {
            fullName: "My-test-org-for-clock/test-repo",
            name: "test-repo",
            owner: "My-test-org-for-clock",
          },
          state: "open",
          title: "some test issue",
          updatedAt: "2026-04-21T10:00:00.000Z",
          url: "https://github.com/My-test-org-for-clock/test-repo/issues/1",
        },
        {
          id: "issue-2",
          nodeId: "node-2",
          number: 2,
          repository: {
            fullName: "My-test-org-for-clock/test-repo",
            name: "test-repo",
            owner: "My-test-org-for-clock",
          },
          state: "open",
          title: "second test issue",
          updatedAt: "2026-04-21T10:01:00.000Z",
          url: "https://github.com/My-test-org-for-clock/test-repo/issues/2",
        },
      ],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
    });

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-github"]').trigger("click");
    await flushPromises();

    const dialogSuggestions = wrapper.get('[data-testid="dialog-task-suggestions"]');

    expect(client.listProjectTasks).toHaveBeenCalledWith(TEST_IDS.githubProject);
    expect(client.listProjectGitHubIssues).toHaveBeenCalledWith(
      TEST_IDS.githubProject,
      { limit: 30, state: "open" },
    );
    expect(dialogSuggestions.text()).toContain("some test issue");
    expect(dialogSuggestions.text()).toContain("second test issue");
    expect(dialogSuggestions.text().match(/some test issue/g)?.length ?? 0).toBe(1);
  });

  it("keeps GitHub suggestion failures distinct from an empty manual-entry task state", async () => {
    const githubProject = createProject({
      id: TEST_IDS.githubProject,
      name: "My-test-org-for-clock/test-repo",
      source: "github",
    });
    const localTask = createTask({
      id: TEST_IDS.githubTaskIssueOne,
      projectId: TEST_IDS.githubProject,
      title: "some test issue",
    });
    const client = createClientMock({
      tasksByProject: {
        [TEST_IDS.githubProject]: [localTask],
      },
      visibleProjects: [createProject(), githubProject],
    });

    client.listProjectGitHubIssues.mockRejectedValueOnce(
      new Error("GitHub is temporarily unavailable"),
    );

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-github"]').trigger("click");
    await flushPromises();

    expect(wrapper.get('[data-testid="dialog-tasks-error"]').text()).toBe(
      "GitHub is temporarily unavailable",
    );
    expect(wrapper.get('[data-testid="dialog-task-suggestions"]').text()).toContain(
      "some test issue",
    );
  });

  it("creates a manual entry and refreshes the current list page", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse([createEntry()], {
        limit: 20,
        page: 1,
        total: 40,
        totalPages: 2,
      }),
    });
    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="paginator-page-2"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-admin"]').trigger("click");
    await wrapper.get('[data-testid="dialog-description"]').trigger("click");
    await wrapper.get('[data-testid="dialog-started"]').trigger("click");
    await wrapper.get('[data-testid="dialog-ended"]').trigger("click");
    await wrapper.get('[data-testid="dialog-billable"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();

    expect(client.createManualEntry).toHaveBeenCalledWith({
      description: "Manual cleanup",
      endedAt: "2026-04-21T10:45:00.000Z",
      isBillable: true,
      startedAt: "2026-04-21T09:15:00.000Z",
      taskId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2002",
    });
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(false);
    expect(client.listOwnEntries.mock.calls.map((call) => call[0])).toContainEqual({
      dateFrom: undefined,
      dateTo: undefined,
      limit: 20,
      page: 2,
      projectId: undefined,
      search: undefined,
      taskId: undefined,
    });
    expect(primeVueMocks.toastAdd).not.toHaveBeenCalledWith(
      expect.objectContaining({ summary: "Time entry created" }),
    );
  });

  it("materializes a selected GitHub issue before creating a manual entry", async () => {
    const githubProject = createProject({
      id: TEST_IDS.githubProject,
      name: "My-test-org-for-clock/test-repo",
      source: "github",
    });
    const materializedTask = createTask({
      githubIssue: {
        githubRepo: "My-test-org-for-clock/test-repo",
        issueNumber: 2,
      },
      id: TEST_IDS.githubTaskIssueTwo,
      projectId: TEST_IDS.githubProject,
      title: "second test issue",
    });
    const client = createClientMock({
      visibleProjects: [createProject(), githubProject],
    });

    client.listProjectGitHubIssues.mockResolvedValue({
      items: [
        {
          id: "issue-2",
          nodeId: "node-2",
          number: 2,
          repository: {
            fullName: "My-test-org-for-clock/test-repo",
            name: "test-repo",
            owner: "My-test-org-for-clock",
          },
          state: "open",
          title: "second test issue",
          updatedAt: "2026-04-21T10:01:00.000Z",
          url: "https://github.com/My-test-org-for-clock/test-repo/issues/2",
        },
      ],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
    });
    client.ensureGitHubIssueTask.mockResolvedValue(materializedTask);

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-github"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-github-issue"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();

    expect(client.ensureGitHubIssueTask).toHaveBeenCalledWith({
      projectId: TEST_IDS.githubProject,
      issueNumber: 2,
    });
    expect(client.createManualEntry).toHaveBeenCalledWith({
      description: null,
      endedAt: "2026-04-21T07:00:00.000Z",
      isBillable: true,
      startedAt: "2026-04-21T06:00:00.000Z",
      taskId: TEST_IDS.githubTaskIssueTwo,
    });
  });

  it("materializes a selected GitHub issue before updating a manual entry", async () => {
    const githubProject = createProject({
      id: TEST_IDS.githubProject,
      name: "My-test-org-for-clock/test-repo",
      source: "github",
    });
    const entry = createEntry({
      project: {
        id: TEST_IDS.githubProject,
        name: githubProject.name,
      },
      projectId: TEST_IDS.githubProject,
      task: {
        id: TEST_IDS.githubTaskIssueOne,
        title: "some test issue",
      },
      taskId: TEST_IDS.githubTaskIssueOne,
    });
    const syncedTask = createTask({
      githubIssue: {
        githubRepo: "My-test-org-for-clock/test-repo",
        issueNumber: 1,
      },
      id: TEST_IDS.githubTaskIssueOne,
      projectId: TEST_IDS.githubProject,
      title: "some test issue",
    });
    const materializedTask = createTask({
      githubIssue: {
        githubRepo: "My-test-org-for-clock/test-repo",
        issueNumber: 2,
      },
      id: TEST_IDS.githubTaskIssueTwo,
      projectId: TEST_IDS.githubProject,
      title: "second test issue",
    });
    const client = createClientMock({
      entriesResponse: createEntryListResponse([entry]),
      tasksByProject: {
        [TEST_IDS.githubProject]: [syncedTask],
      },
      visibleProjects: [githubProject],
    });

    client.listProjectGitHubIssues.mockResolvedValue({
      items: [
        {
          id: "issue-1",
          nodeId: "node-1",
          number: 1,
          repository: {
            fullName: "My-test-org-for-clock/test-repo",
            name: "test-repo",
            owner: "My-test-org-for-clock",
          },
          state: "open",
          title: "some test issue",
          updatedAt: "2026-04-21T10:00:00.000Z",
          url: "https://github.com/My-test-org-for-clock/test-repo/issues/1",
        },
        {
          id: "issue-2",
          nodeId: "node-2",
          number: 2,
          repository: {
            fullName: "My-test-org-for-clock/test-repo",
            name: "test-repo",
            owner: "My-test-org-for-clock",
          },
          state: "open",
          title: "second test issue",
          updatedAt: "2026-04-21T10:01:00.000Z",
          url: "https://github.com/My-test-org-for-clock/test-repo/issues/2",
        },
      ],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
    });
    client.ensureGitHubIssueTask.mockResolvedValue(materializedTask);

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entry-edit-entry-completed"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-github-issue"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();

    expect(client.ensureGitHubIssueTask).toHaveBeenCalledWith({
      projectId: TEST_IDS.githubProject,
      issueNumber: 2,
    });
    expect(client.updateEntry).toHaveBeenCalledWith(
      TEST_IDS.completedEntry,
      expect.objectContaining({
        taskId: TEST_IDS.githubTaskIssueTwo,
      }),
    );
  });

  it("keeps the manual-entry dialog open and skips entry creation when GitHub issue materialization fails", async () => {
    const githubProject = createProject({
      id: TEST_IDS.githubProject,
      name: "My-test-org-for-clock/test-repo",
      source: "github",
    });
    const client = createClientMock({
      visibleProjects: [createProject(), githubProject],
    });

    client.listProjectGitHubIssues.mockResolvedValue({
      items: [
        {
          id: "issue-2",
          nodeId: "node-2",
          number: 2,
          repository: {
            fullName: "My-test-org-for-clock/test-repo",
            name: "test-repo",
            owner: "My-test-org-for-clock",
          },
          state: "open",
          title: "second test issue",
          updatedAt: "2026-04-21T10:01:00.000Z",
          url: "https://github.com/My-test-org-for-clock/test-repo/issues/2",
        },
      ],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
    });
    client.ensureGitHubIssueTask.mockRejectedValueOnce(
      new Error("GitHub issue is closed"),
    );

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-github"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-github-issue"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();

    expect(client.ensureGitHubIssueTask).toHaveBeenCalledWith({
      projectId: TEST_IDS.githubProject,
      issueNumber: 2,
    });
    expect(client.createManualEntry).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="dialog-request-error"]').text()).toBe(
      "GitHub issue is closed",
    );
    expect(primeVueMocks.toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: "error",
        summary: "Could not create time entry",
      }),
    );
  });

  it("creates a new task before saving a manual time entry", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse([createEntry()]),
    });
    const createdTask = createTask({
      defaultBillableForTimeEntries: false,
      id: TEST_IDS.taskCreated,
      projectId: TEST_IDS.projectAdmin,
      title: "Write release checklist",
    });

    client.listVisibleProjects.mockResolvedValueOnce([
      createProject(),
      createProject({
        defaultBillableForTasks: false,
        id: TEST_IDS.projectAdmin,
        name: "Admin Web",
      }),
    ]);
    client.createTask.mockResolvedValueOnce(createdTask);

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-new"]').trigger("click");
    await wrapper.get('[data-testid="dialog-new-task-title"]').trigger("click");
    await wrapper.get('[data-testid="dialog-started"]').trigger("click");
    await wrapper.get('[data-testid="dialog-ended"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();
    await flushPromises();

    expect(client.createTask).toHaveBeenCalledWith(TEST_IDS.projectAdmin, {
      defaultBillableForTimeEntries: false,
      title: "Write release checklist",
    });
    expect(client.createManualEntry).toHaveBeenCalledWith({
      description: null,
      endedAt: "2026-04-21T10:45:00.000Z",
      isBillable: false,
      startedAt: "2026-04-21T09:15:00.000Z",
      taskId: TEST_IDS.taskCreated,
    });
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(false);
    expect(primeVueMocks.toastAdd).not.toHaveBeenCalledWith(
      expect.objectContaining({
        severity: "success",
        summary: "Task created",
      }),
    );
  });

  it("clears an inline New task when selected-project access narrows to own-time", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse([createEntry()]),
    });
    const fullProject = createProject({
      id: TEST_IDS.projectAdmin,
      name: "Admin Web",
    });
    const ownTimeProject = createProject({
      accessScope: "own-time",
      capabilities: { canManageTasks: false },
      id: TEST_IDS.projectAdmin,
      name: "Admin Web",
    });

    client.listVisibleProjects.mockResolvedValueOnce([createProject(), fullProject]);

    const { queryClient, wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-new"]').trigger("click");
    await wrapper.get('[data-testid="dialog-new-task-title"]').trigger("click");

    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe("New task");
    expect(wrapper.get('[data-testid="dialog-new-task-title-value"]').text()).toBe(
      "Write release checklist",
    );

    queryClient.setQueryData(
      userProjectsKeys.visibleProjects({ userId: null, workspaceId: null }),
      [createProject(), ownTimeProject],
    );
    await nextTick();

    expect(wrapper.get('[data-testid="dialog-task-suggestions"]').text()).not.toContain(
      "New task",
    );
    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe("");
    expect(wrapper.get('[data-testid="dialog-new-task-title-value"]').text()).toBe("");

    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();

    expect(client.createTask).not.toHaveBeenCalled();
    expect(client.createManualEntry).not.toHaveBeenCalled();
  });

  it("clears an open dialog target when a visible-project refresh revokes access", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse([createEntry()]),
    });

    const { queryClient, wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-admin"]').trigger("click");

    expect(wrapper.get('[data-testid="time-entry-dialog"]').attributes("project-id")).toBe(
      TEST_IDS.projectAdmin,
    );
    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe("Ship admin polish");

    queryClient.setQueryData(
      userProjectsKeys.visibleProjects({ userId: null, workspaceId: null }),
      [],
    );
    await nextTick();

    expect(wrapper.get('[data-testid="time-entry-dialog"]').attributes("project-id")).toBeUndefined();
    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe("");

    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();

    expect(client.createManualEntry).not.toHaveBeenCalled();
  });

  it.each([200, 403, 404, 503])("reconciles project and task filters and URL on a visible-project response of %i", async (status) => {
    const client = createClientMock();
    const { queryClient, router, wrapper } = await mountView(client, { initialUrl: "/time-entries" });

    await flushPromises();
    await wrapper.get('[data-testid="project-filter-search"]').trigger("click");
    await wrapper.get('[data-testid="filter-task-focus"]').trigger("click");
    await wrapper.get('[data-testid="project-filter-select"]').trigger("click");
    await wrapper.get('[data-testid="filter-task-select"]').trigger("click");
    await flushPromises();

    const projectFilter = wrapper.get('[data-testid="project-filter-autocomplete"]');
    const taskFilter = wrapper.get('[data-testid="filter-task-autocomplete"]');
    expect(projectFilter.attributes("data-model-id")).toBe(TEST_IDS.projectAdmin);
    expect(taskFilter.attributes("data-model-id")).toBe(TEST_IDS.taskAdmin);
    expect(projectFilter.text()).toContain("Project Orion");

    const key = userProjectsKeys.visibleProjects({ userId: null, workspaceId: null });
    if (status === 200) queryClient.setQueryData(key, []);
    else await expect(queryClient.fetchQuery({
      queryKey: key,
      queryFn: async () => { throw new ApiError("Project read failed", { status }); },
      staleTime: 0,
    })).rejects.toThrow("Project read failed");
    await flushPromises();

    if (status === 503) {
      expect(projectFilter.attributes("data-model-id")).toBe(TEST_IDS.projectAdmin);
      expect(taskFilter.attributes("data-model-id")).toBe(TEST_IDS.taskAdmin);
      expect(router.currentRoute.value.query).toEqual({
        projectId: TEST_IDS.projectAdmin, taskId: TEST_IDS.taskAdmin,
      });
      return;
    }
    expect(projectFilter.attributes("data-model-id")).toBe("");
    expect(taskFilter.attributes("data-model-id")).toBe("");
    expect(projectFilter.text()).not.toContain("Project Orion");
    expect(router.currentRoute.value.query).toEqual({});
  });

  it("keeps authorized historical entries without suggesting tasks from revoked projects again", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse([createEntry()]),
    });
    const { queryClient, wrapper } = await mountView(client);
    const taskFilter = wrapper.get('[data-testid="filter-task-autocomplete"]');
    await flushPromises();
    await wrapper.get('[data-testid="filter-task-focus"]').trigger("click");
    expect(taskFilter.text()).toContain("Improve reports filters");

    queryClient.setQueryData(
      userProjectsKeys.visibleProjects({ userId: null, workspaceId: null }),
      [createProject({ id: TEST_IDS.projectAdmin, name: "Admin Web" })],
    );
    await flushPromises();
    expect(client.listOwnEntries).toHaveBeenCalledTimes(2);
    expect(wrapper.find(`[data-testid="time-entry-range-${TEST_IDS.completedEntry}"]`).exists()).toBe(true);

    await wrapper.get('[data-testid="filter-task-focus"]').trigger("click");
    expect(taskFilter.text()).not.toContain("Improve reports filters");
  });

  it("reloads task suggestions with the narrowed project scope after the dialog reopens", async () => {
    const fullAccessTask = createTask({
      id: TEST_IDS.taskAdmin,
      projectId: TEST_IDS.projectAdmin,
      title: "Ship admin polish",
    });
    const restrictedSiblingTask = createTask({
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f2998",
      projectId: TEST_IDS.projectAdmin,
      title: "Restricted sibling task",
    });
    const ownTask = createTask({
      accessScope: "own-time",
      capabilities: { canManageTasks: false },
      id: "018f08cc-7f7f-7f7f-8f8f-9f9f9f2999",
      projectId: TEST_IDS.projectAdmin,
      title: "Own task",
    });
    const narrowedProject = createProject({
      accessScope: "own-time",
      capabilities: { canManageTasks: false },
      id: TEST_IDS.projectAdmin,
      name: "Admin Web",
    });
    const client = createClientMock();
    client.listProjectTasks
      .mockResolvedValueOnce([fullAccessTask, restrictedSiblingTask])
      .mockResolvedValueOnce([ownTask]);
    const { queryClient, wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();

    expect(wrapper.get('[data-testid="dialog-task-suggestions"]').text()).toContain(
      "Restricted sibling task",
    );

    await wrapper.get('[data-testid="dialog-close"]').trigger("click");
    queryClient.setQueryData(
      userProjectsKeys.visibleProjects({ userId: null, workspaceId: null }),
      [createProject(), narrowedProject],
    );
    await nextTick();

    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();

    const taskSuggestions = wrapper.get('[data-testid="dialog-task-suggestions"]').text();

    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    expect(taskSuggestions).toContain("Own task");
    expect(taskSuggestions).not.toContain("Restricted sibling task");
  });

  it.each([200, 403, 404, 503])("reconciles a selected task when its visible project task read returns %s", async (status) => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse([createEntry()]),
    });
    const { queryClient, wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-admin"]').trigger("click");

    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe("Ship admin polish");

    if (status === 200) client.listProjectTasks.mockResolvedValueOnce([]);
    else client.listProjectTasks.mockRejectedValueOnce(new ApiError("Task read failed", { status }));
    queryClient.setQueryData(
      userProjectsKeys.visibleProjects({ userId: null, workspaceId: null }),
      [
        createProject(),
        createProject({
          id: TEST_IDS.projectAdmin,
          name: "Admin Web",
          totalSeconds: 1800,
        }),
      ],
    );
    await flushPromises();
    await flushPromises();

    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe(status === 503 ? "Ship admin polish" : "");
    if (status === 503) return;

    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();

    expect(client.createManualEntry).not.toHaveBeenCalled();
  });

  it("blocks save until an authoritative task-scope refresh clears a stale selection", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse([createEntry()]),
    });
    let resolveTaskRefresh: (tasks: TaskResponse[]) => void;
    const taskRefresh = new Promise<TaskResponse[]>((resolve) => {
      resolveTaskRefresh = resolve;
    });
    const { queryClient, wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-admin"]').trigger("click");

    client.listProjectTasks.mockImplementationOnce(() => taskRefresh);
    queryClient.setQueryData(
      userProjectsKeys.visibleProjects({ userId: null, workspaceId: null }),
      [
        createProject(),
        createProject({
          id: TEST_IDS.projectAdmin,
          name: "Admin Web",
          totalSeconds: 1800,
        }),
      ],
    );
    await nextTick();

    expect(wrapper.get('[data-testid="dialog-save"]').attributes("disabled")).toBeDefined();
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    expect(client.createManualEntry).not.toHaveBeenCalled();

    resolveTaskRefresh!([]);
    await flushPromises();

    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe("");
    expect(wrapper.get('[data-testid="dialog-save"]').attributes("disabled")).toBeUndefined();
  });

  it.each([false, true])("reconciles an edit replacement after own-time access narrows while preserving the original entry (cancel previous focus %s)", async (cancelPreviousFocus) => {
    const project = createProject({ id: TEST_IDS.projectAdmin, name: "Admin Web" });
    const original = createTask({ projectId: project.id, title: "Original own task" });
    const replacement = createTask({ id: TEST_IDS.taskAdmin, projectId: project.id, title: "Ship admin polish" });
    const entry = createEntry({
      projectId: project.id, project: { id: project.id, name: project.name },
      taskId: original.id, task: { id: original.id, title: original.title },
    });
    const client = createClientMock({
      entriesResponse: createEntryListResponse([entry]),
      visibleProjects: [project, createProject({ id: TEST_IDS.githubProject })],
      tasksByProject: { [project.id]: [original, replacement] },
    });
    const { queryClient, wrapper } = await mountView(client);
    await flushPromises();
    await wrapper.get('[data-testid="time-entry-edit-entry-completed"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-admin"]').trigger("click");
    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe(replacement.title);

    let resolveTasks!: (tasks: TaskResponse[]) => void;
    client.listProjectTasks.mockImplementationOnce(() => new Promise((resolve) => { resolveTasks = resolve; }));
    queryClient.setQueryData(
      userProjectsKeys.visibleProjects({ userId: null, workspaceId: null }),
      [{ ...project, accessScope: "own-time", capabilities: { canManageTasks: false } }, createProject({ id: TEST_IDS.githubProject })],
    );
    await nextTick();
    expect(wrapper.get('[data-testid="dialog-save"]').attributes("disabled")).toBeDefined();
    // A successful refresh of an unrelated project must not supersede the
    // pending selected-project lookup or issue another request.
    queryClient.setQueryData(
      userProjectsKeys.visibleProjects({ userId: null, workspaceId: null }),
      [{ ...project, accessScope: "own-time", capabilities: { canManageTasks: false } }, createProject({ id: TEST_IDS.githubProject, name: "Renamed" })],
    );
    await flushPromises();
    expect(wrapper.get('[data-testid="dialog-save"]').attributes("disabled")).toBeDefined();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    const ownTasks = [{ ...original, accessScope: "own-time" as const, capabilities: { canManageTasks: false } }];
    if (cancelPreviousFocus) {
      const narrowedKey = userProjectsKeys.projectTasks(
        { userId: null, workspaceId: null }, project.id, "own-time",
      );
      let finishReplacement!: (tasks: TaskResponse[]) => void;
      client.listProjectTasks.mockImplementationOnce(() => new Promise((resolve) => { finishReplacement = resolve; }));
      // The timer's authoritative check discards reads that predate a
      // distinct focus wave. Both consumers share the replacement.
      await queryClient.cancelQueries({ exact: true, queryKey: narrowedKey });
      const replacementRead = queryClient.fetchQuery({
        queryKey: narrowedKey,
        queryFn: () => client.listProjectTasks(project.id),
        staleTime: 0,
      });
      await flushPromises();
      expect(wrapper.get('[data-testid="dialog-save"]').attributes("disabled")).toBeDefined();
      expect(wrapper.get('[data-testid="time-entry-dialog"]').attributes("data-loading-tasks")).toBe("true");
      expect(client.listProjectTasks).toHaveBeenCalledTimes(3);
      resolveTasks(ownTasks);
      await flushPromises();
      expect(wrapper.get('[data-testid="dialog-save"]').attributes("disabled")).toBeDefined();
      finishReplacement(ownTasks);
      await replacementRead;
    } else {
      resolveTasks(ownTasks);
    }
    await flushPromises();
    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe("");
    expect(wrapper.get('[data-testid="dialog-task-suggestions"]').text()).not.toContain(replacement.title);
    expect(wrapper.get('[data-testid="dialog-task-suggestions"]').text()).toContain(original.title);
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();
    expect(client.updateEntry).not.toHaveBeenCalled();

    await wrapper.get('[data-testid="dialog-task-original"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();
    expect(client.updateEntry).toHaveBeenCalledOnce();
    expect(client.updateEntry).toHaveBeenCalledWith(entry.id, expect.objectContaining({ taskId: original.id }));
  });

  it("revalidates an own-time edit replacement when the visible-project response is structurally unchanged", async () => {
    const project = createProject({ id: TEST_IDS.projectAdmin, name: "Admin Web", accessScope: "own-time", capabilities: { canManageTasks: false } });
    const original = createTask({ projectId: project.id, title: "Original own task", accessScope: project.accessScope, capabilities: project.capabilities });
    const replacement = createTask({ id: TEST_IDS.taskAdmin, projectId: project.id, title: "Ship admin polish", accessScope: project.accessScope, capabilities: project.capabilities });
    const entry = createEntry({ projectId: project.id, project: { id: project.id, name: project.name }, taskId: original.id, task: { id: original.id, title: original.title } });
    const client = createClientMock({ entriesResponse: createEntryListResponse([entry]), visibleProjects: [project], tasksByProject: { [project.id]: [original, replacement] } });
    const { queryClient, wrapper } = await mountView(client);
    await flushPromises();
    await wrapper.get('[data-testid="time-entry-edit-entry-completed"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-admin"]').trigger("click");
    const key = userProjectsKeys.visibleProjects({ userId: null, workspaceId: null });
    const previous = queryClient.getQueryData(key);
    client.listProjectTasks.mockResolvedValueOnce([original]);
    await queryClient.fetchQuery({ queryKey: key, queryFn: client.listVisibleProjects, staleTime: 0 });
    await flushPromises();

    expect(queryClient.getQueryData(key)).toBe(previous);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe("");
    expect(wrapper.get('[data-testid="dialog-task-suggestions"]').text()).not.toContain(replacement.title);
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    expect(client.updateEntry).not.toHaveBeenCalled();
  });

  function createOwnTimeRefreshFixture(accessScope: ProjectResponse["accessScope"] = "own-time") {
    const project = createProject({ id: TEST_IDS.projectAdmin, name: "Admin Web", accessScope, capabilities: { canManageTasks: accessScope === "project" } });
    const retained = createTask({ projectId: project.id, title: "Original own task", accessScope, capabilities: project.capabilities });
    const revoked = createTask({ id: TEST_IDS.taskAdmin, projectId: project.id, title: "Ship admin polish", accessScope, capabilities: project.capabilities });
    const entry = createEntry({ projectId: project.id, project: { id: project.id, name: project.name }, taskId: retained.id, task: { id: retained.id, title: retained.title } });
    const siblingEntry = createEntry({ id: TEST_IDS.updatedEntry, projectId: project.id, project: entry.project, taskId: revoked.id, task: { id: revoked.id, title: revoked.title } });
    const running = createEntry({ id: TEST_IDS.runningEntry, endedAt: null, durationSeconds: null, source: "web" });
    const client = createClientMock({
      entriesResponse: createEntryListResponse([entry, siblingEntry]),
      visibleProjects: [project, createProject()], tasksByProject: { [project.id]: [retained, revoked] },
    });
    client.getCurrentTimer.mockResolvedValue({ timeEntry: running });
    return { client, project, retained, revoked, entry };
  }

  it.each(["create", "edit"])("refreshes every open own-time dialog target on unchanged visibility (%s)", async (mode) => {
    const { client, retained, revoked } = createOwnTimeRefreshFixture();
    const { queryClient, wrapper } = await mountView(client);
    await flushPromises();
    if (mode === "create") {
      await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
      await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    } else {
      await wrapper.get('[data-testid="time-entry-edit-entry-completed"]').trigger("click");
    }
    await flushPromises();
    const selectedBefore = mode === "create" ? "" : retained.title;
    const suggestions = wrapper.get('[data-testid="dialog-task-suggestions"]');
    expect(suggestions.text()).toContain(revoked.title);
    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe(selectedBefore);
    const visibleKey = userProjectsKeys.visibleProjects({ userId: null, workspaceId: null });
    const previous = queryClient.getQueryData(visibleKey);
    let resolveTasks!: (tasks: TaskResponse[]) => void;
    client.listProjectTasks.mockImplementationOnce(() => new Promise(resolve => { resolveTasks = resolve; }));
    await queryClient.fetchQuery({ queryKey: visibleKey, queryFn: client.listVisibleProjects, staleTime: 0 });
    await flushPromises();
    expect(queryClient.getQueryData(visibleKey)).toBe(previous);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    expect(wrapper.get('[data-testid="dialog-save"]').attributes("disabled")).toBeDefined();
    expect(suggestions.text()).not.toContain(revoked.title);
    await wrapper.get('[data-testid="dialog-task-admin"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    expect(client.createManualEntry).not.toHaveBeenCalled();
    expect(client.updateEntry).not.toHaveBeenCalled();
    resolveTasks([retained]);
    await flushPromises();
    expect(suggestions.text()).not.toContain(revoked.title);
    expect(suggestions.text()).toContain(retained.title);
    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe(selectedBefore);
    // A delayed option-selection event cannot reintroduce a revoked task.
    await wrapper.get('[data-testid="dialog-task-admin"]').trigger("click");
    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe(selectedBefore);
    if (mode === "create") {
      await wrapper.get('[data-testid="dialog-save"]').trigger("click");
      expect(client.createManualEntry).not.toHaveBeenCalled();
      await wrapper.get('[data-testid="dialog-task-original"]').trigger("click");
      await wrapper.get('[data-testid="dialog-save"]').trigger("click");
      await flushPromises();
      expect(client.createManualEntry).toHaveBeenCalledWith(expect.objectContaining({ taskId: retained.id }));
    } else {
      await wrapper.get('[data-testid="dialog-save"]').trigger("click");
      await flushPromises();
      expect(client.updateEntry).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ taskId: retained.id }));
    }
  });

  it.each(["revoked", "retained", "shared", "full-scope"])("checks own-time filter access after identical visible projects (%s)", async (variant) => {
    const { client, project, retained, revoked } = createOwnTimeRefreshFixture(variant === "full-scope" ? "project" : "own-time");
    const selected = variant === "retained" ? retained : revoked;
    const { queryClient, wrapper, router } = await mountView(client, { initialUrl: `/time-entries?projectId=${project.id}&taskId=${selected.id}` });
    await flushPromises();
    const taskFilter = wrapper.get('[data-testid="filter-task-autocomplete"]');
    expect(taskFilter.attributes("data-model-id")).toBe(selected.id);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    if (variant === "shared" || variant === "full-scope") {
      await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
      await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
      await flushPromises();
      expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    }
    const key = userProjectsKeys.visibleProjects({ userId: null, workspaceId: null });
    const before = queryClient.getQueryData(key);
    client.listProjectTasks.mockResolvedValueOnce([retained]);
    await queryClient.fetchQuery({ queryKey: key, queryFn: client.listVisibleProjects, staleTime: 0 });
    await flushPromises();
    expect(queryClient.getQueryData(key)).toBe(before);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(variant === "full-scope" ? 1 : 2);
    expect(client.listProjectTasks.mock.calls.every(([id]) => id === project.id)).toBe(true);
    if (variant === "retained" || variant === "full-scope") {
      expect(taskFilter.attributes("data-model-id")).toBe(selected.id);
      expect(router.currentRoute.value.query.taskId).toBe(selected.id);
    } else {
      expect(taskFilter.attributes("data-model-id")).toBe("");
      expect(router.currentRoute.value.query.taskId).toBeUndefined();
      expect(router.currentRoute.value.query.projectId).toBe(project.id);
      await wrapper.get('[data-testid="filter-task-focus"]').trigger("click");
      expect(taskFilter.text()).not.toContain(revoked.title);
    }
    if (variant === "shared") {
      const suggestions = wrapper.get('[data-testid="dialog-task-suggestions"]');
      expect(suggestions.text()).toContain(retained.title);
      expect(suggestions.text()).not.toContain(revoked.title);
    }
  });

  it("supersedes an unresolved own-time dialog read on a distinct visibility wave", async () => {
    const { client, retained, revoked } = createOwnTimeRefreshFixture();
    const { queryClient, wrapper } = await mountView(client);
    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();
    let resolveOld!: (tasks: TaskResponse[]) => void;
    let resolveCurrent!: (tasks: TaskResponse[]) => void;
    client.listProjectTasks.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
    client.listProjectTasks.mockImplementationOnce(() => new Promise(resolve => { resolveCurrent = resolve; }));
    const key = userProjectsKeys.visibleProjects({ userId: null, workspaceId: null });
    await queryClient.fetchQuery({ queryKey: key, queryFn: client.listVisibleProjects, staleTime: 0 });
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    await queryClient.fetchQuery({ queryKey: key, queryFn: client.listVisibleProjects, staleTime: 0 });
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(3);
    resolveOld([retained, revoked]);
    await flushPromises();
    expect(wrapper.get('[data-testid="dialog-save"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get('[data-testid="dialog-task-suggestions"]').text()).not.toContain(revoked.title);
    resolveCurrent([retained]);
    await flushPromises();
    expect(wrapper.get('[data-testid="dialog-save"]').attributes("disabled")).toBeUndefined();
    expect(wrapper.get('[data-testid="dialog-task-suggestions"]').text()).not.toContain(revoked.title);
    expect(wrapper.get('[data-testid="dialog-task-suggestions"]').text()).toContain(retained.title);
  });

  it("does not publish a pre-visibility task result while the next own-time check is held", async () => {
    const { client, retained, revoked, project } = createOwnTimeRefreshFixture();
    const { queryClient, wrapper } = await mountView(client);
    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();
    let resolveOld!: (tasks: TaskResponse[]) => void;
    let resolveProjects!: (projects: ProjectResponse[]) => void;
    client.listProjectTasks.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
    const key = userProjectsKeys.visibleProjects({ userId: null, workspaceId: null });
    await queryClient.fetchQuery({ queryKey: key, queryFn: client.listVisibleProjects, staleTime: 0 });
    await flushPromises();
    client.listVisibleProjects.mockImplementationOnce(() => new Promise(resolve => { resolveProjects = resolve; }));
    client.listProjectTasks.mockResolvedValueOnce([retained]);
    const visibility = queryClient.fetchQuery({ queryKey: key, queryFn: client.listVisibleProjects, staleTime: 0 });
    await flushPromises();
    resolveOld([retained, revoked]);
    await flushPromises();
    expect(wrapper.get('[data-testid="dialog-save"]').attributes("disabled")).toBeDefined();
    await wrapper.get('[data-testid="dialog-task-search-empty"]').trigger("click");
    expect(wrapper.get('[data-testid="dialog-task-suggestions"]').text()).not.toContain(revoked.title);
    await wrapper.get('[data-testid="dialog-task-admin"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    expect(client.createManualEntry).not.toHaveBeenCalled();
    resolveProjects([project, createProject()]);
    await visibility;
    await flushPromises();
    expect(client.listProjectTasks).toHaveBeenCalledTimes(3);
    expect(wrapper.get('[data-testid="dialog-save"]').attributes("disabled")).toBeUndefined();
    expect(wrapper.get('[data-testid="dialog-task-suggestions"]').text()).not.toContain(revoked.title);
    expect(wrapper.get('[data-testid="dialog-task-suggestions"]').text()).toContain(retained.title);
  });

  it.each(["refresh", "project", "original"])("blocks a narrowed replacement following a failed task read and preserves the draft (retry %s)", async (retry) => {
    const project = createProject({ id: TEST_IDS.projectAdmin, name: "Admin Web" });
    const narrowed = { ...project, accessScope: "own-time" as const, capabilities: { canManageTasks: false } };
    const original = createTask({ projectId: project.id, title: "Original own task" });
    const replacement = createTask({ id: TEST_IDS.taskAdmin, projectId: project.id, title: "Ship admin polish" });
    const entry = createEntry({ projectId: project.id, project: { id: project.id, name: project.name }, taskId: original.id, task: { id: original.id, title: original.title } });
    const client = createClientMock({ entriesResponse: createEntryListResponse([entry]), visibleProjects: [project], tasksByProject: { [project.id]: [original, replacement] } });
    const { queryClient, wrapper } = await mountView(client);
    await flushPromises();
    await wrapper.get('[data-testid="time-entry-edit-entry-completed"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-admin"]').trigger("click");
    await wrapper.get('[data-testid="dialog-description"]').trigger("click");

    client.listVisibleProjects.mockResolvedValue([narrowed]);
    client.listProjectTasks.mockRejectedValueOnce(new ApiError("Task read failed", { status: 503 }));
    await queryClient.fetchQuery({ queryKey: userProjectsKeys.visibleProjects({ userId: null, workspaceId: null }), queryFn: client.listVisibleProjects, staleTime: 0 });
    await flushPromises();
    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe(replacement.title);
    expect(wrapper.get('[data-testid="dialog-task-suggestions"]').text()).not.toContain(replacement.title);
    expect(wrapper.get('[data-testid="dialog-tasks-error"]').text()).toBe("Task read failed");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();
    expect(client.updateEntry).not.toHaveBeenCalled();
    expect(wrapper.get('[data-testid="dialog-request-error"]').text()).toContain("Task access could not be verified");

    if (retry === "refresh") {
      client.listProjectTasks.mockResolvedValueOnce([{ ...original, accessScope: narrowed.accessScope, capabilities: narrowed.capabilities }]);
      await wrapper.get('[data-testid="dialog-refresh-projects"]').trigger("click");
      await flushPromises();
      expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe("");
      expect(client.listProjectTasks).toHaveBeenCalledTimes(3);
    }
    if (retry === "project") {
      client.listProjectTasks.mockResolvedValueOnce([original, replacement].map((task) => ({ ...task, accessScope: narrowed.accessScope, capabilities: narrowed.capabilities })));
      await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
      await flushPromises();
      await wrapper.get('[data-testid="dialog-task-admin"]').trigger("click");
    } else {
      await wrapper.get('[data-testid="dialog-task-original"]').trigger("click");
    }
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();
    expect(client.updateEntry).toHaveBeenCalledOnce();
    expect(client.updateEntry).toHaveBeenCalledWith(entry.id, expect.objectContaining({ taskId: retry === "project" ? replacement.id : original.id, description: "Manual cleanup" }));
  });

  it("does not let the old edit target reconciliation lock or overwrite a newly selected project", async () => {
    const client = createClientMock({ entriesResponse: createEntryListResponse([createEntry()]) });
    const { queryClient, wrapper } = await mountView(client);
    await flushPromises();
    await wrapper.get('[data-testid="time-entry-edit-entry-completed"]').trigger("click");
    await flushPromises();
    let resolveOldTasks!: (tasks: TaskResponse[]) => void;
    client.listProjectTasks.mockImplementationOnce(() => new Promise((resolve) => { resolveOldTasks = resolve; }));
    queryClient.setQueryData(
      userProjectsKeys.visibleProjects({ userId: null, workspaceId: null }),
      [createProject({ accessScope: "own-time", capabilities: { canManageTasks: false } }),
        createProject({ id: TEST_IDS.projectAdmin, name: "Admin Web" })],
    );
    await nextTick();
    expect(wrapper.get('[data-testid="dialog-save"]').attributes("disabled")).toBeDefined();
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-admin"]').trigger("click");
    expect(wrapper.get('[data-testid="dialog-save"]').attributes("disabled")).toBeUndefined();
    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe("Ship admin polish");
    resolveOldTasks([]);
    await flushPromises();
    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe("Ship admin polish");
    expect(wrapper.get('[data-testid="dialog-task-suggestions"]').text()).toContain("Ship admin polish");
    expect(wrapper.get('[data-testid="dialog-save"]').attributes("disabled")).toBeUndefined();
  });

  it("keeps an owned entry target while its project becomes inactive", async () => {
    const entry = createEntry({
      project: { id: TEST_IDS.projectAdmin, name: "Admin Web" },
      projectId: TEST_IDS.projectAdmin,
      task: { id: TEST_IDS.taskAdmin, title: "Ship admin polish" },
      taskId: TEST_IDS.taskAdmin,
    });
    const client = createClientMock({
      entriesResponse: createEntryListResponse([entry]),
    });
    const { queryClient, wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entry-edit-entry-completed"]').trigger("click");
    await flushPromises();

    queryClient.setQueryData(
      userProjectsKeys.visibleProjects({ userId: null, workspaceId: null }),
      [
        createProject(),
        createProject({
          id: TEST_IDS.projectAdmin,
          isActive: false,
          name: "Admin Web",
        }),
      ],
    );
    await flushPromises();

    expect(wrapper.get('[data-testid="time-entry-dialog"]').attributes("project-id")).toBe(
      TEST_IDS.projectAdmin,
    );
    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe("Ship admin polish");
    await expect(queryClient.fetchQuery({
      queryKey: userProjectsKeys.visibleProjects({ userId: null, workspaceId: null }),
      queryFn: async () => { throw new ApiError("Project collection denied", { status: 403 }); },
      staleTime: 0,
    })).rejects.toThrow("Project collection denied");
    await flushPromises();
    expect(wrapper.get('[data-testid="time-entry-dialog"]').attributes("project-id")).toBeUndefined();
    expect(wrapper.get('[data-testid="dialog-task-value"]').text()).toBe("");
  });

  it("rejects a stale New task selection in an own-time project before requesting creation", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse([createEntry()]),
      visibleProjects: [
        createProject({
          accessScope: "own-time",
          capabilities: { canManageTasks: false },
          id: TEST_IDS.projectAdmin,
          name: "Admin Web",
        }),
      ],
    });

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-new"]').trigger("click");
    await wrapper.get('[data-testid="dialog-new-task-title"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();

    expect(wrapper.get('[data-testid="dialog-task-suggestions"]').text()).not.toContain(
      "New task",
    );
    expect(client.createTask).not.toHaveBeenCalled();
    expect(client.createManualEntry).not.toHaveBeenCalled();
  });

  it("validates the final new-task entry payload after task creation", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse([createEntry()]),
    });
    const createdTask = createTask({
      defaultBillableForTimeEntries: false,
      id: "created-task",
      projectId: TEST_IDS.projectAdmin,
      title: "Write release checklist",
    });

    client.createTask.mockResolvedValueOnce(createdTask);

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-new"]').trigger("click");
    await wrapper.get('[data-testid="dialog-new-task-title"]').trigger("click");
    await wrapper.get('[data-testid="dialog-started"]').trigger("click");
    await wrapper.get('[data-testid="dialog-ended"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();
    await flushPromises();

    expect(client.createTask).toHaveBeenCalledWith(
      TEST_IDS.projectAdmin,
      expect.objectContaining({ title: "Write release checklist" }),
    );
    expect(client.createManualEntry).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="dialog-request-error"]').text()).toBe(
      "Time entry values are invalid.",
    );
  });

  it("keeps new task creation failures visible without saving the entry", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse([createEntry()]),
    });

    client.createTask.mockRejectedValueOnce(new Error("Task title already exists"));

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-new"]').trigger("click");
    await wrapper.get('[data-testid="dialog-new-task-title"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();

    expect(client.createTask).toHaveBeenCalledWith(
      TEST_IDS.projectAdmin,
      expect.objectContaining({ title: "Write release checklist" }),
    );
    expect(client.createManualEntry).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="dialog-new-task-title-error"]').text()).toBe(
      "Task title already exists",
    );
    expect(primeVueMocks.toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: "error",
        summary: "Could not create the task",
      }),
    );
  });

  it("keeps edit failures retryable with the backend message visible", async () => {
    const client = createClientMock();

    client.updateEntry.mockRejectedValueOnce(new Error("Task is inactive"));

    const { wrapper } = await mountView(client);

    await flushPromises();
    const editButtons = wrapper.findAll('[data-testid="time-entry-edit-entry-completed"]');
    await editButtons[editButtons.length - 1]!.trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-project-admin"]').trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-task-admin"]').trigger("click");
    await wrapper.get('[data-testid="dialog-description"]').trigger("click");
    await wrapper.get('[data-testid="dialog-ended"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();

    expect(client.updateEntry).toHaveBeenCalledWith(
      TEST_IDS.completedEntry,
      expect.objectContaining({
        description: "Manual cleanup",
        taskId: "018f08cc-7f7f-7f7f-8f8f-9f9f9f9f2002",
      }),
    );
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="dialog-request-error"]').text()).toBe("Task is inactive");
    expect(primeVueMocks.toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: "error",
        summary: "Could not update time entry",
      }),
    );
  });

  it("confirms dialog deletes, refreshes on success, and keeps failures visible on error", async () => {
    const client = createClientMock();

    client.deleteEntry.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Delete failed"));

    const { wrapper } = await mountView(client);

    await flushPromises();
    const editButtons = wrapper.findAll('[data-testid="time-entry-edit-entry-completed"]');
    await editButtons[editButtons.length - 1]!.trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-delete"]').trigger("click");
    await primeVueMocks.confirmRequire.mock.calls[0]?.[0].accept();
    await flushPromises();
    await flushPromises();

    expect(client.deleteEntry).toHaveBeenCalledWith(TEST_IDS.completedEntry);
    expect(client.listOwnEntries).toHaveBeenCalledTimes(2);

    const nextEditButtons = wrapper.findAll('[data-testid="time-entry-edit-entry-completed"]');
    await nextEditButtons[nextEditButtons.length - 1]!.trigger("click");
    await flushPromises();
    await wrapper.get('[data-testid="dialog-delete"]').trigger("click");
    await primeVueMocks.confirmRequire.mock.calls[1]?.[0].accept();
    await flushPromises();

    expect(primeVueMocks.toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: "error",
        summary: "Could not delete time entry",
      }),
    );
  });

  it("debounces the task search before requesting entries", async () => {
    const client = createClientMock();
    const { wrapper } = await mountView(client);

    await flushPromises();

    const callsBeforeTyping = client.listOwnEntries.mock.calls.length;

    await wrapper.get('[data-testid="filter-task-type"]').trigger("click");
    await flushPromises();

    expect(client.listOwnEntries.mock.calls.length).toBe(callsBeforeTyping);

    vi.advanceTimersByTime(INPUT_DEBOUNCE_MS);
    await flushPromises();

    expect(client.listOwnEntries.mock.calls.length).toBe(callsBeforeTyping + 1);
    expect(client.listOwnEntries.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({ page: 1, search: "shi" }),
    );
  });

  it("requests entries at once for a task picked from the list", async () => {
    const client = createClientMock();
    const { wrapper } = await mountView(client);

    await flushPromises();

    const callsBeforeSelect = client.listOwnEntries.mock.calls.length;

    await wrapper.get('[data-testid="filter-task-select"]').trigger("click");
    await flushPromises();

    expect(client.listOwnEntries.mock.calls.length).toBe(callsBeforeSelect + 1);
  });

  it("debounces clearing the project filter by emptying the field", async () => {
    const client = createClientMock();
    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="project-filter-select"]').trigger("click");
    await flushPromises();

    const callsBeforeClearing = client.listOwnEntries.mock.calls.length;

    await wrapper.get('[data-testid="project-filter-clear-typing"]').trigger("click");
    await flushPromises();

    expect(client.listOwnEntries.mock.calls.length).toBe(callsBeforeClearing);

    vi.advanceTimersByTime(INPUT_DEBOUNCE_MS);
    await flushPromises();

    expect(client.listOwnEntries.mock.calls.length).toBe(callsBeforeClearing);
  });

  it("keeps populated rows mounted while a filter change updates the list", async () => {
    const client = createClientMock();
    const { wrapper } = await mountView(client);

    await flushPromises();

    client.listOwnEntries.mockReturnValue(
      new Promise<TimeEntryListResponse>(() => undefined),
    );

    await wrapper.get('[data-testid="filter-task-type"]').trigger("click");
    vi.advanceTimersByTime(INPUT_DEBOUNCE_MS);
    await flushPromises();

    expect(wrapper.find('[data-testid="time-entries-loading"]').exists()).toBe(false);
    expect(wrapper.attributes("aria-busy")).toBe("true");
    expect(wrapper.text()).not.toContain("Updating time entries");
    expect(wrapper.find('[data-testid="date-range-filter"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="filter-task-autocomplete"]').exists()).toBe(true);
  });

  it("retains prior rows and blocks stale row actions while a delayed filter result is pending", async () => {
    const client = createClientMock();
    const { topBarTimerDialogController, wrapper } = await mountView(client);

    await flushPromises();
    let resolveFiltered!: (value: TimeEntryListResponse) => void;
    client.listOwnEntries.mockImplementationOnce(
      () => new Promise<TimeEntryListResponse>((resolve) => { resolveFiltered = resolve; }),
    );

    await wrapper.get('[data-testid="filter-task-type"]').trigger("click");
    vi.advanceTimersByTime(INPUT_DEBOUNCE_MS);
    await flushPromises();

    expect(wrapper.text()).toContain("Improve reports filters");
    expect(wrapper.attributes("aria-busy")).toBe("true");
    expect(wrapper.text()).not.toContain("Updating time entries");
    expect(wrapper.get('[data-testid="paginator-page-2"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get(`[data-testid="time-entry-start-timer-${TEST_IDS.completedEntry}"]`).attributes("disabled")).toBeDefined();
    expect(wrapper.get('[data-testid="time-entry-edit-entry-completed"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get(`[data-testid="time-entry-open-timer-${TEST_IDS.runningEntry}"]`).attributes("disabled")).toBeDefined();
    expect(wrapper.get(`[data-testid="time-entry-stop-timer-${TEST_IDS.runningEntry}"]`).attributes("disabled")).toBeDefined();

    await wrapper.get('[data-testid="time-entries-day-create-2026-04-21"]').trigger("click");
    await wrapper.get(`[data-testid="time-entry-start-timer-${TEST_IDS.completedEntry}"]`).trigger("click");
    await wrapper.get('[data-testid="time-entry-edit-entry-completed"]').trigger("click");
    await wrapper.get(`[data-testid="time-entry-open-timer-${TEST_IDS.runningEntry}"]`).trigger("click");
    await wrapper.get(`[data-testid="time-entry-stop-timer-${TEST_IDS.runningEntry}"]`).trigger("click");

    expect(client.startTimer).not.toHaveBeenCalled();
    expect(client.stopTimer).not.toHaveBeenCalled();
    expect(topBarTimerDialogController.requestOpen).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(false);

    resolveFiltered({ items: [], meta: { limit: 20, page: 1, total: 0, totalPages: 0 } });
    await flushPromises();
    expect(wrapper.find('[data-testid="time-entries-empty-state"]').exists()).toBe(true);
  });

  it("disables the empty-state create action while a delayed filter result retains an empty placeholder", async () => {
    const client = createClientMock({
      entriesResponse: createEntryListResponse([], {
        limit: 20,
        page: 1,
        total: 0,
        totalPages: 0,
      }),
    });
    const { wrapper } = await mountView(client);

    await flushPromises();
    expect(wrapper.find('[data-testid="time-entries-empty-state"]').exists()).toBe(true);

    let resolveFiltered!: (value: TimeEntryListResponse) => void;
    client.listOwnEntries.mockImplementationOnce(
      () => new Promise<TimeEntryListResponse>((resolve) => { resolveFiltered = resolve; }),
    );
    await wrapper.get('[data-testid="filter-task-type"]').trigger("click");
    vi.advanceTimersByTime(INPUT_DEBOUNCE_MS);
    await flushPromises();

    const createButton = wrapper.get('button[aria-label="New time entry"]');
    expect(wrapper.attributes("aria-busy")).toBe("true");
    expect(createButton.attributes("disabled")).toBeDefined();

    await createButton.trigger("click");
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(false);

    resolveFiltered(createEntryListResponse([], {
      limit: 20,
      page: 1,
      total: 0,
      totalPages: 0,
    }));
    await flushPromises();

    expect(createButton.attributes("disabled")).toBeUndefined();
    await createButton.trigger("click");
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(true);
  });

  it("keeps rows, pagination, filter focus, and an open dialog through a same-key refresh failure and delayed retry", async () => {
    const client = createClientMock();
    const { queryClient, wrapper } = await mountView(client);
    let resolveRetry!: (response: TimeEntryListResponse) => void;

    await flushPromises();
    document.body.appendChild(wrapper.element);
    const filter = wrapper.get('[data-testid="filter-task-focus"]');
    (filter.element as HTMLButtonElement).focus();
    await wrapper.get('[data-testid="time-entry-edit-entry-completed"]').trigger("click");
    await flushPromises();
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(true);

    client.listOwnEntries.mockRejectedValueOnce(new Error("Refresh failed"));
    await queryClient.invalidateQueries({
      queryKey: timeEntriesKeys.all({ userId: null, workspaceId: null }),
    });
    await flushPromises();

    expect(wrapper.text()).toContain("Improve reports filters");
    expect(wrapper.find('[data-testid="time-entries-refresh-error"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="time-entries-groups"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="paginator-page-2"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(true);
    expect(document.activeElement).toBe(filter.element);

    client.listOwnEntries.mockImplementationOnce(
      () => new Promise<TimeEntryListResponse>((resolve) => { resolveRetry = resolve; }),
    );
    await wrapper.get('[data-testid="time-entries-refresh-error"] button').trigger("click");
    await flushPromises();

    expect(wrapper.text()).toContain("Improve reports filters");
    expect(wrapper.find('[data-testid="time-entries-groups"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="paginator-page-2"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="time-entry-dialog"]').exists()).toBe(true);
    expect(document.activeElement).toBe(filter.element);

    resolveRetry(createEntryListResponse([
      createEntry({ id: TEST_IDS.completedEntry }),
      createEntry({
        durationSeconds: null,
        endedAt: null,
        id: TEST_IDS.runningEntry,
      }),
    ]));
    await flushPromises();

    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="time-entries-refresh-error"]').exists()).toBe(false);
    });
    expect(wrapper.find('[data-testid="time-entries-groups"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="paginator-page-2"]').exists()).toBe(true);
  });
});
