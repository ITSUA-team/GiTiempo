import { flushPromises, mount } from "@vue/test-utils";
import PrimeVue from "primevue/config";
import DatePicker from "primevue/datepicker";
import type { Component, ComponentPublicInstance, Ref } from "vue";
import {
  PANEL_FIT_BUTTONBAR_CLASS,
  PANEL_OVERFLOW_STYLE,
  TIME_SPINNER_TOUCH_TARGET_CLASS,
} from "@gitiempo/web-shared";
import type * as WebShared from "@gitiempo/web-shared";
import { giTiempoDatePickerPt } from "@gitiempo/web-config/theme";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createNewTaskLookupOption } from "@/composables/time-entries/time-entry-task-lookup";
import { mockMatchMedia } from "@/test/mockMatchMedia";

import TimeEntryDialog from "./TimeEntryDialog.vue";

// The dialogs wire the panel fit through the useDatePickerPanelFit
// composable, so the composable itself is mocked with a contract-mirroring
// shim: the returned pt keeps the real merged panel/buttonbar sections, and
// the show/hide handlers feed the picker instance the dialog's ref holds.
const panelFitShow = vi.hoisted(() => vi.fn());
const panelFitHide = vi.hoisted(() => vi.fn());

vi.mock("@gitiempo/web-shared", async (importOriginal) => {
  const actual = await importOriginal<typeof WebShared>();

  return {
    ...actual,
    useDatePickerPanelFit: vi.fn(
      (
        datePickerRef: Ref<ComponentPublicInstance | null>,
        datePickerPt: { panel: { class: string }; buttonbar: { class: string } },
      ) => ({
        panelFitPt: actual.datePickerPanelFitPt(datePickerPt),
        handleShow: () => panelFitShow(datePickerRef.value),
        handleHide: () => panelFitHide(datePickerRef.value),
      }),
    ),
  };
});

function findButtonByLabel(
  wrapper: ReturnType<typeof mountDialog>,
  label: string,
) {
  return wrapper.findAll("button").find((button) => button.text() === label);
}

function formatLocalWallClock(value: Date | null | undefined): string {
  if (!(value instanceof Date)) {
    return "";
  }

  return `${String(value.getHours()).padStart(2, "0")}:${String(value.getMinutes()).padStart(2, "0")}`;
}

function dialogProps(
  overrides: Partial<InstanceType<typeof TimeEntryDialog>["$props"]> = {},
): InstanceType<typeof TimeEntryDialog>["$props"] {
  return {
    canCreateTask: true,
    dialogErrorMessage: null,
    endedAt: new Date("2026-04-21T10:30:00.000Z"),
    errors: {
      description: null,
      endedAt: null,
      newTaskTitle: null,
      projectId: null,
      startedAt: null,
      taskId: null,
    },
    isLoadingProjects: false,
    isLoadingTasks: false,
    isDeleting: false,
    isOpen: true,
    isSaving: false,
    mode: "edit",
    newTaskTitle: "",
    projectId: "project-1",
    projects: [
      {
        accessScope: "project",
        capabilities: { canManageTasks: true },
        color: null,
        createdAt: "2026-04-20T12:00:00.000Z",
        defaultBillableForTasks: true,
        description: null,
        id: "project-1",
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
        workspaceId: "workspace-1",
      },
      {
        accessScope: "project",
        capabilities: { canManageTasks: true },
        color: null,
        createdAt: "2026-04-20T12:00:00.000Z",
        defaultBillableForTasks: true,
        description: null,
        id: "project-2",
        isActive: true,
        members: [],
        name: "Admin Web",
        source: "manual",
        referenceProvenance: null,
        timeRoundingStepMinutes: null,
        trackingMode: "managed",
        totalSeconds: 3600,
        updatedAt: "2026-04-20T12:00:00.000Z",
        visibility: "private",
        workspaceId: "workspace-1",
      },
    ],
    projectsErrorMessage: null,
    saveLabel: "Save changes",
    startedAt: new Date("2026-04-21T09:00:00.000Z"),
    subtitle:
      "Update the selected time entry using the same popup layout as create mode.",
    taskSuggestions: [
      {
        id: "task-1",
        isActive: true,
        projectId: "project-1",
        title: "Improve reports filters",
      },
      {
        id: "task-2",
        isActive: true,
        projectId: "project-1",
        title: "Write release checklist",
      },
    ],
    taskValue: {
      id: "task-1",
      isActive: true,
      projectId: "project-1",
      title: "Improve reports filters",
    },
    tasksErrorMessage: null,
    title: "Edit time entry",
    valueDescription: "Summarize PM scope changes for the reports table.",
    valueIsBillable: true,
    ...overrides,
  };
}

const dialogStubs = {
  AutoComplete: {
    name: "AutoComplete",
    props: [
      "modelValue",
      "suggestions",
      "invalid",
      "disabled",
      "completeOnFocus",
      "dataKey",
      "forceSelection",
      "inputId",
      "optionLabel",
      "dropdownMode",
      "minLength",
      "pt",
    ],
    emits: ["complete", "update:modelValue"],
    computed: {
      displayValue(): string {
        return typeof this.modelValue === "string"
          ? this.modelValue
          : this.modelValue?.[this.optionLabel] ?? "";
      },
    },
    template: `
      <div :data-testid="inputId">
        <input
          :data-testid="inputId + '-input'"
          :disabled="disabled"
          :value="displayValue"
          @click="$emit('complete', { query: displayValue })"
          @focus="$emit('complete', { query: displayValue })"
          @input="$emit('update:modelValue', $event.target.value)"
        />
        <button
          :data-testid="inputId + '-complete-empty'"
          type="button"
          @click="$emit('complete', { query: '' })"
        >Complete empty</button>
        <button
          :data-testid="inputId + '-complete-admin'"
          type="button"
          @click="$emit('complete', { query: 'admin' })"
        >Complete admin</button>
        <button
          :data-testid="inputId + '-dropdown'"
          type="button"
          @click="$emit('complete', { query: dropdownMode === 'current' ? displayValue : '' })"
          @mousedown="pt?.dropdown?.onMousedown?.($event)"
        >Dropdown</button>
        <button
          v-for="suggestion in suggestions"
          :key="suggestion[dataKey] ?? suggestion.id"
          :data-testid="inputId + '-option-' + (suggestion[dataKey] ?? suggestion.id)"
          type="button"
          @mousedown="pt?.option?.onMousedown?.($event)"
          @click="$emit('update:modelValue', suggestion)"
        >{{ suggestion[optionLabel] }}</button>
      </div>
    `,
    methods: {
      search(event: Event, query: string): void {
        this.$emit("complete", { originalEvent: event, query });
      },
    },
  },
  Button: {
    props: ["disabled", "label", "loading", "severity", "variant"],
    emits: ["click"],
    template:
      '<button :data-loading="String(loading)" :data-severity="severity" :data-variant="variant" :disabled="disabled" type="button" @click="$emit(\'click\')">{{ label }}</button>',
  },
  Checkbox: {
    props: ["modelValue", "disabled", "inputId"],
    emits: ["update:modelValue"],
    template:
      '<input :id="inputId" :checked="modelValue" :disabled="disabled" type="checkbox" @change="$emit(\'update:modelValue\', $event.target.checked)" />',
  },
  Dialog: {
    props: ["visible"],
    emits: ["update:visible"],
    template:
      '<div v-if="visible"><button data-testid="dialog-close" type="button" @click="$emit(\'update:visible\', false)">Close</button><slot name="header" /><slot /><slot name="footer" /></div>',
  },
  InputText: {
    props: ["modelValue", "disabled", "invalid"],
    emits: ["update:modelValue"],
    template:
      '<input data-testid="time-entry-new-task-title" :data-invalid="String(invalid)" :disabled="disabled" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
  },
  Textarea: {
    props: ["modelValue", "disabled"],
    emits: ["update:modelValue"],
    template:
      '<textarea :disabled="disabled" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />',
  },
} satisfies Record<string, Component>;

const datePickerStub = {
  name: "DatePicker",
  props: [
    "modelValue",
    "dateFormat",
    "disabled",
    "inputId",
    "invalid",
    "pt",
  ],
  emits: ["update:modelValue", "show", "hide"],
  computed: {
    displayValue(): string {
      return formatLocalWallClock(this.modelValue);
    },
  },
  template:
    '<input :data-date-format="dateFormat" :data-testid="inputId" :disabled="disabled" :value="displayValue" @click="$emit(\'show\')" @input="$emit(\'update:modelValue\', $event.target.value ? new Date($event.target.value) : null)" />',
} satisfies Component;

function mountDialog(
  overrides: Partial<InstanceType<typeof TimeEntryDialog>["$props"]> = {},
) {
  return mount(TimeEntryDialog, {
    props: dialogProps(overrides),
    global: {
      stubs: { ...dialogStubs, DatePicker: datePickerStub },
    },
  });
}

// Mounts the real PrimeVue DatePicker (spinner buttons and native Cancel
// button included) for gesture-level picker regression tests; the stubbed
// mounts only exercise the dialog's own field contracts. The shared Button
// stub is disabled so the picker's real buttons render their pass-through
// classes (the gesture assertions check the pt-applied classes).
function mountDialogWithRealDatePicker(
  overrides: Partial<InstanceType<typeof TimeEntryDialog>["$props"]> = {},
) {
  return mount(TimeEntryDialog, {
    props: dialogProps(overrides),
    global: {
      plugins: [PrimeVue],
      stubs: { ...dialogStubs, Teleport: true, Button: false },
    },
  });
}

// PrimeVue's overlay visibility lives on internal component state; the test
// sets it directly and gets a reader back for the close-path assertions.
function openPickerOverlay(picker: { vm: unknown }): () => boolean {
  const vm = picker.vm as unknown as { overlayVisible: boolean };
  vm.overlayVisible = true;
  return () => vm.overlayVisible;
}

describe("TimeEntryDialog", () => {
  beforeAll(() => {
    vi.stubEnv("TZ", "Europe/Kiev");
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it("offers a project refresh when the successful list is empty", async () => {
    const wrapper = mountDialog({ projects: [], projectId: null });
    const button = findButtonByLabel(wrapper, "Refresh projects");
    expect(button).toBeDefined();
    await button!.trigger("click");
    expect(wrapper.emitted("refreshProjects")).toEqual([[]]);
  });

  it("renders the approved field order and edit prefill values", () => {
    const wrapper = mountDialog();

    expect(wrapper.text()).toContain("Project");
    expect(wrapper.text()).toContain("Task");
    expect(wrapper.text()).toContain("Start");
    expect(wrapper.text()).toContain("End");
    expect(wrapper.text()).toContain("Description");
    expect(wrapper.text()).toContain("Billable entry");
    expect(wrapper.text()).not.toContain("Create mode starts");
    expect(wrapper.text()).toContain("Delete entry");
    expect(wrapper.text()).toContain("Save changes");
    expect(wrapper.text()).not.toContain("Cancel");
    expect(wrapper.get('[data-testid="time-entry-dialog-footer"]').classes()).toContain(
      "justify-between",
    );
    expect(wrapper.get('[data-footer-actions="destructive"]').text()).toBe(
      "Delete entry",
    );
    expect(wrapper.get('[data-footer-actions="primary"]').text()).toBe(
      "Save changes",
    );
    expect(wrapper.find('[data-testid="time-entry-project"]').exists()).toBe(true);
    expect(wrapper.find("select").exists()).toBe(false);
    expect(wrapper.find("textarea").element.value).toContain("Summarize PM scope changes");
  });

  it("renders create mode without the edit-only delete action", () => {
    const wrapper = mountDialog({
      mode: "create",
      saveLabel: "Save entry",
      title: "New time entry",
    });

    expect(wrapper.text()).toContain("Save entry");
    expect(wrapper.text()).not.toContain("Delete entry");
    expect(wrapper.text()).not.toContain("Cancel");
    expect(wrapper.get('[data-testid="time-entry-dialog-footer"]').classes()).toContain(
      "justify-end",
    );
    expect(wrapper.find('[data-footer-actions="destructive"]').exists()).toBe(
      false,
    );
    expect(wrapper.get('[data-footer-actions="primary"]').text()).toBe(
      "Save entry",
    );
  });

  it("fits both datetime picker panels to the viewport when they open", async () => {
    const wrapper = mountDialog();
    const [startedAtPickerStub, endedAtPickerStub] = wrapper.findAllComponents({
      name: "DatePicker",
    });

    panelFitShow.mockClear();

    await startedAtPickerStub!
      .get('[data-testid="time-entry-started-at"]')
      .trigger("click");
    await endedAtPickerStub!
      .get('[data-testid="time-entry-ended-at"]')
      .trigger("click");

    expect(panelFitShow).toHaveBeenCalledTimes(2);
    const fittedInstances = panelFitShow.mock.calls.map(([instance]) => instance);
    expect((fittedInstances[0] as { $el: Element }).$el).toBe(
      wrapper.get('[data-testid="time-entry-started-at"]').element,
    );
    expect((fittedInstances[1] as { $el: Element }).$el).toBe(
      wrapper.get('[data-testid="time-entry-ended-at"]').element,
    );

    for (const pickerStub of [startedAtPickerStub!, endedAtPickerStub!]) {
      const pt = pickerStub.props("pt") as {
        hour?: unknown;
        minute?: unknown;
        second?: unknown;
        panel?: { class?: string; style?: Record<string, string> };
        buttonbar?: { class?: string };
        pcDecrementButton?: { root?: { class?: string } };
        pcIncrementButton?: { root?: { class?: string } };
      };

      expect(pt.panel?.style).toEqual(PANEL_OVERFLOW_STYLE);
      expect(pt.panel?.class).toContain(giTiempoDatePickerPt.panel.class);
      expect(pt.buttonbar?.class).toContain(
        giTiempoDatePickerPt.buttonbar.class,
      );
      expect(pt.buttonbar?.class).toContain(PANEL_FIT_BUTTONBAR_CLASS);
      expect(pt.pcIncrementButton?.root?.class).toContain(
        TIME_SPINNER_TOUCH_TARGET_CLASS,
      );
      expect(pt.pcDecrementButton?.root?.class).toContain(
        TIME_SPINNER_TOUCH_TARGET_CLASS,
      );
      expect(pt.hour).toBeTypeOf("function");
      expect(pt.minute).toBeTypeOf("function");
      expect(pt.second).toBeTypeOf("function");
    }
  });

  it("dismisses per-panel fit state when a picker hides", () => {
    const wrapper = mountDialog();
    const [startedAtPickerStub, endedAtPickerStub] = wrapper.findAllComponents({
      name: "DatePicker",
    });

    panelFitHide.mockClear();
    startedAtPickerStub!.vm.$emit("hide");
    expect(panelFitHide).toHaveBeenCalledTimes(1);
    expect(panelFitHide).toHaveBeenLastCalledWith(
      startedAtPickerStub!.vm,
    );
    endedAtPickerStub!.vm.$emit("hide");
    expect(panelFitHide).toHaveBeenCalledTimes(2);
    expect(panelFitHide).toHaveBeenLastCalledWith(
      endedAtPickerStub!.vm,
    );
  });

  it("commits the tapped minute increment on mouseup and restores the original value on cancel", async () => {
    mockMatchMedia();
    const original = new Date("2026-04-21T09:00:00.000Z");
    const wrapper = mountDialogWithRealDatePicker({ startedAt: original });
    const picker = wrapper.findComponent(DatePicker);
    const overlayVisible = openPickerOverlay(picker);

    await flushPromises();

    // PrimeVue emits show from the overlay enter hook, which test-utils'
    // default transition stub skips; drive it directly so the dialog's own
    // show handler snapshots the pre-gesture value.
    picker.vm.$emit("show");

    const minuteIncrement = wrapper.get(
      ".p-datepicker-time-picker .p-datepicker-minute-picker .p-datepicker-increment-button",
    );
    expect(minuteIncrement.classes()).toEqual(
      expect.arrayContaining(TIME_SPINNER_TOUCH_TARGET_CLASS.split(" ")),
    );
    await minuteIncrement.trigger("mousedown");
    // A held increment button mutates the picker's internal minute only; the
    // model may only commit when the mouseup lands on the same button.
    expect(wrapper.emitted("update:startedAt")).toBeUndefined();

    await minuteIncrement.trigger("mouseup");
    expect(wrapper.emitted("update:startedAt")?.length).toBe(1);
    expect(wrapper.emitted("update:startedAt")?.[0]).toEqual([
      new Date(original.getTime() + 60_000),
    ]);

    await wrapper.get('[data-testid="date-picker-cancel"]').trigger("click");

    expect(wrapper.emitted("update:startedAt")?.length).toBe(2);
    expect(wrapper.emitted("update:startedAt")?.[1]).toEqual([original]);
    expect(overlayVisible()).toBe(false);
    wrapper.unmount();
  });

  it("renders edit date picker values as browser-local wall-clock times", () => {
    const startedAt = new Date(2026, 3, 21, 9, 0, 0, 0);
    const endedAt = new Date(2026, 3, 21, 10, 30, 0, 0);
    const wrapper = mountDialog({
      endedAt,
      startedAt,
    });

    expect(startedAt.toISOString()).toBe("2026-04-21T06:00:00.000Z");
    expect(
      (wrapper.get('[data-testid="time-entry-started-at"]').element as HTMLInputElement).value,
    ).toBe("09:00");
    expect(wrapper.get('[data-testid="time-entry-started-at"]').attributes("data-date-format")).toBe(
      "M d,",
    );
    expect(
      (wrapper.get('[data-testid="time-entry-ended-at"]').element as HTMLInputElement).value,
    ).toBe("10:30");
    expect(wrapper.get('[data-testid="time-entry-ended-at"]').attributes("data-date-format")).toBe(
      "M d,",
    );
  });

  it("emits project, task, date, description, and billable updates", async () => {
    const wrapper = mountDialog();

    await wrapper.get('[data-testid="time-entry-project-option-project-1"]').trigger("click");
    await wrapper.get('[data-testid="time-entry-task-input"]').setValue("Improve reports filters");
    await wrapper.get('[data-testid="time-entry-started-at"]').setValue("2026-04-21T09:15:00.000Z");
    await wrapper.get('[data-testid="time-entry-ended-at"]').setValue("2026-04-21T10:45:00.000Z");
    await wrapper.find('input[type="checkbox"]').setValue(false);
    await wrapper.find("textarea").setValue("Updated description");

    expect(wrapper.emitted("update:projectId")?.[0]).toEqual(["project-1"]);
    expect(wrapper.emitted("update:taskValue")?.[0]).toEqual(["Improve reports filters"]);
    expect(wrapper.emitted("update:startedAt")?.[0]?.[0]).toBeInstanceOf(Date);
    expect(wrapper.emitted("update:endedAt")?.[0]?.[0]).toBeInstanceOf(Date);
    expect(wrapper.emitted("update:isBillable")?.[0]).toEqual([false]);
    expect(wrapper.emitted("update:description")?.[0]).toEqual(["Updated description"]);
  });

  it("associates the billable label with the checkbox input", () => {
    const wrapper = mountDialog();
    const billableLabel = wrapper.get('label[for="time-entry-billable"]');

    expect(billableLabel.find("#time-entry-billable").exists()).toBe(true);
  });

  it("configures task lookup to suggest all project tasks on empty input", () => {
    const wrapper = mountDialog();
    const autoComplete = wrapper.findAllComponents({ name: "AutoComplete" })[1]!;

    expect(autoComplete.props("completeOnFocus")).toBe("");
    expect(autoComplete.props("dropdownMode")).toBe("blank");
    expect(autoComplete.props("minLength")).toBe(0);
  });

  it("does not show new-task guidance or inputs without task-management capability", () => {
    const wrapper = mountDialog({
      canCreateTask: false,
      taskSuggestions: [
        {
          id: "task-1",
          isActive: true,
          projectId: "project-1",
          title: "Improve reports filters",
        },
      ],
      taskValue: createNewTaskLookupOption("project-1"),
    });

    expect(wrapper.text()).toContain("Visible tasks are listed first.");
    expect(wrapper.text()).not.toContain("New task is the last option.");
    expect(wrapper.find('[data-testid="time-entry-new-task-title"]').exists()).toBe(false);
  });

  it("shows all project suggestions again when the project query is empty", async () => {
    const wrapper = mountDialog();
    const projectAutoComplete = wrapper.get('[data-testid="time-entry-project"]');

    await wrapper.get('[data-testid="time-entry-project-complete-admin"]').trigger("click");

    expect(projectAutoComplete.text()).toContain("Admin Web");
    expect(projectAutoComplete.text()).not.toContain("Project Orion");

    await wrapper.get('[data-testid="time-entry-project-complete-empty"]').trigger("click");

    expect(projectAutoComplete.text()).toContain("Admin Web");
    expect(projectAutoComplete.text()).toContain("Project Orion");
  });

  it("shows all project suggestions for an empty create-mode project autocomplete", async () => {
    const wrapper = mountDialog({
      mode: "create",
      projectId: null,
      saveLabel: "Save entry",
      taskValue: null,
      title: "New time entry",
    });
    const projectComponent = wrapper.findAllComponents({ name: "AutoComplete" })[0]!;
    const projectAutoComplete = wrapper.get('[data-testid="time-entry-project"]');
    const initialSuggestions = projectComponent.props("suggestions");

    await wrapper.get('[data-testid="time-entry-project-input"]').trigger("click");

    expect(projectAutoComplete.text()).toContain("Admin Web");
    expect(projectAutoComplete.text()).toContain("Project Orion");
    expect(projectComponent.props("suggestions")).not.toBe(initialSuggestions);

    await wrapper.get('[data-testid="time-entry-project-complete-admin"]').trigger("click");

    expect(projectAutoComplete.text()).toContain("Admin Web");
    expect(projectAutoComplete.text()).not.toContain("Project Orion");

    await wrapper.get('[data-testid="time-entry-project-input"]').setValue("");

    expect(projectAutoComplete.text()).toContain("Admin Web");
    expect(projectAutoComplete.text()).toContain("Project Orion");
    expect(wrapper.emitted("update:projectId")?.at(-1)).toEqual([null]);
  });

  it("keeps a populated project input enabled through a background refresh", async () => {
    const wrapper = mountDialog();
    const input = wrapper.get('[data-testid="time-entry-project-input"]');
    const node = input.element;
    await wrapper.setProps({ isLoadingProjects: true });
    expect(input.attributes("disabled")).toBeUndefined();
    expect(input.element).toBe(node);
    expect((input.element as HTMLInputElement).value).toBe("Project Orion");
    await wrapper.setProps({ isLoadingProjects: false });
    expect(input.attributes("disabled")).toBeUndefined();
    expect(input.element).toBe(node);
    await wrapper.setProps({ projects: [], isLoadingProjects: true });
    expect(input.attributes("disabled")).toBeDefined();
  });

  it("keeps typed project text when opening the create-mode dropdown", async () => {
    const wrapper = mountDialog({
      mode: "create",
      projectId: null,
      saveLabel: "Save entry",
      taskValue: null,
      title: "New time entry",
    });
    const projectComponent = wrapper.findAllComponents({ name: "AutoComplete" })[0]!;
    const projectAutoComplete = wrapper.get('[data-testid="time-entry-project"]');
    const projectInput = wrapper.get('[data-testid="time-entry-project-input"]');
    const projectDropdown = wrapper.get('[data-testid="time-entry-project-dropdown"]');

    expect(projectComponent.props("dropdownMode")).toBe("blank");

    await projectInput.setValue("admin");
    const mouseDown = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
    });

    projectDropdown.element.dispatchEvent(mouseDown);
    await projectDropdown.trigger("click");

    expect(mouseDown.defaultPrevented).toBe(true);
    expect((projectInput.element as HTMLInputElement).value).toBe("admin");
    expect(projectAutoComplete.text()).toContain("Admin Web");
    expect(projectAutoComplete.text()).toContain("Project Orion");
    expect(wrapper.emitted("update:projectId")).toBeUndefined();
  });

  it("keeps the selected project visible after choosing a create-mode suggestion", async () => {
    const wrapper = mountDialog({
      mode: "create",
      projectId: null,
      saveLabel: "Save entry",
      taskValue: null,
      title: "New time entry",
    });
    const projectInput = wrapper.get('[data-testid="time-entry-project-input"]');

    await projectInput.setValue("admin");
    const projectOption = wrapper.get('[data-testid="time-entry-project-option-project-2"]');
    const mouseDown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });

    projectOption.element.dispatchEvent(mouseDown);
    expect(mouseDown.defaultPrevented).toBe(true);
    await projectOption.trigger("click");

    expect((projectInput.element as HTMLInputElement).value).toBe("Admin Web");
    expect(wrapper.emitted("update:projectId")?.at(-1)).toEqual(["project-2"]);
  });

  it("keeps the selected task visible after choosing a suggestion", async () => {
    const wrapper = mountDialog({
      mode: "create",
      saveLabel: "Save entry",
      taskValue: null,
      title: "New time entry",
    });
    const taskInput = wrapper.get('[data-testid="time-entry-task-input"]');

    await taskInput.setValue("release");
    await wrapper.get('[data-testid="time-entry-task-option-task-2"]').trigger("click");

    expect((taskInput.element as HTMLInputElement).value).toBe("Write release checklist");
    expect(wrapper.emitted("update:taskValue")?.at(-1)).toEqual([
      {
        id: "task-2",
        isActive: true,
        projectId: "project-1",
        title: "Write release checklist",
      },
    ]);
  });

  it("renders the new task option field and emits title updates", async () => {
    const wrapper = mountDialog({
      errors: {
        description: null,
        endedAt: null,
        newTaskTitle: null,
        projectId: null,
        startedAt: null,
        taskId: null,
      },
      mode: "create",
      newTaskTitle: "Draft release notes",
      saveLabel: "Save entry",
      taskSuggestions: [
        {
          id: "task-1",
          isActive: true,
          projectId: "project-1",
          title: "Improve reports filters",
        },
        createNewTaskLookupOption("project-1"),
      ],
      taskValue: createNewTaskLookupOption("project-1"),
      title: "New time entry",
    });

    expect(wrapper.text()).toContain("New task");
    expect(wrapper.text()).toContain("New task title");
    expect(wrapper.text()).toContain("Required");
    expect(wrapper.text()).toContain("inherits the project billable default");

    await wrapper.get('[data-testid="time-entry-new-task-title"]').setValue("Write release checklist");

    expect(wrapper.emitted("update:newTaskTitle")?.at(-1)).toEqual([
      "Write release checklist",
    ]);
  });

  it("requests all task suggestions when the task dropdown query is empty", async () => {
    const wrapper = mountDialog();
    const taskAutoComplete = wrapper.get('[data-testid="time-entry-task"]');

    expect(taskAutoComplete.text()).toContain("Improve reports filters");
    expect(taskAutoComplete.text()).toContain("Write release checklist");

    await wrapper.get('[data-testid="time-entry-task-complete-empty"]').trigger("click");

    expect(wrapper.emitted("taskSearch")?.at(-1)).toEqual([""]);
  });

  it("refreshes create-mode task suggestions when the task input is cleared", async () => {
    const wrapper = mountDialog({
      mode: "create",
      saveLabel: "Save entry",
      taskValue: null,
      title: "New time entry",
    });
    const taskInput = wrapper.get('[data-testid="time-entry-task-input"]');

    await taskInput.setValue("reports");
    await taskInput.setValue("");

    expect(wrapper.emitted("taskSearch")?.at(-2)).toEqual(["reports"]);
    expect(wrapper.emitted("taskSearch")?.at(-1)).toEqual([""]);
    expect(wrapper.emitted("update:taskValue")?.at(-1)).toEqual([""]);
  });

  it("renders validation helper errors and retryable api failures", () => {
    const wrapper = mountDialog({
      dialogErrorMessage: "Task is inactive",
      errors: {
        description: "String must contain at most 2000 character(s)",
        endedAt: "endedAt must be later than startedAt",
        newTaskTitle: null,
        projectId: null,
        startedAt: null,
        taskId: "Select a visible task.",
      },
    });

    expect(wrapper.text()).toContain("Could not update this entry.");
    expect(wrapper.text()).toContain("Task is inactive");
    expect(wrapper.text()).toContain("Select a visible task.");
    expect(wrapper.text()).toContain("endedAt must be later than startedAt");
    expect(wrapper.text()).toContain("String must contain at most 2000 character(s)");
  });

  it("emits save from the primary action and close from dialog dismissal", async () => {
    const wrapper = mountDialog();

    await findButtonByLabel(wrapper, "Save changes")?.trigger("click");
    await wrapper.get('[data-testid="dialog-close"]').trigger("click");

    expect(wrapper.emitted("close")?.length).toBeGreaterThan(0);
    expect(wrapper.emitted("save")?.length).toBeGreaterThan(0);
  });

  it("disables save while the selected task is being revalidated", () => {
    const wrapper = mountDialog({ isReconcilingTarget: true });
    const saveButton = findButtonByLabel(wrapper, "Save changes");

    expect(saveButton?.attributes("disabled")).toBeDefined();
    expect(saveButton?.attributes("data-loading")).toBe("true");
  });

  it("emits delete from the edit-only destructive action", async () => {
    const wrapper = mountDialog();
    const deleteButton = findButtonByLabel(wrapper, "Delete entry");

    expect(deleteButton?.attributes("data-severity")).toBe("danger");
    expect(deleteButton?.attributes("data-variant")).toBe("outlined");

    await deleteButton?.trigger("click");

    expect(wrapper.emitted("deleteEntry")?.length).toBe(1);
  });
});
