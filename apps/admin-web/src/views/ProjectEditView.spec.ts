import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import PrimeVue from 'primevue/config';
import type * as VueRouter from 'vue-router';
import { WorkspaceRoles } from '@gitiempo/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@gitiempo/web-shared/http';
import { useAuthStore } from '@/stores/auth';
import { createTestQueryPlugin } from '@/test/query-client';

const testMocks = vi.hoisted(() => ({
  assignMember: vi.fn(),
  backfillProjectBillableDefault: vi.fn(),
  errorToast: vi.fn(),
  getProject: vi.fn(),
  getWorkspaceSettings: vi.fn(),
  infoToast: vi.fn(),
  listProjectTasks: vi.fn(),
  listProjectTimeEntries: vi.fn(),
  removeAssignment: vi.fn(),
  routeId: '00000000-0000-4000-8000-000000000001',
  routeQuery: {} as Record<string, unknown>,
  routerPush: vi.fn(),
  successToast: vi.fn(),
  updateProject: vi.fn(),
}));

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof VueRouter>();

  return {
    ...actual,
    useRouter: () => ({ push: testMocks.routerPush }),
    useRoute: () => ({ params: { id: testMocks.routeId }, query: testMocks.routeQuery }),
  };
});

vi.mock('@/services/admin-settings-client', () => ({
  getAdminSettingsClient: () => ({
    getWorkspaceSettings: testMocks.getWorkspaceSettings,
  }),
}));

vi.mock('@/composables/feedback/useToasts', () => ({
  useToasts: () => ({
    errorToast: testMocks.errorToast,
    infoToast: testMocks.infoToast,
    successToast: testMocks.successToast,
  }),
}));

vi.mock('@/services/admin-projects-client', () => ({
  adminProjectsClient: {
    assignMember: testMocks.assignMember,
    backfillProjectBillableDefault: testMocks.backfillProjectBillableDefault,
    getProject: testMocks.getProject,
    listProjectTasks: testMocks.listProjectTasks,
    listProjectTimeEntries: testMocks.listProjectTimeEntries,
    removeAssignment: testMocks.removeAssignment,
    updateProject: testMocks.updateProject,
  },
}));

import ProjectEditView from './ProjectEditView.vue';

let formValues: Record<string, unknown> = {};
let submitValid = true;
let nameFieldState: { invalid: boolean; error?: { message: string } } | null = null;
let roundingFieldState: { invalid: boolean; error?: { message: string } } | null = null;

const BillableDefaultBackfillDialogStub = {
  name: 'BillableDefaultBackfillDialog',
  emits: [
    'close',
    'submit',
    'update:updateTasks',
    'update:updateTimeEntries',
  ],
  props: {
    entityName: { type: String, required: true },
    hasTasks: { type: Boolean, required: true },
    hasTimeEntries: { type: Boolean, required: true },
    isOpen: { type: Boolean, required: true },
    isSubmitting: { type: Boolean, default: false },
    updateTasks: { type: Boolean, default: false },
    updateTimeEntries: { type: Boolean, required: true },
    variant: { type: String, required: true },
  },
  template: `
    <div v-if="isOpen" data-testid="project-backfill-dialog">
      {{ entityName }} | tasks={{ hasTasks }} | entries={{ hasTimeEntries }} | updateTasks={{ updateTasks }} | updateEntries={{ updateTimeEntries }} | submitting={{ isSubmitting }} | {{ variant }}
      <button data-testid="project-backfill-submit" @click="$emit('submit')" />
      <button data-testid="project-backfill-close" @click="$emit('close')" />
      <button data-testid="project-backfill-disable-tasks" @click="$emit('update:updateTasks', false)" />
    </div>
  `,
};

const BackfillDialogPanelStub = {
  name: 'AppDialog',
  template: `
    <div data-testid="project-backfill-dialog">
      <slot name="header" />
      <slot />
      <slot name="footer" />
    </div>
  `,
};

function mountProjectEditView(
  options: { realBackfillDialog?: boolean; realForm?: boolean } = {},
) {
  const pinia = createPinia();
  setActivePinia(pinia);

  const authStore = useAuthStore(pinia);
  authStore.accessToken = `header.${btoa(JSON.stringify({ workspaceId: 'A', sub: 'admin', role: WorkspaceRoles.Admin }))}.signature`;

  // The real-Form mode keeps the real @primevue/forms Form, the real input
  // field components, and the real zodResolver wiring, stubbing only the
  // visually heavy non-input surfaces (teleport overlays, dialogs, loading).
  const realForm = options.realForm === true;

  return mount(ProjectEditView, {
    attachTo: realForm ? document.body : undefined,
    global: {
      plugins: [
        pinia,
        createTestQueryPlugin(),
        ...(realForm ? [PrimeVue] : []),
      ],
      stubs: {
        AppDialog: BackfillDialogPanelStub,
        BillableDefaultBackfillDialog: options.realBackfillDialog
          ? false
          : BillableDefaultBackfillDialogStub,
        Button: {
          props: ['disabled', 'label', 'loading', 'type', 'variant'],
          emits: ['click'],
          template:
            '<button :data-testid="$attrs[\'data-testid\']" :disabled="disabled" :type="type" @click="$emit(\'click\')">{{ label }}</button>',
        },
        ...(realForm
          ? {}
          : {
              Checkbox: {
                props: ['disabled', 'inputId', 'invalid', 'modelValue', 'name'],
                emits: ['update:modelValue'],
                template:
                  '<input :id="inputId" :name="name" type="checkbox" :checked="modelValue === true" :disabled="disabled === true" @change="$emit(\'update:modelValue\', !modelValue)" />',
              },
              ColorPicker: {
                name: 'ColorPicker',
                props: ['inputId', 'name', 'disabled', 'modelValue'],
                template:
                  '<input :id="inputId" data-testid="project-color" :disabled="disabled === true" />',
              },
              Form: {
                name: 'Form',
                props: ['initialValues'],
                emits: ['submit'],
                data() {
                  return { overrides: {} as Record<string, unknown> };
                },
                methods: {
                  // Methods, not computeds: formValues is module-level test
                  // state, so a cached computed would freeze it at mount time.
                  values(): Record<string, unknown> {
                    return {
                      ...this.initialValues,
                      ...formValues,
                      ...this.overrides,
                    };
                  },
                  submitPayload(): {
                    valid: boolean;
                    values: Record<string, unknown>;
                  } {
                    return { valid: submitValid, values: this.values() };
                  },
                  setFieldValue(field: string, value: unknown): void {
                    this.overrides = { ...this.overrides, [field]: value };
                  },
                },
                computed: {
                  fieldStates() {
                    const values = this.values();
                    const states: Record<
                      string,
                      {
                        invalid: boolean;
                        value: unknown;
                        error?: { message: string };
                      }
                    > = {};
                    for (const key of [
                      'color',
                      'defaultBillableForTasks',
                      'description',
                      'name',
                      'timeRoundingStepMinutes',
                      'visibility',
                    ]) {
                      states[key] = { invalid: false, value: values[key] };
                    }
                    if (nameFieldState) {
                      states.name = { ...states.name, ...nameFieldState };
                    }
                    if (roundingFieldState) {
                      states.timeRoundingStepMinutes = {
                        ...states.timeRoundingStepMinutes,
                        ...roundingFieldState,
                      };
                    }

                    return states;
                  },
                },
                template: `
                  <form data-testid="project-edit-form">
                    <slot v-bind="fieldStates" />
                    <button
                      data-testid="project-edit-form-submit"
                      type="button"
                      @click="$emit('submit', submitPayload())"
                    />
                  </form>
                `,
              },
              InputText: {
                props: ['id', 'invalid', 'name'],
                template: '<input :id="id" :name="name" />',
              },
              Select: {
                props: ['disabled', 'id', 'inputId', 'name', 'optionLabel', 'optionValue', 'options'],
                template: `
                  <select
                    :id="id ?? inputId"
                    :data-testid="$attrs['data-testid']"
                    :name="name"
                    :disabled="disabled === true"
                  >
                    <option
                      v-for="option in options"
                      :key="option.value"
                      :value="option.value"
                    >
                      {{ option[optionLabel ?? 'label'] }}
                    </option>
                  </select>
                `,
              },
              Textarea: {
                props: ['disabled', 'id', 'invalid', 'name'],
                template: '<textarea :id="id" :name="name" />',
              },
            }),
        RequestErrorCard: {
          props: ['message', 'retryLabel', 'title'],
          emits: ['retry'],
          template: `
            <div data-testid="request-error-card">
              {{ title }} {{ message }}
              <button data-testid="project-load-retry" @click="$emit('retry')">Try again</button>
            </div>
          `,
        },
        Skeleton: {
          name: 'Skeleton',
          template: '<div data-testid="skeleton" />',
        },
        ...(realForm ? { teleport: true } : {}),
      },
    },
  });
}

function createDetailProject(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    accessScope: 'project',
    assignedMembersSummary: null,
    capabilities: { canManageTasks: true },
    color: null,
    createdAt: '2026-05-01T10:00:00.000Z',
    defaultBillableForTasks: true,
    description: 'Team onboarding portal',
    hasExistingTasks: true,
    hasExistingTimeEntries: true,
    id: '00000000-0000-4000-8000-000000000001',
    isActive: true,
    members: [],
    name: 'Customer Portal',
    providerSummary: {
      externalKey: null,
      externalType: null,
      externalUrl: null,
      source: 'manual',
    },
    referenceProvenance: null,
    source: 'manual',
    timeRoundingStepMinutes: 15,
    totalSeconds: 0,
    trackedSummary: {
      billableSeconds: 0,
      billableShare: null,
      lastActivityAt: null,
      totalSeconds: 0,
    },
    trackingMode: 'managed',
    updatedAt: '2026-05-01T10:00:00.000Z',
    visibility: 'private',
    workspaceId: 'workspace-1',
    ...overrides,
  };
}

function workspaceToken(overrides: Record<string, unknown> = {}): string {
  return `header.${btoa(JSON.stringify({ sub: 'admin', role: 'admin', workspaceId: 'A', ...overrides }))}.signature`;
}

function createWorkspaceSettingsFixture(timeRoundingStepMinutes = 5) {  return {
    createdAt: '2026-01-01T00:00:00.000Z',
    currency: 'USD',
    defaultHourlyRate: null,
    id: '77777777-7777-4777-8777-777777777777',
    timeRoundingStepMinutes,
    timeZone: 'UTC',
    updatedAt: '2026-01-01T00:00:00.000Z',
    workspaceId: 'workspace-1',
  };
}

async function flushLoaded(wrapper: ReturnType<typeof mountProjectEditView>) {
  await flushPromises();
  return wrapper;
}

// A save that flips the billable default: the PATCH response carries the new
// default so the page state and the backfill trigger see the change.
function prepareChangedBillableSave(): void {
  formValues = { defaultBillableForTasks: false };
  testMocks.updateProject.mockResolvedValue(
    createDetailProject({ defaultBillableForTasks: false }),
  );
}

describe('ProjectEditView', () => {
  beforeEach(() => {
    formValues = {};
    submitValid = true;
    nameFieldState = null;
    roundingFieldState = null;

    testMocks.assignMember.mockReset();
    testMocks.backfillProjectBillableDefault.mockReset();
    testMocks.errorToast.mockReset();
    testMocks.getProject.mockReset();
    testMocks.getWorkspaceSettings.mockReset();
    testMocks.infoToast.mockReset();
    testMocks.listProjectTasks.mockReset();
    testMocks.listProjectTimeEntries.mockReset();
    testMocks.removeAssignment.mockReset();
    testMocks.routeId = '00000000-0000-4000-8000-000000000001';
    testMocks.routeQuery = {};
    testMocks.routerPush.mockReset();
    testMocks.successToast.mockReset();
    testMocks.updateProject.mockReset();

    testMocks.getProject.mockResolvedValue(createDetailProject());
    testMocks.getWorkspaceSettings.mockResolvedValue(
      createWorkspaceSettingsFixture(5),
    );
    testMocks.updateProject.mockImplementation(async () =>
      createDetailProject(),
    );
  });

  it('shows the form skeleton while the project loads', () => {
    let resolveProject!: (project: Record<string, unknown>) => void;
    testMocks.getProject.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveProject = resolve;
      }),
    );
    const wrapper = mountProjectEditView();

    expect(wrapper.find('[data-testid="project-edit-skeleton"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="project-edit-form"]').exists()).toBe(false);

    wrapper.unmount();
    resolveProject(createDetailProject());
  });

  it('renders the retryable request-error surface when loading fails', async () => {
    testMocks.getProject.mockRejectedValue(new Error('Project not found'));
    const wrapper = await flushLoaded(mountProjectEditView());

    const errorCard = wrapper.get('[data-testid="project-load-error"]');
    expect(errorCard.text()).toContain('Failed to load project');
    expect(errorCard.text()).toContain('Project not found');

    testMocks.getProject.mockResolvedValueOnce(createDetailProject());
    await wrapper.get('[data-testid="project-load-retry"]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-testid="project-edit-form"]').exists()).toBe(true);
    expect(testMocks.getProject).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it('initializes the form from the loaded project', async () => {
    const wrapper = await flushLoaded(mountProjectEditView());

    const form = wrapper.getComponent({ name: 'Form' });
    expect(form.props('initialValues')).toEqual({
      color: '',
      defaultBillableForTasks: true,
      description: 'Team onboarding portal',
      name: 'Customer Portal',
      timeRoundingStepMinutes: 15,
      visibility: 'private',
    });
    expect(wrapper.text()).toContain('Project settings');
    expect(wrapper.get('[data-testid="project-edit-context-name"]').text()).toBe(
      'Customer Portal',
    );
    expect(wrapper.text()).toContain('Up to 2000 characters.');
    wrapper.unmount();
  });

  it('passes the loaded color to the picker preview', async () => {
    testMocks.getProject.mockResolvedValue(
      createDetailProject({ color: '#664646' }),
    );
    const wrapper = await flushLoaded(mountProjectEditView());

    const picker = wrapper.findComponent({ name: 'ColorPicker' });
    // The picker preview does not sync the form-field value on its own, so
    // the view must hand it the canonical '#'-prefixed color.
    expect(picker.props('modelValue')).toBe('#664646');
    wrapper.unmount();
  });

  it('sends only the changed fields on save and maps the inherit sentinel to null', async () => {
    formValues = { description: 'Team onboarding portal, updated' };
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');
    await flushPromises();

    expect(testMocks.updateProject).toHaveBeenCalledTimes(1);
    expect(testMocks.updateProject).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
      { description: 'Team onboarding portal, updated' },
    );
    expect(testMocks.routerPush).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('sends a changed name and omits unchanged fields', async () => {
    formValues = { name: 'Customer portal' };
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');
    await flushPromises();

    expect(testMocks.updateProject).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
      { name: 'Customer portal' },
    );
    expect(testMocks.successToast).toHaveBeenCalledWith('Project settings saved.');
    wrapper.unmount();
  });

  it('sends null when the rounding step is switched back to inherit', async () => {
    formValues = { timeRoundingStepMinutes: 0 };
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');
    await flushPromises();

    expect(testMocks.updateProject).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
      { timeRoundingStepMinutes: null },
    );
    wrapper.unmount();
  });

  it('does not send a PATCH on save when no field changed', async () => {
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');
    await flushPromises();

    expect(testMocks.updateProject).not.toHaveBeenCalled();
    expect(testMocks.routerPush).not.toHaveBeenCalled();
    // The silent no-op still gets feedback so Save does not feel dead.
    expect(testMocks.infoToast).toHaveBeenCalledTimes(1);
    expect(testMocks.infoToast).toHaveBeenCalledWith('Nothing to save.');
    wrapper.unmount();
  });

  it('reports per-field inline errors on invalid input and keeps the entered values', async () => {
    formValues = { name: '   ', timeRoundingStepMinutes: 90 };
    submitValid = false;
    nameFieldState = {
      error: { message: 'Project name is required' },
      invalid: true,
    };
    roundingFieldState = {
      error: { message: 'Expected a rounding step between 1 and 60 minutes' },
      invalid: true,
    };
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-testid="project-name-field-error"]').text()).toBe(
      'Project name is required',
    );
    expect(
      wrapper.findAll('select[data-testid="project-edit-rounding-step"] ~ small')
        .some((small) => small.text().length > 0),
    ).toBe(true);

    const form = wrapper.getComponent({ name: 'Form' });
    const boundValues = (
      form.vm.values as unknown as () => Record<string, unknown>
    )();
    expect(boundValues.name).toBe('   ');
    expect(boundValues.timeRoundingStepMinutes).toBe(90);
    expect(testMocks.updateProject).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('blocks a whitespace-only name through the real form resolver and sends no PATCH', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    const wrapper = await flushLoaded(mountProjectEditView({ realForm: true }));

    const nameInput = wrapper.get('input[name="name"]');
    await nameInput.setValue('   ');
    await flushPromises();

    await wrapper.get('form').trigger('submit');
    await flushPromises();

    try {
      // The inline error comes from the real zodResolver over the shared form
      // schema, not from a scripted field state.
      expect(
        wrapper.get('[data-testid="project-name-field-error"]').text(),
      ).toBe('Project name is required');
      expect(
        wrapper.get('[data-testid="project-name-field-error"]').attributes('role'),
      ).toBe('alert');
      // The entered value remains available for correction, and no request
      // goes out while the field is invalid.
      expect(
        (wrapper.get('input[name="name"]').element as HTMLInputElement).value,
      ).toBe('   ');
      expect(testMocks.updateProject).not.toHaveBeenCalled();
    } finally {
      wrapper.unmount();
      vi.unstubAllGlobals();
    }
  });

  it('navigates back to projects on cancel without sending a request', async () => {
    formValues = { name: 'Customer Portal X' };
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper.get('[data-testid="project-edit-cancel"]').trigger('click');
    await flushPromises();

    expect(testMocks.updateProject).not.toHaveBeenCalled();
    expect(testMocks.routerPush).toHaveBeenCalledWith({
      name: 'admin-projects',
    });
    wrapper.unmount();
  });

  it('navigates to the projects route from the Back to projects link', async () => {
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper
      .get('[data-testid="project-edit-back-to-projects"]')
      .trigger('click');
    await flushPromises();

    expect(testMocks.routerPush).toHaveBeenCalledWith({
      name: 'admin-projects',
    });
    wrapper.unmount();
  });

  it('keeps the organization query on cancel and Back to projects when one was passed', async () => {
    testMocks.routeQuery = { organizationId: 'org-1' };
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper.get('[data-testid="project-edit-cancel"]').trigger('click');
    await flushPromises();

    expect(testMocks.routerPush).toHaveBeenLastCalledWith({
      name: 'admin-projects',
      query: { organizationId: 'org-1' },
    });

    await wrapper
      .get('[data-testid="project-edit-back-to-projects"]')
      .trigger('click');
    await flushPromises();

    expect(testMocks.routerPush).toHaveBeenLastCalledWith({
      name: 'admin-projects',
      query: { organizationId: 'org-1' },
    });
    wrapper.unmount();
  });

  it('disables the Back to projects link while the save is pending', async () => {
    let resolvePatch!: (project: Record<string, unknown>) => void;
    testMocks.updateProject.mockReturnValue(
      new Promise((resolve) => {
        resolvePatch = resolve;
      }),
    );
    formValues = { name: 'Customer Portal X' };
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');
    await flushPromises();

    expect(testMocks.routerPush).not.toHaveBeenCalled();
    expect(
      wrapper
        .get('[data-testid="project-edit-back-to-projects"]')
        .attributes('disabled'),
    ).toBeDefined();

    resolvePatch(createDetailProject());
    await flushPromises();

    expect(
      wrapper
        .get('[data-testid="project-edit-back-to-projects"]')
        .attributes('disabled'),
    ).toBeUndefined();
    wrapper.unmount();
  });

  it('renders a 409 name conflict inline on the name field and keeps the values', async () => {
    formValues = { name: 'Taken Name' };
    testMocks.updateProject.mockRejectedValue(
      new ApiError('A project named "Taken Name" already exists in this workspace.', {
        code: null,
        status: 409,
      }),
    );
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-testid="project-name-conflict"]').text()).toContain(
      'already exists in this workspace',
    );
    expect(testMocks.errorToast).not.toHaveBeenCalled();

    const form = wrapper.getComponent({ name: 'Form' });
    expect(
      (form.vm.values as unknown as () => Record<string, unknown>)().name,
    ).toBe('Taken Name');
    wrapper.unmount();
  });

  it('disables the name input with the GitHub explanation for a GitHub-sourced project', async () => {
    testMocks.getProject.mockResolvedValue(
      createDetailProject({
        providerSummary: {
          externalKey: 'org/repo',
          externalType: 'repository',
          externalUrl: 'https://github.com/org/repo',
          source: 'github',
        },
        source: 'github',
      }),
    );
    const wrapper = await flushLoaded(mountProjectEditView());

    const nameInput = wrapper.get('input[name="name"]');
    expect(nameInput.attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="project-name-github-note"]').text()).toBe(
      'GitHub project names cannot be changed in GiTiempo.',
    );
    expect(wrapper.find('[data-testid="project-visibility-note"]').exists()).toBe(false);

    formValues = { description: 'Renamed elsewhere, description only' };
    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');
    await flushPromises();

    expect(testMocks.updateProject).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
      { description: 'Renamed elsewhere, description only' },
    );
    wrapper.unmount();
  });

  it('locks visibility to Private with the explanation for an external-reference project', async () => {
    testMocks.getProject.mockResolvedValue(
      createDetailProject({
        trackingMode: 'external-reference',
      }),
    );
    const wrapper = await flushLoaded(mountProjectEditView());

    const visibilitySelect = wrapper.get(
      'select[data-testid="project-edit-visibility"]',
    );
    expect(visibilitySelect.attributes('disabled')).toBeDefined();
    const visibilityLabels = wrapper
      .get('[data-testid="project-edit-visibility"]')
      .findAll('option')
      .map((option) => option.text());
    expect(visibilityLabels).toEqual(['Private']);
    expect(wrapper.get('[data-testid="project-visibility-note"]').text()).toBe(
      'External projects are private.',
    );
    wrapper.unmount();
  });

  it('lists the inherit option with the workspace value first and the rounding presets', async () => {
    const wrapper = await flushLoaded(mountProjectEditView());

    const roundingLabels = wrapper
      .get('[data-testid="project-edit-rounding-step"]')
      .findAll('option')
      .map((option) => option.text());
    expect(roundingLabels).toEqual([
      'Inherit from workspace (5 min)',
      '1 min',
      '5 min',
      '10 min',
      '15 min',
      '30 min',
      '60 min',
    ]);
    expect(
      roundingLabels.some((label) => label.toLowerCase().includes('rounding') === false &&
        (label === 'No rounding' || label === 'None')),
    ).toBe(false);
    wrapper.unmount();
  });

  it('clears the color to null on save', async () => {
    testMocks.getProject.mockResolvedValue(
      createDetailProject({ color: '#ff0044' }),
    );
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper.get('[data-testid="project-color-clear"]').trigger('click');
    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');
    await flushPromises();

    expect(testMocks.updateProject).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
      { color: null },
    );
    wrapper.unmount();
  });

  it('opens the billable-default backfill prompt after a save that changed the default', async () => {
    prepareChangedBillableSave();
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');
    await flushPromises();

    expect(testMocks.updateProject).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
      { defaultBillableForTasks: false },
    );
    expect(
      wrapper.get('[data-testid="project-backfill-dialog"]').text(),
    ).toContain(
      'Customer Portal | tasks=true | entries=true | updateTasks=true | updateEntries=true',
    );
    wrapper.unmount();
  });

  it('saves an archived project and backfills existing records through the detail-source check', async () => {
    testMocks.getProject.mockResolvedValue(
      createDetailProject({ isActive: false }),
    );
    prepareChangedBillableSave();
    testMocks.backfillProjectBillableDefault.mockResolvedValue({
      tasksUpdated: 0,
      timeEntriesUpdated: 2,
    });
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');
    await flushPromises();

    // One detail read replaces the archived-project task listing, which 404s.
    expect(testMocks.getProject).toHaveBeenCalledTimes(2);
    expect(testMocks.listProjectTasks).not.toHaveBeenCalled();
    expect(testMocks.listProjectTimeEntries).not.toHaveBeenCalled();
    expect(
      wrapper.get('[data-testid="project-backfill-dialog"]').text(),
    ).toContain('Customer Portal');

    await wrapper
      .get('[data-testid="project-backfill-disable-tasks"]')
      .trigger('click');
    await wrapper.vm.$nextTick();
    await wrapper.get('[data-testid="project-backfill-submit"]').trigger('click');
    await flushPromises();

    expect(testMocks.backfillProjectBillableDefault).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
      { updateTasks: false, updateTimeEntries: true },
    );
    expect(testMocks.successToast).toHaveBeenCalledWith(
      '2 existing records have been updated.',
    );
    expect(
      wrapper.find('[data-testid="project-backfill-dialog"]').exists(),
    ).toBe(false);
    wrapper.unmount();
  });

  it('renders the shared backfill dialog with the approved contract', async () => {
    prepareChangedBillableSave();
    testMocks.backfillProjectBillableDefault.mockResolvedValue({
      tasksUpdated: 3,
      timeEntriesUpdated: 2,
    });
    const wrapper = await flushLoaded(
      mountProjectEditView({ realBackfillDialog: true }),
    );

    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');
    await flushPromises();

    const panel = wrapper.get('[data-testid="project-backfill-dialog"]');
    expect(panel.get('h2').text()).toBe('Update project billable default?');
    expect(panel.text()).toContain(
      'The new project default is already saved for future tasks.',
    );
    expect(panel.findAll('label span').map((label) => label.text())).toEqual([
      'Update existing tasks in this project',
      'Update existing time entries in this project',
    ]);
    expect(panel.findAll('button').map((button) => button.text().trim())).toEqual([
      'Update existing records',
    ]);

    await panel.findAll('input[type="checkbox"]')[0].setValue(false);
    await wrapper.vm.$nextTick();
    await wrapper.get('[data-testid="project-backfill-dialog"] button').trigger('click');
    await flushPromises();

    expect(testMocks.backfillProjectBillableDefault).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
      { updateTasks: false, updateTimeEntries: true },
    );
    expect(testMocks.successToast).toHaveBeenCalledWith(
      '5 existing records have been updated.',
    );
    expect(
      wrapper.find('[data-testid="project-backfill-dialog"]').exists(),
    ).toBe(false);
    wrapper.unmount();
  });

  it('keeps the saved default and retries after a failed backfill request', async () => {
    prepareChangedBillableSave();
    testMocks.backfillProjectBillableDefault
      .mockRejectedValueOnce(new Error('Backfill failed'))
      .mockResolvedValueOnce({ tasksUpdated: 2, timeEntriesUpdated: 3 });
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');
    await flushPromises();
    expect(
      wrapper.find('[data-testid="project-backfill-dialog"]').exists(),
    ).toBe(true);

    await wrapper.get('[data-testid="project-backfill-submit"]').trigger('click');
    await flushPromises();

    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Backfill failed',
      expect.objectContaining({
        logContext: { action: 'backfill-project-default', feature: 'projects' },
      }),
    );
    // The settings save itself succeeded (its own toast), but the backfill
    // did not — no backfill success toast until the retry succeeds.
    expect(testMocks.successToast).toHaveBeenCalledWith('Project settings saved.');
    expect(testMocks.successToast).not.toHaveBeenCalledWith(
      '5 existing records have been updated.',
    );
    // Existing records stay untouched and the dialog remains open for retry.
    expect(testMocks.backfillProjectBillableDefault).toHaveBeenCalledTimes(1);
    expect(
      wrapper.find('[data-testid="project-backfill-dialog"]').exists(),
    ).toBe(true);
    // The page still renders the merged saved project while retry is offered.
    expect(
      wrapper.get('[data-testid="project-edit-context-name"]').text(),
    ).toBe('Customer Portal');

    await wrapper.get('[data-testid="project-backfill-submit"]').trigger('click');
    await flushPromises();

    expect(testMocks.successToast).toHaveBeenCalledWith(
      '5 existing records have been updated.',
    );
    expect(
      wrapper.find('[data-testid="project-backfill-dialog"]').exists(),
    ).toBe(false);
    wrapper.unmount();
  });

  it('dismisses the backfill prompt without requesting a backfill', async () => {
    prepareChangedBillableSave();
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');
    await flushPromises();
    expect(
      wrapper.find('[data-testid="project-backfill-dialog"]').exists(),
    ).toBe(true);

    await wrapper.get('[data-testid="project-backfill-close"]').trigger('click');
    await wrapper.vm.$nextTick();

    expect(
      wrapper.find('[data-testid="project-backfill-dialog"]').exists(),
    ).toBe(false);
    expect(testMocks.backfillProjectBillableDefault).not.toHaveBeenCalled();
    // The settings save succeeded; no backfill ran, so only the save toast.
    expect(testMocks.successToast).toHaveBeenCalledTimes(1);
    expect(testMocks.successToast).toHaveBeenCalledWith('Project settings saved.');
    wrapper.unmount();
  });

  it('does not open the backfill prompt when the project has no existing records', async () => {
    testMocks.getProject.mockResolvedValue(
      createDetailProject({
        hasExistingTasks: false,
        hasExistingTimeEntries: false,
      }),
    );
    prepareChangedBillableSave();
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');
    await flushPromises();

    expect(
      wrapper.find('[data-testid="project-backfill-dialog"]').exists(),
    ).toBe(false);
    expect(testMocks.getProject).toHaveBeenCalledTimes(2);
    expect(testMocks.backfillProjectBillableDefault).not.toHaveBeenCalled();
    // The settings save succeeded; no backfill ran, so only the save toast.
    expect(testMocks.successToast).toHaveBeenCalledTimes(1);
    expect(testMocks.successToast).toHaveBeenCalledWith('Project settings saved.');
    wrapper.unmount();
  });

  it('does not render a project response that arrives after a workspace switch', async () => {
    let resolveLateProject!: (project: Record<string, unknown>) => void;
    testMocks.getProject.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveLateProject = resolve;
      }),
    );
    const wrapper = mountProjectEditView();
    await flushPromises();
    expect(wrapper.find('[data-testid="project-edit-skeleton"]').exists()).toBe(true);

    useAuthStore().accessToken = workspaceToken({ workspaceId: 'B' });
    await flushPromises();
    // The current workspace load renders while the old request is still in
    // flight.
    expect(wrapper.get('[data-testid="project-edit-context-name"]').text()).toBe(
      'Customer Portal',
    );
    expect(wrapper.find('[data-testid="project-edit-form"]').exists()).toBe(true);

    resolveLateProject(createDetailProject({ name: 'Stale Portal' }));
    await flushPromises();

    // The stale workspace-A response must not replace the rendered project.
    expect(wrapper.get('[data-testid="project-edit-context-name"]').text()).toBe(
      'Customer Portal',
    );
    expect(wrapper.find('[data-testid="project-edit-skeleton"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="project-edit-form"]').exists()).toBe(true);
    expect(testMocks.getProject).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it('stops rendering the loaded project when the session role leaves admin', async () => {
    const wrapper = await flushLoaded(mountProjectEditView());
    expect(wrapper.find('[data-testid="project-edit-form"]').exists()).toBe(true);

    useAuthStore().accessToken = workspaceToken({ role: WorkspaceRoles.Member, sub: 'member' });
    await flushPromises();

    // The page drops the stale admin content instead of keeping an
    // admin-only editor mounted under a non-admin session.
    expect(wrapper.find('[data-testid="project-edit-form"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="project-edit-skeleton"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="project-load-error"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="project-edit-context-name"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps assignments intact when the visibility change is saved on the edit page', async () => {
    const members = [
      {
        avatarUrl: null,
        displayName: 'Pat PM',
        email: 'pat@example.com',
        role: 'pm' as const,
        userId: '22222222-2222-4222-8222-222222222222',
      },
      {
        avatarUrl: null,
        displayName: 'Alex Member',
        email: 'alex@example.com',
        role: 'member' as const,
        userId: '33333333-3333-4333-8333-333333333333',
      },
    ];
    testMocks.getProject.mockResolvedValue(
      createDetailProject({ members, visibility: 'private' }),
    );
    testMocks.updateProject.mockImplementation(async () =>
      createDetailProject({ members, visibility: 'public' }),
    );
    formValues = { visibility: 'public' };
    const wrapper = await flushLoaded(mountProjectEditView());

    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');
    await flushPromises();

    // The patch carries the visibility change only, and the assignments keep
    // flowing through their own routes: nothing here sends member or PM
    // changes alongside the general-info save.
    expect(testMocks.updateProject).toHaveBeenCalledTimes(1);
    expect(testMocks.updateProject).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
      { visibility: 'public' },
    );
    expect(testMocks.assignMember).not.toHaveBeenCalled();
    expect(testMocks.removeAssignment).not.toHaveBeenCalled();
    expect(testMocks.backfillProjectBillableDefault).not.toHaveBeenCalled();
    // The saved response merges into the page state instead of refetching the
    // project, so the loaded member/PM data stays in place.
    expect(testMocks.getProject).toHaveBeenCalledTimes(1);
    expect(
      wrapper.get('[data-testid="project-edit-context-name"]').text(),
    ).toBe('Customer Portal');
    wrapper.unmount();
  });

  it('renders the fallback rounding step and reports the failure when the workspace settings request fails', async () => {
    testMocks.getWorkspaceSettings.mockRejectedValue(new Error('Settings unavailable'));
    const wrapper = await flushLoaded(mountProjectEditView());

    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Settings unavailable',
      expect.objectContaining({
        logContext: { action: 'load-workspace-settings', feature: 'projects' },
      }),
    );
    // The page keeps rendering: the rounding control falls back to the
    // default inherit step instead of crashing.
    expect(wrapper.find('[data-testid="project-edit-form"]').exists()).toBe(true);
    const roundingLabels = wrapper
      .get('[data-testid="project-edit-rounding-step"]')
      .findAll('option')
      .map((option) => option.text());
    expect(roundingLabels[0]).toBe('Inherit from workspace (1 min)');
    expect(roundingLabels).toEqual([
      'Inherit from workspace (1 min)',
      '1 min',
      '5 min',
      '10 min',
      '15 min',
      '30 min',
      '60 min',
    ]);
    wrapper.unmount();
  });
});
