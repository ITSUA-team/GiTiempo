import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { focusManager } from "@tanstack/vue-query";
import { ApiError } from "@gitiempo/web-shared/http";
import { readonly, shallowRef } from "vue";
import type {
  BatchProjectTasksResponse,
  ProjectResponse,
  TaskResponse,
  TimeEntryListResponse,
  TimeEntryResponse,
} from "@gitiempo/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TimeEntriesClient } from "@/services/time-entries-client";
import { readProjectTasksQueryKey } from "@/lib/query-keys";
import { batchResultsFromTaskFixtures } from "@/test/project-task-batch-fixtures";
import { createTestQueryClient, createTestQueryPlugin } from "@/test/query-client";
import { useAuthStore } from "@/stores/auth";
import { topBarTimerDialogControllerKey } from "@/composables/timer/useTopBarTimerDialogController";

const clientRef = vi.hoisted(() => ({
  current: null as unknown,
}));
const primeVueMocks = vi.hoisted(() => ({
  confirmRequire: vi.fn(),
  toastAdd: vi.fn(),
}));
const topBarTimerDialogMocks = vi.hoisted(() => ({
  requestOpen: vi.fn(),
}));
const topBarTimerDialogController = {
  openRequestId: readonly(shallowRef(0)),
  requestOpen: topBarTimerDialogMocks.requestOpen,
};
const mountedWrappers: Array<{ unmount: () => void }> = [];

vi.mock("@/config/clients", () => ({
  createDefaultTimeEntriesClient: () => clientRef.current,
}));

vi.mock("primevue/useconfirm", () => ({
  useConfirm: () => ({ require: primeVueMocks.confirmRequire }),
}));

vi.mock("primevue/usetoast", () => ({
  useToast: () => ({ add: primeVueMocks.toastAdd }),
}));

function createProject(
  id: string,
  name: string,
  isActive = true,
  defaultBillableForTasks = true,
): ProjectResponse {
  return {
    accessScope: "project",
    capabilities: { canManageTasks: true },
    color: null,
    createdAt: "2026-04-20T12:00:00.000Z",
    defaultBillableForTasks,
    description: null,
    id,
    isActive,
    members: [],
    name,
    source: "manual",
    referenceProvenance: null,
    timeRoundingStepMinutes: null,
    trackingMode: "managed",
    totalSeconds: 43200,
    updatedAt: "2026-04-20T12:00:00.000Z",
    visibility: "public",
    workspaceId: "workspace-1",
  };
}

function createTask(
  id: string,
  projectId: string,
  title: string,
  overrides: Partial<TaskResponse> = {},
): TaskResponse {
  return {
    accessScope: "project",
    capabilities: { canManageTasks: true },
    createdAt: "2026-04-20T12:00:00.000Z",
    defaultBillableForTimeEntries: true,
    githubIssue: null,
    id,
    isActive: true,
    projectId,
    status: "open",
    title,
    updatedAt: "2026-04-21T10:00:00.000Z",
    workspaceId: "workspace-1",
    ...overrides,
  };
}

function createRunningTimer(taskId: string): TimeEntryResponse {
  return {
    endedAt: null,
    id: "entry-1",
    taskId,
  } as TimeEntryResponse;
}

function createClientMock(): TimeEntriesClient & {
  backfillTaskBillableDefault: ReturnType<typeof vi.fn<TimeEntriesClient["backfillTaskBillableDefault"]>>;
  createManualEntry: ReturnType<typeof vi.fn<TimeEntriesClient["createManualEntry"]>>;
  createTask: ReturnType<typeof vi.fn<TimeEntriesClient["createTask"]>>;
  deleteEntry: ReturnType<typeof vi.fn<TimeEntriesClient["deleteEntry"]>>;
  deleteTask: ReturnType<typeof vi.fn<TimeEntriesClient["deleteTask"]>>;
  ensureGitHubIssueTask: ReturnType<typeof vi.fn<TimeEntriesClient["ensureGitHubIssueTask"]>>;
  getCurrentTimer: ReturnType<typeof vi.fn<TimeEntriesClient["getCurrentTimer"]>>;
  listProjectGitHubIssues: ReturnType<typeof vi.fn<TimeEntriesClient["listProjectGitHubIssues"]>>;
  listOwnEntries: ReturnType<typeof vi.fn<TimeEntriesClient["listOwnEntries"]>>;
  listProjectTimeEntries: ReturnType<typeof vi.fn<TimeEntriesClient["listProjectTimeEntries"]>>;
  listProjectTasks: ReturnType<typeof vi.fn<TimeEntriesClient["listProjectTasks"]>>;
  listProjectTasksBatch: ReturnType<typeof vi.fn<TimeEntriesClient["listProjectTasksBatch"]>>;
  listVisibleProjects: ReturnType<typeof vi.fn<TimeEntriesClient["listVisibleProjects"]>>;
  startTimer: ReturnType<typeof vi.fn<TimeEntriesClient["startTimer"]>>;
  stopTimer: ReturnType<typeof vi.fn<TimeEntriesClient["stopTimer"]>>;
  updateEntry: ReturnType<typeof vi.fn<TimeEntriesClient["updateEntry"]>>;
  updateTask: ReturnType<typeof vi.fn<TimeEntriesClient["updateTask"]>>;
} {
  const client = {
    backfillTaskBillableDefault: vi.fn(async () => ({
      timeEntriesUpdated: 0,
    })),
    createManualEntry: vi.fn(async () => {
      throw new Error("unused");
    }),
    createTask: vi.fn<TimeEntriesClient["createTask"]>(async (projectId, input) =>
      createTask("task-new", projectId, input.title, {
        defaultBillableForTimeEntries:
          input.defaultBillableForTimeEntries ?? true,
      }),
    ),
    deleteEntry: vi.fn(async () => undefined),
    deleteTask: vi.fn(async () => undefined),
    ensureGitHubIssueTask: vi.fn(async () => {
      throw new Error("unused");
    }),
    getCurrentTimer: vi.fn(async () => ({ timeEntry: null })),
    getTask: vi.fn(),
    listGitHubOwners: vi.fn(),
    listGitHubProjectIssues: vi.fn(),
    listGitHubProjects: vi.fn(),
    listProjectGitHubIssues: vi.fn(async () => ({
      items: [],
      pagination: { hasNextPage: false, limit: 30, nextPageToken: null },
    })),
    listOwnEntries: vi.fn(async (): Promise<TimeEntryListResponse> => ({
      items: [],
      meta: { limit: 10, page: 1, total: 0, totalPages: 0 },
    })),
    listProjectTimeEntries: vi.fn(async (): Promise<TimeEntryListResponse> => ({
      items: [],
      meta: { limit: 1, page: 1, total: 0, totalPages: 0 },
    })),
    listProjectTasks: vi.fn<TimeEntriesClient["listProjectTasks"]>(async () => []),
    listVisibleProjects: vi.fn<TimeEntriesClient["listVisibleProjects"]>(async () => []),
    startTimerFromGitHub: vi.fn(),
    startTimer: vi.fn(async () => {
      throw new Error("unused");
    }),
    stopTimer: vi.fn(async () => {
      throw new Error("unused");
    }),
    updateEntry: vi.fn(async () => {
      throw new Error("unused");
    }),
    updateTask: vi.fn<TimeEntriesClient["updateTask"]>(async (taskId, input) =>
      createTask(taskId, "project-1", input.title ?? "Updated task", {
        defaultBillableForTimeEntries:
          input.defaultBillableForTimeEntries ?? true,
        status: input.status ?? "open",
      }),
    ),
  };
  return {
    ...client,
    listProjectTasksBatch: batchResultsFromTaskFixtures(client.listProjectTasks, client.listVisibleProjects),
  };
}

async function mountView(client = createClientMock()) {
  const pinia = createPinia();
  const queryClient = createTestQueryClient();

  setActivePinia(pinia);
  useAuthStore().accessToken = "access-token";
  clientRef.current = client;

  const ProjectView = (await import("./ProjectView.vue")).default;
  const wrapper = mount(ProjectView, {
    global: {
      plugins: [pinia, createTestQueryPlugin(queryClient)],
      stubs: {
        AutoComplete: {
          emits: ["complete", "update:modelValue"],
          props: [
            "inputId",
            "dropdown",
            "forceSelection",
            "modelValue",
            "optionLabel",
            "placeholder",
            "suggestions",
          ],
          template: `
            <div v-bind="$attrs">
              <input
                :data-dropdown="String(
                  dropdown !== undefined && dropdown !== false,
                )"
                :data-force-selection="String(
                  forceSelection !== undefined && forceSelection !== false,
                )"
                :id="inputId"
                :placeholder="placeholder"
                :value="typeof modelValue === 'string' ? modelValue : modelValue?.label ?? ''"
                @input="$emit('update:modelValue', $event.target.value)"
              />
              <button
                :data-testid="inputId + '-complete'"
                type="button"
                @click="$emit('complete', { query: '' })"
              >
                Complete
              </button>
              <button
                v-for="option in suggestions"
                :key="option.value ?? option.id"
                :data-option-kind="option.kind ?? ''"
                :data-testid="inputId + '-option-' + (option.value ?? option.id)"
                type="button"
                @click="$emit('update:modelValue', option)"
              >
                <slot name="option" :option="option">
                  {{ option[optionLabel] }}
                </slot>
              </button>
            </div>
          `,
        },
        Button: {
          emits: ["click"],
          props: ["disabled", "label"],
          template:
            '<button type="button" :disabled="disabled" @click="$emit(\'click\')">{{ label }}</button>',
        },
        BillableDefaultBackfillDialog: {
          emits: ["close", "submit", "update:updateTimeEntries"],
          props: ["entityName", "isSubmitting", "updateTimeEntries"],
          template: `
            <div data-testid="task-backfill-dialog">
              <p data-testid="task-backfill-name">{{ entityName }}</p>
              <p data-testid="task-backfill-update-time-entries">{{ String(updateTimeEntries) }}</p>
              <button data-testid="task-backfill-uncheck" type="button" @click="$emit('update:updateTimeEntries', false)">Do not update time entries</button>
              <button data-testid="task-backfill-submit" type="button" @click="$emit('submit')">Update existing records</button>
              <button data-testid="task-backfill-close" type="button" @click="$emit('close')">Close</button>
            </div>
          `,
        },
        ProjectTaskDialog: {
          emits: [
            "close",
            "deleteTask",
            "save",
            "update:defaultBillableForTimeEntries",
            "update:projectId",
            "update:status",
            "update:title",
          ],
          props: [
            "defaultBillableForTimeEntries",
            "isDeleting",
            "isOpen",
            "requestErrorMessage",
            "valueTitle",
          ],
          template: `
            <div v-if="isOpen" data-testid="project-task-dialog">
              <p data-testid="dialog-title-value">{{ valueTitle }}</p>
              <p data-testid="dialog-default-billable">{{ String(defaultBillableForTimeEntries) }}</p>
              <p data-testid="dialog-request-error">{{ requestErrorMessage }}</p>
              <button data-testid="dialog-title-input" type="button" @click="$emit('update:title', 'Write release checklist')">Title</button>
              <button data-testid="dialog-edit-title-input" type="button" @click="$emit('update:title', 'Updated task')">Edit title</button>
              <button data-testid="dialog-default-false" type="button" @click="$emit('update:defaultBillableForTimeEntries', false)">Default false</button>
              <button data-testid="dialog-default-true" type="button" @click="$emit('update:defaultBillableForTimeEntries', true)">Default true</button>
              <button data-testid="dialog-status-input" type="button" @click="$emit('update:status', 'closed')">Status</button>
              <button data-testid="dialog-delete" type="button" @click="$emit('deleteTask')">Delete task</button>
              <button data-testid="dialog-save" type="button" @click="$emit('save')">Save</button>
              <button data-testid="dialog-close" type="button" @click="$emit('close')">Close</button>
            </div>
          `,
        },
        Select: {
          emits: ["update:modelValue"],
          props: ["inputId", "modelValue", "optionLabel", "options", "placeholder"],
          template: `
            <div v-bind="$attrs">
              <button :id="inputId" type="button">
                {{ modelValue?.[optionLabel] ?? placeholder }}
              </button>
              <button
                v-for="option in options"
                :key="option.value"
                :data-testid="inputId + '-option-' + option.value"
                type="button"
                @click="$emit('update:modelValue', option)"
              >
                {{ option[optionLabel] }}
              </button>
            </div>
          `,
        },
        ProjectsTaskSection: {
          emits: ["addTask", "editTask", "openActiveTimer", "startTimer", "stopTimer"],
          props: ["activeTimerTaskId", "project", "tasks"],
          template: `
            <section data-testid="project-section" :data-task-count="tasks.length">
              <p>{{ project.name }}</p>
              <p v-for="task in tasks" :key="task.id">{{ task.title }}</p>
              <button data-testid="project-section-add" type="button" @click="$emit('addTask', project.id)">Add</button>
              <button data-testid="project-section-title" type="button" @click="$emit('editTask', tasks[0])">{{ tasks[0]?.title }}</button>
              <button data-testid="project-section-open-active-timer" type="button" @click="$emit('openActiveTimer')">Open timer</button>
              <button data-testid="project-section-start-timer" type="button" @click="$emit('startTimer', tasks[0])">Start timer</button>
              <button v-if="activeTimerTaskId === tasks[0]?.id" data-testid="project-section-stop-timer" type="button" @click="$emit('stopTimer', tasks[0])">Stop timer</button>
            </section>
          `,
        },
        Skeleton: { template: '<div data-testid="projects-skeleton" />' },
        SurfaceCard: { template: "<section><slot /></section>" },
      },
      provide: {
        [topBarTimerDialogControllerKey]: topBarTimerDialogController,
      },
    },
  });

  mountedWrappers.push(wrapper);

  return { client, queryClient, wrapper };
}

function focusWithStaleTaskCollections(queryClient: ReturnType<typeof createTestQueryClient>) {
  for (const query of queryClient.getQueryCache().findAll()) {
    if (readProjectTasksQueryKey(query.queryKey) && query.state.data) {
      queryClient.setQueryData(query.queryKey, query.state.data, { updatedAt: Date.now() - 31_000 });
    }
  }
  focusManager.setFocused(false);
  focusManager.setFocused(true);
}

async function waitForProjectsReady(
  wrapper: Awaited<ReturnType<typeof mountView>>["wrapper"],
): Promise<void> {
  await vi.waitFor(() => {
    expect(wrapper.find('[data-testid="projects-groups"]').exists()).toBe(true);
  });
}

describe("ProjectView", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    primeVueMocks.confirmRequire.mockClear();
    primeVueMocks.toastAdd.mockClear();
    topBarTimerDialogMocks.requestOpen.mockClear();
  });

  afterEach(() => {
    focusManager.setFocused(undefined);

    while (mountedWrappers.length > 0) {
      mountedWrappers.pop()?.unmount();
    }
  });

  it("renders eleven active project sections after one task batch", async () => {
    const client = createClientMock();
    const projects = Array.from({ length: 11 }, (_, index) => createProject(
      `project-${index + 1}`, `Project ${String(index + 1).padStart(2, "0")}`,
    ));
    client.listVisibleProjects.mockResolvedValueOnce([
      ...projects, createProject("inactive-project", "Inactive project", false),
    ]);
    client.listProjectTasksBatch.mockResolvedValueOnce({
      results: [...projects].reverse().map((project, index) => ({
        projectId: project.id,
        accessScope: "project",
        tasks: index === 0 ? [] : [
          createTask(`${project.id}-z`, project.id, `Zulu ${project.name}`),
          createTask(`${project.id}-a`, project.id, `Alpha ${project.name}`),
        ],
      })),
    });
    const { wrapper } = await mountView(client);
    await waitForProjectsReady(wrapper);
    await vi.waitFor(() => expect(wrapper.text()).toContain("Alpha Project 10"));

    const viewText = wrapper.text();
    expect(viewText).not.toContain("Inactive project");
    const sections = wrapper.findAll('[data-testid="project-section"]');
    expect(sections).toHaveLength(11);
    expect(sections.map((section) => section.attributes("data-task-count"))).toEqual([...Array<string>(10).fill("2"), "0"]);
    expect(viewText.indexOf("Alpha Project 01")).toBeLessThan(viewText.indexOf("Zulu Project 01"));
    for (let index = 0; index < projects.length - 1; index++) {
      expect(viewText.indexOf(projects[index]!.name)).toBeLessThan(viewText.indexOf(projects[index + 1]!.name));
    }
    expect(client.listProjectTasksBatch).toHaveBeenCalledTimes(1);
    expect(client.listProjectTasksBatch.mock.calls[0]?.[0]).toEqual(projects.map(({ id }) => id));
    expect(client.listProjectTasks).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="projects-status-filter-option-open"]').trigger("click");
    await flushPromises();
    expect(client.listProjectTasksBatch).toHaveBeenCalledTimes(1);
    expect(client.listProjectTasks).not.toHaveBeenCalled();
  });

  it("renders the lightweight filters, grouped sections, and task actions", async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValueOnce([
      createProject("project-1", "Project Orion"),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask("task-1", "project-1", "Improve reports filters"),
    ]);

    const { wrapper } = await mountView(client);

    await flushPromises();
    await waitForProjectsReady(wrapper);

    expect(wrapper.text()).not.toContain(
      "Create, update, and organize tasks across your visible projects.",
    );
    expect(wrapper.find('input[placeholder="Search projects or tasks"]').exists()).toBe(
      true,
    );
    expect(wrapper.find('[data-testid="projects-status-filter"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="projects-updated-filter"]').exists()).toBe(true);

    const searchInput = wrapper.get(
      'input[placeholder="Search projects or tasks"]',
    );

    expect(searchInput.attributes("data-dropdown")).toBe("true");
    expect(searchInput.attributes("data-force-selection")).toBe("false");
    expect(wrapper.find('input[placeholder="All statuses"]').exists()).toBe(false);
    expect(wrapper.find('input[placeholder="Any time"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("AutoComplete");
    expect(wrapper.text()).toContain("Project Orion");
    expect(wrapper.text()).toContain("Improve reports filters");

    expect(wrapper.text()).toContain("All statuses");
    expect(wrapper.text()).toContain("Open");
    expect(wrapper.text()).toContain("Closed");
    expect(wrapper.text()).toContain("Any time");
    expect(wrapper.text()).toContain("Today");
    expect(wrapper.text()).toContain("Last 7 days");
    expect(wrapper.text()).toContain("Older");

    await wrapper.get('[data-testid="projects-search-complete"]').trigger("click");
    await flushPromises();
    await vi.waitFor(() => {
      expect(wrapper.find('[data-option-kind="project"] span').exists()).toBe(true);
    });

    expect(wrapper.get('[data-option-kind="project"] span').classes()).toContain(
      "font-semibold",
    );
    expect(wrapper.get('[data-option-kind="task"] span').classes()).toContain(
      "font-normal",
    );

    await wrapper.get('[data-testid="project-section-add"]').trigger("click");
    expect(wrapper.find('[data-testid="project-task-dialog"]').exists()).toBe(true);
    await wrapper.get('[data-testid="dialog-close"]').trigger("click");
    await wrapper.get('[data-testid="project-section-title"]').trigger("click");

    expect(wrapper.find('[data-testid="project-task-dialog"]').exists()).toBe(true);
    expect(primeVueMocks.confirmRequire).not.toHaveBeenCalled();
  }, 20_000);

  it("filters loaded task groups without issuing new list requests", async () => {
    const client = createClientMock();
    const today = new Date().toISOString();
    const older = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();

    client.listVisibleProjects.mockResolvedValueOnce([
      createProject("project-1", "Project Orion"),
      createProject("project-2", "Billing API"),
    ]);
    client.listProjectTasks
      .mockResolvedValueOnce([
        createTask("task-1", "project-1", "Open current task", {
          updatedAt: today,
        }),
        createTask("task-2", "project-1", "Closed current task", {
          status: "closed",
          updatedAt: today,
        }),
      ])
      .mockResolvedValueOnce([
        createTask("task-3", "project-2", "Open old task", {
          updatedAt: older,
        }),
      ]);

    const { wrapper } = await mountView(client);

    await flushPromises();
    await waitForProjectsReady(wrapper);

    await vi.waitFor(() => {
      expect(wrapper.text()).toContain("Open current task");
      expect(wrapper.text()).toContain("Closed current task");
      expect(wrapper.text()).toContain("Open old task");
    });
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);

    await wrapper.get('[data-testid="projects-status-filter-option-open"]').trigger("click");
    await wrapper.get('[data-testid="projects-updated-filter-option-older"]').trigger("click");
    await flushPromises();

    await vi.waitFor(() => {
      expect(wrapper.text()).not.toContain("Open current task");
      expect(wrapper.text()).not.toContain("Closed current task");
      expect(wrapper.text()).toContain("Open old task");
    });
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).not.toContain("Source");
    expect(wrapper.text()).not.toContain("Members");
    expect(wrapper.text()).not.toContain("Visibility");
    expect(wrapper.text()).not.toContain("Billable default");
  }, 20_000);

  it("renders distinct loading, request-error, and empty states", async () => {
    const loadingClient = createClientMock();

    loadingClient.listVisibleProjects.mockImplementationOnce(
      async () => new Promise<ProjectResponse[]>(() => undefined),
    );
    const { wrapper: loadingWrapper } = await mountView(loadingClient);

    expect(loadingWrapper.findAll('[data-testid="projects-skeleton"]').length).toBeGreaterThan(0);
    expect(loadingWrapper.find('input[placeholder="Search projects or tasks"]').exists()).toBe(true);

    const errorClient = createClientMock();

    errorClient.listVisibleProjects.mockRejectedValueOnce(new Error("network down"));
    const { wrapper: errorWrapper } = await mountView(errorClient);

    await flushPromises();

    expect(errorWrapper.text()).toContain("Could not load projects");
    expect(errorWrapper.text()).toContain("network down");

    const emptyClient = createClientMock();
    const { wrapper: emptyWrapper } = await mountView(emptyClient);

    await flushPromises();

    expect(emptyWrapper.text()).toContain("No projects or tasks match this view");
    expect(emptyWrapper.text()).not.toContain("Could not load projects");
  });

  it("keeps project groups mounted through a failed refresh and delayed retry", async () => {
    const client = createClientMock();
    let resolveRetry!: (projects: ProjectResponse[]) => void;

    client.listVisibleProjects
      .mockResolvedValueOnce([createProject("project-1", "Project Orion")])
      .mockRejectedValueOnce(new Error("network down"))
      .mockImplementationOnce(
        () => new Promise<ProjectResponse[]>((resolve) => { resolveRetry = resolve; }),
      );
    client.listProjectTasks.mockResolvedValue([
      createTask("task-1", "project-1", "Improve reports filters"),
    ]);

    const { wrapper } = await mountView(client);

    await waitForProjectsReady(wrapper);

    focusManager.setFocused(false);
    focusManager.setFocused(true);

    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="projects-refresh-error"]').exists()).toBe(true);
    });

    expect(wrapper.find('[data-testid="projects-groups"]').exists()).toBe(true);
    expect(wrapper.text()).toContain("Project Orion");
    expect(wrapper.text()).toContain("Improve reports filters");

    await wrapper.get('[data-testid="projects-refresh-error"] button').trigger("click");
    await flushPromises();

    expect(wrapper.find('[data-testid="projects-groups"]').exists()).toBe(true);
    expect(wrapper.attributes("aria-busy")).toBe("true");
    expect(wrapper.text()).not.toContain("Refreshing projects");
    resolveRetry([createProject("project-1", "Project Orion")]);
    await flushPromises();

    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="projects-refresh-error"]').exists()).toBe(false);
    });
    expect(wrapper.find('[data-testid="projects-groups"]').exists()).toBe(true);
  });

  it("removes project groups after an authoritative denial and freshly loads them on retry", async () => {
    const client = createClientMock();
    const project = createProject("project-1", "Project Orion");
    client.listVisibleProjects
      .mockResolvedValueOnce([project])
      .mockRejectedValueOnce(new ApiError("Denied", { status: 403 }))
      .mockResolvedValueOnce([project]);
    client.listProjectTasks
      .mockResolvedValueOnce([createTask("task-1", project.id, "Former task")])
      .mockResolvedValueOnce([createTask("task-2", project.id, "Current task")]);
    const { wrapper } = await mountView(client);
    await waitForProjectsReady(wrapper);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(wrapper.find('[data-testid="projects-request-error"]').exists()).toBe(true));
    expect(wrapper.find('[data-testid="projects-groups"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("Former task");
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    await wrapper.get('[data-testid="projects-request-error"] button').trigger("click");
    await vi.waitFor(() => expect(wrapper.text()).toContain("Current task"));
    expect(wrapper.text()).not.toContain("Former task");
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(3);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(2);
  });

  it("keeps loaded groups mounted while a newly visible project's tasks are pending", async () => {
    const client = createClientMock();
    let resolveNewProjectTasks!: (tasks: TaskResponse[]) => void;
    const projectA = createProject("project-1", "Project Orion");
    const projectB = createProject("project-2", "Billing API");

    client.listVisibleProjects
      .mockResolvedValueOnce([projectA])
      .mockResolvedValueOnce([projectA, projectB]);
    client.listProjectTasks
      .mockResolvedValueOnce([
        createTask("task-1", "project-1", "Improve reports filters"),
      ])
      .mockImplementationOnce(
        () => new Promise<TaskResponse[]>((resolve) => { resolveNewProjectTasks = resolve; }),
      );

    const { wrapper } = await mountView(client);
    await waitForProjectsReady(wrapper);

    focusManager.setFocused(false);
    focusManager.setFocused(true);

    await vi.waitFor(() => expect(client.listProjectTasks).toHaveBeenCalledTimes(2));
    expect(wrapper.find('[data-testid="projects-groups"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="projects-skeleton"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("Project Orion");
    resolveNewProjectTasks([]);
  });

  it("keeps loaded groups mounted when a newly visible project's task request fails", async () => {
    const client = createClientMock();
    const projectA = createProject("project-1", "Project Orion");
    const projectB = createProject("project-2", "Billing API");

    client.listVisibleProjects
      .mockResolvedValueOnce([projectA])
      .mockResolvedValueOnce([projectA, projectB]);
    client.listProjectTasks
      .mockResolvedValueOnce([
        createTask("task-1", "project-1", "Improve reports filters"),
      ])
      .mockRejectedValueOnce(new Error("Billing tasks unavailable"));

    const { wrapper } = await mountView(client);
    await waitForProjectsReady(wrapper);

    focusManager.setFocused(false);
    focusManager.setFocused(true);

    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="projects-refresh-error"]').exists()).toBe(true);
    });
    expect(wrapper.find('[data-testid="projects-groups"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="projects-skeleton"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("Project Orion");
  });

  it("does not present an empty task count for a new project until its successful retry", async () => {
    const client = createClientMock();
    const projectA = createProject("project-1", "Project Orion");
    const projectB = createProject("project-2", "Billing API");
    const task = createTask("task-1", projectA.id, "Existing task");
    let rejectBatch!: (error: Error) => void;
    client.listVisibleProjects
      .mockResolvedValueOnce([projectA])
      .mockResolvedValue([projectA, projectB]);
    client.listProjectTasksBatch
      .mockResolvedValueOnce({ results: [{ projectId: projectA.id, accessScope: "project", tasks: [task] }] })
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectBatch = reject; }))
      .mockResolvedValueOnce({ results: [
        { projectId: projectA.id, accessScope: "project", tasks: [task] },
        { projectId: projectB.id, accessScope: "project", tasks: [] },
      ] });
    const { wrapper } = await mountView(client);
    await waitForProjectsReady(wrapper);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(client.listProjectTasksBatch).toHaveBeenCalledTimes(2));
    const sections = () => wrapper.findAll('[data-testid="project-section"]');
    expect(sections().map((section) => section.attributes("data-task-count"))).toEqual(["1"]);
    rejectBatch(new Error("New collection failed"));
    await vi.waitFor(() => expect(wrapper.find('[data-testid="projects-refresh-error"]').exists()).toBe(true));
    expect(sections().map((section) => section.attributes("data-task-count"))).toEqual(["1"]);
    await wrapper.get('[data-testid="projects-refresh-error"] button').trigger("click");
    await vi.waitFor(() => expect(sections().map((section) => section.attributes("data-task-count"))).toEqual(["1", "0"]));
    expect(client.listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([
      [projectA.id], [projectB.id], [projectA.id, projectB.id],
    ]);
    expect(client.listProjectTasks).not.toHaveBeenCalled();
  });

  it("clears a warm search selection and edit dialog on batch denial until explicit retry", async () => {
    const client = createClientMock();
    const a = createProject("project-1", "Project A");
    const b = createProject("project-2", "Project B");
    const taskA = createTask("task-a", a.id, "Independent task");
    const taskB = createTask("task-b", b.id, "Revoked task");
    const replacement = createTask("task-new", b.id, "Authorized replacement");
    const groupA = { projectId: a.id, accessScope: "project" as const, tasks: [taskA] };
    client.listVisibleProjects
      .mockResolvedValueOnce([a, b])
      .mockResolvedValueOnce([a, b])
      .mockRejectedValueOnce(new Error("Correction failed"))
      .mockResolvedValue([a, b]);
    client.listProjectTasksBatch
      .mockResolvedValueOnce({ results: [groupA, { projectId: b.id, accessScope: "project", tasks: [taskB] }] })
      .mockResolvedValueOnce({ results: [groupA, { projectId: b.id, unavailable: true }] })
      .mockResolvedValueOnce({ results: [groupA, { projectId: b.id, accessScope: "project", tasks: [replacement] }] });

    const { queryClient, wrapper } = await mountView(client);
    await waitForProjectsReady(wrapper);
    await wrapper.get('[data-testid="projects-search-complete"]').trigger("click");
    const optionB = '[data-testid="projects-search-option-task:task-b"]';
    await wrapper.get(optionB).trigger("click");
    const search = wrapper.get<HTMLInputElement>("#projects-search");
    expect(search.element.value).toBe(taskB.title);
    await wrapper.get('[data-testid="project-section-title"]').trigger("click");
    expect(wrapper.get('[data-testid="dialog-title-value"]').text()).toBe(taskB.title);

    focusWithStaleTaskCollections(queryClient);
    await vi.waitFor(() => {
      expect(client.listVisibleProjects).toHaveBeenCalledTimes(3);
      expect(wrapper.find('[data-testid="projects-refresh-error"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="project-task-dialog"]').exists()).toBe(false);
      expect(search.element.value).toBe("");
      expect(wrapper.find(optionB).exists()).toBe(false);
      expect(wrapper.text()).not.toContain(taskB.title);
      expect(wrapper.text()).not.toContain(b.name);
      expect(wrapper.text()).toContain(taskA.title);
    });

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(client.listVisibleProjects).toHaveBeenCalledTimes(4));
    await flushPromises();
    expect(wrapper.text()).not.toContain(b.name);
    expect(wrapper.find(optionB).exists()).toBe(false);
    expect(wrapper.findAll('[data-testid="project-section-add"]')).toHaveLength(1);
    expect(client.listProjectTasksBatch).toHaveBeenCalledTimes(2);
    expect(client.updateTask).not.toHaveBeenCalled();

    await wrapper.get('[data-testid="projects-refresh-error"] button').trigger("click");
    await vi.waitFor(() => expect(wrapper.text()).toContain(replacement.title));
    await wrapper.get('[data-testid="projects-search-complete"]').trigger("click");
    expect(wrapper.find('[data-testid="projects-search-option-task:task-new"]').exists()).toBe(true);
    expect(wrapper.find(optionB).exists()).toBe(false);
    expect(wrapper.find('[data-testid="project-task-dialog"]').exists()).toBe(false);
    expect(client.listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([[a.id, b.id], [a.id, b.id], [a.id, b.id]]);
    expect(client.listProjectTasks).not.toHaveBeenCalled();
  });

  it.each(["create", "edit", "close", "delete"] as const)(
    "preserves rendered counts, search labels and filters after %s overlaps a pending batch",
    async (operation) => {
      const client = createClientMock();
      const a = createProject("project-1", "Project A");
      const b = createProject("project-2", "Project B");
      const original = createTask("task-a", a.id, "Original task");
      const sibling = createTask("task-b", b.id, "Independent task");
      const created = createTask("task-new", a.id, "Write release checklist", { updatedAt: "2026-04-22T10:00:00.000Z" });
      const updated: TaskResponse = operation === "close"
        ? { ...original, status: "closed" }
        : { ...original, title: "Updated task" };
      const nextTasks = operation === "create" ? [original, created] : operation === "delete" ? [] : [updated];
      const previous: BatchProjectTasksResponse = { results: [
        { projectId: a.id, accessScope: "project", tasks: [original] },
        { projectId: b.id, accessScope: "project", tasks: [sibling] },
      ] };
      let resolveOld!: (response: BatchProjectTasksResponse) => void;
      client.listVisibleProjects.mockResolvedValue([a, b]);
      client.listProjectTasksBatch
        .mockResolvedValueOnce(previous)
        .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
        .mockImplementation(async (ids) => ({
          results: ids.map((projectId) => ({
            projectId, accessScope: "project", tasks: projectId === a.id ? nextTasks : [sibling],
          })),
        }));
      client.createTask.mockResolvedValueOnce(created);
      client.updateTask.mockResolvedValueOnce(updated);
      const { queryClient, wrapper } = await mountView(client);
      await waitForProjectsReady(wrapper);
      await wrapper.get('[data-testid="projects-search-complete"]').trigger("click");
      const originalOption = '[data-testid="projects-search-option-task:task-a"]';
      const search = wrapper.get<HTMLInputElement>("#projects-search");

      if (operation !== "create") {
        await wrapper.get(originalOption).trigger("click");
        expect(search.element.value).toBe(original.title);
      }
      const section = () => wrapper.findAll('[data-testid="project-section"]');
      focusWithStaleTaskCollections(queryClient);
      await vi.waitFor(() => expect(client.listProjectTasksBatch).toHaveBeenCalledTimes(2));
      if (operation === "create") {
        await section()[0]!.get('[data-testid="project-section-add"]').trigger("click");
        await wrapper.get('[data-testid="dialog-title-input"]').trigger("click");
      } else {
        await section()[0]!.get('[data-testid="project-section-title"]').trigger("click");
        if (operation === "delete") {
          await wrapper.get('[data-testid="dialog-delete"]').trigger("click");
          await primeVueMocks.confirmRequire.mock.calls[0]?.[0].accept();
        } else {
          await wrapper.get(operation === "edit" ? '[data-testid="dialog-edit-title-input"]' : '[data-testid="dialog-status-input"]').trigger("click");
        }
      }
      if (operation !== "delete") await wrapper.get('[data-testid="dialog-save"]').trigger("click");
      await vi.waitFor(() => {
        expect(wrapper.find('[data-testid="project-task-dialog"]').exists()).toBe(false);
        expect(client.listProjectTasksBatch).toHaveBeenCalledTimes(3);
      });
      expect(search.element.value).toBe(operation === "edit" ? updated.title : operation === "close" ? original.title : "");
      if (operation === "edit") expect(wrapper.get(originalOption).text()).toContain(updated.title);
      if (operation === "delete") expect(wrapper.find(originalOption).exists()).toBe(false);
      await search.setValue("");
      await wrapper.get('[data-testid="projects-search-complete"]').trigger("click");
      const assertRenderedCollections = () => {
        expect(section().map((item) => item.attributes("data-task-count"))).toEqual([String(nextTasks.length), "1"]);
        expect(section()[1]!.text()).toContain(sibling.title);
        expect(section()[0]!.text()).not.toContain(sibling.title);
        for (const task of nextTasks) expect(section()[0]!.text()).toContain(task.title);
        if (operation === "edit" || operation === "delete") expect(wrapper.text()).not.toContain(original.title);
        if (operation !== "delete") expect(wrapper.get(originalOption).text()).toContain(operation === "edit" ? updated.title : original.title);
        if (operation === "create") {
          expect(wrapper.get('[data-testid="projects-search-option-task:task-new"]').text()).toContain(created.title);
          expect(section()[0]!.text().indexOf(created.title)).toBeLessThan(section()[0]!.text().indexOf(original.title));
        }
      };
      assertRenderedCollections();
      resolveOld(previous);
      await flushPromises();
      assertRenderedCollections();

      await wrapper.get('[data-testid="projects-status-filter-option-open"]').trigger("click");
      expect(section().map((item) => item.attributes("data-task-count"))).toEqual(
        operation === "close" || operation === "delete" ? ["1"] : [String(nextTasks.length), "1"],
      );
      await wrapper.get('[data-testid="projects-status-filter-option-closed"]').trigger("click");
      expect(section().map((item) => item.attributes("data-task-count"))).toEqual(operation === "close" ? ["1"] : []);
      if (operation === "close") expect(section()[0]!.text()).toContain(updated.title);
      expect(client.listProjectTasksBatch.mock.calls.map(([ids]) => ids)).toEqual([[a.id, b.id], [a.id, b.id], [a.id]]);
      expect(client.listProjectTasks).not.toHaveBeenCalled();
    },
  );

  it("opens the top-bar timer dialog when a project task start is blocked", async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValueOnce([
      createProject("project-1", "Project Orion"),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask("task-1", "project-1", "Improve reports filters"),
    ]);

    const { wrapper } = await mountView(client);

    await flushPromises();
    await waitForProjectsReady(wrapper);
    await wrapper.get('[data-testid="project-section-open-active-timer"]').trigger("click");

    expect(topBarTimerDialogMocks.requestOpen).toHaveBeenCalledTimes(1);
  });

  it("stops the matching project timer through the identity-bound API", async () => {
    const client = createClientMock();
    const task = createTask("task-1", "project-1", "Improve reports filters");

    client.getCurrentTimer.mockResolvedValue({ timeEntry: createRunningTimer(task.id) });
    client.listVisibleProjects.mockResolvedValueOnce([
      createProject("project-1", "Project Orion"),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([task]);
    client.stopTimer.mockResolvedValueOnce(
      createRunningTimer(task.id),
    );

    const { wrapper } = await mountView(client);

    await flushPromises();
    await waitForProjectsReady(wrapper);
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="project-section-stop-timer"]').exists()).toBe(true);
    });

    await wrapper.get('[data-testid="project-section-stop-timer"]').trigger("click");

    await vi.waitFor(() => {
      expect(client.stopTimer).toHaveBeenCalledWith({ expectedTimerId: "entry-1" });
    });
    expect(client.startTimer).not.toHaveBeenCalled();
    expect(primeVueMocks.toastAdd).not.toHaveBeenCalledWith(
      expect.objectContaining({ summary: "Timer stopped" }),
    );
  });

  it("keeps filtered project tasks visible after a direct timer request failure", async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValueOnce([
      createProject("project-1", "Project Orion"),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask("task-1", "project-1", "Improve reports filters"),
    ]);
    client.startTimer.mockRejectedValueOnce(new Error("Network unavailable"));

    const { wrapper } = await mountView(client);

    await flushPromises();
    await waitForProjectsReady(wrapper);
    const searchInput = wrapper.get('input[placeholder="Search projects or tasks"]');
    await searchInput.setValue("Improve");
    await wrapper.get('[data-testid="project-section-start-timer"]').trigger("click");
    await flushPromises();

    expect(client.startTimer).toHaveBeenCalledWith({ taskId: "task-1" });
    expect(primeVueMocks.toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({ summary: "Could not start timer" }),
    );
    expect((searchInput.element as HTMLInputElement).value).toBe("Improve");
    expect(wrapper.text()).toContain("Improve reports filters");
    expect(client.listVisibleProjects).toHaveBeenCalledTimes(1);
    expect(client.listProjectTasks).toHaveBeenCalledTimes(1);
    expect(client.getCurrentTimer.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("creates a task from a preselected project dialog with the project billable default", async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValue([
      createProject("project-1", "Project Orion", true, false),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([]).mockResolvedValueOnce([
      createTask("task-new", "project-1", "Write release checklist"),
    ]);

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="project-section-add"]').trigger("click");
    await wrapper.get('[data-testid="dialog-title-input"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();

    expect(client.createTask).toHaveBeenCalledWith("project-1", {
      defaultBillableForTimeEntries: false,
      title: "Write release checklist",
    });
    expect(wrapper.text()).toContain("Write release checklist");
    expect(wrapper.find('[data-testid="project-task-dialog"]').exists()).toBe(false);
    expect(primeVueMocks.toastAdd).not.toHaveBeenCalledWith(
      expect.objectContaining({ summary: "Task created" }),
    );
  });

  it("updates existing entries only after an edited task default changes and the follow-up is submitted", async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValueOnce([
      createProject("project-1", "Project Orion"),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask("task-1", "project-1", "Improve reports filters", {
        defaultBillableForTimeEntries: true,
      }),
    ]);
    client.listProjectTimeEntries.mockResolvedValueOnce({
      items: [],
      meta: { limit: 1, page: 1, total: 3, totalPages: 1 },
    });
    client.backfillTaskBillableDefault.mockResolvedValueOnce({
      timeEntriesUpdated: 3,
    });

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="project-section-title"]').trigger("click");
    await wrapper.get('[data-testid="dialog-default-false"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();

    expect(client.updateTask).toHaveBeenCalledWith("task-1", {
      defaultBillableForTimeEntries: false,
      status: "open",
      title: "Improve reports filters",
    });
    expect(client.listProjectTimeEntries).toHaveBeenCalledWith("project-1", {
      limit: 1,
      taskId: "task-1",
    });
    expect(wrapper.find('[data-testid="task-backfill-dialog"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="task-backfill-name"]').text()).toBe(
      "Improve reports filters",
    );

    await wrapper.get('[data-testid="task-backfill-submit"]').trigger("click");
    await flushPromises();

    expect(client.backfillTaskBillableDefault).toHaveBeenCalledWith("task-1", {
      updateTimeEntries: true,
    });
    expect(primeVueMocks.toastAdd).not.toHaveBeenCalledWith(
      expect.objectContaining({ severity: "success", summary: "Task updated" }),
    );
    expect(wrapper.find('[data-testid="task-backfill-dialog"]').exists()).toBe(false);
    expect(primeVueMocks.toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: "success",
        summary: "Existing time entries updated",
      }),
    );
  });

  it("does not update existing entries when the task backfill checkbox is unchecked", async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValueOnce([
      createProject("project-1", "Project Orion"),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask("task-1", "project-1", "Improve reports filters", {
        defaultBillableForTimeEntries: true,
      }),
    ]);
    client.listProjectTimeEntries.mockResolvedValueOnce({
      items: [],
      meta: { limit: 1, page: 1, total: 2, totalPages: 1 },
    });

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="project-section-title"]').trigger("click");
    await wrapper.get('[data-testid="dialog-default-false"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();

    expect(wrapper.get('[data-testid="task-backfill-update-time-entries"]').text()).toBe(
      "true",
    );

    await wrapper.get('[data-testid="task-backfill-uncheck"]').trigger("click");
    await wrapper.get('[data-testid="task-backfill-submit"]').trigger("click");
    await flushPromises();

    expect(client.backfillTaskBillableDefault).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="task-backfill-dialog"]').exists()).toBe(false);
  });

  it("does not show a task backfill follow-up when the edited default is unchanged", async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValueOnce([
      createProject("project-1", "Project Orion"),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask("task-1", "project-1", "Improve reports filters", {
        defaultBillableForTimeEntries: true,
      }),
    ]);

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="project-section-title"]').trigger("click");
    await wrapper.get('[data-testid="dialog-edit-title-input"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();

    expect(client.listProjectTimeEntries).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="task-backfill-dialog"]').exists()).toBe(false);
    expect(primeVueMocks.toastAdd).not.toHaveBeenCalledWith(
      expect.objectContaining({ summary: "Task updated" }),
    );
  });

  it("dismisses the task backfill follow-up without updating existing entries", async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValueOnce([
      createProject("project-1", "Project Orion"),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask("task-1", "project-1", "Improve reports filters", {
        defaultBillableForTimeEntries: true,
      }),
    ]);
    client.listProjectTimeEntries.mockResolvedValueOnce({
      items: [],
      meta: { limit: 1, page: 1, total: 1, totalPages: 1 },
    });

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="project-section-title"]').trigger("click");
    await wrapper.get('[data-testid="dialog-default-false"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();

    expect(wrapper.find('[data-testid="task-backfill-dialog"]').exists()).toBe(true);

    await wrapper.get('[data-testid="task-backfill-close"]').trigger("click");
    await wrapper.vm.$nextTick();

    expect(wrapper.find('[data-testid="task-backfill-dialog"]').exists()).toBe(false);
    expect(client.backfillTaskBillableDefault).not.toHaveBeenCalled();
  });

  it("keeps the dialog open when task mutations fail and exposes the request error", async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValueOnce([
      createProject("project-1", "Project Orion"),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask("task-1", "project-1", "Improve reports filters"),
    ]);
    client.updateTask.mockRejectedValueOnce(new Error("conflict"));

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="project-section-title"]').trigger("click");
    await wrapper.get('[data-testid="dialog-edit-title-input"]').trigger("click");
    await wrapper.get('[data-testid="dialog-save"]').trigger("click");
    await flushPromises();

    expect(wrapper.find('[data-testid="project-task-dialog"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="dialog-request-error"]').text()).toBe("conflict");
  });

  it("removes deleted tasks after confirmation success", async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValueOnce([
      createProject("project-1", "Project Orion"),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask("task-1", "project-1", "Improve reports filters"),
    ]);

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="project-section-title"]').trigger("click");
    await wrapper.get('[data-testid="dialog-delete"]').trigger("click");

    const options = primeVueMocks.confirmRequire.mock.calls[0]?.[0];

    expect(options).toMatchObject({
      acceptLabel: "Delete task",
      acceptProps: { severity: "danger", variant: "outlined" },
      header: "Delete task?",
      message: "This task will be permanently deleted.",
      pt: {
        footer: { class: "flex flex-row-reverse justify-between gap-2" },
      },
      rejectLabel: "Cancel",
      rejectProps: {
        severity: "secondary",
        variant: "outlined",
      },
    });

    await options.accept();
    await flushPromises();

    expect(wrapper.text()).not.toContain("Improve reports filters");
    expect(primeVueMocks.toastAdd).not.toHaveBeenCalledWith(
      expect.objectContaining({ summary: "Task deleted" }),
    );
  });

  it("keeps tasks visible after delete conflicts and surfaces the backend message", async () => {
    const client = createClientMock();

    client.listVisibleProjects.mockResolvedValueOnce([
      createProject("project-1", "Project Orion"),
    ]);
    client.listProjectTasks.mockResolvedValueOnce([
      createTask("task-1", "project-1", "Improve reports filters"),
    ]);
    client.deleteTask.mockRejectedValueOnce(
      new Error("Task has related time entries"),
    );

    const { wrapper } = await mountView(client);

    await flushPromises();
    await wrapper.get('[data-testid="project-section-title"]').trigger("click");
    await wrapper.get('[data-testid="dialog-delete"]').trigger("click");

    const options = primeVueMocks.confirmRequire.mock.calls[0]?.[0];

    await options.accept();
    await flushPromises();

    expect(wrapper.text()).toContain("Improve reports filters");
    expect(primeVueMocks.toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: "Task has related time entries",
        severity: "error",
        summary: "Could not delete task",
      }),
    );
  });
});
