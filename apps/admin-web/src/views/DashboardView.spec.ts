import { ref, shallowRef, reactive, nextTick } from 'vue';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import PrimeVue from 'primevue/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ProjectListResponse,
  UserResponse,
  WorkspaceMemberListResponse,
} from '@gitiempo/shared';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';

import type {
  AdminDashboardActivityRow,
  AdminDashboardStatCard,
} from '@/lib/admin-dashboard-view-model';
import type {
  useAdminDashboardActivityFilters as ActivityFiltersFn,
} from '@/composables/dashboard/useAdminDashboardActivityFilters';
import { useAuthStore } from '@/stores/auth';

const dashboardMocks = vi.hoisted(() => ({
  activityOptions: undefined as unknown,
  dataOptions: undefined as unknown as {
    enabled: { value: boolean };
    onError?: CallableFunction;
    role?: { value: UserResponse['role'] | null };
  },
  errorToast: vi.fn(),
  filtersOptions: undefined as {
    activityRows: unknown;
    members?: { value: number[] | undefined };
    projects: unknown;
  } | undefined,
  refresh: vi.fn(),
  toggleActivityRows: vi.fn(),
  updateFilters: vi.fn(),
  clearFilters: vi.fn(),
  activityState: undefined as unknown,
  dataState: undefined as unknown,
  filtersState: undefined as unknown,
}));

vi.mock('@/composables/dashboard/useAdminDashboardData', () => ({
  useAdminDashboardData: (options: typeof dashboardMocks.dataOptions) => {
    dashboardMocks.dataOptions = options;
    return dashboardMocks.dataState;
  },
}));

vi.mock('@/composables/dashboard/useAdminDashboardActivityFilters', async () => {
  const actual = await vi.importActual<{
    useAdminDashboardActivityFilters: typeof ActivityFiltersFn;
  }>('@/composables/dashboard/useAdminDashboardActivityFilters');

  return {
    useAdminDashboardActivityFilters: (
      options: NonNullable<typeof dashboardMocks.filtersOptions>,
    ) => {
      dashboardMocks.filtersOptions = options;
      dashboardMocks.filtersState =
        dashboardMocks.filtersState ??
        actual.useAdminDashboardActivityFilters(
          options as unknown as Parameters<typeof ActivityFiltersFn>[0],
        );

      return dashboardMocks.filtersState;
    },
  };
});

vi.mock('@/composables/dashboard/useAdminDashboardActivity', () => ({
  useAdminDashboardActivity: (options: unknown) => {
    dashboardMocks.activityOptions = options;
    return dashboardMocks.activityState;
  },
}));

vi.mock('@/composables/feedback/useToasts', () => ({
  useToasts: () => ({
    errorToast: dashboardMocks.errorToast,
  }),
}));

import DashboardView from './DashboardView.vue';

const stats: AdminDashboardStatCard[] = [
  { description: '1 tracked today', label: 'Active Members', value: 2 },
  { description: 'Across all projects', label: 'Hours This Week', value: '2h' },
  { description: 'Awaiting acceptance', label: 'Pending Invites', value: 1 },
  { description: '1 added this month', label: 'Active Projects', value: 3 },
];

const activityRows: AdminDashboardActivityRow[] = [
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

const currentUser: UserResponse = {
  avatarUrl: null,
  canViewInvoices: true,
  createdAt: '2026-05-01T10:00:00.000Z',
  displayName: 'Alex Admin',
  email: 'alex@example.com',
  id: '11111111-1111-4111-8111-111111111111',
  role: 'admin',
  updatedAt: '2026-05-01T10:00:00.000Z',
};

const pmUser: UserResponse = { ...currentUser, displayName: 'Pia PM', role: 'pm' };

const workspaceMemberFixtures = [
  { displayName: 'Alex Admin', email: 'alex@example.com', userId: 'user-1' },
  { displayName: 'Pat PM', email: 'pat@example.com', userId: 'user-2' },
] as unknown as WorkspaceMemberListResponse;

function createDashboardState({
  isInitialLoading = false,
  loadError = null,
  loading = false,
  withMembers = true,
  withMemberOptions = false,
}: {
  isInitialLoading?: boolean;
  loadError?: string | null;
  loading?: boolean;
  withMembers?: boolean;
  withMemberOptions?: boolean;
} = {}) {
  const members: WorkspaceMemberListResponse | number[] | undefined = withMembers
    ? withMemberOptions
      ? workspaceMemberFixtures
      : [1, 2, 3]
    : undefined;

  return {
    activityState: {
      activityRows: shallowRef(activityRows),
      hasMoreActivity: ref(false),
      showAllActivity: ref(false),
      toggleActivityRows: dashboardMocks.toggleActivityRows,
    },
    dataState: {
      allActivityRows: shallowRef(activityRows),
      initialLoaded: ref(!isInitialLoading),
      isInitialLoading: ref(isInitialLoading),
      loadError: ref(loadError),
      loading: ref(loading),
      members: ref(members),
      projects: ref<ProjectListResponse>([]),
      refresh: dashboardMocks.refresh,
      stats: shallowRef(stats),
    },
    filtersState: {
      dateRangeOptions: [],
      filters: reactive({
        dateRange: 'any',
        projectId: null,
        search: '',
        sort: 'newest',
        types: [],
        userId: null,
      }),
      filteredRows: shallowRef(activityRows),
      hasActiveFilters: ref(false),
      matchingCount: ref(activityRows.length),
      projectOptions: ref([]),
      sortOptions: [],
      totalCount: ref(activityRows.length),
      typeOptions: [],
      updateFilters: dashboardMocks.updateFilters,
      userOptions: ref([]),
      clearFilters: dashboardMocks.clearFilters,
    },
  };
}

const DashboardPageSkeletonStub = {
  name: 'DashboardPageSkeleton',
  template: '<div data-testid="dashboard-skeleton" />',
};

const DashboardRecentActivityFeedStub = {
  name: 'DashboardRecentActivityFeed',
  props: [
    'canViewAll',
    'dateRangeOptions',
    'expanded',
    'filters',
    'hasActiveFilters',
    'matchingCount',
    'projectOptions',
    'rows',
    'showUserFilter',
    'sortOptions',
    'totalCount',
    'typeOptions',
    'userOptions',
  ],
  emits: ['toggleViewAll', 'update:filters', 'clearFilters'],
  template: `<div data-testid="activity-table">{{ rows.length }} rows | canViewAll={{ canViewAll }} | expanded={{ expanded }} | matching={{ matchingCount }} of {{ totalCount }} | canFilter={{ hasActiveFilters }} | showUserFilter={{ showUserFilter }}<button data-testid="toggle-activity" @click="$emit('toggleViewAll')">toggle</button><button data-testid="update-activity-filters" @click="$emit('update:filters', { types: ['member'] })">filter</button><button data-testid="select-activity-user" @click="$emit('update:filters', { userId: 'user-1' })">user</button><button data-testid="select-activity-project" @click="$emit('update:filters', { projectId: 'project-1' })">project</button><button data-testid="clear-activity-filters" @click="$emit('clearFilters')">clear</button></div>`,
};

function mountDashboardView(role: UserResponse['role'] = 'admin') {
  const pinia = createPinia();
  setActivePinia(pinia);

  const authStore = useAuthStore(pinia);
  authStore.accessToken = 'access-token';
  authStore.profile = role === 'admin' ? currentUser : pmUser;

  return mount(DashboardView, {
    global: {
      plugins: [pinia, [PrimeVue, giTiempoPrimeVueOptions]],
      stubs: {
        DashboardPageSkeleton: DashboardPageSkeletonStub,
        DashboardRecentActivityFeed: DashboardRecentActivityFeedStub,
      },
    },
  });
}

function setState(state: ReturnType<typeof createDashboardState>): void {
  dashboardMocks.activityState = state.activityState;
  dashboardMocks.dataState = state.dataState;
  dashboardMocks.filtersState = state.filtersState;
}

describe('DashboardView', () => {
  beforeEach(() => {
    dashboardMocks.errorToast.mockClear();
    dashboardMocks.refresh.mockClear();
    dashboardMocks.toggleActivityRows.mockClear();
    dashboardMocks.updateFilters.mockClear();
    dashboardMocks.clearFilters.mockClear();
    setState(createDashboardState());
  });

  it('renders the page skeleton during the first dashboard load', () => {
    setState(createDashboardState({ isInitialLoading: true, loading: true }));

    const wrapper = mountDashboardView();

    expect(wrapper.find('[data-testid="dashboard-skeleton"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('Workspace overview with key metrics');
  });

  it('renders request failures separately with retry', async () => {
    setState(createDashboardState({ loadError: 'No scope' }));

    const wrapper = mountDashboardView();

    expect(wrapper.text()).toContain('Failed to load dashboard');
    expect(wrapper.text()).toContain('No scope');

    dashboardMocks.refresh.mockClear();
    await wrapper.get('button').trigger('click');

    expect(dashboardMocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('renders four stat cards and the activity table without a duplicated content header', () => {
    const wrapper = mountDashboardView();

    expect(wrapper.text()).not.toContain(
      'Workspace overview with key metrics and recent activity.',
    );
    expect(wrapper.text()).toContain('Active Members');
    expect(wrapper.text()).toContain('Hours This Week');
    expect(wrapper.text()).toContain('Pending Invites');
    expect(wrapper.text()).toContain('Active Projects');
    expect(wrapper.get('[data-testid="activity-table"]').text()).toContain('1 rows');
  });

  it('passes auth gate state and dashboard load failures to standard error toasts', () => {
    mountDashboardView();

    expect(dashboardMocks.dataOptions.enabled.value).toBe(true);
    expect(dashboardMocks.dataOptions.role?.value).toBe('admin');

    const error = new Error('No scope');
    dashboardMocks.dataOptions.onError?.('No scope', error, 'load-dashboard');

    expect(dashboardMocks.errorToast).toHaveBeenCalledWith('No scope', {
      error,
      logContext: { action: 'load-dashboard', feature: 'dashboard' },
    });
  });

  it('wires dashboard data into the activity filter composable', () => {
    const state = createDashboardState();
    setState(state);

    mountDashboardView();

    expect(dashboardMocks.filtersOptions).toEqual({
      activityRows: state.dataState.allActivityRows,
      members: state.dataState.members,
      projects: state.dataState.projects,
    });
  });

  it('passes the filter composable results into the activity preview composable', () => {
    const state = createDashboardState();
    setState(state);

    mountDashboardView();

    expect(dashboardMocks.activityOptions).toEqual({
      filteredRows: state.filtersState.filteredRows,
    });
  });

  it('passes filter state and counts to the activity feed with a visible user filter', () => {
    const state = createDashboardState();
    state.filtersState.hasActiveFilters = ref(true);
    state.filtersState.matchingCount = ref(1);
    state.filtersState.totalCount = ref(15);
    setState(state);

    const wrapper = mountDashboardView();

    expect(wrapper.get('[data-testid="activity-table"]').text()).toContain(
      'matching=1 of 15',
    );
    expect(wrapper.get('[data-testid="activity-table"]').text()).toContain(
      'canFilter=true',
    );
    expect(wrapper.get('[data-testid="activity-table"]').text()).toContain(
      'showUserFilter=true',
    );
  });

  it('hides the user filter when member data is unavailable for the PM role', () => {
    setState(createDashboardState({ withMembers: false }));

    const wrapper = mountDashboardView('pm');

    expect(
      wrapper.get('[data-testid="activity-table"]').text(),
    ).toContain('showUserFilter=false');
    expect(dashboardMocks.filtersOptions?.members?.value).toBeUndefined();
  });

  it('clears stale user and project filters when a workspace switch stops providing member data', async () => {
    const state = createDashboardState({ withMemberOptions: true });
    state.dataState.projects = ref([
      { id: 'project-1', name: 'Project Orion' },
      { id: 'project-2', name: 'Billing API' },
    ] as unknown as ProjectListResponse);
    setState(state);
    dashboardMocks.filtersState = undefined;

    const wrapper = mountDashboardView();
    const feed = wrapper.get('[data-testid="activity-table"]');

    await feed.get('[data-testid="select-activity-user"]').trigger('click');
    await feed.get('[data-testid="select-activity-project"]').trigger('click');

    const filters = (
      dashboardMocks.filtersState as {
        filters: { projectId: string | null; userId: string | null };
      }
    ).filters;
    expect(filters.userId).toBe('user-1');
    expect(filters.projectId).toBe('project-1');
    expect(feed.text()).toContain('canFilter=true');
    expect(feed.text()).toContain('showUserFilter=true');

    useAuthStore().profile = pmUser;
    state.dataState.members.value = undefined;
    state.dataState.projects.value = [
      { id: 'project-9', name: 'New Workspace Project' },
    ] as unknown as ProjectListResponse;

    await nextTick();

    expect(filters.userId).toBe(null);
    expect(filters.projectId).toBe(null);
    expect(feed.text()).toContain('canFilter=false');
    expect(feed.text()).toContain('showUserFilter=false');
  });

  it('passes the view-all activity state and toggle action to the activity table', async () => {
    const state = createDashboardState();
    state.activityState.hasMoreActivity = ref(true);
    state.activityState.showAllActivity = ref(false);
    setState(state);

    const wrapper = mountDashboardView();
    const feed = wrapper.get('[data-testid="activity-table"]');

    expect(feed.text()).toContain('canViewAll=true');
    expect(feed.text()).toContain('expanded=false');

    await feed.get('[data-testid="toggle-activity"]').trigger('click');

    expect(dashboardMocks.toggleActivityRows).toHaveBeenCalledTimes(1);
  });

  it('relays filter updates and clear filters to the filter composable', async () => {
    const wrapper = mountDashboardView();
    const feed = wrapper.get('[data-testid="activity-table"]');

    await feed.get('[data-testid="update-activity-filters"]').trigger('click');
    await feed.get('[data-testid="clear-activity-filters"]').trigger('click');

    expect(dashboardMocks.updateFilters).toHaveBeenCalledWith({ types: ['member'] });
    expect(dashboardMocks.clearFilters).toHaveBeenCalledTimes(1);
  });
});
