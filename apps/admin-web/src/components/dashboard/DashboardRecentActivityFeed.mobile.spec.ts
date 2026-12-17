import { mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import MultiSelect from 'primevue/multiselect';
import Select from 'primevue/select';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as WebShared from '@gitiempo/web-shared';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';

import type { AdminDashboardActivityFilterOption } from '@/composables/dashboard/useAdminDashboardActivityFilters';
import type {
  AdminDashboardActivityDateRangePreset,
  AdminDashboardActivitySortMode,
} from '@/constants/admin-dashboard';
import type {
  AdminDashboardActivityRow,
  AdminDashboardActivityType,
} from '@/lib/admin-dashboard-view-model';
import DashboardRecentActivityFeed from './DashboardRecentActivityFeed.vue';

type FeedProps = InstanceType<typeof DashboardRecentActivityFeed>['$props'];

vi.mock('@gitiempo/web-shared', async (importOriginal) => {
  const actual = await importOriginal<typeof WebShared>();
  const { ref: createRef } = await import('vue');

  return {
    ...actual,
    useIsMobileViewport: () => createRef(true),
  };
});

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

const rows: AdminDashboardActivityRow[] = [
  {
    activity: '2h tracked on Project Orion',
    id: 'time:project-1:orion',
    occurredAt: '2026-05-13T11:42:00.000Z',
    projectId: 'project-1',
    projectName: 'Project Orion',
    timeLabel: '18 min ago',
    timestamp: new Date('2026-05-13T11:42:00.000Z').getTime(),
    type: 'time',
    typeLabel: 'Time',
  },
  {
    activity: 'Alex Admin was active in the workspace',
    id: 'member:1:last-active',
    occurredAt: '2026-05-13T11:58:00.000Z',
    timeLabel: '2 min ago',
    timestamp: new Date('2026-05-13T11:58:00.000Z').getTime(),
    type: 'member',
    typeLabel: 'Member',
  },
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

function createFeedProps(overrides: Partial<FeedProps> = {}): FeedProps {
  return {
    canViewAll: false,
    dateRangeOptions,
    expanded: false,
    filters: {
      dateRange: 'any',
      projectId: null,
      search: '',
      sort: 'newest',
      types: [],
      userId: null,
    },
    hasActiveFilters: false,
    matchingCount: 2,
    projectOptions: [{ label: 'Project Orion', value: 'project-1' }],
    rows,
    showUserFilter: true,
    sortOptions,
    totalCount: 2,
    typeOptions,
    userOptions: [{ label: 'Alex Admin', value: 'user-1' }],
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
            el.setAttribute('data-tooltip', String(binding.value));
          },
        },
      },
      plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
    },
  });
}

function findCountRow(wrapper: ReturnType<typeof mount>) {
  return wrapper
    .findAll('div')
    .find((element) => element.classes().includes('justify-between'));
}

function findButton(wrapper: ReturnType<typeof mount>, text: string) {
  return wrapper.findAll('button').find((button) => button.text() === text);
}

const adaptiveGridClass = 'grid-cols-[repeat(auto-fit,minmax(170px,1fr))]';

function findAdaptiveGrids(wrapper: ReturnType<typeof mount>) {
  return wrapper
    .findAll('.grid')
    .filter((grid) => grid.classes().includes(adaptiveGridClass));
}

interface MobilePt {
  label?: { class?: string };
  option?: { class?: string };
  root?: { class?: string };
}

describe('DashboardRecentActivityFeed mobile layout', () => {
  beforeEach(() => {
    mockMatchMedia();
  });

  it('stacks filters vertically with a label above every control', () => {
    const wrapper = mountActivityFeed();

    const labels = wrapper
      .findAll('label')
      .map((label) => label.text().trim());
    expect(labels).toEqual(['Search', 'Type', 'Date range', 'Sort', 'Project', 'User']);
    expect(
      wrapper.findAll('label').every((label) => label.classes().includes('text-text-muted')),
    ).toBe(true);

    expect(wrapper.findAll('li').length).toBe(2);
    expect(wrapper.text()).toContain('2 of 2 activities');
  });

  it('pairs date+sort and project+user in adaptive auto-fit grids', () => {
    const wrapper = mountActivityFeed();

    const grids = findAdaptiveGrids(wrapper);
    expect(grids).toHaveLength(2);
    expect(grids.every((grid) => grid.classes().includes('gap-3'))).toBe(true);

    expect(grids[0].text()).toContain('Date range');
    expect(grids[0].text()).toContain('Sort');
    expect(grids[1].text()).toContain('Project');
    expect(grids[1].text()).toContain('User');
  });

  it('keeps search and type controls full width at the shared control height', () => {
    const wrapper = mountActivityFeed();

    const searchInput = wrapper.find('#mobile-activity-search-filter');
    expect(searchInput.classes()).toContain('w-full');
    expect(searchInput.classes()).toContain('h-[38px]');

    const multiSelectPt = wrapper.findComponent(MultiSelect).props('pt') as MobilePt;
    expect(multiSelectPt.root?.class).toContain('w-full');
    expect(multiSelectPt.root?.class).toContain('h-[38px]');
    expect(multiSelectPt.root?.class).toContain('overflow-hidden');
    expect(multiSelectPt.label?.class).toContain('truncate');
    expect(wrapper.findAllComponents(Select)).toHaveLength(4);
  });

  it('shows a summary label instead of chips when multiple types are selected on mobile', () => {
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
        matchingCount: 2,
      }),
    );

    expect(wrapper.find('.p-multiselect-label').text()).toContain('4 types selected');
    expect(wrapper.find('.p-multiselect-chip-item').exists()).toBe(false);
    expect(wrapper.find('.p-chip-remove-icon').exists()).toBe(false);
    expect(wrapper.find('.p-multiselect-clear-icon').exists()).toBe(true);

    const multiSelectPt = wrapper.findComponent(MultiSelect).props('pt') as MobilePt;
    expect(multiSelectPt.root?.class).toContain('h-[38px]');
    expect(multiSelectPt.root?.class).toContain('overflow-hidden');
    expect(multiSelectPt.label?.class).toContain('truncate');
  });

  it('hides the user filter for the PM role and gives the project filter a full row', () => {
    const wrapper = mountActivityFeed(
      createFeedProps({ showUserFilter: false, userOptions: [] }),
    );

    const labels = wrapper.findAll('label').map((label) => label.text().trim());
    expect(labels).toEqual(['Search', 'Type', 'Date range', 'Sort', 'Project']);
    expect(wrapper.findAllComponents(Select)).toHaveLength(3);
    expect(findAdaptiveGrids(wrapper)).toHaveLength(1);
  });

  it('names every filter combobox from its visible label through aria-labelledby', () => {
    const wrapper = mountActivityFeed();

    const comboboxes = wrapper.findAll('[role="combobox"]');
    expect(comboboxes).toHaveLength(5);

    const namedByLabels = comboboxes.map((combobox) => {
      const labelId = combobox.attributes('aria-labelledby');
      expect(labelId).toBeDefined();

      return wrapper.find(`#${labelId}`).text().trim();
    });

    expect(namedByLabels).toEqual(['Type', 'Date range', 'Sort', 'Project', 'User']);
  });

  it('keeps one reset in the count row when no activities match', () => {
    const wrapper = mountActivityFeed(createFeedProps({ hasActiveFilters: true, matchingCount: 0, rows: [] }));
    expect(wrapper.findAll('button').filter(button => button.text() === 'Clear filters')).toHaveLength(1);
    expect(findCountRow(wrapper)?.text()).toContain('Clear filters');
  });

  it('renders the result count and clear filters in a horizontal row', async () => {
    const wrapper = mountActivityFeed(createFeedProps({ hasActiveFilters: true }));

    const countRow = findCountRow(wrapper);
    expect(countRow?.classes()).toContain('items-center');

    const statusRegion = countRow?.find('[role="status"]');
    expect(statusRegion?.exists()).toBe(true);
    expect(statusRegion?.text()).toContain('2 of 2 activities');

    expect(countRow?.text()).toContain('Clear filters');

    const clearButton = countRow
      ?.findAll('button')
      .find((button) => button.text() === 'Clear filters');
    expect(clearButton?.classes()).toContain('min-h-[44px]');

    await clearButton?.trigger('click');

    expect(wrapper.emitted('clearFilters')).toHaveLength(1);

    const wrapperWithoutFilters = mountActivityFeed();
    expect(findButton(wrapperWithoutFilters, 'Clear filters')).toBeUndefined();
  });

  it('uses 44px touch heights for dropdown option rows on mobile', () => {
    const wrapper = mountActivityFeed();

    const selectPt = wrapper.findAllComponents(Select)[0].props('pt') as MobilePt;
    expect(selectPt.option?.class).toContain('min-h-[44px]');

    const multiSelectPt = wrapper.findComponent(MultiSelect).props('pt') as MobilePt;
    expect(multiSelectPt.option?.class).toContain('min-h-[44px]');
  });
});
