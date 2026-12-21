import { computed, defineComponent, ref, toValue, type MaybeRefOrGetter, type Ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import Dialog from 'primevue/dialog';
import DatePicker from 'primevue/datepicker';
import PrimeVue from 'primevue/config';
import ConfirmationService from 'primevue/confirmationservice';
import type * as VueRouter from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CreateInvoiceInput,
  InvoiceDefaultsResponse,
  InvoiceListItem,
  InvoiceListQuery,
  InvoiceListResponse,
  InvoiceResponse,
  InvoiceStatsResponse,
  ProjectResponse,
} from '@gitiempo/shared';
import type * as WebShared from '@gitiempo/web-shared';
import { getErrorMessage } from '@gitiempo/web-shared';
import { ApiError } from '@gitiempo/web-shared/http';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';

import type * as InvoicesData from '@/composables/invoices/useInvoicesData';
import { routeNames } from '@/constants/routes';
import { createTestQueryPlugin } from '@/test/query-client';
import { useAuthStore } from '@/stores/auth';
import { adminProjectsClient } from '@/services/admin-projects-client';

import InvoiceMoveToolbar from '@/components/invoices/InvoiceMoveToolbar.vue';
import InvoicesTable from '@/components/invoices/InvoicesTable.vue';
import InvoicesView from './InvoicesView.vue';

const mobileViewportMock = vi.hoisted(() => ({
  ref: null as { value: boolean } | null,
}));

const testMocks = vi.hoisted(() => ({
  createInvoice: vi.fn(),
  deleteGroup: vi.fn(),
  errorToast: vi.fn(),
  getInvoiceDefaults: vi.fn(),
  getInvoiceStats: vi.fn(),
  listGroups: vi.fn(),
  listInvoices: vi.fn(),
  moveInvoices: vi.fn(),
  refetch: vi.fn(),
  requireConfirmation: vi.fn(),
  routerPush: vi.fn(),
  successToast: vi.fn(),
  useInvoicesData: vi.fn(),
  useInvoiceCreate: vi.fn(),
}));

vi.mock('@/services/admin-invoices-client', () => ({
  adminInvoicesClient: {
    deleteGroup: testMocks.deleteGroup,
    getInvoiceDefaults: testMocks.getInvoiceDefaults,
    getInvoiceStats: testMocks.getInvoiceStats,
    listGroups: testMocks.listGroups,
    listInvoices: testMocks.listInvoices,
    moveInvoices: testMocks.moveInvoices,
  },
}));

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof VueRouter>();

  return {
    ...actual,
    useRouter: () => ({ push: testMocks.routerPush }),
  };
});

vi.mock('@gitiempo/web-shared', async (importOriginal) => {
  const actual = await importOriginal<typeof WebShared>();
  const { ref } = await import('vue');

  mobileViewportMock.ref = ref(false);

  return {
    ...actual,
    useIsMobileViewport: () => mobileViewportMock.ref,
  };
});

vi.mock('@/services/admin-projects-client', () => ({
  adminProjectsClient: {
    listProjects: vi.fn().mockResolvedValue([
      { id: '11111111-1111-4111-8111-111111111111', name: 'Project Orion' },
    ]),
  },
}));

vi.mock('@/composables/feedback/useToasts', () => ({
  useToasts: () => ({
    errorToast: testMocks.errorToast,
    successToast: testMocks.successToast,
  }),
}));

vi.mock('@/composables/feedback/useConfirmation', () => ({
  useConfirmation: () => ({
    dismissConfirmation: vi.fn(),
    requireConfirmation: testMocks.requireConfirmation,
  }),
}));

vi.mock('@/composables/invoices/useInvoicesData', () => ({
  useInvoicesData: testMocks.useInvoicesData,
}));

vi.mock('@/composables/invoices/useInvoiceCreate', () => ({
  useInvoiceCreate: testMocks.useInvoiceCreate,
}));

const workspaceId = '44444444-4444-4444-8444-444444444444';
const projectId = '11111111-1111-4111-8111-111111111111';
const invoiceId = '22222222-2222-4222-8222-222222222222';
const userId = '33333333-3333-4333-8333-333333333333';

type WorkspaceRoleFixture = 'admin' | 'pm';

interface InvoicesDataComposableOptions {
  enabled?: MaybeRefOrGetter<boolean>;
  onError?: (message: string, error: unknown, action: string) => void;
  query?: MaybeRefOrGetter<Partial<InvoiceListQuery>>;
  scope?: unknown;
}

interface InvoiceCreateComposableOptions {
  onError?: (message: string, error: unknown, action: string) => void;
  onSuccess?: () => void;
}

interface InvoiceCreateMutationState {
  createInvoice: (input: CreateInvoiceInput) => Promise<InvoiceResponse>;
  isCreating: Ref<boolean>;
}

interface StubbedInvoicesData {
  initialLoaded: boolean;
  invoices: InvoiceListResponse | undefined;
  loadError: Error | null;
  stats: InvoiceStatsResponse | undefined;
}

let invoicesDataRefs!: {
  initialLoaded: Ref<boolean>;
  invoices: Ref<InvoiceListResponse | undefined>;
  loadError: Ref<Error | null>;
  stats: Ref<InvoiceStatsResponse | undefined>;
};

let lastInvoicesDataOptions: InvoicesDataComposableOptions | null = null;
let createMutationState: InvoiceCreateMutationState | null = null;

function createProfile(role: WorkspaceRoleFixture) {
  return {
    avatarUrl: null,
    canViewInvoices: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    displayName: 'Alex Admin',
    email: 'alex@example.com',
    id: userId,
    role,
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function createInvoiceDefaultsFixture(
  overrides: Partial<InvoiceDefaultsResponse> = {},
): InvoiceDefaultsResponse {
  return {
    currency: 'EUR',
    defaultHourlyRate: 90,
    timeRoundingStepMinutes: 1,
    ...overrides,
  };
}

function createProjectFixture(): ProjectResponse {
  return {
    accessScope: 'project',
    capabilities: { canManageTasks: true },
    color: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    defaultBillableForTasks: true,
    description: null,
    id: projectId,
    isActive: true,
    members: [],
    name: 'Project Orion',
    source: 'manual',
    referenceProvenance: null,
    timeRoundingStepMinutes: null,
    trackingMode: 'managed',
    totalSeconds: 3600,
    updatedAt: '2026-01-01T00:00:00.000Z',
    visibility: 'public',
    workspaceId,
  };
}

function createInvoiceItem(
  overrides: Partial<InvoiceListItem> = {},
): InvoiceListItem {
  return {
    createdAt: '2026-05-01T10:00:00.000Z',
    createdBy: userId,
    createdByName: 'Alex Admin',
    currency: 'USD',
    dateFrom: '2026-04-01',
    dateTo: '2026-04-30',
    discountPercent: 0,
    hourlyRate: 80,
    id: invoiceId,
    notes: null,
    project: { id: projectId, name: 'Project Orion' },
    projectId,
    roundingStepMinutes: 1,
    status: 'draft',
    timeEntryCount: 2,
    title: 'April 2026 — Backend',
    totalAmount: 1000,
    totalHours: 12.5,
    updatedAt: '2026-05-01T10:00:00.000Z',
    workspaceId,
    ...overrides,
  };
}

function createInvoiceResponse(
  overrides: Partial<InvoiceResponse> = {},
): InvoiceResponse {
  return {
    timeDisplayMode: 'entries',
    createdAt: '2026-05-01T10:00:00.000Z',
    createdBy: userId,
    createdByName: 'Alex Admin',
    currency: 'USD',
    dateFrom: '2026-04-01',
    dateTo: '2026-04-30',
    discountPercent: 0,
    hourlyRate: 80,
    id: invoiceId,
    notes: null,
    project: { id: projectId, name: 'Project Orion' },
    projectId,
    roundingStepMinutes: 1,
    status: 'draft',
    timeEntries: [],
    timeEntryCount: 0,
    title: 'April 2026 — Backend',
    totalAmount: 1000,
    totalHours: 12.5,
    updatedAt: '2026-05-01T10:00:00.000Z',
    workspaceId,
    ...overrides,
  };
}

function createListResponse(items: InvoiceListItem[]): InvoiceListResponse {
  return {
    items,
    meta: {
      limit: 20,
      page: 1,
      total: items.length,
      totalPages: items.length > 0 ? 1 : 0,
    },
  };
}

function createStatsResponse(
  overrides: Partial<InvoiceStatsResponse> = {},
): InvoiceStatsResponse {
  return {
    byStatus: { draft: 2, sent: 1, paid: 3 },
    thisMonth: {
      currency: 'USD',
      invoiceCount: 2,
      projectCount: 2,
      totalAmount: 2500,
    },
    ...overrides,
  };
}

function stubInvoicesData(data: StubbedInvoicesData): void {
  invoicesDataRefs.initialLoaded.value = data.initialLoaded;
  invoicesDataRefs.invoices.value = data.invoices;
  invoicesDataRefs.loadError.value = data.loadError;
  invoicesDataRefs.stats.value = data.stats;
}

function createLoadedInvoicesData(
  items: InvoiceListItem[] = [createInvoiceItem()],
): StubbedInvoicesData {
  return {
    initialLoaded: true,
    invoices: createListResponse(items),
    loadError: null,
    stats: createStatsResponse(),
  };
}

function setMobileViewport(value: boolean): void {
  if (!mobileViewportMock.ref) throw new Error('ref not set');

  mobileViewportMock.ref.value = value;
}

function getCapturedQueryValue(): Partial<InvoiceListQuery> {
  const query = lastInvoicesDataOptions?.query;

  if (!query) throw new Error('query not defined');

  return toValue(query);
}

const ListPaginationStub = {
  name: 'ListPagination',
  emits: ['update:page'],
  props: {
    currentPage: { type: Number, required: true },
    rowsPerPage: { type: Number, required: true },
    totalRecords: { type: Number, required: true },
    disabled: { type: Boolean, default: false },
    alwaysShow: { type: Boolean, default: false },
  },
  template: `
    <div data-testid="invoices-table-paginator">
      page={{ currentPage }}
      <button
        data-testid="invoices-page-2-intent"
        @click="$emit('update:page', 2)"
      >Page 2</button>
    </div>
  `,
};

const InvoicesTableStub = {
  name: 'InvoicesTable',
  emits: [
    'clear-filters',
    'create-invoice',
    'row-click',
    'update:filters',
  ],
  props: {
    hasActiveFilters: Boolean,
    emptyDescription: { type: String, required: true },
    filterOptions: { type: Object, required: true },
    filters: { type: Object, required: true },
    isMobileViewport: { type: Boolean, required: true },
    loading: { type: Boolean, required: true },
    rows: { type: Array, required: true },
  },
  template: `
    <div data-testid="invoices-table">
      <slot name="error" />
      {{ rows.length }} rows | loading={{ loading }} | search={{ filters.search }}
      <span
        v-if="isMobileViewport"
        data-testid="invoices-table-mobile-branch"
      />
      <span
        v-else
        data-testid="invoices-table-desktop-branch"
      />
      <button
        v-if="rows[0]"
        data-testid="invoices-row-open"
        @click="$emit('row-click', rows[0].id)"
      >
        {{ rows[0].title }}
      </button>
      <button
        data-testid="invoices-search-intent"
        @click="$emit('update:filters', { search: 'orion' })"
      />
      <button
        data-testid="invoices-project-filter-intent"
        @click="$emit('update:filters', { projectId: 'project-1' })"
      />
      <button
        data-testid="invoices-project-clear-intent"
        @click="$emit('update:filters', { projectId: null })"
      />
      <button
        data-testid="invoices-status-filter-intent"
        @click="$emit('update:filters', { status: 'paid' })"
      />
      <button
        data-testid="invoices-status-clear-intent"
        @click="$emit('update:filters', { status: null })"
      />
      <button
        data-testid="invoices-date-filter-intent"
        @click="$emit('update:filters', { dateFrom: '2026-04-01', dateTo: '2026-04-30' })"
      />
      <button
        data-testid="invoices-date-clear-intent"
        @click="$emit('update:filters', { dateFrom: null, dateTo: null })"
      />
      <button
        data-testid="invoices-create-intent"
        @click="$emit('create-invoice')"
      />
    </div>
  `,
};

// Mirrors the real dialog contract: submits through the injected mutation,
// emits `created` + closes on success, and keeps the form open on failure.
const InvoiceCreateDialogStub = defineComponent({
  name: 'InvoiceCreateDialog',
  props: {
    createMutation: { type: Object, required: true },
    isAdmin: { type: Boolean, required: true },
    projects: { type: Array, required: true },
    scope: { type: Object, required: true },
    visible: { type: Boolean, required: true },
    workspaceCurrency: { type: String, default: null },
    workspaceRoundingStepMinutes: { type: Number, default: null },
  },
  emits: ['created', 'update:visible'],
  methods: {
    async submit(): Promise<void> {
      let invoice: InvoiceResponse;

      try {
        invoice = await this.createMutation.createInvoice({
          dateFrom: '2026-04-01',
          dateTo: '2026-04-30',
          title: 'Stub invoice',
        });
      } catch {
        return;
      }

      this.$emit('created', invoice);
      this.$emit('update:visible', false);
    },
  },
  template: `
    <div
      data-testid="invoice-create-dialog"
      :data-workspace-currency="workspaceCurrency"
      :data-workspace-rounding-step-minutes="workspaceRoundingStepMinutes"
    >
      visible={{ visible }}
      <button
        data-testid="invoice-create-submit"
        @click="submit"
      />
    </div>
  `,
});

function mountInvoicesView(
  options: { role?: WorkspaceRoleFixture; realTable?: boolean; realPagination?: boolean } = {},
) {
  const pinia = createPinia();
  setActivePinia(pinia);

  const authStore = useAuthStore(pinia);
  authStore.accessToken = 'access-token';
  authStore.profile = createProfile(options.role ?? 'admin');

  return mount(InvoicesView, {
    global: {
      directives: { tooltip: {} },
      plugins: [pinia, ConfirmationService, [PrimeVue, giTiempoPrimeVueOptions], createTestQueryPlugin()],
      stubs: {
        InvoiceCreateDialog: InvoiceCreateDialogStub,
        InvoicesTable: options.realTable ? false : InvoicesTableStub,
        RouterLink: true,
        Teleport: true,
        ListPagination: options.realPagination ? false : ListPaginationStub,
      },
    },
  });
}

describe('InvoicesView', () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() })));
    testMocks.listGroups.mockResolvedValue({ groups: [], allCount: 0, ungroupedCount: 0 });
    testMocks.moveInvoices.mockResolvedValue(undefined);
    testMocks.createInvoice.mockReset();
    testMocks.errorToast.mockReset();
    testMocks.getInvoiceDefaults.mockReset();
    testMocks.refetch.mockReset();
    testMocks.routerPush.mockReset();
    testMocks.successToast.mockReset();
    testMocks.useInvoicesData.mockReset();
    testMocks.useInvoiceCreate.mockReset();

    testMocks.getInvoiceDefaults.mockResolvedValue(
      createInvoiceDefaultsFixture(),
    );

    invoicesDataRefs = {
      initialLoaded: ref(false),
      invoices: ref<InvoiceListResponse | undefined>(undefined),
      loadError: ref<Error | null>(null),
      stats: ref<InvoiceStatsResponse | undefined>(undefined),
    };
    lastInvoicesDataOptions = null;
    createMutationState = null;
    setMobileViewport(false);

    testMocks.refetch.mockResolvedValue(undefined);

    testMocks.useInvoicesData.mockImplementation(
      (options: InvoicesDataComposableOptions) => {
        lastInvoicesDataOptions = options;

        return {
          initialLoaded: invoicesDataRefs.initialLoaded,
          invoices: invoicesDataRefs.invoices,
          invoicesLoading: computed(() => !invoicesDataRefs.initialLoaded.value && !invoicesDataRefs.loadError.value),
          loadError: invoicesDataRefs.loadError,
          refetch: testMocks.refetch,
          stats: invoicesDataRefs.stats,
          statsLoading: ref(false),
        };
      },
    );

    testMocks.useInvoiceCreate.mockImplementation(
      (options: InvoiceCreateComposableOptions): InvoiceCreateMutationState => {
        const mutationState = {
          createInvoice: async (
            input: CreateInvoiceInput,
          ): Promise<InvoiceResponse> => {
            try {
              const invoice = await testMocks.createInvoice(input);
              options.onSuccess?.();
              return invoice;
            } catch (error) {
              options.onError?.(
                getErrorMessage(error),
                error,
                'create-invoice',
              );
              throw error;
            }
          },
          isCreating: ref(false),
        };
        createMutationState = mutationState;

        return mutationState;
      },
    );

    testMocks.createInvoice.mockResolvedValue(createInvoiceResponse());

    stubInvoicesData(createLoadedInvoicesData());
  });

  it('keeps the same table and its filters mounted during initial loading', async () => {
    stubInvoicesData({ initialLoaded: false, invoices: undefined, loadError: null, stats: undefined });
    const wrapper = mountInvoicesView();
    const table = wrapper.getComponent({ name: 'InvoicesTable' });
    expect(table.props('loading')).toBe(true);
    await wrapper.get('[data-testid="invoices-search-intent"]').trigger('click');
    stubInvoicesData(createLoadedInvoicesData());
    await flushPromises();
    expect(wrapper.getComponent({ name: 'InvoicesTable' }).vm).toBe(table.vm);
    expect(table.props('loading')).toBe(false);
    expect(table.props('filters')).toMatchObject({ search: 'orion' });
  });

  it('clears the filters of an empty search while retaining the selected group', async () => {
    testMocks.listGroups.mockResolvedValue({ groups: [{ id: 'group-1', name: 'Retainers', count: 1 }], allCount: 1, ungroupedCount: 0 });
    const wrapper = mountInvoicesView();
    await flushPromises();
    await wrapper.findAll('button').find(button => button.text().includes('Retainers'))!.trigger('click');
    const table = wrapper.getComponent({ name: 'InvoicesTable' });
    await wrapper.get('[data-testid="invoices-search-intent"]').trigger('click');
    expect(getCapturedQueryValue()).toMatchObject({ groupId: 'group-1', search: 'orion' });
    table.vm.$emit('clear-filters');
    await flushPromises();
    expect(getCapturedQueryValue()).toMatchObject({ groupId: 'group-1', page: 1, search: undefined });
  });

  it('refreshes All invoices without requesting the deleted group again', async () => {
    const groupId = 'group-1';
    const { useInvoicesData } = await vi.importActual<typeof InvoicesData>(
      '@/composables/invoices/useInvoicesData',
    );
    testMocks.useInvoicesData.mockImplementationOnce(useInvoicesData);
    testMocks.getInvoiceStats.mockResolvedValue(createStatsResponse());
    testMocks.listGroups.mockResolvedValue({
      groups: [{ id: groupId, name: 'Retainers', count: 1 }],
      allCount: 1,
      ungroupedCount: 0,
    });
    testMocks.listInvoices.mockResolvedValue(createListResponse([createInvoiceItem()]));
    testMocks.deleteGroup.mockImplementationOnce(async () => {
      testMocks.listInvoices.mockClear();
      testMocks.listInvoices.mockImplementation(async (query: Partial<InvoiceListQuery>) => {
        if (query.groupId === groupId) {
          throw new ApiError('Group not found', { status: 404 });
        }
        return createListResponse([createInvoiceItem()]);
      });
      testMocks.listGroups.mockResolvedValue({ groups: [], allCount: 1, ungroupedCount: 1 });
    });
    testMocks.requireConfirmation.mockImplementationOnce(
      (_message, _header, _label, accept: () => Promise<void>) => accept(),
    );
    const wrapper = mountInvoicesView();

    try {
      await vi.waitFor(() => expect(wrapper.text()).toContain('Retainers'));
      await wrapper
        .findAll('button')
        .find(button => button.text().includes('Retainers'))!
        .trigger('click');
      await vi.waitFor(() =>
        expect(testMocks.listInvoices).toHaveBeenCalledWith(expect.objectContaining({ groupId })),
      );
      await wrapper.get('button[aria-label="Delete group"]').trigger('click');

      await vi.waitFor(() => {
        expect(testMocks.deleteGroup).toHaveBeenCalledWith(groupId);
        const allInvoices = wrapper.findAll('button').find(button => button.text().includes('All invoices'));
        expect(allInvoices?.attributes('aria-pressed')).toBe('true');
        expect(wrapper.text()).not.toContain('Retainers');
        expect(testMocks.listInvoices).toHaveBeenCalledWith(
          expect.objectContaining({ groupId: undefined, page: 1 }),
        );
      });
      expect(testMocks.listInvoices).not.toHaveBeenCalledWith(expect.objectContaining({ groupId }));
      expect(testMocks.errorToast).not.toHaveBeenCalled();
      expect(wrapper.find('[data-testid="invoices-load-error"]').exists()).toBe(false);
    } finally {
      wrapper.unmount();
      testMocks.listInvoices.mockReset();
    }
  });

  it('renders a retryable error card when the invoices request fails', async () => {
    stubInvoicesData({
      initialLoaded: false,
      invoices: undefined,
      loadError: new ApiError('Invoice api unreachable', { status: 502 }),
      stats: undefined,
    });

    const wrapper = mountInvoicesView();

    expect(
      wrapper.find('[data-testid="invoices-page-skeleton"]').exists(),
    ).toBe(false);
    const errorCard = wrapper.get('[data-testid="invoices-load-error"]');
    expect(errorCard.text()).toContain('Failed to load invoices');
    expect(errorCard.text()).toContain('Invoice api unreachable');
    expect(wrapper.findComponent({ name: 'InvoicesTable' }).exists()).toBe(
      true,
    );

    await errorCard.get('button').trigger('click');

    expect(testMocks.refetch).toHaveBeenCalledTimes(1);

    stubInvoicesData(createLoadedInvoicesData());
    await flushPromises();

    expect(
      wrapper.find('[data-testid="invoices-load-error"]').exists(),
    ).toBe(false);
    expect(wrapper.find('[data-testid="invoices-table"]').exists()).toBe(true);
  });

  it('shows a separate projects error card with retry when the projects request fails', async () => {
    const projectsError = new ApiError('Projects service unavailable', {
      status: 502,
    });
    vi.mocked(adminProjectsClient.listProjects).mockRejectedValueOnce(
      projectsError,
    );

    const wrapper = mountInvoicesView();
    await flushPromises();

    const errorCard = wrapper.get('[data-testid="invoices-projects-error"]');
    expect(errorCard.text()).toContain('Failed to load projects');
    expect(errorCard.text()).toContain('Projects service unavailable');
    expect(wrapper.find('[data-testid="invoices-table"]').exists()).toBe(true);
    expect(testMocks.errorToast).toHaveBeenCalledTimes(1);
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Projects service unavailable',
      {
        error: projectsError,
        logContext: { action: 'load-projects', feature: 'invoices' },
      },
    );
  });

  it('does not show a projects error card when the projects request succeeds', async () => {
    stubInvoicesData(createLoadedInvoicesData());

    const wrapper = mountInvoicesView();
    await flushPromises();

    expect(
      wrapper.find('[data-testid="invoices-projects-error"]').exists(),
    ).toBe(false);
    expect(wrapper.find('[data-testid="invoices-table"]').exists()).toBe(true);
  });

  it('passes the invoice defaults currency and rounding step to the create dialog', async () => {
    testMocks.getInvoiceDefaults.mockResolvedValue(
      createInvoiceDefaultsFixture({
        currency: 'EUR',
        timeRoundingStepMinutes: 30,
      }),
    );

    const wrapper = mountInvoicesView();
    await flushPromises();

    await wrapper.get('[data-testid="invoices-create-intent"]').trigger('click');
    await flushPromises();

    const createDialog = wrapper.get('[data-testid="invoice-create-dialog"]');

    expect(createDialog.attributes('data-workspace-currency')).toBe('EUR');
    expect(
      createDialog.attributes('data-workspace-rounding-step-minutes'),
    ).toBe('30');
  });

  it('toasts an error when the invoice defaults request fails', async () => {
    const defaultsError = new ApiError('Defaults service unavailable', {
      status: 503,
    });
    testMocks.getInvoiceDefaults.mockRejectedValueOnce(defaultsError);

    mountInvoicesView();
    await flushPromises();

    expect(testMocks.errorToast).toHaveBeenCalledTimes(1);
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Defaults service unavailable',
      {
        error: defaultsError,
        logContext: {
          action: 'load-invoice-defaults',
          feature: 'invoices',
        },
      },
    );
  });

  it('retries the projects request when the projects error retry button is clicked', async () => {
    vi.mocked(adminProjectsClient.listProjects)
      .mockRejectedValueOnce(
        new ApiError('Projects unavailable', { status: 502 }),
      )
      .mockResolvedValueOnce([createProjectFixture()]);

    const wrapper = mountInvoicesView();
    await flushPromises();

    expect(
      wrapper.find('[data-testid="invoices-projects-error"]').exists(),
    ).toBe(true);

    await wrapper
      .get('[data-testid="invoices-projects-error"]')
      .get('button')
      .trigger('click');
    await flushPromises();

    expect(
      wrapper.find('[data-testid="invoices-projects-error"]').exists(),
    ).toBe(false);
    expect(wrapper.find('[data-testid="invoices-table"]').exists()).toBe(true);
  });

  it.each(['list', 'stats', 'projects'])('keeps a single reset and retry during a %s failure', async (failure) => {
    const { useInvoicesData } = await vi.importActual<typeof InvoicesData>(
      '@/composables/invoices/useInvoicesData',
    );
    testMocks.useInvoicesData.mockImplementationOnce(useInvoicesData);
    const error = new ApiError('Unavailable', { status: 500 });
    testMocks.listInvoices.mockResolvedValue(createListResponse([]));
    testMocks.getInvoiceStats.mockResolvedValue(createStatsResponse());
    if (failure === 'projects') vi.mocked(adminProjectsClient.listProjects).mockRejectedValueOnce(error);
    if (failure === 'stats') testMocks.getInvoiceStats.mockRejectedValueOnce(error);
    const wrapper = mountInvoicesView({ realTable: true });
    try {
      await flushPromises();
      const search = wrapper.get('input[data-filter-search]');
      if (failure === 'list') testMocks.listInvoices.mockRejectedValueOnce(error);
      await search.setValue('orion');
      const card = failure === 'projects' ? '[data-testid="invoices-projects-error"]' : '[data-testid="invoices-load-error"]';
      await vi.waitFor(() => expect(wrapper.find(card).exists()).toBe(true));
      expect(wrapper.get('input[data-filter-search]').element).toBe(search.element);
      for (const field of ['project', 'period', 'status']) {
        expect(wrapper.find(`[data-testid="invoices-table-${field}-filter"]`).exists()).toBe(true);
      }
      expect(wrapper.findAll('[data-testid="invoices-clear-filters"]')).toHaveLength(1);
      expect(wrapper.get(card).find('button').exists()).toBe(true);
      await wrapper.get('[data-testid="invoices-clear-filters"]').trigger('click');
      await flushPromises();
      expect(wrapper.getComponent(InvoicesTable).emitted('clear-filters')).toEqual([[]]);
      expect(wrapper.find('[data-testid="invoices-clear-filters"]').exists()).toBe(false);
      if (failure !== 'list') expect(wrapper.get(card).find('button').exists()).toBe(true);
    } finally {
      wrapper.unmount();
    }
  });

  it.each([false, true])(
    'resets a later Ungrouped page once, dropping selection and move targets (stale cache: %s)',
    async (staleCache) => {
      const { useInvoicesData } = await vi.importActual<typeof InvoicesData>(
        '@/composables/invoices/useInvoicesData',
      );
      testMocks.useInvoicesData.mockImplementationOnce(useInvoicesData);
      const matchingInvoices = Array.from({ length: 21 }, (_, index) =>
        createInvoiceItem({
          id: `22222222-2222-4222-8222-${String(index + 1).padStart(12, '0')}`,
          groupId: null,
          status: 'paid',
          title: `Orion invoice ${index + 1}`,
        }),
      );
      const pageTwoInvoice = matchingInvoices[20]!;
      const groupId = '55555555-5555-4555-8555-555555555555';
      const invoices = [
        ...matchingInvoices,
        ...([
          { groupId, title: 'Orion grouped' },
          { status: 'draft', title: 'Orion draft' },
          { dateFrom: '2026-03-31', title: 'Orion early' },
          { dateTo: '2026-05-01', title: 'Orion late' },
          { projectId: '66666666-6666-4666-8666-666666666666', title: 'Orion other project' },
          { title: 'Different title' },
        ] satisfies Partial<InvoiceListItem>[]).map((overrides, index) =>
          createInvoiceItem({
            ...matchingInvoices[0],
            id: `22222222-2222-4222-8222-${String(index + 22).padStart(12, '0')}`,
            ...overrides,
          }),
        ),
      ];
      testMocks.listInvoices.mockImplementation(async (query: InvoiceListQuery) => {
        const { page = 1, limit = 20, search, status, projectId, dateFrom, dateTo, groupId } = query;
        const matches = invoices.filter(invoice =>
          (!groupId || (groupId === 'ungrouped' ? !invoice.groupId : invoice.groupId === groupId)) &&
          (!projectId || invoice.projectId === projectId) &&
          (!status || invoice.status === status) &&
          (!dateFrom || invoice.dateFrom >= dateFrom) &&
          (!dateTo || invoice.dateTo <= dateTo) &&
          (!search || invoice.title.toLowerCase().includes(search.toLowerCase())),
        );
        return {
          items: matches.slice((page - 1) * limit, page * limit),
          meta: { page, limit, total: matches.length, totalPages: Math.ceil(matches.length / limit) },
        };
      });
      testMocks.listGroups.mockResolvedValue({
        groups: [{ id: groupId, name: 'Saved group', count: 1 }],
        allCount: invoices.length,
        ungroupedCount: invoices.length - 1,
      });
      testMocks.getInvoiceStats.mockResolvedValue(createStatsResponse());

      vi.useFakeTimers({ toFake: ['Date'] });

      const wrapper = mountInvoicesView({ realTable: true, realPagination: true });
      try {
        await flushPromises();
        await wrapper.findAll('button').find(b => b.text().includes('Ungrouped'))!.trigger('click');
        await flushPromises();
        const table = wrapper.getComponent(InvoicesTable);
        await wrapper.get('input[data-filter-search]').setValue('   ');
        expect(table.props('hasActiveFilters')).toBe(false);
        table.vm.$emit('update:filters', { search: 'orion', status: 'paid', projectId, dateFrom: '2026-04-01', dateTo: '2026-04-30' });
        await flushPromises();
        const paginator = () => wrapper.get('[data-testid="list-pagination"]');
        await paginator().get('[aria-label="Next page"]').trigger('click');
        await flushPromises();
        expect(testMocks.listInvoices).toHaveBeenLastCalledWith({
          page: 2, limit: 20, groupId: 'ungrouped', search: 'orion', status: 'paid', projectId,
          dateFrom: '2026-04-01', dateTo: '2026-04-30',
        });
        expect(paginator().get('[aria-current="page"]').text()).toBe('2');
        expect(table.props('rows').map(row => row.id)).toEqual([pageTwoInvoice.id]);
        await wrapper.get(`input[aria-label="Select invoice ${pageTwoInvoice.title}"]`).setValue(true);
        expect(table.props('selection')).toEqual([pageTwoInvoice.id]);
        await wrapper.get('[aria-label="Move to group"]').trigger('click');
        const dialog = wrapper.getComponent(InvoiceMoveToolbar).getComponent(Dialog);
        expect(dialog.props('visible')).toBe(true);

        if (staleCache) {
          vi.setSystemTime(Date.now() + 30_000);
        }

        testMocks.listInvoices.mockClear();
        await wrapper.get('[data-testid="invoices-clear-filters"]').trigger('click');
        await flushPromises();

        if (staleCache) {
          expect(testMocks.listInvoices).toHaveBeenCalledExactlyOnceWith({
            groupId: 'ungrouped',
            page: 1,
            limit: 20,
            projectId: undefined,
            status: undefined,
            dateFrom: undefined,
            dateTo: undefined,
            search: undefined,
          });
        } else {
          expect(testMocks.listInvoices).not.toHaveBeenCalled();
        }

        expect(dialog.props('visible')).toBe(false);
        expect(paginator().get('[aria-current="page"]').text()).toBe('1');
        expect(table.props('rows').map(row => row.id)).toEqual(
          matchingInvoices.slice(0, 20).map(invoice => invoice.id),
        );
        expect(table.props('selection')).toEqual([]);
        expect(table.props('filters')).toEqual({ search: '', projectId: null, status: null, dateFrom: null, dateTo: null });
      } finally {
        wrapper.unmount();
        vi.useRealTimers();
      }
    }, 30000);

  it('clears the period independently and discards a pending range on reset', async () => {
    const wrapper = mountInvoicesView({ realTable: true });
    try {
      await flushPromises();
      const table = wrapper.getComponent(InvoicesTable);
      table.vm.$emit('update:filters', { search: 'orion', dateFrom: '2026-04-01', dateTo: '2026-04-30' });
      await flushPromises();
      await wrapper.get('[aria-label="Clear date range"]').trigger('click');
      expect(table.props('filters')).toMatchObject({ search: 'orion', dateFrom: null, dateTo: null });
      const picker = wrapper.getComponent(DatePicker);
      picker.vm.$emit('show');
      picker.vm.$emit('update:modelValue', [new Date(2026, 3, 4), null]);
      await flushPromises();
      await wrapper.get('[data-testid="invoices-clear-filters"]').trigger('click');
      picker.vm.$emit('hide');
      await flushPromises();
      await wrapper.get('input[aria-label="Filter invoices by period"]').trigger('focus');
      wrapper.getComponent(DatePicker).vm.$emit('show');
      await flushPromises();
      await wrapper.get('[data-testid="date-range-cancel"]').trigger('click');
      await flushPromises();
      expect(wrapper.getComponent(DatePicker).props('modelValue')).toBeNull();
      expect(table.props('filters')).toMatchObject({ search: '', dateFrom: null, dateTo: null });
    } finally {
      wrapper.unmount();
    }
  });

  it('keeps reset hidden during errors when no filters are active', async () => {
    stubInvoicesData({
      initialLoaded: false,
      invoices: undefined,
      loadError: new ApiError('Server error', { status: 500 }),
      stats: undefined,
    });
    const wrapper = mountInvoicesView({ realTable: true });
    await flushPromises();

    expect(
      wrapper.find('[data-testid="invoices-clear-filters"]').exists(),
    ).toBe(false);
    wrapper.unmount();
  });

  it('shows the empty state description when no invoices are returned', async () => {
    stubInvoicesData(createLoadedInvoicesData([]));

    const wrapper = mountInvoicesView();
    await flushPromises();

    const table = wrapper.findComponent({ name: 'InvoicesTable' });
    expect(table.props('rows')).toHaveLength(0);
    expect(table.props('emptyDescription')).toBe(
      'No invoices found. Create your first invoice to get started.',
    );
  });

  it('shows the filtered empty-state copy when filters are active on an empty list', async () => {
    stubInvoicesData(createLoadedInvoicesData([]));

    const wrapper = mountInvoicesView();
    await flushPromises();

    const table = wrapper.findComponent({ name: 'InvoicesTable' });
    expect(table.props('rows')).toHaveLength(0);
    expect(table.props('emptyDescription')).toBe(
      'No invoices found. Create your first invoice to get started.',
    );

    await wrapper.get('[data-testid="invoices-search-intent"]').trigger('click');

    expect(table.props('emptyDescription')).toBe(
      'No invoices match the current filters.',
    );
  });

  it('renders only the PM-scoped invoices supplied by the data layer', async () => {
    const pmInvoice = createInvoiceItem({
      id: invoiceId,
      project: { id: projectId, name: 'Project Falcon' },
      title: 'PM scoped invoice',
    });
    stubInvoicesData(createLoadedInvoicesData([pmInvoice]));

    const wrapper = mountInvoicesView({ role: 'pm' });
    await flushPromises();

    const table = wrapper.findComponent({ name: 'InvoicesTable' });
    expect(table.props('rows')).toHaveLength(1);
    expect(table.props('rows')[0]).toMatchObject({
      id: invoiceId,
      title: 'PM scoped invoice',
    });

    const dialog = wrapper.findComponent({ name: 'InvoiceCreateDialog' });
    expect(dialog.props('isAdmin')).toBe(false);
  });

  it('renders three stat cards with the loaded invoice stats', async () => {
    const wrapper = mountInvoicesView();
    await flushPromises();

    const statsGrid = wrapper.get('[data-testid="invoices-stats"]');
    const statCards = statsGrid.findAllComponents({ name: 'StatCard' });

    expect(statCards).toHaveLength(3);

    const openCard = statCards[0];
    const billedCard = statCards[1];
    const draftsCard = statCards[2];

    expect(openCard.props('label')).toBe('Open invoices');
    expect(openCard.props('value')).toBe('3');
    expect(openCard.props('description')).toBe('2 drafts · 1 sent');

    expect(billedCard.props('label')).toBe('Billed this month');
    expect(billedCard.props('value')).toBe('$2,500.00');
    expect(billedCard.props('description')).toBe(
      'Workspace invoices · USD',
    );

    expect(draftsCard.props('label')).toBe('Drafts');
    expect(draftsCard.props('value')).toBe('2');
    expect(draftsCard.props('description')).toBe('Ready for review');
  });

  it('resets pagination and forwards filter updates when filters change', async () => {
    const wrapper = mountInvoicesView();
    await flushPromises();

    const table = wrapper.findComponent({ name: 'InvoicesTable' });
    const pagination = wrapper.findComponent({ name: 'ListPagination' });
    expect(pagination.props('currentPage')).toBe(1);

    await wrapper.get('[data-testid="invoices-page-2-intent"]').trigger('click');

    expect(pagination.props('currentPage')).toBe(2);
    expect(getCapturedQueryValue()).toMatchObject({ page: 2 });

    await wrapper.get('[data-testid="invoices-search-intent"]').trigger('click');

    expect(pagination.props('currentPage')).toBe(1);
    expect(table.props('filters')).toMatchObject({ search: 'orion' });

    expect(getCapturedQueryValue()).toMatchObject({
      limit: 20,
      page: 1,
      search: 'orion',
    });
    expect(getCapturedQueryValue().status).toBeUndefined();
    expect(getCapturedQueryValue().dateFrom).toBeUndefined();
  });

  it('resets pagination and forwards the project filter to the data query, then undefined on clear', async () => {
    const wrapper = mountInvoicesView();
    await flushPromises();

    const table = wrapper.findComponent({ name: 'InvoicesTable' });
    const pagination = wrapper.findComponent({ name: 'ListPagination' });

    await wrapper.get('[data-testid="invoices-page-2-intent"]').trigger('click');
    expect(pagination.props('currentPage')).toBe(2);

    await wrapper
      .get('[data-testid="invoices-project-filter-intent"]')
      .trigger('click');

    expect(pagination.props('currentPage')).toBe(1);
    expect(table.props('filters')).toMatchObject({ projectId: 'project-1' });
    expect(getCapturedQueryValue()).toMatchObject({
      page: 1,
      projectId: 'project-1',
    });

    await wrapper
      .get('[data-testid="invoices-project-clear-intent"]')
      .trigger('click');

    expect(pagination.props('currentPage')).toBe(1);
    expect(table.props('filters')).toMatchObject({ projectId: null });
    expect(getCapturedQueryValue().projectId).toBeUndefined();
  });

  it('resets pagination and forwards the status filter to the data query, then undefined on clear', async () => {
    const wrapper = mountInvoicesView();
    await flushPromises();

    const table = wrapper.findComponent({ name: 'InvoicesTable' });
    const pagination = wrapper.findComponent({ name: 'ListPagination' });

    await wrapper.get('[data-testid="invoices-page-2-intent"]').trigger('click');
    expect(pagination.props('currentPage')).toBe(2);

    await wrapper
      .get('[data-testid="invoices-status-filter-intent"]')
      .trigger('click');

    expect(pagination.props('currentPage')).toBe(1);
    expect(table.props('filters')).toMatchObject({ status: 'paid' });
    expect(getCapturedQueryValue()).toMatchObject({
      page: 1,
      status: 'paid',
    });

    await wrapper
      .get('[data-testid="invoices-status-clear-intent"]')
      .trigger('click');

    expect(pagination.props('currentPage')).toBe(1);
    expect(table.props('filters')).toMatchObject({ status: null });
    expect(getCapturedQueryValue().status).toBeUndefined();
  });

  it('resets pagination and forwards the date range filter to the data query, then undefined on clear', async () => {
    const wrapper = mountInvoicesView();
    await flushPromises();

    const table = wrapper.findComponent({ name: 'InvoicesTable' });
    const pagination = wrapper.findComponent({ name: 'ListPagination' });

    await wrapper.get('[data-testid="invoices-page-2-intent"]').trigger('click');
    expect(pagination.props('currentPage')).toBe(2);

    await wrapper
      .get('[data-testid="invoices-date-filter-intent"]')
      .trigger('click');

    expect(pagination.props('currentPage')).toBe(1);
    expect(table.props('filters')).toMatchObject({
      dateFrom: '2026-04-01',
      dateTo: '2026-04-30',
    });
    expect(getCapturedQueryValue()).toMatchObject({
      dateFrom: '2026-04-01',
      dateTo: '2026-04-30',
      page: 1,
    });

    await wrapper
      .get('[data-testid="invoices-date-clear-intent"]')
      .trigger('click');

    expect(pagination.props('currentPage')).toBe(1);
    expect(table.props('filters')).toMatchObject({
      dateFrom: null,
      dateTo: null,
    });
    expect(getCapturedQueryValue().dateFrom).toBeUndefined();
    expect(getCapturedQueryValue().dateTo).toBeUndefined();
  });

  it('navigates to the invoice detail route on row click', async () => {
    const wrapper = mountInvoicesView();
    await flushPromises();

    await wrapper.get('[data-testid="invoices-row-open"]').trigger('click');

    expect(testMocks.routerPush).toHaveBeenCalledTimes(1);
    expect(testMocks.routerPush).toHaveBeenCalledWith({
      name: routeNames.invoiceDetail,
      params: { id: invoiceId },
    });
  });

  it('opens the create dialog from the table header action with list wiring', async () => {
    const wrapper = mountInvoicesView();
    await flushPromises();

    const dialog = wrapper.findComponent({ name: 'InvoiceCreateDialog' });
    expect(dialog.props('visible')).toBe(false);
    expect(dialog.props('isAdmin')).toBe(true);
    expect(dialog.props('projects')).toEqual([
      { id: projectId, name: 'Project Orion' },
    ]);
    expect(dialog.props('createMutation')).toBe(createMutationState);

    await wrapper.get('[data-testid="invoices-create-intent"]').trigger('click');

    expect(dialog.props('visible')).toBe(true);
  });

  it('closes the dialog quietly without an explicit refetch after a successful create', async () => {
    const wrapper = mountInvoicesView();
    await flushPromises();

    await wrapper.get('[data-testid="invoices-create-intent"]').trigger('click');
    expect(testMocks.createInvoice).not.toHaveBeenCalled();

    const dialog = wrapper.findComponent({ name: 'InvoiceCreateDialog' });
    await dialog.get('[data-testid="invoice-create-submit"]').trigger('click');
    await flushPromises();

    expect(testMocks.createInvoice).toHaveBeenCalledTimes(1);
    expect(dialog.props('visible')).toBe(false);
    expect(testMocks.successToast).not.toHaveBeenCalled();
    expect(testMocks.errorToast).not.toHaveBeenCalled();
    // The list refresh belongs to the mutation's onSuccess key invalidation,
    // so the view must not trigger an additional refetch.
    expect(testMocks.refetch).not.toHaveBeenCalled();
  });

  it('keeps the dialog open and toasts an error after a failed create', async () => {
    const domainError = new ApiError('Hourly rate is required', {
      code: 'invoice_rate_required',
      status: 422,
    });
    testMocks.createInvoice.mockRejectedValue(domainError);

    const wrapper = mountInvoicesView();
    await flushPromises();

    await wrapper.get('[data-testid="invoices-create-intent"]').trigger('click');

    const dialog = wrapper.findComponent({ name: 'InvoiceCreateDialog' });
    expect(dialog.props('visible')).toBe(true);

    await dialog.get('[data-testid="invoice-create-submit"]').trigger('click');
    await flushPromises();

    expect(testMocks.createInvoice).toHaveBeenCalledTimes(1);
    expect(dialog.props('visible')).toBe(true);
    expect(testMocks.errorToast).toHaveBeenCalledTimes(1);
    expect(testMocks.errorToast).toHaveBeenCalledWith(
      'Hourly rate is required',
      {
        error: domainError,
        logContext: { action: 'create-invoice', feature: 'invoices' },
      },
    );
    expect(testMocks.successToast).not.toHaveBeenCalled();
    expect(testMocks.refetch).not.toHaveBeenCalled();
  });

  it('renders the mobile table branch on mobile viewports', async () => {
    setMobileViewport(true);

    const wrapper = mountInvoicesView();
    await flushPromises();

    const table = wrapper.findComponent({ name: 'InvoicesTable' });
    expect(table.props('isMobileViewport')).toBe(true);
    expect(
      wrapper.find('[data-testid="invoices-table-mobile-branch"]').exists(),
    ).toBe(true);
    expect(
      wrapper.find('[data-testid="invoices-table-desktop-branch"]').exists(),
    ).toBe(false);
  });

  it('renders the desktop table branch on desktop viewports', async () => {
    const wrapper = mountInvoicesView();
    await flushPromises();

    const table = wrapper.findComponent({ name: 'InvoicesTable' });
    expect(table.props('isMobileViewport')).toBe(false);
    expect(
      wrapper.find('[data-testid="invoices-table-desktop-branch"]').exists(),
    ).toBe(true);
    expect(
      wrapper.find('[data-testid="invoices-table-mobile-branch"]').exists(),
    ).toBe(false);
  });
});
