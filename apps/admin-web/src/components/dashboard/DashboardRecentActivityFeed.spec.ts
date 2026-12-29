import { mount } from '@vue/test-utils';
import { CalendarIcon, FolderIcon, TagIcon, UserIcon } from '@heroicons/vue/24/outline';
import PrimeVue from 'primevue/config';
import type {
  ProjectListResponse,
  ProjectResponse,
  WorkspaceMemberListResponse,
  WorkspaceMemberResponse,
} from '@gitiempo/shared';
import MultiSelect from 'primevue/multiselect';
import Select from 'primevue/select';
import InputText from 'primevue/inputtext';
import IconField from 'primevue/iconfield';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { defineComponent, nextTick, reactive, ref } from 'vue';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';

import { useAdminDashboardActivity } from '@/composables/dashboard/useAdminDashboardActivity';
import {
  useAdminDashboardActivityFilters,
  type AdminDashboardActivityFilterOption,
  type AdminDashboardActivityFilters,
} from '@/composables/dashboard/useAdminDashboardActivityFilters';
import type {
  AdminDashboardActivityDateRangePreset,
  AdminDashboardActivitySortMode,
} from '@/constants/admin-dashboard';
import type {
  AdminDashboardActivityRow,
  AdminDashboardActivityType,
} from '@/lib/admin-dashboard-view-model';
import DashboardRecentActivityFeed from './DashboardRecentActivityFeed.vue';

// @heroicons/vue exports anonymous render functions, so every icon reports the
// same runtime name ("render") and VTU treats any icon selector as matching
// every other icon. Restoring unique names lets findComponent tell them apart.
Object.defineProperty(TagIcon, 'name', { value: 'TagIcon' });
Object.defineProperty(CalendarIcon, 'name', { value: 'CalendarIcon' });
Object.defineProperty(FolderIcon, 'name', { value: 'FolderIcon' });
Object.defineProperty(UserIcon, 'name', { value: 'UserIcon' });

type FeedProps = InstanceType<typeof DashboardRecentActivityFeed>['$props'];

// PrimeVue Select/MultiSelect call matchMedia from mounted hooks; jsdom
// does not implement it.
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

const workspaceId = '33333333-3333-4333-8333-333333333333';
const todayStart = new Date(
  new Date().getFullYear(),
  new Date().getMonth(),
  new Date().getDate(),
).getTime();
const HOUR_MS = 60 * 60 * 1000;

function createRow(
  input: Pick<AdminDashboardActivityRow, 'id' | 'activity' | 'type' | 'timestamp'> &
    Partial<AdminDashboardActivityRow>,
): AdminDashboardActivityRow {
  const typeLabels: Record<AdminDashboardActivityRow['type'], string> = {
    invite: 'Invite',
    member: 'Member',
    project: 'Project',
    time: 'Time',
  };

  return {
    occurredAt: new Date(input.timestamp).toISOString(),
    timeLabel: 'just now',
    ...input,
    typeLabel: typeLabels[input.type],
  };
}

const rows: AdminDashboardActivityRow[] = [
  createRow({
    activity: '2h tracked on Project Orion',
    id: 'time:project-1:orion',
    projectId: 'project-1',
    projectName: 'Project Orion',
    timestamp: todayStart + 5 * HOUR_MS,
    type: 'time',
  }),
  createRow({
    activity: '2h tracked on Billing API',
    id: 'time:project-2:billing',
    projectId: 'project-2',
    projectName: 'Billing API',
    timestamp: todayStart + 4 * HOUR_MS,
    type: 'time',
  }),
  createRow({
    activity: 'Project Orion was updated',
    id: 'project:project-1:updated',
    projectId: 'project-1',
    projectName: 'Project Orion',
    timestamp: todayStart + 2 * HOUR_MS,
    type: 'project',
  }),
  createRow({
    activity: 'Alex Admin was active in the workspace',
    id: 'member:1:last-active',
    userEmail: 'alex@example.com',
    userId: 'user-1',
    timestamp: todayStart + 1 * HOUR_MS,
    type: 'member',
  }),
  createRow({
    activity: 'Invite sent to pat@example.com with Member role',
    id: 'invite:1:created',
    occurredAt: '2026-05-13T11:00:00.000Z',
    timeLabel: '6 months ago',
    userEmail: 'pat@example.com',
    timestamp: new Date('2026-05-13T11:00:00.000Z').getTime(),
    type: 'invite',
  }),
];

const expandRows: AdminDashboardActivityRow[] = [
  ...rows,
  createRow({
    activity: '1h tracked on Billing API',
    id: 'time:project-2:billing-2',
    projectId: 'project-2',
    projectName: 'Billing API',
    timestamp: todayStart + 30 * 60 * 1000,
    type: 'time',
  }),
  createRow({
    activity: '45m tracked on Billing API',
    id: 'time:project-2:billing-3',
    projectId: 'project-2',
    projectName: 'Billing API',
    timestamp: todayStart + 20 * 60 * 1000,
    type: 'time',
  }),
];

const typeOptions: AdminDashboardActivityFilterOption<AdminDashboardActivityType>[] = [
  { label: 'Invite', value: 'invite' },
  { label: 'Member', value: 'member' },
  { label: 'Project', value: 'project' },
  { label: 'Time', value: 'time' },
];
const dateRangeOptions: AdminDashboardActivityFilterOption<AdminDashboardActivityDateRangePreset>[] = [
  { label: 'Any time', value: 'any' },
  { label: 'Today', value: 'today' },
  { label: 'Last 7 days', value: 'last7' },
  { label: 'Last 30 days', value: 'last30' },
  { label: 'This month', value: 'thisMonth' },
];
const sortOptions: AdminDashboardActivityFilterOption<AdminDashboardActivitySortMode>[] = [
  { label: 'Newest first', value: 'newest' },
  { label: 'Oldest first', value: 'oldest' },
  { label: 'By type', value: 'byType' },
];

function createFilters(): AdminDashboardActivityFilters {
  return reactive<AdminDashboardActivityFilters>({
    dateRange: 'any',
    projectId: null,
    search: '',
    sort: 'newest',
    types: [],
    userId: null,
  });
}

function createFeedProps(overrides: Partial<FeedProps> = {}): FeedProps {
  return {
    canViewAll: false,
    dateRangeOptions,
    expanded: false,
    filters: createFilters(),
    hasActiveFilters: false,
    matchingCount: rows.length,
    projectOptions: [
      { label: 'Billing API', value: 'project-2' },
      { label: 'Project Orion', value: 'project-1' },
    ],
    rows,
    showUserFilter: true,
    sortOptions,
    totalCount: rows.length,
    typeOptions,
    userOptions: [
      { label: 'Alex Admin', value: 'user-1' },
      { label: 'Pat Member', value: 'user-2' },
    ],
    ...overrides,
  };
}

function mountActivityFeed(props: FeedProps = createFeedProps()) {
  return mount(DashboardRecentActivityFeed, {
    props,
    global: {
      directives: {
        tooltip: {
          mounted(el, binding) {
            if (binding.value !== null) {
              el.setAttribute('data-tooltip', String(binding.value));
              el.setAttribute(
                'data-tooltip-position',
                Object.keys(binding.modifiers)[0] ?? '',
              );
            }
          },
        },
      },
      plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
    },
  });
}

function createProject(id: string, name: string): ProjectResponse {
  return {
    accessScope: 'project',
    capabilities: { canManageTasks: true },
    color: null,
    createdAt: '2026-05-01T10:00:00.000Z',
    defaultBillableForTasks: true,
    description: null,
    id,
    isActive: true,
    members: [],
    name,
    referenceProvenance: null,
    source: 'manual',
    timeRoundingStepMinutes: null,
    totalSeconds: 0,
    trackingMode: 'managed',
    updatedAt: '2026-05-01T10:00:00.000Z',
    visibility: 'public',
    workspaceId,
  };
}

function createMember(
  id: string,
  userId: string,
  displayName: string | null,
  email: string,
): WorkspaceMemberResponse {
  return {
    avatarUrl: null,
    canViewInvoices: false,
    displayName,
    email,
    id,
    joinedAt: '2026-05-01T10:00:00.000Z',
    lastActiveAt: null,
    projectsAssignedCount: 1,
    role: 'member',
    userId,
    workspaceId,
  };
}

interface FilteredFeedInput {
  activityRows?: AdminDashboardActivityRow[];
  members?: WorkspaceMemberListResponse | undefined;
  projects?: ProjectListResponse;
  showUserFilter?: boolean;
}

function mountFilteredFeed({
  activityRows = rows,
  members = [createMember('member-1', 'user-1', 'Alex Admin', 'alex@example.com')],
  projects = [createProject('project-1', 'Project Orion'), createProject('project-2', 'Billing API')],
  showUserFilter = true,
}: FilteredFeedInput = {}) {
  const Host = defineComponent({
    components: { DashboardRecentActivityFeed },
    setup() {
      const activityRowsRef = ref(activityRows);
      const memberRef = ref<WorkspaceMemberListResponse | undefined>(members);
      const projectRef = ref<ProjectListResponse>(projects);
      const filterState = useAdminDashboardActivityFilters({
        activityRows: activityRowsRef,
        members: memberRef,
        projects: projectRef,
      });
      const activityState = useAdminDashboardActivity({
        filteredRows: filterState.filteredRows,
      });

      return {
        ...filterState,
        ...activityState,
        showUserFilter,
      };
    },
    template: `
      <DashboardRecentActivityFeed
        :can-view-all="hasMoreActivity"
        :date-range-options="dateRangeOptions"
        :expanded="showAllActivity"
        :filters="filters"
        :has-active-filters="hasActiveFilters"
        :matching-count="matchingCount"
        :project-options="projectOptions"
        :rows="activityRows"
        :show-user-filter="showUserFilter"
        :sort-options="sortOptions"
        :total-count="totalCount"
        :type-options="typeOptions"
        :user-options="userOptions"
        @clear-filters="clearFilters"
        @toggle-view-all="toggleActivityRows"
        @update:filters="updateFilters"
      />
    `,
  });

  return mount(Host, {
    global: {
      directives: {
        tooltip: {
          mounted(el, binding) {
            if (binding.value !== null) {
              el.setAttribute('data-tooltip', String(binding.value));
            }
          },
          updated(el, binding) {
            if (binding.value !== null) {
              el.setAttribute('data-tooltip', String(binding.value));
            }
          },
        },
      },
      plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
    },
  });
}

function findButton(wrapper: ReturnType<typeof mount>, text: string) {
  return wrapper.findAll('button').find((button) => button.text() === text);
}

function findSearchInput(wrapper: ReturnType<typeof mount>) {
  return wrapper.find('input[aria-label="Search activity"]');
}

function findSelectByPlaceholder(wrapper: ReturnType<typeof mount>, placeholder: string) {
  return wrapper.findAllComponents(Select).find(
    (select) => select.props('placeholder') === placeholder,
  );
}

interface MultiSelectPt {
  label?: { class?: string };
  root?: { class?: string };
}

describe('DashboardRecentActivityFeed', () => {
  beforeEach(() => {
    mockMatchMedia();
  });

  it('renders recent activity through design feed rows with circle indicators', () => {
    const wrapper = mountActivityFeed();

    expect(wrapper.findComponent({ name: 'DataTable' }).exists()).toBe(false);
    expect(wrapper.findAllComponents({ name: 'Column' })).toHaveLength(0);
    expect(wrapper.findAllComponents({ name: 'Tag' })).toHaveLength(0);
    expect(wrapper.text()).toContain('Recent Activity');
    expect(wrapper.text()).toContain('Alex Admin was active in the workspace');
    expect(wrapper.text()).toContain('just now');
    expect(wrapper.text()).toContain('2h tracked on Project Orion');
    expect(wrapper.text()).not.toContain('View all activity');
    expect(wrapper.find('[data-tooltip="Time activity"]').exists()).toBe(true);
    expect(wrapper.find('[data-tooltip-position="top"]').exists()).toBe(true);
    expect(wrapper.find('[aria-label="Member activity"]').exists()).toBe(true);
    expect(wrapper.find('.sr-only').text()).toBe('Time activity:');
  });

  it('shows a PrimeVue view-all activity button when more rows are available', async () => {
    const wrapper = mountActivityFeed(createFeedProps({ canViewAll: true }));

    expect(wrapper.findComponent({ name: 'Button' }).exists()).toBe(true);
    expect(wrapper.text()).toContain('View all activity');
    expect(wrapper.findAll('li')).toHaveLength(5);

    await findButton(wrapper, 'View all activity')?.trigger('click');

    expect(wrapper.emitted('toggleViewAll')).toHaveLength(1);

    await wrapper.setProps({ expanded: true });

    expect(wrapper.text()).toContain('Show less');
  });

  it('renders a distinct empty state after a successful load with no rows', () => {
    const wrapper = mountActivityFeed(
      createFeedProps({ matchingCount: 0, rows: [], totalCount: 0 }),
    );

    expect(wrapper.text()).toContain('No recent activity');
    expect(wrapper.text()).toContain(
      'Workspace events will appear here after allowed activity is recorded.',
    );
    expect(wrapper.findComponent(MultiSelect).exists()).toBe(false);
    expect(wrapper.findComponent(Select).exists()).toBe(false);
  });

  it('renders the desktop filter bar with every control and the result count', () => {
    const wrapper = mountActivityFeed();

    expect(wrapper.findComponent(MultiSelect).exists()).toBe(true);
    expect(wrapper.findAllComponents(Select)).toHaveLength(4);
    expect(wrapper.findComponent(InputText).exists()).toBe(true);
    expect(wrapper.text()).toContain('5 of 5 activities');

    const searchField = wrapper.findComponent(IconField);
    expect(searchField.classes()).toContain('flex-1');
    expect(searchField.classes()).toContain('min-w-[150px]');
    expect(searchField.classes()).toContain('max-w-[576px]');

    expect(wrapper.text()).not.toContain('Clear filters');
  });

  it('shows a summary label instead of chips when multiple types are selected on desktop', () => {
    const wrapper = mountActivityFeed(
      createFeedProps({
        filters: {
          dateRange: 'any',
          projectId: null,
          search: '',
          sort: 'newest',
          types: ['invite', 'member', 'project', 'time'],
          userId: null,
        },
      }),
    );

    expect(wrapper.find('[aria-labelledby="desktop-activity-type-filter-label"]').exists()).toBe(true);

    const multiSelect = wrapper.findComponent(MultiSelect);
    expect(multiSelect.props('maxSelectedLabels')).toBe(1);
    expect(multiSelect.props('selectedItemsLabel')).toBe('{0} types selected');

    expect(wrapper.find('.p-multiselect-label').text()).toContain('4 types selected');
    expect(wrapper.find('.p-multiselect-chip-item').exists()).toBe(false);
    expect(wrapper.find('.p-chip-remove-icon').exists()).toBe(false);

    const clearIcon = wrapper.find('.p-multiselect-clear-icon');
    expect(clearIcon.exists()).toBe(true);

    const multiSelectPt = multiSelect.props('pt') as MultiSelectPt;
    expect(multiSelectPt.root?.class).toContain('h-[38px]');
    expect(multiSelectPt.root?.class).not.toContain('min-h-[38px]');
    expect(multiSelectPt.root?.class).toContain('overflow-hidden');
    expect(multiSelectPt.label?.class).toContain('truncate');
    expect(multiSelectPt.label?.class).not.toContain('flex-wrap');
  });

  it('splits the desktop filter bar into a search row and a labeled filter row', () => {
    const wrapper = mountActivityFeed(createFeedProps({ hasActiveFilters: true }));

    const searchRow = wrapper.find('[data-filter-search-row]');
    expect(searchRow.exists()).toBe(true);
    expect(searchRow.classes()).toContain('items-center');

    const rightGroup = searchRow.find('.ml-auto');
    expect(rightGroup.exists()).toBe(true);
    expect(rightGroup.classes()).toContain('shrink-0');
    expect(rightGroup.findAllComponents(Select)).toHaveLength(1);
    expect(
      [...rightGroup.findAll('button')].some((button) => button.text() === 'Clear filters'),
    ).toBe(true);
    expect(searchRow.findAllComponents(MultiSelect)).toHaveLength(0);
    expect(searchRow.findAll('label')).toHaveLength(0);

    const labeledRow = wrapper.find('[data-filter-labeled-row]');
    expect(labeledRow.exists()).toBe(true);
    expect(labeledRow.classes()).toContain('flex-wrap');

    const labeledWrappers = labeledRow.findAll(':scope > div');
    expect(labeledWrappers).toHaveLength(4);
    const labels = labeledWrappers.map(
      (labeledWrapper) => labeledWrapper.find('label').text(),
    );
    expect(labels).toEqual(['Type', 'Date', 'Projects', 'Users']);
    const labelTargets = labeledWrappers.map(
      (labeledWrapper) => labeledWrapper.find('label').attributes('for'),
    );
    expect(labelTargets).toEqual([
      'desktop-activity-type-filter',
      'desktop-activity-date-filter',
      'desktop-activity-project-filter',
      'desktop-activity-user-filter',
    ]);

    const compactWrappers = [labeledWrappers[0], labeledWrappers[1]];
    const wideWrappers = [labeledWrappers[2], labeledWrappers[3]];
    expect(compactWrappers.every((control) => control.classes().includes('min-w-[150px]'))).toBe(true);
    expect(compactWrappers.every((control) => control.classes().includes('grow-[1]'))).toBe(true);
    expect(compactWrappers.every((control) => control.classes().includes('basis-[15%]'))).toBe(true);
    expect(wideWrappers.every((control) => control.classes().includes('min-w-[220px]'))).toBe(true);
    expect(wideWrappers.every((control) => control.classes().includes('basis-[30%]'))).toBe(true);
    expect(labeledWrappers[2].classes()).toContain('grow-[2.25]');
    expect(labeledWrappers[3].classes()).toContain('grow-[2]');

    const clearButton = findButton(wrapper, 'Clear filters');
    expect(clearButton?.classes()).toContain('text-brand');
    expect(clearButton?.classes()).not.toContain('border-divider');
    expect(clearButton?.find('svg').classes()).toContain('text-brand');
  });

  it('shows a leading icon in each labeled desktop selector', () => {
    const wrapper = mountActivityFeed();

    const labeledRow = wrapper.find('[data-filter-labeled-row]');
    const iconWrappers = labeledRow.findAll('.relative');
    expect(iconWrappers).toHaveLength(4);

    // Selector-to-icon contract: Type → tag, Date → calendar,
    // Projects → folder, Users → person.
    const iconsBySelector = [TagIcon, CalendarIcon, FolderIcon, UserIcon];
    iconWrappers.forEach((iconWrapper, index) => {
      const expectedIcon = iconsBySelector[index];
      const wrongIcons = iconsBySelector.filter((icon) => icon !== expectedIcon);

      expect(iconWrapper.findComponent(expectedIcon).exists()).toBe(true);
      wrongIcons.forEach((wrongIcon) => {
        expect(iconWrapper.findComponent(wrongIcon).exists()).toBe(false);
      });

      const icon = iconWrapper.find('svg');
      expect(icon.exists()).toBe(true);
      expect(icon.classes()).toContain('pointer-events-none');
      expect(icon.classes()).toContain('text-text-muted');
      expect(icon.classes()).toContain('z-10');
    });
  });

  it('shows no tooltips on the desktop labeled controls while they display placeholders', () => {
    const wrapper = mountActivityFeed();

    expect(wrapper.findComponent(MultiSelect).attributes('data-tooltip')).toBeUndefined();
    expect(findSelectByPlaceholder(wrapper, 'Any time')?.attributes('data-tooltip')).toBe('Any time');
    expect(findSelectByPlaceholder(wrapper, 'All projects')?.attributes('data-tooltip')).toBeUndefined();
    expect(findSelectByPlaceholder(wrapper, 'All users')?.attributes('data-tooltip')).toBeUndefined();
  });

  it('reveals the full selected values in tooltips on the desktop labeled controls', async () => {
    const wrapper = mountFilteredFeed();

    await wrapper.findComponent(MultiSelect).vm.$emit('update:modelValue', ['invite', 'member']);
    await findSelectByPlaceholder(wrapper, 'Any time')?.vm.$emit('update:modelValue', 'today');
    await findSelectByPlaceholder(wrapper, 'All projects')?.vm.$emit('update:modelValue', 'project-1');
    await findSelectByPlaceholder(wrapper, 'All users')?.vm.$emit('update:modelValue', 'user-1');
    await nextTick();

    expect(wrapper.findComponent(MultiSelect).attributes('data-tooltip')).toBe('Invite, Member');
    expect(findSelectByPlaceholder(wrapper, 'Any time')?.attributes('data-tooltip')).toBe('Today');
    expect(findSelectByPlaceholder(wrapper, 'All projects')?.attributes('data-tooltip')).toBe('Project Orion');
    expect(findSelectByPlaceholder(wrapper, 'All users')?.attributes('data-tooltip')).toBe('Alex Admin');
  });

  it('exposes the desktop result count as a polite live region', () => {
    const wrapper = mountActivityFeed();

    const statusRegion = wrapper.find('[role="status"]');

    expect(statusRegion.exists()).toBe(true);
    expect(statusRegion.text()).toContain('5 of 5 activities');
  });

  it('emits filter updates from every control including cleared values', async () => {
    const wrapper = mountActivityFeed();

    await wrapper.findComponent(MultiSelect).vm.$emit('update:modelValue', ['invite']);
    await findSelectByPlaceholder(wrapper, 'Newest first')?.vm.$emit('update:modelValue', 'oldest');
    await findSelectByPlaceholder(wrapper, 'Any time')?.vm.$emit('update:modelValue', 'today');
    await findSelectByPlaceholder(wrapper, 'All projects')?.vm.$emit('update:modelValue', 'project-2');
    await findSelectByPlaceholder(wrapper, 'All users')?.vm.$emit('update:modelValue', 'user-2');
    await findSearchInput(wrapper).setValue('orion');
    await findSelectByPlaceholder(wrapper, 'Any time')?.vm.$emit('update:modelValue', null);
    await wrapper.findComponent(MultiSelect).vm.$emit('update:modelValue', []);

    expect(wrapper.emitted('update:filters')).toEqual([
      [{ types: ['invite'] }],
      [{ sort: 'oldest' }],
      [{ dateRange: 'today' }],
      [{ projectId: 'project-2' }],
      [{ userId: 'user-2' }],
      [{ search: 'orion' }],
      [{ dateRange: 'any' }],
      [{ types: [] }],
    ]);
  });

  it('shows the clear filters action only when filters are active', async () => {
    const wrapper = mountActivityFeed(createFeedProps({ hasActiveFilters: true }));

    await findButton(wrapper, 'Clear filters')?.trigger('click');

    expect(wrapper.emitted('clearFilters')).toHaveLength(1);

    const inactiveWrapper = mountActivityFeed();
    expect(findButton(inactiveWrapper, 'Clear filters')).toBeUndefined();
  });

  it('hides the user filter for the PM role and stretches the remaining labeled controls', () => {
    const wrapper = mountActivityFeed(createFeedProps({ showUserFilter: false }));

    expect(wrapper.findAllComponents(Select)).toHaveLength(3);
    expect(wrapper.find('[aria-labelledby="desktop-activity-user-filter-label"]').exists()).toBe(false);
    expect(wrapper.find('[aria-labelledby="desktop-activity-project-filter-label"]').exists()).toBe(true);

    const labeledRow = wrapper.find('[data-filter-labeled-row]');
    const labeledWrappers = labeledRow.findAll(':scope > div');
    expect(labeledWrappers).toHaveLength(3);
    const labels = labeledWrappers.map(
      (labeledWrapper) => labeledWrapper.find('label').text(),
    );
    expect(labels).toEqual(['Type', 'Date', 'Projects']);
    expect(labeledWrappers.every((labeledWrapper) => labeledWrapper.classes().some(
      (className) => className.startsWith('grow-['),
    ))).toBe(true);
  });

  it('keeps the same leading icon mapping on the remaining labeled selectors for the PM role', () => {
    const wrapper = mountActivityFeed(createFeedProps({ showUserFilter: false }));

    const labeledRow = wrapper.find('[data-filter-labeled-row]');
    const iconWrappers = labeledRow.findAll('.relative');
    expect(iconWrappers).toHaveLength(3);

    const iconsBySelector = [TagIcon, CalendarIcon, FolderIcon];
    const allIcons = [TagIcon, CalendarIcon, FolderIcon, UserIcon];
    iconWrappers.forEach((iconWrapper, index) => {
      const expectedIcon = iconsBySelector[index];
      const wrongIcons = allIcons.filter((icon) => icon !== expectedIcon);

      expect(iconWrapper.findComponent(expectedIcon).exists()).toBe(true);
      wrongIcons.forEach((wrongIcon) => {
        expect(iconWrapper.findComponent(wrongIcon).exists()).toBe(false);
      });
    });

    expect(wrapper.findComponent(UserIcon).exists()).toBe(false);
  });

  it('renders the no-match state with a clear action when filters exclude all rows', async () => {
    const wrapper = mountActivityFeed(
      createFeedProps({ hasActiveFilters: true, matchingCount: 0, rows: [] }),
    );

    expect(wrapper.findAll('button').filter(button => button.text() === 'Clear filters')).toHaveLength(1);
    expect(wrapper.text()).toContain('0 of 5 activities');
    expect(wrapper.text()).toContain('No activities match your filters.');
    expect(wrapper.text()).not.toContain('No recent activity');
    expect(wrapper.find('ul').exists()).toBe(false);

    await findButton(wrapper, 'Clear filters')?.trigger('click');

    expect(wrapper.emitted('clearFilters')).toHaveLength(1);
  });

  it('narrows rows when the type filter changes', async () => {
    const wrapper = mountFilteredFeed();

    await wrapper.findComponent(MultiSelect).vm.$emit('update:modelValue', ['member']);
    await nextTick();

    const rowTexts = wrapper.findAll('li').map((row) => row.text());
    expect(rowTexts).toHaveLength(1);
    expect(rowTexts[0]).toContain('Alex Admin was active in the workspace');
    expect(wrapper.text()).toContain('1 of 5 activities');
  });

  it('narrows rows when the date range filter changes', async () => {
    const wrapper = mountFilteredFeed();

    await findSelectByPlaceholder(wrapper, 'Any time')?.vm.$emit('update:modelValue', 'today');
    await nextTick();

    const rowTexts = wrapper.findAll('li').map((row) => row.text());
    expect(rowTexts).toHaveLength(4);
    expect(rowTexts.join(' ')).not.toContain('Invite sent to pat@example.com');
    expect(wrapper.text()).toContain('4 of 5 activities');
  });

  it('narrows rows when the project filter changes', async () => {
    const wrapper = mountFilteredFeed();

    await findSelectByPlaceholder(wrapper, 'All projects')?.vm.$emit('update:modelValue', 'project-1');
    await nextTick();

    const rowTexts = wrapper.findAll('li').map((row) => row.text());
    expect(rowTexts).toHaveLength(2);
    expect(rowTexts.join(' ')).toContain('2h tracked on Project Orion');
    expect(rowTexts.join(' ')).toContain('Project Orion was updated');
  });

  it('narrows rows when the user filter changes', async () => {
    const wrapper = mountFilteredFeed({
      members: [
        createMember('member-1', 'user-1', 'Alex Admin', 'alex@example.com'),
        createMember('member-2', 'user-2', 'Pat Member', 'pat@example.com'),
      ],
    });

    await findSelectByPlaceholder(wrapper, 'All users')?.vm.$emit('update:modelValue', 'user-1');
    await nextTick();

    let rowTexts = wrapper.findAll('li').map((row) => row.text());
    expect(rowTexts).toHaveLength(1);
    expect(rowTexts[0]).toContain('Alex Admin was active in the workspace');

    await findSelectByPlaceholder(wrapper, 'All users')?.vm.$emit('update:modelValue', 'user-2');
    await nextTick();

    rowTexts = wrapper.findAll('li').map((row) => row.text());
    expect(rowTexts).toHaveLength(1);
    expect(rowTexts[0]).toContain('Invite sent to pat@example.com');
  });

  it('narrows rows case-insensitively when searching', async () => {
    const wrapper = mountFilteredFeed();

    await findSearchInput(wrapper).setValue('ORION');
    await nextTick();

    const rowTexts = wrapper.findAll('li').map((row) => row.text());
    expect(rowTexts).toHaveLength(2);
    expect(rowTexts.join(' ')).toContain('2h tracked on Project Orion');
    expect(rowTexts.join(' ')).toContain('Project Orion was updated');
  });

  it('reorders rows when the sort changes', async () => {
    const wrapper = mountFilteredFeed();

    expect(wrapper.findAll('li')[0].text()).toContain('2h tracked on Project Orion');

    await findSelectByPlaceholder(wrapper, 'Newest first')?.vm.$emit('update:modelValue', 'oldest');
    await nextTick();

    expect(wrapper.findAll('li')[0].text()).toContain(
      'Invite sent to pat@example.com',
    );
    expect(wrapper.findAll('li')[4].text()).toContain('2h tracked on Project Orion');

    await findSelectByPlaceholder(wrapper, 'Newest first')?.vm.$emit('update:modelValue', 'byType');
    await nextTick();

    expect(wrapper.findAll('li')[0].text()).toContain('Invite sent to pat@example.com');
    expect(wrapper.findAll('li')[4].text()).toContain('2h tracked on Billing API');
  });

  it('clears every filter back to defaults from the no-match state', async () => {
    const wrapper = mountFilteredFeed();

    await wrapper.findComponent(MultiSelect).vm.$emit('update:modelValue', ['member']);
    await findSearchInput(wrapper).setValue('nothing-matches-zzz');
    await nextTick();

    expect(wrapper.text()).toContain('No activities match your filters.');

    await findButton(wrapper, 'Clear filters')?.trigger('click');
    await nextTick();

    expect(wrapper.text()).toContain('5 of 5 activities');
    expect(wrapper.text()).not.toContain('No activities match your filters.');
    expect(wrapper.findAll('li')).toHaveLength(5);
    expect(wrapper.findComponent(MultiSelect).props('modelValue')).toEqual([]);
    expect(findSelectByPlaceholder(wrapper, 'Any time')?.props('modelValue')).toBe('any');
    expect(findSelectByPlaceholder(wrapper, 'Newest first')?.props('modelValue')).toBe('newest');
    expect(findButton(wrapper, 'Clear filters')).toBeUndefined();
  });

  it('recovers a PM from a sort-only change through a single clear filters emission', async () => {
    const wrapper = mountFilteredFeed({ showUserFilter: false });
    const feed = wrapper.findComponent(DashboardRecentActivityFeed);

    expect(findButton(wrapper, 'Clear filters')).toBeUndefined();
    expect(
      wrapper.find('[aria-labelledby="desktop-activity-user-filter-label"]').exists(),
    ).toBe(false);

    await findSelectByPlaceholder(wrapper, 'Newest first')?.vm.$emit('update:modelValue', 'oldest');
    await nextTick();

    expect(findButton(wrapper, 'Clear filters')).toBeDefined();
    expect(
      wrapper.find('[aria-labelledby="desktop-activity-user-filter-label"]').exists(),
    ).toBe(false);

    await findButton(wrapper, 'Clear filters')?.trigger('click');
    await nextTick();

    expect(findSelectByPlaceholder(wrapper, 'Newest first')?.props('modelValue')).toBe('newest');
    expect(findButton(wrapper, 'Clear filters')).toBeUndefined();
    expect(
      wrapper.find('[aria-labelledby="desktop-activity-user-filter-label"]').exists(),
    ).toBe(false);

    // The feed owns no API clients, so "no additional requests" means the full
    // emission record holds exactly the sort update and the single clearFilters
    // event; any data fetching stays the parent's concern. The trailing "click"
    // is VTU's native-event recording: the emitted click on the shared
    // ClearFiltersButton bubbles to the feed's root surface. It performs no
    // data operation.
    expect(feed.emitted('update:filters')).toEqual([[{ sort: 'oldest' }]]);
    expect(feed.emitted('clearFilters')).toHaveLength(1);
    expect(Object.keys(feed.emitted())).toEqual([
      'update:filters',
      'clearFilters',
      'click',
    ]);
  });

  it('hides the expand button when filters reduce results to the preview limit', async () => {
    const wrapper = mountFilteredFeed({ activityRows: expandRows });

    expect(wrapper.text()).toContain('View all activity');

    await findSelectByPlaceholder(wrapper, 'All projects')?.vm.$emit('update:modelValue', 'project-1');
    await nextTick();

    expect(wrapper.text()).toContain('2 of 7 activities');
    expect(wrapper.findAll('li')).toHaveLength(2);
    expect(wrapper.text()).not.toContain('View all activity');
  });
});
