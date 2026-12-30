// @vitest-environment jsdom

import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import type { ProjectListResponse, ProjectResponse } from '@gitiempo/shared';
import { ListPagination, ManagementTableShell } from '@gitiempo/web-shared';
import {
  giTiempoPrimeVueOptions,
  giTiempoSelfAppendedAutoCompleteOverlayStyle,
} from '@gitiempo/web-config/theme';
import AutoComplete from 'primevue/autocomplete';
import PrimeVue from 'primevue/config';
import MultiSelect from 'primevue/multiselect';
import Select from 'primevue/select';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ProjectHoursFilter,
  ProjectsTableExpandedRows,
  ProjectsTableFilterOption,
  ProjectsTableFilters,
  ProjectsTableRow,
} from '@/lib/projects-table';

import ProjectsTable from './ProjectsTable.vue';

type AutoCompletePt = {
  overlay?: {
    class?: string;
    style?: unknown;
  };
};

const defaultFilters: ProjectsTableFilters = {
  global: '',
  hours: 'any',
  memberIds: [],
  projectQuery: '',
  source: null,
  visibility: null,
};

const sourceFilterOptions: ProjectsTableFilterOption<ProjectResponse['source']>[] = [
  { label: 'GitHub Repo', value: 'github' },
  { label: 'Manual', value: 'manual' },
];

const hoursFilterOptions: ProjectsTableFilterOption<ProjectHoursFilter>[] = [
  { label: 'Any', value: 'any' },
  { label: 'Tracked', value: 'tracked' },
  { label: '40h+', value: 'gte40' },
  { label: 'No hours', value: 'zero' },
];

const visibilityFilterOptions: ProjectsTableFilterOption<ProjectResponse['visibility']>[] = [
  { label: 'Public', value: 'public' },
  { label: 'Private', value: 'private' },
];

const memberFilterOptions: ProjectsTableFilterOption[] = [
  { label: 'Alex Admin', value: 'user-1' },
  { label: 'Pat PM', value: 'user-2' },
];

function mockMatchMedia(matches = false): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  });
}

function createProjects(): ProjectListResponse {
  return [
    {
      accessScope: 'project',
      capabilities: { canManageTasks: true },
      color: null,
      createdAt: '2026-05-01T10:00:00.000Z',
      defaultBillableForTasks: true,
      timeRoundingStepMinutes: null,
      description: null,
      id: 'project-active',
      isActive: true,
      members: [],
      name: 'Project Orion',
      source: 'github',
      referenceProvenance: null,
      trackingMode: 'managed',
      totalSeconds: 532800,
      updatedAt: '2026-05-01T10:00:00.000Z',
      visibility: 'public',
      workspaceId: 'workspace-1',
    },
    {
      accessScope: 'project',
      capabilities: { canManageTasks: true },
      color: null,
      createdAt: '2026-05-01T10:00:00.000Z',
      defaultBillableForTasks: true,
      timeRoundingStepMinutes: null,
      description: null,
      id: 'project-inactive',
      isActive: false,
      members: [],
      name: 'Legacy Project',
      source: 'manual',
      referenceProvenance: null,
      trackingMode: 'managed',
      totalSeconds: 14400,
      updatedAt: '2026-05-01T10:00:00.000Z',
      visibility: 'private',
      workspaceId: 'workspace-1',
    },
  ];
}

function createRows(projects = createProjects()): ProjectsTableRow[] {
  return projects.map((project) => ({
    assignedMembersLabel: `${project.members.length} members`,
    hoursLabel: `${project.totalSeconds / 3600}h`,
    id: project.id,
    isActive: project.isActive,
    isExternal: project.trackingMode === 'external-reference',
    memberLabels: project.members.map(
      (member) => member.displayName?.trim() || member.email,
    ),
    name: project.name,
    nameClass: 'text-brand',
    project,
    sourceLabel: project.source === 'github' ? 'GitHub Repo' : 'Manual',
    visibility: project.visibility,
    visibilityLabel: project.visibility === 'public' ? 'Public' : 'Private',
  }));
}

function mountProjectsTable(options: {
  archivedOrganizationIds?: Set<string> | null;
  busyProjectId?: string | null;
  expandedRows?: ProjectsTableExpandedRows;
  filters?: ProjectsTableFilters;
  isMobileViewport?: boolean;
  loading?: boolean;
  newProjectDisabled?: boolean;
  page?: number;
  rows?: ProjectsTableRow[];
  rowsPerPage?: number;
  slots?: Record<string, string>;
  title?: string;
} = {}) {
  return mount(ProjectsTable, {
    props: {
      archivedOrganizationIds: options.archivedOrganizationIds,
      busyProjectId: options.busyProjectId,
      emptyDescription: 'No projects match the current filters.',
      expandedRows: options.expandedRows ?? {},
      filters: options.filters ?? defaultFilters,
      hoursFilterOptions,
      hasActiveFilters: false,
      isMobileViewport: options.isMobileViewport ?? false,
      loading: options.loading ?? false,
      memberFilterOptions,
      newProjectDisabled: options.newProjectDisabled,
      page: options.page,
      rows: options.rows ?? createRows(),
      rowsPerPage: options.rowsPerPage ?? 20,
      sourceFilterOptions,
      title: options.title ?? 'Projects Table',
      visibilityFilterOptions,
    },
    slots: options.slots,
    global: {
      directives: {
        tooltip: {
          mounted(el, binding) {
            el.setAttribute('data-tooltip', String(binding.value));
          },
        },
      },
      plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
    },
  });
}

describe('ProjectsTable', () => {
  beforeEach(() => {
    mockMatchMedia();
  });

  it.each([false, true])('emits one clear intent for active filters (mobile %s)', async (isMobileViewport) => {
    const wrapper = mountProjectsTable({ isMobileViewport, rows: [] });
    const actions = () => wrapper.findAll('button').filter((button) => button.text() === 'Clear filters');
    expect(actions()).toHaveLength(0);
    await wrapper.setProps({ hasActiveFilters: true, loading: true });
    expect(actions()).toHaveLength(1);
    await wrapper.setProps({ loading: false });
    expect(actions()).toHaveLength(1);
    await actions()[0]!.trigger('click');
    expect(wrapper.emitted('clear-filters')).toEqual([[]]);
  });

  it.each([false, true])('discards pending project suggestions on clear (mobile %s)', async (isMobileViewport) => {
    vi.useFakeTimers();
    const wrapper = mountProjectsTable({ isMobileViewport });
    const query = () => wrapper.get<HTMLInputElement>(isMobileViewport
      ? '#mobile-project-name-filter'
      : 'input[aria-label="Filter projects by name"]');
    const initialInput = query().element;

    try {
      await query().setValue('Orion');
      expect(wrapper.emitted('update:filters')).toEqual([[{ projectQuery: 'Orion' }]]);
      await wrapper.setProps({
        filters: { ...defaultFilters, projectQuery: 'Orion' },
        hasActiveFilters: true,
      });
      await wrapper.getComponent({ name: 'ClearFiltersButton' }).get('button').trigger('click');
      expect(wrapper.emitted('clear-filters')).toEqual([[]]);
      await wrapper.setProps({ filters: defaultFilters, hasActiveFilters: false });
      await vi.advanceTimersByTimeAsync(300);

      expect(query().element.value).toBe('');
      expect(query().attributes('aria-expanded')).toBe('false');
      expect(wrapper.getComponent(AutoComplete).props('suggestions')).toEqual([]);
      expect(query().element).not.toBe(initialInput);

      await query().setValue('Legacy');
      await vi.advanceTimersByTimeAsync(300);
      expect(query().attributes('aria-expanded')).toBe('true');
      expect(wrapper.getComponent(AutoComplete).props('suggestions')).toEqual(['Legacy Project']);
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it('keeps project names as expansion toggles and adds trailing edit actions without an actions column', async () => {
    const activeProject = createProjects()[0]!;
    const archivedProject = createProjects()[1]!;
    const wrapper = mountProjectsTable();

    expect(
      wrapper
        .getComponent(ManagementTableShell)
        .props('columns')
        .map((column) => column.label),
    ).toEqual(['Project', 'Source', 'Assigned members', 'Hours', 'Visibility']);

    const activeName = wrapper.get('[data-testid="project-name-project-active"]');
    const archivedName = wrapper.get('[data-testid="project-name-project-inactive"]');

    expect(activeName.attributes('aria-label')).toBe('Project settings for Project Orion');
    expect(archivedName.attributes('aria-label')).toBe('Project settings for Legacy Project (Archived)');
    expect(wrapper.find('[data-testid="project-archive-project-active"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="project-unarchive-project-inactive"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-testid="project-mobile-card"]')).toHaveLength(0);

    const activeEdit = wrapper.get('[data-testid="project-edit-project-active"]');
    expect(activeEdit.attributes('aria-label')).toBe('Edit project Project Orion');
    expect(activeEdit.attributes('data-tooltip')).toBe('Edit project Project Orion');

    await activeName.trigger('click');
    await archivedName.trigger('click');

    expect(wrapper.emitted('toggle-project-expansion')).toEqual([[activeProject], [archivedProject]]);
    expect(wrapper.emitted('edit-project')).toBeUndefined();
  });

  it('emits desktop edit intents from trailing edit actions for active and archived rows', async () => {
    const activeProject = createProjects()[0]!;
    const archivedProject = createProjects()[1]!;
    const wrapper = mountProjectsTable();

    // The trailing edit action lives beside the name cell, not in a
    // dedicated column.
    const activeName = wrapper.get('[data-testid="project-name-project-active"]');
    const activeEdit = wrapper.get('[data-testid="project-edit-project-active"]');
    expect(activeName.element.parentElement?.contains(activeEdit.element)).toBe(true);
    expect(activeEdit.attributes('aria-label')).toBe('Edit project Project Orion');
    expect(
      wrapper.get('[data-testid="project-edit-project-inactive"]').attributes('aria-label'),
    ).toBe('Edit project Legacy Project');
    expect(
      wrapper.get('[data-testid="project-edit-project-inactive"]').attributes('disabled'),
    ).toBeUndefined();

    await wrapper.get('[data-testid="project-edit-project-active"]').trigger('click');
    await wrapper.get('[data-testid="project-edit-project-inactive"]').trigger('click');

    expect(wrapper.emitted('edit-project')).toEqual([[activeProject], [archivedProject]]);
    expect(wrapper.find('[data-testid="project-edit-form"]').exists()).toBe(false);
  });

  it('renders only the requested page slice on desktop and reports the full filtered count', () => {
    const wrapper = mountProjectsTable({ page: 2, rowsPerPage: 1 });

    const shell = wrapper.getComponent(ManagementTableShell);
    expect(shell.props('value')).toEqual([createRows()[1]!]);
    expect(
      wrapper.find('[data-testid="project-name-project-active"]').exists(),
    ).toBe(false);

    const pagination = wrapper.getComponent(ListPagination);
    expect(pagination.props('currentPage')).toBe(2);
    expect(pagination.props('rowsPerPage')).toBe(1);
    expect(pagination.props('totalRecords')).toBe(2);
    expect(pagination.props('alwaysShow')).toBe(true);
  });

  it('forwards pagination page changes to the parent', async () => {
    const wrapper = mountProjectsTable({ page: 1, rowsPerPage: 1 });

    const pageButtons = wrapper.findAll('[data-testid="page-button"]');
    await pageButtons[1]!.trigger('click');

    expect(wrapper.emitted('update:page')).toEqual([[2]]);
  });

  it('renders only the requested page slice on mobile cards', () => {
    const wrapper = mountProjectsTable({
      isMobileViewport: true,
      page: 2,
      rowsPerPage: 1,
    });

    const cards = wrapper.findAll('[data-testid="project-mobile-card"]');
    expect(cards).toHaveLength(1);
    expect(cards[0]!.text()).toContain('Legacy Project');

    const pagination = wrapper.getComponent(ListPagination);
    expect(pagination.props('totalRecords')).toBe(2);
    expect(pagination.props('alwaysShow')).toBe(false);
  });

  it('hides pagination when the filtered list is empty', () => {
    const wrapper = mountProjectsTable({ rows: [] });

    expect(
      wrapper.find('[data-testid="projects-table-pagination"]').exists(),
    ).toBe(false);
  });

  it('renders supplied readable duration labels without deriving decimal hours', () => {
    const project = {
      ...createProjects()[0]!,
      totalSeconds: 139980,
    };
    const row = {
      ...createRows([project])[0]!,
      hoursLabel: '38h 53m',
    };

    const wrapper = mountProjectsTable({ rows: [row] });

    expect(wrapper.text()).toContain('38h 53m');
    expect(wrapper.text()).not.toContain('38.8888');
  });

  it('emits filter updates without deriving or mutating the supplied rows', async () => {
    const wrapper = mountProjectsTable();

    expect(wrapper.get('input[aria-label="Search projects"]').attributes('placeholder')).toBe(
      'Search projects',
    );
    expect(wrapper.get('input[aria-label="Filter projects by name"]').attributes('placeholder')).toBe(
      'Filter project',
    );
    expect(wrapper.text()).toContain('All sources');
    expect(wrapper.text()).toContain('Any');
    expect(wrapper.text()).toContain('All');

    const autoCompleteFilters = wrapper.findAllComponents(AutoComplete);
    const projectQueryFilter = autoCompleteFilters[0]!;
    const memberFilter = wrapper.getComponent(MultiSelect);

    expect(autoCompleteFilters).toHaveLength(1);
    expect(projectQueryFilter.props('dropdown')).toBe(true);
    expect(projectQueryFilter.props('dropdownMode')).toBe('blank');
    expect(projectQueryFilter.props('completeOnFocus')).toBe(true);
    expect(projectQueryFilter.props('appendTo')).not.toBe('self');
    expect((projectQueryFilter.props('pt') as AutoCompletePt).overlay).toEqual({
      class: 'overflow-hidden box-content max-w-0 pr-9',
    });
    expect(memberFilter.props('display')).toBe('chip');
    expect(memberFilter.props('filter')).toBe(true);
    expect(memberFilter.props('showClear')).toBe(true);
    expect(memberFilter.props('modelValue')).toEqual([]);
    expect(memberFilter.props('placeholder')).toBe('All members');
    expect(memberFilter.props('optionLabel')).toBe('label');
    expect(memberFilter.props('options')).toEqual([
      { label: 'Alex Admin', value: 'user-1' },
      { label: 'Pat PM', value: 'user-2' },
    ]);

    projectQueryFilter.vm.$emit('complete', { query: '' });
    await nextTick();

    expect(projectQueryFilter.props('suggestions')).toEqual([
      'Legacy Project',
      'Project Orion',
    ]);

    projectQueryFilter.vm.$emit('complete', { query: 'orion' });
    await nextTick();

    expect(projectQueryFilter.props('suggestions')).toEqual([
      'Project Orion',
    ]);

    await wrapper.get('input[aria-label="Search projects"]').setValue('archived');
    projectQueryFilter.vm.$emit('update:modelValue', 'billing');

    const selectFilters = wrapper.findAllComponents(Select);
    await selectFilters[0]!.vm.$emit('update:modelValue', 'manual');
    await memberFilter.vm.$emit('update:modelValue', ['user-2', 'user-1']);
    await selectFilters[1]!.vm.$emit('update:modelValue', 'zero');
    await selectFilters[2]!.vm.$emit('update:modelValue', 'private');

    expect(wrapper.emitted('update:filters')).toEqual([
      [{ global: 'archived' }],
      [{ projectQuery: 'billing' }],
      [{ source: 'manual' }],
      [{ memberIds: ['user-2', 'user-1'] }],
      [{ hours: 'zero' }],
      [{ visibility: 'private' }],
    ]);
    expect(wrapper.getComponent(ManagementTableShell).props('value')).toEqual(createRows());
  });

  it('places the new-project action in the table header beside search', async () => {
    const wrapper = mountProjectsTable();
    const search = wrapper.get('input[aria-label="Search projects"]');
    const newProjectButton = wrapper.get('[data-testid="projects-table-new-project"]');

    expect(newProjectButton.attributes('aria-label')).toBe('New project');
    expect(newProjectButton.attributes('data-tooltip')).toBe('New project');
    expect(newProjectButton.attributes('title')).toBeUndefined();
    expect(newProjectButton.text()).toBe('');
    expect(newProjectButton.element.parentElement?.contains(search.element)).toBe(true);

    await newProjectButton.trigger('click');

    expect(wrapper.emitted('new-project')).toEqual([[]]);
  });

  it('disables the new-project action with an explanation when the selected organization is archived', async () => {
    const wrapper = mountProjectsTable({ newProjectDisabled: true });
    const newProjectButton = wrapper.get('[data-testid="projects-table-new-project"]');

    expect(newProjectButton.attributes('aria-label')).toBe(
      'Cannot create projects in an archived organization.',
    );
    expect(newProjectButton.attributes('data-tooltip')).toBe(
      'Cannot create projects in an archived organization.',
    );
    expect(newProjectButton.attributes('title')).toBe(
      'Cannot create projects in an archived organization.',
    );
    expect(newProjectButton.attributes('disabled')).toBeDefined();

    await newProjectButton.trigger('click');

    expect(wrapper.emitted('new-project')).toBeUndefined();
  });

  it('renders the supplied section title with an optional badge inline', () => {
    const wrapper = mountProjectsTable({
      title: 'Acme Corp',
      slots: { badge: '<span data-testid="panel-badge">Allowed</span>' },
    });

    const title = wrapper.get('h2');
    const badge = wrapper.get('[data-testid="panel-badge"]');

    expect(title.text()).toBe('Acme Corp');
    expect(badge.element.parentElement).toBe(title.element.parentElement);
    expect(
      title.element.parentElement?.contains(
        wrapper.get('input[aria-label="Search projects"]').element,
      ),
    ).toBe(false);
  });

  it('emits expanded row updates from the table shell contract', async () => {
    const wrapper = mountProjectsTable();

    await wrapper
      .getComponent(ManagementTableShell)
      .vm.$emit('update:expandedRows', { 'project-active': true });

    expect(wrapper.emitted('update:expandedRows')).toEqual([[
      { 'project-active': true },
    ]]);
  });

  it('keeps loaded mobile project cards visible during refresh loading', async () => {
    const wrapper = mountProjectsTable({
      isMobileViewport: true,
      loading: true,
      rows: [createRows()[0]!],
    });

    const autoCompleteFilters = wrapper.findAllComponents(AutoComplete);
    const projectQueryFilter = autoCompleteFilters[0]!;
    const memberFilter = wrapper.getComponent(MultiSelect);

    expect(autoCompleteFilters).toHaveLength(1);

    expect(projectQueryFilter.props('placeholder')).toBe('Filter project');
    expect(projectQueryFilter.props('appendTo')).toBe('self');
    expect((projectQueryFilter.props('pt') as AutoCompletePt).overlay?.style).toEqual(
      giTiempoSelfAppendedAutoCompleteOverlayStyle,
    );
    expect(memberFilter.props('display')).toBe('chip');
    expect(memberFilter.props('filter')).toBe(true);
    expect(memberFilter.props('placeholder')).toBe('All members');

    await projectQueryFilter.vm.$emit('update:modelValue', 'legacy');
    await memberFilter.vm.$emit('update:modelValue', ['user-1', 'user-2']);

    expect(wrapper.emitted('update:filters')).toEqual([
      [{ projectQuery: 'legacy' }],
      [{ memberIds: ['user-1', 'user-2'] }],
    ]);
    expect(wrapper.findAll('[data-testid="projects-mobile-loading-card"]')).toHaveLength(0);
    expect(wrapper.findAll('[data-testid="project-mobile-card"]')).toHaveLength(1);
    expect(wrapper.text()).toContain('Project Orion');
    expect(wrapper.findAll('[data-testid="project-edit-project-active"]')).toHaveLength(0);
  });

  it('renders mobile loading cards when loading has no project rows yet', () => {
    const wrapper = mountProjectsTable({
      isMobileViewport: true,
      loading: true,
      rows: [],
    });

    expect(wrapper.findAll('[data-testid="projects-mobile-loading-card"]')).toHaveLength(3);
    expect(wrapper.findAll('[data-testid="project-mobile-card"]')).toHaveLength(0);
    expect(wrapper.text()).not.toContain('No projects found');
  });

  it('renders supplied mobile card fields, member tags, metadata, and expansion slot content', async () => {
    const activeProject: ProjectResponse = {
      ...createProjects()[0]!,
      members: [
        {
          avatarUrl: null,
          displayName: 'Alexa Admin',
          email: 'alexa@example.com',
          role: 'admin',
          userId: '11111111-1111-4111-8111-111111111111',
        },
        {
          avatarUrl: null,
          displayName: 'Pat PM',
          email: 'pat@example.com',
          role: 'pm',
          userId: '22222222-2222-4222-8222-222222222222',
        },
      ],
    };
    const archivedProject = createProjects()[1]!;
    const rows = [
      {
        ...createRows([activeProject])[0]!,
        hoursLabel: '12h 30m',
      },
      createRows([archivedProject])[0]!,
    ];
    const wrapper = mountProjectsTable({
      isMobileViewport: true,
      rows,
      slots: {
        'row-expansion': '<template #row-expansion="{ row }"><div data-testid="row-expansion">{{ row.name }}</div></template>',
      },
    });

    const mobileCards = wrapper.findAll('[data-testid="project-mobile-card"]');

    expect(mobileCards).toHaveLength(2);
    expect(mobileCards[0]?.text()).toContain('Project Orion');
    expect(mobileCards[0]?.text()).toContain('Alexa Admin');
    expect(mobileCards[0]?.text()).toContain('Pat PM');
    expect(mobileCards[0]?.text()).toContain('Hours');
    expect(mobileCards[0]?.text()).toContain('12h 30m');
    expect(mobileCards[0]?.text()).toContain('Source');
    expect(mobileCards[0]?.text()).toContain('GitHub Repo');
    expect(mobileCards[0]?.text()).toContain('Visibility');
    expect(mobileCards[0]?.text()).toContain('Public');
    expect(mobileCards[1]?.text()).toContain('Legacy Project');
    expect(mobileCards[1]?.text()).toContain('Private');
    expect(wrapper.get('[data-testid="row-expansion"]').text()).toBe('Project Orion');

    await wrapper.get('[data-testid="project-mobile-name-project-active"]').trigger('click');
    await wrapper.get('[data-testid="project-mobile-name-project-inactive"]').trigger('click');

    expect(wrapper.emitted('toggle-project-expansion')).toEqual([[activeProject], [archivedProject]]);
  });

  it('emits desktop expansion toggles from project names without opening local edit forms', async () => {
    const activeProject = createProjects()[0]!;
    const archivedProject = createProjects()[1]!;
    const wrapper = mountProjectsTable({ rows: createRows([activeProject, archivedProject]) });

    await wrapper.get('[data-testid="project-name-project-active"]').trigger('click');
    await wrapper.get('[data-testid="project-name-project-inactive"]').trigger('click');

    expect(wrapper.emitted('toggle-project-expansion')).toEqual([[activeProject], [archivedProject]]);
    expect(wrapper.find('[data-testid="project-edit-form"]').exists()).toBe(false);
  });

  it('renders only the supplied org-scoped rows with the filters still wired', () => {
    const orgRows = createRows([createProjects()[0]!]);
    const wrapper = mountProjectsTable({ rows: orgRows });

    expect(wrapper.getComponent(ManagementTableShell).props('value')).toEqual(orgRows);
    expect(wrapper.text()).toContain('Project Orion');
    expect(wrapper.text()).not.toContain('Legacy Project');
    expect(wrapper.get('input[aria-label="Search projects"]').attributes('placeholder')).toBe('Search projects');
    expect(wrapper.get('input[aria-label="Filter projects by name"]').attributes('placeholder')).toBe('Filter project');
  });

  it('switches the surface between the desktop table and the mobile card list below 640px', () => {
    const desktop = mountProjectsTable();

    expect(desktop.findComponent(ManagementTableShell).exists()).toBe(true);
    expect(desktop.findAll('[data-testid="project-mobile-card"]')).toHaveLength(0);

    const mobile = mountProjectsTable({ isMobileViewport: true });

    expect(mobile.findComponent(ManagementTableShell).exists()).toBe(false);
    expect(mobile.find('table').exists()).toBe(false);
    expect(mobile.findAll('[data-testid="projects-mobile-loading-card"]')).toHaveLength(0);
    expect(mobile.findAll('[data-testid="project-mobile-card"]')).toHaveLength(2);
  });

  it('announces External and Archived statuses in the name toggle labels', () => {
    const externalProject = {
      ...createProjects()[0]!,
      trackingMode: 'external-reference' as const,
    };
    const rows = [
      createRows([externalProject])[0]!,
      createRows([createProjects()[1]!])[0]!,
    ];
    const desktop = mountProjectsTable({ rows });

    expect(desktop.get('[data-testid="project-name-project-active"]').attributes('aria-label')).toBe(
      'Project settings for Project Orion (External)',
    );
    expect(desktop.get('[data-testid="project-name-project-inactive"]').attributes('aria-label')).toBe(
      'Project settings for Legacy Project (Archived)',
    );

    const mobile = mountProjectsTable({ isMobileViewport: true, rows });

    expect(
      mobile.get('[data-testid="project-mobile-name-project-active"]').attributes('aria-label'),
    ).toBe('Project settings for Project Orion (External)');
    expect(
      mobile.get('[data-testid="project-mobile-name-project-inactive"]').attributes('aria-label'),
    ).toBe('Project settings for Legacy Project (Archived)');
  });

  it('disables mobile row actions and edit entry points for the row being saved', () => {
    const wrapper = mountProjectsTable({
      busyProjectId: 'project-active',
      isMobileViewport: true,
    });

    expect(wrapper.get('[data-testid="project-mobile-edit-project-active"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="project-mobile-archive-project-active"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-testid="project-mobile-name-project-active"]').attributes('disabled')).toBeDefined();
    expect(
      wrapper.get('[data-testid="project-mobile-unarchive-project-inactive"]').attributes('disabled'),
    ).toBeUndefined();

    const desktop = mountProjectsTable({ busyProjectId: 'project-active' });

    expect(desktop.get('[data-testid="project-name-project-active"]').attributes('disabled')).toBeDefined();
    expect(desktop.get('[data-testid="project-edit-project-active"]').attributes('disabled')).toBeDefined();
    expect(desktop.get('[data-testid="project-name-project-inactive"]').attributes('disabled')).toBeUndefined();
    expect(desktop.get('[data-testid="project-edit-project-inactive"]').attributes('disabled')).toBeUndefined();
  });

  it('disables the mobile unarchive action with an explanation when the organization is archived', () => {
    const blockedProject = {
      ...createProjects()[1]!,
      organization: {
        id: 'org-11111111-1111-4111-8111-111111111111',
        displayName: 'Orbit LLC',
        classification: 'allowed' as const,
      },
    };
    const freeProject = {
      ...createProjects()[1]!,
      id: 'project-archived-free',
      name: 'Free Legacy',
      organization: {
        id: 'org-22222222-2222-4222-8222-222222222222',
        displayName: 'Nimbus Co',
        classification: 'allowed' as const,
      },
    };
    const wrapper = mountProjectsTable({
      archivedOrganizationIds: new Set(['org-11111111-1111-4111-8111-111111111111']),
      isMobileViewport: true,
      rows: createRows([blockedProject, freeProject]),
    });

    const blockedUnarchive = wrapper.get('[data-testid="project-mobile-unarchive-project-inactive"]');
    expect(blockedUnarchive.attributes('disabled')).toBeDefined();
    expect(blockedUnarchive.attributes('data-tooltip')).toBe('Cannot unarchive: organization is archived.');

    const freeUnarchive = wrapper.get('[data-testid="project-mobile-unarchive-project-archived-free"]');
    expect(freeUnarchive.attributes('disabled')).toBeUndefined();
    expect(freeUnarchive.attributes('data-tooltip')).toBe('Unarchive project Free Legacy');
  });

  it('emits mobile card edit, archive, and unarchive intents from icon-only tooltip actions', async () => {
    const activeProject = createProjects()[0]!;
    const archivedProject = createProjects()[1]!;
    const wrapper = mountProjectsTable({ isMobileViewport: true, rows: createRows() });

    const editAction = wrapper.get('[data-testid="project-mobile-edit-project-active"]');
    const archiveAction = wrapper.get('[data-testid="project-mobile-archive-project-active"]');
    const unarchiveAction = wrapper.get('[data-testid="project-mobile-unarchive-project-inactive"]');

    expect(editAction.attributes('aria-label')).toBe('Edit project Project Orion');
    expect(editAction.attributes('data-tooltip')).toBe('Edit project Project Orion');
    expect(editAction.attributes('disabled')).toBeUndefined();
    expect(archiveAction.attributes('aria-label')).toBe('Archive project Project Orion');
    expect(archiveAction.attributes('data-tooltip')).toBe('Archive project Project Orion');
    expect(archiveAction.attributes('disabled')).toBeUndefined();
    expect(unarchiveAction.attributes('aria-label')).toBe('Unarchive project Legacy Project');
    expect(unarchiveAction.attributes('data-tooltip')).toBe('Unarchive project Legacy Project');
    expect(unarchiveAction.attributes('disabled')).toBeUndefined();

    await archiveAction.trigger('click');
    await unarchiveAction.trigger('click');
    await editAction.trigger('click');
    // The Edit pencil stays available for archived rows.
    await wrapper.get('[data-testid="project-mobile-edit-project-inactive"]').trigger('click');

    expect(wrapper.emitted('archive-project')).toEqual([[activeProject]]);
    expect(wrapper.emitted('unarchive-project')).toEqual([[archivedProject]]);
    expect(wrapper.emitted('edit-project')).toEqual([[activeProject], [archivedProject]]);
  });
});
