import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import type * as VueRouter from 'vue-router';
import type { WorkspaceSettingsResponse } from '@gitiempo/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@gitiempo/web-shared/http';
import { useAuthStore } from '@/stores/auth';
import { toBoardOption } from '@/components/projects/github-project-import';
import { createTestQueryPlugin } from '@/test/query-client';

const testMocks = vi.hoisted(() => ({
  assignMember: vi.fn(),
  createProject: vi.fn(),
  errorToast: vi.fn(),
  getWorkspaceSettings: vi.fn(),
  importGitHubProjects: vi.fn(),
  listMembers: vi.fn(),
  routeQuery: {} as Record<string, unknown>,
  routerPush: vi.fn(),
  successToast: vi.fn(),
}));

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof VueRouter>();

  return {
    ...actual,
    useRouter: () => ({ push: testMocks.routerPush }),
    useRoute: () => ({ query: testMocks.routeQuery }),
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
    successToast: testMocks.successToast,
  }),
}));

vi.mock('@/services/admin-members-client', () => ({
  adminMembersClient: {
    listMembers: testMocks.listMembers,
  },
}));

vi.mock('@/services/admin-projects-client', () => ({
  adminProjectsClient: {
    assignMember: testMocks.assignMember,
    createProject: testMocks.createProject,
    importGitHubProjects: testMocks.importGitHubProjects,
  },
}));

import AddProjectView from './AddProjectView.vue';

const projectResponse = {
  color: null,
  createdAt: '2026-05-01T10:00:00.000Z',
  defaultBillableForTasks: false,
  description: null,
  id: 'project-1',
  isActive: true,
  members: [],
  name: 'Customer Portal',
  source: 'manual',
  timeRoundingStepMinutes: null,
  totalSeconds: 0,
  updatedAt: '2026-05-01T10:00:00.000Z',
  visibility: 'private',
  workspaceId: 'workspace-1',
};

const ORGANIZATION_ID = '55555555-5555-4555-8555-555555555555';

function createWorkspaceSettingsFixture(
  overrides: Partial<WorkspaceSettingsResponse> = {},
): WorkspaceSettingsResponse {
  return {
    createdAt: '2026-01-01T00:00:00.000Z',
    currency: 'USD',
    defaultHourlyRate: null,
    id: '77777777-7777-4777-8777-777777777777',
    timeRoundingStepMinutes: 5,
    timeZone: 'UTC',
    updatedAt: '2026-01-01T00:00:00.000Z',
    workspaceId: 'workspace-1',
    ...overrides,
  };
}

const board = {
  id: 'PVT_Krvn',
  number: 9,
  title: 'Krvn',
  owner: 'ITSUA-team',
  state: 'open' as const,
  description: null,
  url: 'https://github.com/orgs/ITSUA-team/projects/9',
  updatedAt: '2026-08-03T10:00:00.000Z',
};

const summary = {
  errorMessage: null,
  hasMore: false,
  repositories: ['ITSUA-team/GiTiempo'],
  skipped: { draftIssues: 0, pullRequests: 0, redacted: 0, unknown: 0 },
  totalItems: 24,
};

let selectedOption = toBoardOption(board, summary, new Map(), new Map());
let formValues: Record<string, unknown> = {};

const GitHubProjectFieldsStub = {
  name: 'GitHubProjectFieldsStub',
  methods: { retire() {} },
  props: ['availability', 'disabled', 'modelValue', 'scanning'],
  emits: ['update:availability', 'update:modelValue', 'update:scanning'],
  template: `
    <div data-testid="github-fields-stub">
      <button
        data-testid="pick-github-project"
        type="button"
        @click="$emit('update:modelValue', option)"
      />
      <button
        data-testid="clear-github-project"
        type="button"
        @click="$emit('update:modelValue', null)"
      />
    </div>
  `,
  computed: {
    option() {
      return selectedOption;
    },
  },
};

function mountAddProjectView() {
  const pinia = createPinia();
  setActivePinia(pinia);

  const authStore = useAuthStore(pinia);
  authStore.accessToken = `header.${btoa(JSON.stringify({ workspaceId: 'A', sub: 'admin', role: 'admin' }))}.signature`;

  return mount(AddProjectView, {
    global: {
      plugins: [pinia, createTestQueryPlugin()],
      stubs: {
        Button: {
          props: ['disabled', 'label', 'loading', 'type', 'variant'],
          emits: ['click'],
          template:
            '<button :data-testid="$attrs[\'data-testid\']" :disabled="disabled" :type="type" @click="$emit(\'click\')">{{ label }}</button>',
        },
        Checkbox: {
          props: ['inputId', 'name'],
          template: '<input :id="inputId" :name="name" type="checkbox" />',
        },
        Form: {
          name: 'Form',
          emits: ['submit'],
          props: ['initialValues'],
          template: `
            <form data-testid="add-project-form">
              <slot
                v-bind="{
                  defaultBillableForTasks: { invalid: false, value: values.defaultBillableForTasks },
                  managerUserId: { invalid: false, value: values.managerUserId },
                  name: { invalid: false, value: values.name },
                  visibility: { invalid: false, value: values.visibility }
                }"
              />
              <button
                data-testid="submit-project-form"
                type="button"
                @click="$emit('submit', { valid: true, values })"
              />
            </form>
          `,
          data() {
            return { overrides: {} as Record<string, unknown> };
          },
          methods: {
            setFieldValue(field: string, value: unknown) {
              this.overrides = { ...this.overrides, [field]: value };
            },
          },
          computed: {
            values() {
              return { ...this.initialValues, ...formValues, ...this.overrides };
            },
          },
        },
        GitHubProjectFields: GitHubProjectFieldsStub,
        InputText: {
          props: ['id', 'name'],
          template: '<input :id="id" :name="name" />',
        },
        Message: { template: '<div><slot /></div>' },
        Select: {
          props: ['id', 'inputId', 'modelValue', 'name', 'options'],
          emits: ['update:modelValue'],
          template: `
            <select
              :id="id ?? inputId"
              :data-testid="$attrs['data-testid']"
              :name="name"
              :value="modelValue"
              @change="$emit('update:modelValue', $event.target.value)"
            >
              <option v-for="option in options" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
          `,
        },
      },
    },
  });
}

async function switchToGitHub(wrapper: ReturnType<typeof mountAddProjectView>) {
  const source = wrapper.get('[data-testid="project-source"]');
  (source.element as HTMLSelectElement).value = 'github';
  await source.trigger('change');
}

describe('AddProjectView', () => {
  it('retires GitHub fields synchronously and disables import after role loss', async () => {
    const wrapper = mountAddProjectView();
    await flushPromises();
    await switchToGitHub(wrapper);
    const child = wrapper.findComponent(GitHubProjectFieldsStub);
    const retire = vi.spyOn(child.vm, 'retire');
    useAuthStore().accessToken = `header.${btoa(JSON.stringify({ workspaceId: 'B', sub: 'admin', role: 'member' }))}.signature`;
    expect(retire).toHaveBeenCalledOnce();
    await flushPromises();
    expect(wrapper.findComponent(GitHubProjectFieldsStub).exists()).toBe(false);
    await wrapper.get('[data-testid="submit-project-form"]').trigger('click');
    await flushPromises();
    expect(testMocks.createProject).not.toHaveBeenCalled();
    expect(testMocks.importGitHubProjects).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('refreshes manager options and clears the selected manager when workspace changes', async () => {
    const wrapper = mountAddProjectView();
    await flushPromises();
    const form = wrapper.findComponent({ name: 'Form' });
    const token = (workspaceId: string, exp = 1) => `header.${btoa(JSON.stringify({ workspaceId, sub: 'admin', role: 'admin', exp }))}.signature`;
    useAuthStore().accessToken = token('A');
    await flushPromises();
    form.vm.setFieldValue('managerUserId', 'old-manager');
    const calls = testMocks.listMembers.mock.calls.length;
    useAuthStore().accessToken = token('A', 2);
    await flushPromises();
    expect(testMocks.listMembers).toHaveBeenCalledTimes(calls);
    useAuthStore().accessToken = token('B');
    await flushPromises();
    expect(testMocks.listMembers).toHaveBeenCalledTimes(calls + 1);
    await wrapper.get('[data-testid="submit-project-form"]').trigger('click');
    await flushPromises();
    expect(testMocks.assignMember).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('does not assign an old manager or navigate after creation completes in an old workspace', async () => {
    let resolveCreation!: (value: typeof projectResponse) => void;
    testMocks.createProject.mockReturnValueOnce(new Promise((resolve) => { resolveCreation = resolve; }));
    const wrapper = mountAddProjectView();
    await flushPromises();
    await wrapper.get('[data-testid="submit-project-form"]').trigger('click');
    useAuthStore().accessToken = `header.${btoa(JSON.stringify({ workspaceId: 'B', sub: 'admin', role: 'admin' }))}.signature`;
    await flushPromises();
    resolveCreation(projectResponse);
    await flushPromises();
    expect(testMocks.assignMember).not.toHaveBeenCalled();
    expect(testMocks.routerPush).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('finishes manager assignment after leaving within the same workspace', async () => {
    let resolveCreation!: (value: typeof projectResponse) => void;
    testMocks.createProject.mockReturnValueOnce(new Promise((resolve) => { resolveCreation = resolve; }));
    const wrapper = mountAddProjectView();
    await flushPromises();
    wrapper.getComponent({ name: 'Form' }).vm.$emit('submit', {
      valid: true,
      values: { ...formValues, managerUserId: 'destination-manager' },
    });
    wrapper.unmount();
    resolveCreation(projectResponse);
    await flushPromises();
    expect(testMocks.assignMember).toHaveBeenCalledWith(projectResponse.id, 'destination-manager');
    expect(testMocks.routerPush).not.toHaveBeenCalled();
  });

  it('stops manager assignment if the session changes after leaving the form', async () => {
    let resolveCreation!: (value: typeof projectResponse) => void;
    testMocks.createProject.mockReturnValueOnce(new Promise((resolve) => { resolveCreation = resolve; }));
    const wrapper = mountAddProjectView();
    await flushPromises();
    wrapper.getComponent({ name: 'Form' }).vm.$emit('submit', {
      valid: true,
      values: { ...formValues, managerUserId: 'source-manager' },
    });
    wrapper.unmount();
    const auth = useAuthStore();
    const originalToken = auth.accessToken;
    auth.accessToken = `header.${btoa(JSON.stringify({ workspaceId: 'B', sub: 'admin', role: 'admin' }))}.signature`;
    auth.accessToken = originalToken;
    resolveCreation(projectResponse);
    await flushPromises();
    expect(testMocks.assignMember).not.toHaveBeenCalled();
    expect(testMocks.routerPush).not.toHaveBeenCalled();
  });

  it('does not load manager choices or settings with missing claims', async () => {
    const wrapper = mountAddProjectView();
    await flushPromises();
    testMocks.listMembers.mockClear();
    testMocks.getWorkspaceSettings.mockClear();
    useAuthStore().accessToken = 'opaque-token';
    await flushPromises();
    expect(testMocks.listMembers).not.toHaveBeenCalled();
    expect(testMocks.getWorkspaceSettings).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  beforeEach(() => {
    testMocks.assignMember.mockReset();
    testMocks.createProject.mockReset();
    testMocks.errorToast.mockReset();
    testMocks.getWorkspaceSettings.mockReset();
    testMocks.importGitHubProjects.mockReset();
    testMocks.listMembers.mockReset();
    testMocks.routeQuery = {};
    testMocks.routerPush.mockReset();
    testMocks.successToast.mockReset();

    testMocks.getWorkspaceSettings.mockResolvedValue(
      createWorkspaceSettingsFixture(),
    );

    selectedOption = toBoardOption(board, summary, new Map(), new Map());
    formValues = {
      defaultBillableForTasks: false,
      managerUserId: 'pm-user',
      name: 'Customer Portal',
      visibility: 'private',
    };

    testMocks.assignMember.mockResolvedValue(undefined);
    testMocks.createProject.mockResolvedValue(projectResponse);
    testMocks.importGitHubProjects.mockResolvedValue({
      results: [
        {
          githubProjectId: 'PVT_Krvn',
          linkedRepository: 'ITSUA-team/GiTiempo',
          message: null,
          projectId: 'project-9',
          status: 'imported',
        },
      ],
    });
    testMocks.listMembers.mockResolvedValue([
      {
        avatarUrl: null,
        displayName: 'Pat PM',
        email: 'pat@example.com',
        id: 'member-1',
        joinedAt: '2026-05-01T10:00:00.000Z',
        lastActiveAt: null,
        projectsAssignedCount: 0,
        role: 'pm',
        userId: 'pm-user',
        workspaceId: 'workspace-1',
      },
    ]);
  });

  it('renders and submits the default billable setting for manual projects', async () => {
    const wrapper = mountAddProjectView();

    await flushPromises();

    expect(wrapper.text()).toContain('Default billable for new tasks');
    expect(wrapper.text()).toContain('Billable by default');
    expect(wrapper.find('input[name="defaultBillableForTasks"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="github-fields-stub"]').exists()).toBe(false);

    await wrapper.get('[data-testid="submit-project-form"]').trigger('click');
    await flushPromises();

    expect(testMocks.createProject).toHaveBeenCalledWith({
      defaultBillableForTasks: false,
      name: 'Customer Portal',
      organizationId: null,
      timeRoundingStepMinutes: null,
      visibility: 'private',
    });
    expect(testMocks.assignMember).toHaveBeenCalledWith('project-1', 'pm-user');
    expect(testMocks.successToast).not.toHaveBeenCalled();
    expect(testMocks.routerPush).toHaveBeenCalledWith({ name: 'admin-projects' });
  });

  it('creates the project inside the organization passed as a query param', async () => {
    testMocks.routeQuery = { organizationId: ORGANIZATION_ID };
    const wrapper = mountAddProjectView();
    await flushPromises();

    await wrapper.get('[data-testid="submit-project-form"]').trigger('click');
    await flushPromises();

    expect(testMocks.createProject).toHaveBeenCalledWith({
      defaultBillableForTasks: false,
      name: 'Customer Portal',
      organizationId: ORGANIZATION_ID,
      timeRoundingStepMinutes: null,
      visibility: 'private',
    });
    expect(testMocks.routerPush).toHaveBeenCalledWith({
      name: 'admin-projects',
      query: { organizationId: ORGANIZATION_ID },
    });
  });

  it('keeps the shared settings fields in both source modes and hides the rounding step for GitHub imports', async () => {
    const wrapper = mountAddProjectView();
    await flushPromises();

    expect(wrapper.find('#project-name').exists()).toBe(true);

    await switchToGitHub(wrapper);

    expect(wrapper.find('[data-testid="github-fields-stub"]').exists()).toBe(true);
    expect(wrapper.find('#project-name').exists()).toBe(false);
    expect(wrapper.find('#project-manager').exists()).toBe(true);
    expect(wrapper.find('#visibility').exists()).toBe(true);
    expect(wrapper.find('input[name="defaultBillableForTasks"]').exists()).toBe(true);
    // The GitHub import contract carries no rounding step, so the control is
    // hidden in import mode instead of accepting a value that gets dropped.
    expect(wrapper.find('[data-testid="project-rounding-step"]').exists()).toBe(false);
  });

  it('derives the project name from the chosen GitHub project', async () => {
    const wrapper = mountAddProjectView();
    await flushPromises();
    await switchToGitHub(wrapper);

    expect(wrapper.get('[data-testid="github-import-derived-name"]').text()).toBe('—');

    await wrapper.get('[data-testid="pick-github-project"]').trigger('click');

    expect(wrapper.get('[data-testid="github-import-derived-name"]').text()).toBe(
      'ITSUA-team/Krvn',
    );
    expect(wrapper.get('[data-testid="github-import-linked-repository"]').text()).toBe(
      'ITSUA-team/GiTiempo',
    );
  });

  it('sends the chosen settings with the import and assigns the manager', async () => {
    formValues = {
      defaultBillableForTasks: false,
      managerUserId: 'pm-user',
      name: '',
      visibility: 'public',
    };
    const wrapper = mountAddProjectView();
    await flushPromises();
    await switchToGitHub(wrapper);
    await wrapper.get('[data-testid="pick-github-project"]').trigger('click');

    await wrapper.get('[data-testid="submit-project-form"]').trigger('click');
    await flushPromises();

    expect(testMocks.importGitHubProjects).toHaveBeenCalledWith({
      githubProjects: [
        {
          defaultBillableForTasks: false,
          githubProjectId: 'PVT_Krvn',
          githubRepos: ['ITSUA-team/GiTiempo'],
          visibility: 'public',
        },
      ],
    });
    expect(testMocks.createProject).not.toHaveBeenCalled();
    expect(testMocks.assignMember).toHaveBeenCalledWith('project-9', 'pm-user');
    expect(testMocks.successToast).not.toHaveBeenCalled();
  });

  it('names the settings and the manager in the outcome sentence', async () => {
    const wrapper = mountAddProjectView();
    await flushPromises();
    await switchToGitHub(wrapper);
    await wrapper.get('[data-testid="pick-github-project"]').trigger('click');

    const details = wrapper.get('[data-testid="github-import-details"]').text();

    expect(details).toContain('as a private project, not billable by default');
    expect(details).toContain('with Pat PM as manager');
    expect(details).toContain('links ITSUA-team/GiTiempo');
  });

  it('refuses to submit a GitHub import with no project chosen', async () => {
    const wrapper = mountAddProjectView();
    await flushPromises();
    await switchToGitHub(wrapper);

    expect(
      wrapper.get('[data-testid="add-project-submit"]').attributes('disabled'),
    ).toBeDefined();

    await wrapper.get('[data-testid="submit-project-form"]').trigger('click');
    await flushPromises();

    expect(testMocks.importGitHubProjects).not.toHaveBeenCalled();
  });

  it('refuses to submit a project that is already imported', async () => {
    selectedOption = toBoardOption(
      board,
      summary,
      new Map([['PVT_Krvn', { linkedRepository: null, projectId: 'p1' }]]),
      new Map(),
    );
    const wrapper = mountAddProjectView();
    await flushPromises();
    await switchToGitHub(wrapper);
    await wrapper.get('[data-testid="pick-github-project"]').trigger('click');

    expect(
      wrapper.get('[data-testid="add-project-submit"]').attributes('disabled'),
    ).toBeDefined();

    await wrapper.get('[data-testid="submit-project-form"]').trigger('click');
    await flushPromises();

    expect(testMocks.importGitHubProjects).not.toHaveBeenCalled();
  });

  it('reports a name conflict on the field instead of a toast', async () => {
    testMocks.createProject.mockRejectedValue(
      new ApiError('A project named "Customer Portal" already exists in this workspace.', {
        code: null,
        status: 409,
      }),
    );
    const wrapper = mountAddProjectView();
    await flushPromises();

    await wrapper.get('[data-testid="submit-project-form"]').trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-testid="project-name-conflict"]').text()).toContain(
      'already exists in this workspace',
    );
    expect(testMocks.errorToast).not.toHaveBeenCalled();
    expect(testMocks.routerPush).not.toHaveBeenCalled();
  });

  it('toasts a 409 that is not a name conflict instead of blaming the project name', async () => {
    testMocks.createProject.mockRejectedValue(
      new ApiError('Cannot assign project to archived organization', {
        code: null,
        status: 409,
      }),
    );
    const wrapper = mountAddProjectView();
    await flushPromises();

    await wrapper.get('[data-testid="submit-project-form"]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-testid="project-name-conflict"]').exists()).toBe(false);
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Cannot assign project to archived organization',
      expect.objectContaining({ error: expect.anything() }),
    );
    expect(testMocks.routerPush).not.toHaveBeenCalled();
  });

  it('still toasts a failure that is not a name conflict', async () => {
    testMocks.createProject.mockRejectedValue(
      new ApiError('Server exploded', { code: null, status: 500 }),
    );
    const wrapper = mountAddProjectView();
    await flushPromises();

    await wrapper.get('[data-testid="submit-project-form"]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-testid="project-name-conflict"]').exists()).toBe(false);
    expect(testMocks.errorToast).toHaveBeenCalled();
  });

  it('reports a repository already tracked by another project in place', async () => {
    testMocks.importGitHubProjects.mockResolvedValue({
      results: [
        {
          githubProjectId: 'PVT_Krvn',
          linkedRepository: 'ITSUA-team/Kesher',
          message: 'ITSUA-team/Kesher is already tracked by Kesher.',
          projectId: null,
          status: 'repository-taken',
          trackingProject: { id: 'p9', isActive: true, name: 'Kesher' },
        },
      ],
    });
    const wrapper = mountAddProjectView();
    await flushPromises();
    await switchToGitHub(wrapper);
    await wrapper.get('[data-testid="pick-github-project"]').trigger('click');
    await wrapper.get('[data-testid="submit-project-form"]').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('already tracked by Kesher');
    expect(testMocks.routerPush).not.toHaveBeenCalled();
    expect(testMocks.successToast).not.toHaveBeenCalled();
  });

  it('shows a name clash under the derived name rather than as a toast', async () => {
    testMocks.importGitHubProjects.mockResolvedValue({
      results: [
        {
          githubProjectId: 'PVT_Krvn',
          linkedRepository: null,
          message:
            'A project named "Kesher" already exists in this workspace. Rename that project or the GitHub board, then import again.',
          projectId: null,
          status: 'name-taken',
          trackingProject: { id: 'p9', isActive: true, name: 'Kesher' },
        },
      ],
    });
    const wrapper = mountAddProjectView();
    await flushPromises();
    await switchToGitHub(wrapper);
    await wrapper.get('[data-testid="pick-github-project"]').trigger('click');
    await wrapper.get('[data-testid="submit-project-form"]').trigger('click');
    await flushPromises();

    expect(
      wrapper.get('[data-testid="github-import-name-conflict"]').text(),
    ).toContain('already exists in this workspace');
    expect(testMocks.routerPush).not.toHaveBeenCalled();
    expect(testMocks.successToast).not.toHaveBeenCalled();
    expect(testMocks.errorToast).not.toHaveBeenCalled();
  });

  it('surfaces a failed import instead of navigating away', async () => {
    testMocks.importGitHubProjects.mockResolvedValue({
      results: [
        {
          githubProjectId: 'PVT_Krvn',
          linkedRepository: null,
          message: 'The ITSUA-team organization is not approved for this workspace.',
          projectId: null,
          status: 'failed',
        },
      ],
    });
    const wrapper = mountAddProjectView();
    await flushPromises();
    await switchToGitHub(wrapper);
    await wrapper.get('[data-testid="pick-github-project"]').trigger('click');

    await wrapper.get('[data-testid="submit-project-form"]').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('is not approved for this workspace');
    expect(testMocks.assignMember).not.toHaveBeenCalled();
    expect(testMocks.routerPush).not.toHaveBeenCalled();
  });

  it('clears the derived name when the project is cleared', async () => {
    const wrapper = mountAddProjectView();
    await flushPromises();
    await switchToGitHub(wrapper);
    await wrapper.get('[data-testid="pick-github-project"]').trigger('click');
    await wrapper.get('[data-testid="clear-github-project"]').trigger('click');

    expect(wrapper.get('[data-testid="github-import-derived-name"]').text()).toBe('—');
    expect(wrapper.find('[data-testid="github-import-details"]').exists()).toBe(false);
  });

  it('offers inherit-from-workspace first and defaults to inherit', async () => {
    const wrapper = mountAddProjectView();
    await flushPromises();

    const firstRoundingOption = wrapper
      .get('[data-testid="project-rounding-step"]')
      .findAll('option')[0];

    expect(firstRoundingOption?.text()).toBe('Inherit from workspace (5 min)');
    expect(wrapper.text()).toContain(
      'New time entries are rounded to this step. Inherit follows the workspace default (5 min).',
    );
  });

  it('sends a chosen rounding step instead of inherit for manual projects', async () => {
    formValues = {
      defaultBillableForTasks: false,
      managerUserId: 'pm-user',
      name: 'Customer Portal',
      timeRoundingStepMinutes: 10,
      visibility: 'private',
    };

    const wrapper = mountAddProjectView();
    await flushPromises();

    await wrapper.get('[data-testid="submit-project-form"]').trigger('click');
    await flushPromises();

    expect(testMocks.createProject).toHaveBeenCalledWith({
      defaultBillableForTasks: false,
      name: 'Customer Portal',
      organizationId: null,
      timeRoundingStepMinutes: 10,
      visibility: 'private',
    });
  });
});
