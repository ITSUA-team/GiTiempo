import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import PrimeVue from 'primevue/config';
import { nextTick } from 'vue';
import type {
  ProjectResponse,
  WorkspaceMemberListResponse,
} from '@gitiempo/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ProjectEditForm from './ProjectEditForm.vue';

vi.mock('@/composables/feedback/useToasts', () => ({
  useToasts: () => ({
    errorToast: vi.fn(),
    successToast: vi.fn(),
  }),
}));

const project: ProjectResponse = {
  accessScope: 'project',
  capabilities: { canManageTasks: true },
  color: null,
  createdAt: '2026-05-01T10:00:00.000Z',
  defaultBillableForTasks: true,
  timeRoundingStepMinutes: null,
  description: null,
  id: 'project-1',
  isActive: true,
  members: [
    {
      avatarUrl: null,
      displayName: 'Pat PM',
      email: 'pat@example.com',
      role: 'pm',
      userId: 'user-2',
    },
  ],
  name: 'Project Orion',
  source: 'manual',
  referenceProvenance: null,
  trackingMode: 'managed',
  totalSeconds: 43200,
  updatedAt: '2026-05-01T10:00:00.000Z',
  visibility: 'public',
  workspaceId: 'workspace-1',
};

const members: WorkspaceMemberListResponse = [
  {
    avatarUrl: null,
    canViewInvoices: false,
    displayName: 'Alex Admin',
    email: 'alex@example.com',
    id: 'member-1',
    joinedAt: '2026-05-01T10:00:00.000Z',
    lastActiveAt: null,
    projectsAssignedCount: 0,
    role: 'admin',
    userId: 'user-1',
    workspaceId: 'workspace-1',
  },
  {
    avatarUrl: null,
    canViewInvoices: true,
    displayName: 'Pat PM',
    email: 'pat@example.com',
    id: 'member-2',
    joinedAt: '2026-05-01T10:00:00.000Z',
    lastActiveAt: null,
    projectsAssignedCount: 1,
    role: 'pm',
    userId: 'user-2',
    workspaceId: 'workspace-1',
  },
  {
    avatarUrl: null,
    canViewInvoices: false,
    displayName: null,
    email: 'member@example.com',
    id: 'member-3',
    joinedAt: '2026-05-01T10:00:00.000Z',
    lastActiveAt: null,
    projectsAssignedCount: 0,
    role: 'member',
    userId: 'user-3',
    workspaceId: 'workspace-1',
  },
];

let submitOptions: Record<string, unknown> = {};

const stubs = {
  AutoComplete: {
    name: 'AutoComplete',
    props: {
      completeOnFocus: Boolean,
      dropdown: Boolean,
      dropdownMode: String,
      fluid: Boolean,
      forceSelection: Boolean,
      inputId: String,
      invalid: Boolean,
      minLength: Number,
      multiple: Boolean,
      name: String,
      optionLabel: Function,
      placeholder: String,
      pt: Object,
      suggestions: Array,
    },
    template: `<div>
      <input :id="inputId" :name="name" :placeholder="placeholder" />
      <span v-for="suggestion in suggestions" :key="suggestion">
        {{ optionLabel ? optionLabel(suggestion) : suggestion }}
      </span>
    </div>`,
  },
  Button: {
    props: ['disabled', 'label', 'loading', 'type', 'unstyled'],
    template:
      '<button v-bind="$attrs" :disabled="disabled" :type="type"><slot>{{ label }}</slot></button>',
  },
  EditFormPanel: {
    props: ['title'],
    template: '<section><h2>{{ title }}</h2><slot /></section>',
  },
  Form: {
    name: 'Form',
    props: ['initialValues'],
    computed: {
      values(): Record<string, unknown> {
        const self = this as unknown as {
          initialValues?: Record<string, unknown>;
        };

        return { ...(self.initialValues ?? {}), ...submitOptions };
      },
    },
    template:
      '<form><slot :managerUserId="{ invalid: false }" :memberIds="{ invalid: false }" />' +
      '<button type="button" data-testid="project-edit-form-submit" @click="$emit(\'submit\', { valid: true, values })" /></form>',
  },
  Select: {
    name: 'Select',
    props: {
      disabled: Boolean,
      fluid: Boolean,
      inputId: String,
      invalid: Boolean,
      name: String,
      optionLabel: String,
      optionValue: String,
      options: Array,
      placeholder: String,
      pt: Object,
      showClear: Boolean,
    },
    template:
      '<select :id="inputId" :name="name" :data-show-clear="showClear" :data-placeholder="placeholder"><option v-if="placeholder" :value="null">{{ placeholder }}</option><option v-for="option in options" :key="option.value">{{ option.label }}</option></select>',
  },
};

describe('ProjectEditForm', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    submitOptions = {};
  });

  function mountProjectEditForm(
    options: {
      project?: Partial<ProjectResponse>;
      saving?: boolean;
      unarchiveDisabled?: boolean;
    } = {},
  ) {
    return mount(ProjectEditForm, {
      props: {
        allMembers: members,
        project: { ...project, ...options.project },
        saving: options.saving,
        unarchiveDisabled: options.unarchiveDisabled,
      },
      global: { plugins: [createPinia()], stubs },
    });
  }

  function getVisibleTabStopIds(wrapper: {
    findAll: (selector: string) => {
      element: { id: string };
      isVisible: () => boolean;
    }[];
  }): string[] {
    return wrapper
      .findAll('input, select, button')
      .filter((control) => control.isVisible())
      .map((control) => control.element.id)
      .filter((id) => id.length > 0);
  }

  it('keeps the reduced inline form on assignments and the archive footer', () => {
    const wrapper = mountProjectEditForm({ project: { visibility: 'private' } });

    expect(wrapper.get('[data-testid="project-edit-form-layout"]').classes()).toEqual(
      expect.arrayContaining(['flex', 'flex-col', 'gap-3']),
    );
    expect(wrapper.get('[data-testid="project-edit-form-actions"]').classes()).toEqual(
      expect.arrayContaining(['grid', 'w-full', 'grid-cols-1', 'sm:flex', 'sm:justify-between']),
    );
    // Archive sits in its own destructive group, apart from Cancel/Save.
    expect(
      wrapper.get('[data-footer-actions="destructive"]').text(),
    ).toContain('Archive project');
    expect(wrapper.get('[data-footer-actions="primary"]').text()).toContain('Cancel');
    expect(wrapper.get('[data-footer-actions="primary"]').text()).toContain('Save');
    expect(wrapper.text()).not.toContain('Project name');
    expect(wrapper.text()).not.toContain('Visibility');
    expect(wrapper.text()).not.toContain('New task billable default');
    expect(wrapper.text()).not.toContain('Time rounding step');
    expect(wrapper.get('label[for="edit-members"]').text()).toBe('Select members');
    expect(wrapper.get('label[for="edit-project-manager"]').text()).toBe('Project manager');
    expect(wrapper.text()).not.toContain('Alex Admin');
    expect(wrapper.text()).toContain('Pat PM');
    expect(wrapper.text()).toContain('member@example.com');
    expect(wrapper.text()).toContain('Archive project');
    expect(wrapper.text()).toContain('Cancel');
    expect(wrapper.text()).toContain('Save');

    const archiveButton = wrapper.findAll('button').find((button) =>
      button.text() === 'Archive project',
    );
    const cancelButton = wrapper.findAll('button').find((button) =>
      button.text() === 'Cancel',
    );
    const saveButton = wrapper.findAll('button').find((button) =>
      button.text() === 'Save',
    );

    expect(archiveButton?.attributes('severity')).toBe('danger');
    expect(archiveButton?.attributes('variant')).toBe('outlined');
    expect(cancelButton?.attributes('severity')).toBe('secondary');
    expect(cancelButton?.attributes('variant')).toBe('outlined');
    // The save action stays the default primary button (no severity override).
    expect(saveButton?.attributes('severity')).toBeUndefined();
    expect(saveButton?.attributes('type')).toBe('submit');
  });

  it('exposes no general-info editing from the expansion', () => {
    const wrapper = mountProjectEditForm();

    expect(wrapper.find('[data-testid="edit-project-name"]').exists()).toBe(false);
    expect(wrapper.find('input[name="name"]').exists()).toBe(false);
    expect(wrapper.find('label[for="edit-visibility"]').exists()).toBe(false);
    expect(wrapper.find('input[name="defaultBillableForTasks"]').exists()).toBe(false);
    expect(wrapper.find('input[name="timeRoundingStepMinutes"]').exists()).toBe(false);

    const managerSelect = wrapper.getComponent('select[name="managerUserId"]');

    expect(wrapper.findAllComponents({ name: 'Select' })).toHaveLength(1);
    expect(managerSelect.attributes('name')).toBe('managerUserId');
    expect(managerSelect.attributes('data-show-clear')).toBe('true');
  });

  it('keeps Select members out of the visible form and keyboard navigation for public projects', () => {
    const wrapper = mountProjectEditForm({ project: { visibility: 'public' } });

    expect(wrapper.get('label[for="edit-members"]').isVisible()).toBe(false);
    expect(getVisibleTabStopIds(wrapper)).not.toContain('edit-members');
    expect(getVisibleTabStopIds(wrapper)).toContain('edit-project-manager');
  });

  it('keeps Select members visible and keyboard-reachable for private projects', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const privateProject = {
      ...project,
      visibility: 'private' as const,
      members: [
        project.members[0]!,
        {
          avatarUrl: null,
          displayName: null,
          email: 'member@example.com',
          role: 'member' as const,
          userId: 'user-3',
        },
      ],
    };
    const wrapper = mount(ProjectEditForm, {
      props: { project: privateProject, allMembers: members },
      global: { plugins: [PrimeVue, createPinia()], stubs: { teleport: true } },
      attachTo: document.body,
    });

    try {
      expect(wrapper.get('label[for="edit-members"]').isVisible()).toBe(true);
      expect(wrapper.get('#edit-members').element.closest('.p-autocomplete')?.textContent)
        .toContain('Pat PM');
      // The assigned member stays preselected as a chip.
      expect(wrapper.get('#edit-members').element.closest('.p-autocomplete')?.textContent)
        .toContain('member@example.com');
      expect(getVisibleTabStopIds(wrapper)).toContain('edit-members');
    } finally {
      wrapper.unmount();
      vi.unstubAllGlobals();
    }
  });

  it('emits the assignments-only save payload', async () => {
    const wrapper = mountProjectEditForm({ project: { visibility: 'private' } });
    submitOptions = { managerUserId: null, memberIds: ['user-3'] };

    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');

    expect(wrapper.emitted('save')?.[0]).toEqual([
      { managerUserId: null, memberIds: ['user-3'] },
    ]);
  });

  it('carries no general-info fields through the real form parser', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const wrapper = mount(ProjectEditForm, {
      props: { project, allMembers: members },
      global: { plugins: [PrimeVue, createPinia()], stubs: { teleport: true } },
      attachTo: document.body,
    });

    try {
      await wrapper.get('form').trigger('submit');
      await flushPromises();

      const savePayload = wrapper.emitted('save')?.[0]?.[0] as
        | Record<string, unknown>
        | undefined;

      expect(savePayload).toEqual({
        managerUserId: 'user-2',
        memberIds: ['user-2'],
      });
      expect(Object.keys(savePayload ?? {}).sort()).toEqual([
        'managerUserId',
        'memberIds',
      ]);
    } finally {
      wrapper.unmount();
      vi.unstubAllGlobals();
    }
  });

  it('emits the status-specific action from the inline project settings panel', async () => {
    const wrapper = mountProjectEditForm();

    await wrapper.get('button').trigger('click');

    expect(wrapper.emitted('archive')).toHaveLength(1);
  });

  it('uses unarchive copy for archived projects', async () => {
    const wrapper = mountProjectEditForm({
      project: { ...project, isActive: false },
    });

    await wrapper.get('button').trigger('click');

    expect(wrapper.text()).toContain('Unarchive project');
    expect(wrapper.emitted('unarchive')).toHaveLength(1);
  });

  it('disables project status actions while the inline save is pending', () => {
    const activeWrapper = mountProjectEditForm({ saving: true });
    const archivedWrapper = mountProjectEditForm({
      project: { ...project, isActive: false },
      saving: true,
    });

    const savingManagerSelect = activeWrapper
      .findAllComponents({ name: 'Select' })
      .find((c) => c.props('inputId') === 'edit-project-manager')!;

    expect(savingManagerSelect.props('disabled')).toBe(true);
    expect(activeWrapper.get('button').text()).toBe('Archive project');
    expect(activeWrapper.get('button').attributes('disabled')).toBeDefined();
    expect(archivedWrapper.get('button').text()).toBe('Unarchive project');
    expect(archivedWrapper.get('button').attributes('disabled')).toBeDefined();
    const activeCancelButton = activeWrapper
      .findAll('button')
      .find((button) => button.text() === 'Cancel')!;

    expect(activeCancelButton.attributes('disabled')).toBeDefined();
  });

  it('does not emit cancelled while the inline save is pending', async () => {
    const wrapper = mountProjectEditForm({ saving: true });

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Cancel')!
      .trigger('click');

    expect(wrapper.emitted('cancelled')).toBeUndefined();
  });

  it('disables unarchive with an explanation when the project organization is archived', async () => {
    const archivedProject = { ...project, isActive: false };
    const blockedWrapper = mountProjectEditForm({
      project: archivedProject,
      unarchiveDisabled: true,
    });
    const unarchiveButton = blockedWrapper
      .findAll('button')
      .find((button) => button.text() === 'Unarchive project')!;

    expect(unarchiveButton.attributes('disabled')).toBeDefined();
    expect(unarchiveButton.attributes('title')).toBe(
      'Cannot unarchive: organization is archived.',
    );

    await unarchiveButton.trigger('click');

    expect(blockedWrapper.emitted('unarchive')).toBeUndefined();
    const enabledWrapper = mountProjectEditForm({ project: archivedProject });
    const enabledButton = enabledWrapper
      .findAll('button')
      .find((button) => button.text() === 'Unarchive project')!;

    expect(enabledButton.attributes('disabled')).toBeUndefined();
  });

  it('keeps the assignment editor searchable over non-admin members', async () => {
    const wrapper = mountProjectEditForm({ project: { visibility: 'private' } });
    const memberInput = wrapper.getComponent({ name: 'AutoComplete' });

    expect(memberInput.props('multiple')).toBe(true);
    expect(memberInput.props('dropdown')).toBe(true);
    expect(memberInput.props('dropdownMode')).toBe('blank');
    expect(memberInput.props('forceSelection')).toBe(true);
    expect(memberInput.props('completeOnFocus')).toBe(true);
    expect(memberInput.props('minLength')).toBe(0);
    expect(memberInput.props('suggestions')).toEqual(['user-2', 'user-3']);

    memberInput.vm.$emit('complete', { query: 'pat' });
    await nextTick();

    expect(memberInput.props('suggestions')).toEqual(['user-2']);

    memberInput.vm.$emit('complete', { query: '' });
    await nextTick();

    expect(memberInput.props('suggestions')).toEqual(['user-2', 'user-3']);
    expect(memberInput.props('placeholder')).toBe('Search members...');
    const memberInputPt = memberInput.props('pt');

    expect(memberInputPt?.inputMultiple?.class).toEqual(
      expect.stringContaining('min-h-[38px]'),
    );
    expect(memberInputPt?.root?.class).toEqual(
      expect.stringContaining('border-divider'),
    );
    expect(memberInputPt).toMatchObject({
      pcChip: {
        root: {
          class: expect.stringContaining('bg-accent-tint'),
        },
      },
    });
  });

  it('keeps the Project manager select contract', () => {
    const wrapper = mountProjectEditForm();
    const managerInput = wrapper
      .findAllComponents({ name: 'Select' })
      .find((c) => c.props('inputId') === 'edit-project-manager')!;

    expect(managerInput.props('showClear')).toBe(true);
    expect(managerInput.props('placeholder')).toBe('Unassigned');
    expect(managerInput.props('optionLabel')).toBe('label');
    expect(managerInput.props('optionValue')).toBe('value');
    expect(managerInput.props('options')).toEqual([
      { label: 'Pat PM', value: 'user-2' },
    ]);
    expect(managerInput.props('pt')).toMatchObject({
      root: { class: expect.stringContaining('h-[38px]') },
    });
  });

  it('initializes the assignments from the project memberships', async () => {
    const wrapper = mountProjectEditForm({
      project: {
        visibility: 'private',
        members: [
          ...project.members,
          {
            avatarUrl: null,
            displayName: null,
            email: 'member@example.com',
            role: 'member' as const,
            userId: 'user-3',
          },
        ],
      },
    });

    expect(wrapper.getComponent({ name: 'Form' }).props('initialValues')).toEqual({
      managerUserId: 'user-2',
      memberIds: ['user-2', 'user-3'],
    });

    await wrapper.get('[data-testid="project-edit-form-submit"]').trigger('click');

    expect(wrapper.emitted('save')?.[0]).toEqual([
      { managerUserId: 'user-2', memberIds: ['user-2', 'user-3'] },
    ]);
  });
});
