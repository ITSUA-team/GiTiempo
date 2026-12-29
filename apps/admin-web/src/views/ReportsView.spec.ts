import { computed, defineComponent, ref, shallowRef } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import PrimeVue from 'primevue/config';
import AutoComplete from 'primevue/autocomplete';
import Menu from 'primevue/menu';
import MultiSelect from 'primevue/multiselect';
import Select from 'primevue/select';
import {
  storedSavedReportConfigSchema,
  type ProjectResponse,
  type TimeReportResponse,
} from '@gitiempo/shared';
import { StatCard } from '@gitiempo/web-shared';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { giTiempoPrimeVueOptions } from '@gitiempo/web-config/theme';

import { createDefaultReportTableFilters, deriveReportSummaryView } from '@/lib/report-view-model';
import type {
  ReportDateRange,
  ReportGrouping,
  ReportSummaryView,
  ReportTableRow,
} from '@/lib/report-view-model';
import type * as ReportsDataModule from '@/composables/reports/useReportsData';
import { useAuthStore } from '@/stores/auth';
import { createTestQueryClient, createTestQueryPlugin } from '@/test/query-client';
import { adminProjectsClient } from '@/services/admin-projects-client';
import { adminMembersClient } from '@/services/admin-members-client';
import { adminOrganizationsClient } from '@/services/admin-organizations-client';
import { adminReportsClient } from '@/services/admin-reports-client';
import { cancelAndInvalidateOrganizationUnarchive } from '@/composables/organizations/organization-unarchive-refresh';
import { reportsKeys } from '@/lib/query-keys';

const reportMocks = vi.hoisted(() => ({
  createSavedReport: vi.fn(),
  updateSavedReport: vi.fn(),
  deleteSavedReport: vi.fn(),
  listSavedReports: vi.fn(),
  downloadReportExport: vi.fn(
    (exportResult: { filename: string }) => exportResult.filename,
  ),
  errorToast: vi.fn(),
  exportReportPdf: vi.fn(),
  infoToast: vi.fn(),
  refresh: vi.fn(),
  state: undefined as unknown,
  useRealReportsData: false,
  successToast: vi.fn(),
}));

vi.mock('@/services/admin-saved-reports-client', () => ({
  getAdminSavedReportsClient: () => ({
    createSavedReport: reportMocks.createSavedReport,
    updateSavedReport: reportMocks.updateSavedReport,
    deleteSavedReport: reportMocks.deleteSavedReport,
    listSavedReports: reportMocks.listSavedReports,
  }),
}));

vi.mock('@/composables/feedback/useToasts', () => ({
  useToasts: () => ({
    errorToast: reportMocks.errorToast,
    infoToast: reportMocks.infoToast,
    successToast: reportMocks.successToast,
  }),
}));

vi.mock('@/lib/report-download', () => ({
  downloadReportExport: reportMocks.downloadReportExport,
}));

vi.mock('@/composables/reports/useReportsData', async (importOriginal) => {
  const actual = await importOriginal<typeof ReportsDataModule>();
  return {
    useReportsData: (options: Parameters<typeof actual.useReportsData>[0]) =>
      reportMocks.useRealReportsData
        ? actual.useReportsData(options)
        : reportMocks.state,
  };
});

import ReportsView from './ReportsView.vue';
import ReportsTable from '@/components/reports/ReportsTable.vue';

const ReportsTableStub = defineComponent({
  name: 'ReportsTable',
  props: {
    dateRange: { default: null, type: Array },
    filters: { required: true, type: Object },
    grouping: { default: () => ['project'], type: Array },
    loading: { default: false, type: Boolean },
    memberOptions: { default: () => [], type: Array },
    organizationOptions: { default: () => [], type: Array },
    projectOptions: { default: () => [], type: Array },
    rows: { default: () => [], type: Array },
  },
  emits: ['clearFilters', 'update:filters', 'update:dateRange', 'update:grouping'],
  setup(props, { emit }) {
    return {
      invalidDateRange: [
        new Date('2026-05-03T12:00:00.000Z'),
        new Date('2026-05-02T12:00:00.000Z'),
      ],
      setBillableFilter: () => {
        emit('update:filters', { ...props.filters, billable: 'gte8' });
      },
      setTableFilters: () => {
        emit('update:filters', {
          ...props.filters,
          memberId: (props.memberOptions[0] as { value: string }).value,
          projectIds: [(props.projectOptions[0] as { value: string }).value],
        });
      },
    };
  },
  template:
    '<div data-testid="reports-table">{{ rows.length }} rows<button data-testid="change-report-grouping" @click="$emit(\'update:grouping\', [\'member\'])">group</button><button data-testid="set-invalid-report-date" @click="$emit(\'update:dateRange\', invalidDateRange)">invalid dates</button><button data-testid="set-table-filters" @click="setTableFilters">table filters</button><button data-testid="set-billable-filter" @click="setBillableFilter">billable filter</button><slot name="actions" /></div>',
});

const ManagementPageSkeletonStub = {
  name: 'ManagementPageSkeleton',
  props: ['variant'],
  template: '<div data-testid="reports-skeleton">{{ variant }}</div>',
};

const reportRow: ReportTableRow = {
  billable: null,
  billableSeconds: 3600,
  billableShare: 0.5,
  entryCount: 2,
  id: 'project-1',
  lastStartedAt: '2026-05-02T10:00:00.000Z',
  memberIds: ['member-1'],
  memberName: 'Alex Admin',
  nonBillableSeconds: 3600,
  projectIds: ['project-1'],
  projectName: 'Project Orion',
  taskId: null,
  taskName: null,
  totalSeconds: 7200,
};

const summary: ReportSummaryView = {
  avgPerMemberSeconds: 7200,
  billableSeconds: 3600,
  billableShare: 0.5,
  entryCount: 2,
  memberCount: 1,
  nonBillableSeconds: 3600,
  topProjectName: 'Project Orion',
  topProjectSeconds: 7200,
  totalSeconds: 7200,
};

function createReportState({
  hasRetainedRows = true,
  isInitialLoading = false,
  isDateRangeChangePending = false,
  isShowingPreviousRows = false,
  loadError = null,
  loading = false,
  rows = [reportRow],
}: {
  hasRetainedRows?: boolean;
  isInitialLoading?: boolean;
  isDateRangeChangePending?: boolean;
  isShowingPreviousRows?: boolean;
  loadError?: string | null;
  loading?: boolean;
  rows?: ReportTableRow[];
} = {}) {
  const reportRows = shallowRef(rows);

  return {
    dateRange: shallowRef<ReportDateRange>(null),
    exportReportPdf: reportMocks.exportReportPdf,
    grouping: ref<ReportGrouping>(['project']),
    initialLoaded: ref(!isInitialLoading),
    hasRetainedResultsAfterReportError: ref(false),
    hasRetainedRows: ref(hasRetainedRows),
    isEmpty: computed(() => reportRows.value.length === 0),
    isInitialLoading: ref(isInitialLoading),
    isDateRangeChangePending: ref(isDateRangeChangePending),
    isShowingPreviousRows: ref(isShowingPreviousRows),
    loadError: ref(loadError),
    loading: ref(loading),
    memberOptions: computed(() => [{ label: 'Alex Admin', value: 'member-1' }]),
    membersLoaded: ref(true),
    organizationOptions: computed<Array<{ label: string; value: string }>>(
      () => [],
    ),
    organizationsLoaded: ref(true),
    allProjectOptions: computed(() => [
      { label: 'Project Orion', value: 'project-1' },
    ]),
    projectOptions: computed(() => [
      { label: 'Project Orion', value: 'project-1' },
    ]),
    projectOrganizationById: computed(() => new Map<string, string | null>()),
    projects: shallowRef([]),
    projectsLoaded: ref(true),
    refresh: reportMocks.refresh,
    rows: reportRows,
    summary: computed(() => ({
      ...summary,
      totalSeconds: rows.reduce((total, row) => total + row.totalSeconds, 0),
    })),
  };
}

function lastDownloadedBlob(): Blob {
  const call = reportMocks.downloadReportExport.mock.calls.at(-1);
  return (call?.[0] as unknown as { blob: Blob }).blob;
}

function lastDownloadedCsv(): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(lastDownloadedBlob());
  });
}

function createPmProject(
  id: string,
  name: string,
  organization: ProjectResponse['organization'] = null,
): ProjectResponse {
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
    totalSeconds: 3600,
    trackingMode: 'managed',
    updatedAt: '2026-05-01T10:00:00.000Z',
    visibility: 'public',
    workspaceId: 'workspace-a',
    organization,
  };
}

function createEmptyTimeReportResponse(): TimeReportResponse {
  return {
    dateRange: {
      dateFrom: '2026-05-01T00:00:00.000Z',
      dateTo: '2026-05-31T00:00:00.000Z',
    },
    groupBy: ['project', 'user', 'task'],
    items: [],
    meta: { limit: 100, page: 1, total: 0, totalPages: 1 },
    summary: {
      billableSeconds: 0,
      billableShare: null,
      entryCount: 0,
      nonBillableSeconds: 0,
      totalSeconds: 0,
    },
  };
}

function createPopulatedTimeReportResponse(projectId: string, name: string): TimeReportResponse {
  const empty = createEmptyTimeReportResponse();
  const totals = { billableSeconds: 3600, billableShare: 0.5, entryCount: 1, nonBillableSeconds: 3600, totalSeconds: 7200 };
  return {
    ...empty,
    items: [{
      ...totals,
      billable: null,
      firstStartedAt: '2026-05-01T10:00:00.000Z',
      lastStartedAt: '2026-05-01T12:00:00.000Z',
      project: { id: projectId, name },
      task: null,
      user: null,
    }],
    meta: { ...empty.meta, total: 1 },
    summary: totals,
  };
}

async function triggerExport(
  wrapper: ReturnType<typeof mountReportsView>,
  format: 'csv' | 'pdf' = 'csv',
): Promise<void> {
  // The page renders more than one Menu (export, saved-report overflow), so
  // pick by content rather than position.
  const item = wrapper
    .findAllComponents(Menu)
    .flatMap(
      (menu) => menu.props('model') as { command: () => void; label: string }[],
    )
    .find((candidate) => candidate.label.toLowerCase().includes(format));
  item!.command();
  await flushPromises();
}

function reportToken(workspaceId: string, exp = 1): string {
  return `header.${btoa(JSON.stringify({ sub: 'admin', role: 'admin', workspaceId, exp }))}.signature`;
}

function pmReportToken(workspaceId: string): string {
  return `header.${btoa(
    JSON.stringify({ sub: 'pm-user', role: 'pm', workspaceId }),
  )}.signature`;
}

function mountReportsView(
  accessToken = reportToken('workspace-a'),
  { realTable = false, queryClient = createTestQueryClient() } = {},
) {
  const pinia = createPinia();
  setActivePinia(pinia);

  const authStore = useAuthStore(pinia);
  authStore.accessToken = accessToken;

  return mount(ReportsView, {
    global: {
      plugins: [
        pinia,
        [PrimeVue, giTiempoPrimeVueOptions],
        createTestQueryPlugin(queryClient),
      ],
      stubs: {
        ManagementPageSkeleton: ManagementPageSkeletonStub,
        ReportsTable: realTable ? false : ReportsTableStub,
      },
    },
  });
}

describe('ReportsView', () => {
  beforeEach(() => {
    reportMocks.downloadReportExport.mockClear();
    reportMocks.errorToast.mockClear();
    reportMocks.exportReportPdf.mockReset();
    reportMocks.exportReportPdf.mockResolvedValue(
      new Blob(['%PDF-'], { type: 'application/pdf' }),
    );
    reportMocks.infoToast.mockClear();
    reportMocks.refresh.mockClear();
    reportMocks.successToast.mockClear();
    reportMocks.state = createReportState();
    reportMocks.useRealReportsData = false;
    reportMocks.listSavedReports.mockReset().mockResolvedValue([]);
    reportMocks.createSavedReport
      .mockReset()
      .mockImplementation(async (input) => ({ ...input, id: 'preset-1' }));
    reportMocks.updateSavedReport
      .mockReset()
      .mockImplementation(async (id, input) => ({ ...input, id }));
    reportMocks.deleteSavedReport.mockReset().mockResolvedValue(undefined);
  });

  it('reconciles saved presets on a fresh route return without invalidating unrelated data', async () => {
    const client = createTestQueryClient();
    client.setQueryData(['unrelated'], 'fresh');
    reportMocks.listSavedReports.mockResolvedValueOnce([{ id: 'old', name: 'Original' }])
      .mockResolvedValueOnce([{ id: 'new', name: 'Saved elsewhere' }]);
    let wrapper = mountReportsView(undefined, { queryClient: client });
    await flushPromises();
    expect(wrapper.getComponent({ name: 'SavedReportsBar' }).props('presets')).toEqual([{ id: 'old', name: 'Original' }]);
    wrapper.unmount();
    wrapper = mountReportsView(undefined, { queryClient: client });
    await flushPromises();
    expect(wrapper.getComponent({ name: 'SavedReportsBar' }).props('presets')).toEqual([{ id: 'new', name: 'Saved elsewhere' }]);
    expect(reportMocks.listSavedReports).toHaveBeenCalledTimes(2);
    expect(client.getQueryData(['unrelated'])).toBe('fresh');
    expect(client.getQueryState(['unrelated'])?.isInvalidated).toBe(false);
    wrapper.unmount();
    client.clear();
  });

  it('reloads presets and clears active actions when switching workspaces', async () => {
    const wrapper = mountReportsView();
    await flushPromises();
    const oldBar = wrapper.getComponent({ name: 'SavedReportsBar' });
    oldBar.vm.$emit('saveAsNew', 'Workspace A');
    await flushPromises();
    expect(oldBar.props('activeId')).toBe('preset-1');
    const destination = { id: 'preset-b', name: 'Workspace B' };
    reportMocks.listSavedReports.mockResolvedValueOnce([destination]);
    const token = (workspaceId: string, exp = 1) =>
      `header.${btoa(JSON.stringify({ sub: 'admin', role: 'admin', workspaceId, exp }))}.signature`;
    useAuthStore().accessToken = token('workspace-b');
    await flushPromises();
    const bar = wrapper.getComponent({ name: 'SavedReportsBar' });
    expect(bar.vm).not.toBe(oldBar.vm);
    expect(bar.props('presets')).toEqual([destination]);
    expect(bar.props('activeId')).toBeNull();
    expect(bar.props('isDirty')).toBe(false);
    expect(reportMocks.listSavedReports).toHaveBeenCalledTimes(2);
    useAuthStore().accessToken = token('workspace-b', 2);
    await flushPromises();
    expect(reportMocks.listSavedReports).toHaveBeenCalledTimes(2);
    expect(reportMocks.refresh).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('clears a source preset identity filter before showing and saving destination rows', async () => {
    const projectId = '11111111-1111-4111-8111-111111111111';
    const memberId = '22222222-2222-4222-8222-222222222222';
    const state = createReportState();
    state.projectOptions = computed(() => [
      { label: 'Source project', value: projectId },
    ]);
    state.allProjectOptions = computed(() => [
      { label: 'Source project', value: projectId },
    ]);
    state.memberOptions = computed(() => [
      { label: 'Source member', value: memberId },
    ]);
    reportMocks.state = state;
    const wrapper = mountReportsView();
    await flushPromises();
    await wrapper.get('[data-testid="set-table-filters"]').trigger('click');
    const sourceBar = wrapper.getComponent({ name: 'SavedReportsBar' });
    sourceBar.vm.$emit('saveAsNew', 'Source scoped report');
    await flushPromises();
    sourceBar.vm.$emit('select', 'preset-1');
    await flushPromises();
    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({
      projectIds: [projectId],
      memberId,
    });
    useAuthStore().accessToken = reportToken('workspace-a', 2);
    await flushPromises();
    expect(
      wrapper.getComponent(ReportsTableStub).props('filters').projectIds,
    ).toEqual([projectId]);
    state.rows.value = [
      {
        ...reportRow,
        id: 'project-b',
        projectIds: ['project-b'],
        memberIds: ['member-b'],
      },
    ];
    useAuthStore().accessToken = reportToken('workspace-b');
    await flushPromises();
    expect(wrapper.getComponent(ReportsTableStub).props('rows')).toHaveLength(
      1,
    );
    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({ projectIds: null, memberId: null });
    wrapper
      .getComponent({ name: 'SavedReportsBar' })
      .vm.$emit('saveAsNew', 'Destination report');
    await flushPromises();
    expect(reportMocks.createSavedReport).toHaveBeenLastCalledWith(
      expect.objectContaining({
        name: 'Destination report',
        config: expect.objectContaining({ projectIds: null, memberId: null }),
      }),
    );
    expect(reportMocks.refresh).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it.each([
    {},
    { workspaceId: 'workspace-b', role: 'admin' },
    { sub: 'admin', role: 'admin' },
    { sub: 'admin', workspaceId: 'workspace-b' },
    { sub: 'admin', workspaceId: 'workspace-b', role: 'member' },
  ])(
    'does not read reports, options or presets or write presets with unauthorized claims %j',
    async (claims) => {
      reportMocks.useRealReportsData = true;
      const organizationsRead = vi
        .spyOn(adminOrganizationsClient, 'listOrganizations')
        .mockResolvedValue({ data: [] });
      const projectsRead = vi
        .spyOn(adminProjectsClient, 'listProjects')
        .mockResolvedValue([]);
      const membersRead = vi
        .spyOn(adminMembersClient, 'listMembers')
        .mockResolvedValue([]);
      const rowsRead = vi.spyOn(adminReportsClient, 'getTimeReport');
      const wrapper = mountReportsView(
        `header.${btoa(JSON.stringify(claims))}.signature`,
      );
      await flushPromises();
      wrapper
        .getComponent({ name: 'SavedReportsBar' })
        .vm.$emit('saveAsNew', 'Unauthorized');
      await flushPromises();
      expect(reportMocks.listSavedReports).not.toHaveBeenCalled();
      expect(reportMocks.createSavedReport).not.toHaveBeenCalled();
      expect(projectsRead).not.toHaveBeenCalled();
      expect(membersRead).not.toHaveBeenCalled();
      expect(organizationsRead).not.toHaveBeenCalled();
      expect(rowsRead).not.toHaveBeenCalled();
      wrapper.unmount();
      projectsRead.mockRestore();
      membersRead.mockRestore();
      organizationsRead.mockRestore();
      rowsRead.mockRestore();
    },
  );

  it('clears only table criteria and compares with the selected preset baseline', async () => {
    const state = createReportState();
    const projectIds = [
      '11111111-1111-4111-8111-111111111111',
      '33333333-3333-4333-8333-333333333333',
    ];
    const organizationIds = [
      '44444444-4444-4444-8444-444444444444',
      '55555555-5555-4555-8555-555555555555',
    ];
    const memberId = '22222222-2222-4222-8222-222222222222';
    state.projectOptions = computed(() => projectIds.map((value) => ({ label: value, value })));
    state.allProjectOptions = state.projectOptions;
    state.organizationOptions = computed(() => organizationIds.map((value) => ({ label: value, value })));
    state.projectOrganizationById = computed(() =>
      new Map(projectIds.map((id, index) => [id, organizationIds[index]!])),
    );
    state.memberOptions = computed(() => [{ label: 'Alex Admin', value: memberId }]);
    reportMocks.state = state;
    const setup = {
      dateRange: {
        kind: 'absolute',
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-31T00:00:00.000Z',
      },
      grouping: ['project', 'user'],
    };
    const config = storedSavedReportConfigSchema.parse({
      ...setup, memberId, projectIds, organizationIds,
      filters: {
        global: 'Orion', hours: 'gte8', billable: 'gte8', billableShare: 'gte90', activity: 'last7',
      },
    });
    reportMocks.listSavedReports.mockResolvedValueOnce([
      { id: 'filtered', name: 'Filtered', config },
      { id: 'neutral', name: 'Neutral', config: storedSavedReportConfigSchema.parse(setup) },
    ]);
    const wrapper = mountReportsView();
    await flushPromises();
    const bar = wrapper.getComponent({ name: 'SavedReportsBar' });
    const table = wrapper.getComponent(ReportsTableStub);
    bar.vm.$emit('select', 'filtered');
    await flushPromises();
    expect(bar.props('isDirty')).toBe(false);
    const range = state.dateRange.value;
    const grouping = state.grouping.value;
    const active = { ...config.filters, memberId, projectIds, organizationIds };
    expect(table.props('filters')).toEqual(active);

    table.vm.$emit('clearFilters');
    await flushPromises();
    expect(table.props('filters')).toEqual(createDefaultReportTableFilters());
    expect(state.dateRange.value).toBe(range);
    expect(state.grouping.value).toBe(grouping);
    expect(bar.props('activeId')).toBe('filtered');
    expect(bar.props('isDirty')).toBe(true);
    bar.vm.$emit('select', 'filtered');
    await flushPromises();
    expect(table.props('filters')).toEqual(active);
    expect(bar.props('isDirty')).toBe(false);

    bar.vm.$emit('select', 'neutral');
    await flushPromises();
    table.vm.$emit('update:filters', active);
    await flushPromises();
    expect(bar.props('isDirty')).toBe(true);
    table.vm.$emit('clearFilters');
    await flushPromises();
    expect(bar.props('activeId')).toBe('neutral');
    expect(bar.props('isDirty')).toBe(false);
    expect(reportMocks.refresh).not.toHaveBeenCalled();
    expect(reportMocks.createSavedReport).not.toHaveBeenCalled();
    expect(reportMocks.updateSavedReport).not.toHaveBeenCalled();
    expect(reportMocks.listSavedReports).toHaveBeenCalledOnce();

    bar.vm.$emit('new');
    await flushPromises();
    expect(bar.props('activeId')).toBeNull();
    expect(state.grouping.value).toEqual(['project']);
    expect(state.dateRange.value).toEqual(range);
    wrapper.unmount();
  });

  it('opens a normalized legacy preset cleanly and saves a supported Hours change', async () => {
    const projectId = '11111111-1111-4111-8111-111111111111';
    const memberId = '22222222-2222-4222-8222-222222222222';
    const state = createReportState();
    state.projectOptions = computed(() => [
      { label: 'Project Orion', value: projectId },
    ]);
    state.allProjectOptions = computed(() => [
      { label: 'Project Orion', value: projectId },
    ]);
    state.memberOptions = computed(() => [
      { label: 'Alex Admin', value: memberId },
    ]);
    reportMocks.state = state;
    const config = storedSavedReportConfigSchema.parse({
      dateRange: {
        kind: 'absolute',
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-31T00:00:00.000Z',
      },
      filters: { hours: 'gt0', billableShare: 'below50' },
      grouping: ['project', 'user'],
      projectId,
      memberId,
    });
    reportMocks.listSavedReports.mockResolvedValueOnce([
      { id: 'legacy', name: 'Legacy', config },
    ]);
    const wrapper = mountReportsView();
    await flushPromises();
    const bar = wrapper.getComponent({ name: 'SavedReportsBar' });
    bar.vm.$emit('select', 'legacy');
    await flushPromises();

    const table = wrapper.getComponent(ReportsTableStub);
    expect(table.props('grouping')).toEqual(['project', 'member']);
    expect(table.props('filters')).toMatchObject({
      hours: 'any',
      billableShare: 'below50',
      projectIds: [projectId],
      memberId,
    });
    expect(bar.props('activeId')).toBe('legacy');
    expect(bar.props('isDirty')).toBe(false);
    expect(reportMocks.updateSavedReport).not.toHaveBeenCalled();
    expect(reportMocks.createSavedReport).not.toHaveBeenCalled();

    table.vm.$emit('update:filters', {
      ...table.props('filters'),
      hours: 'gte8',
    });
    await flushPromises();
    expect(bar.props('isDirty')).toBe(true);
    bar.vm.$emit('save');
    await flushPromises();
    expect(reportMocks.updateSavedReport).toHaveBeenCalledExactlyOnceWith(
      'legacy',
      {
        config: { ...config, filters: { ...config.filters, hours: 'gte8' } },
      },
    );
    expect(bar.props('isDirty')).toBe(false);
    wrapper.unmount();
  });

  it('drops preset projects outside the saved organizations and reports the fallback', async () => {
    const orionOrganizationId = '22222222-2222-4222-8222-222222222221';
    const foreignOrganizationId = '22222222-2222-4222-8222-222222222222';
    const orionProjectId = '11111111-1111-4111-8111-111111111111';
    const foreignProjectId = '11111111-1111-4111-8111-111111111112';
    const state = createReportState();
    state.organizationOptions = computed(() => [
      { label: 'Orion Group', value: orionOrganizationId },
    ]);
    state.allProjectOptions = computed(() => [
      { label: 'Orion project', value: orionProjectId },
      { label: 'Foreign project', value: foreignProjectId },
    ]);
    state.projectOrganizationById = computed(
      () =>
        new Map([
          [orionProjectId, orionOrganizationId],
          [foreignProjectId, foreignOrganizationId],
        ]),
    );
    reportMocks.state = state;
    const config = storedSavedReportConfigSchema.parse({
      dateRange: {
        kind: 'absolute',
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-31T00:00:00.000Z',
      },
      filters: {},
      grouping: ['project'],
      organizationIds: [orionOrganizationId],
      projectIds: [orionProjectId, foreignProjectId],
    });
    reportMocks.listSavedReports.mockResolvedValueOnce([
      { id: 'scoped', name: 'Scoped', config },
    ]);
    const wrapper = mountReportsView();
    await flushPromises();
    const bar = wrapper.getComponent({ name: 'SavedReportsBar' });
    bar.vm.$emit('select', 'scoped');
    await flushPromises();

    // The foreign project cannot co-exist with the preset's organization
    // scope on the server, so it drops to keep the report from loading empty.
    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({
      organizationIds: [orionOrganizationId],
      projectIds: [orionProjectId],
    });
    expect(reportMocks.errorToast).toHaveBeenCalledWith(
      "Some projects in this report don't belong to the selected organizations and were removed from the filter.",
    );
    wrapper.unmount();
  });

  it('keeps preset organizations a PM can reach through visible projects', async () => {
    const orionOrganizationId = '22222222-2222-4222-8222-222222222221';
    const foreignOrganizationId = '22222222-2222-4222-8222-222222222222';
    const orionProjectId = '11111111-1111-4111-8111-111111111111';
    const state = createReportState();
    // PM organization options derive from the visible projects, mirroring the
    // real composition.
    state.organizationOptions = computed(() => [
      { label: 'Orion Group', value: orionOrganizationId },
    ]);
    state.allProjectOptions = computed(() => [
      { label: 'Orion project', value: orionProjectId },
    ]);
    state.projectOrganizationById = computed(
      () => new Map([[orionProjectId, orionOrganizationId]]),
    );
    reportMocks.state = state;
    const config = storedSavedReportConfigSchema.parse({
      dateRange: {
        kind: 'absolute',
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-31T00:00:00.000Z',
      },
      filters: {},
      grouping: ['project'],
      organizationIds: [orionOrganizationId, foreignOrganizationId],
      projectIds: [orionProjectId],
    });
    reportMocks.listSavedReports.mockResolvedValueOnce([
      { id: 'scoped', name: 'Scoped', config },
    ]);
    const wrapper = mountReportsView(pmReportToken('workspace-a'));
    await flushPromises();
    wrapper
      .getComponent({ name: 'SavedReportsBar' })
      .vm.$emit('select', 'scoped');
    await flushPromises();

    // The foreign organization is unreachable through PM's visible projects;
    // the reachable one stays active while the server scopes the rows.
    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({
      organizationIds: [orionOrganizationId],
      projectIds: [orionProjectId],
    });
    expect(reportMocks.errorToast).toHaveBeenCalledWith(
      'Some organizations in this report are no longer available and were removed from the filter.',
    );
    wrapper.unmount();
  });

  it('drops preset organizations outside the PM project scope and reports the fallback', async () => {
    const foreignOrganizationId = '22222222-2222-4222-8222-222222222222';
    const orionProjectId = '11111111-1111-4111-8111-111111111111';
    const state = createReportState();
    state.allProjectOptions = computed(() => [
      { label: 'Orion project', value: orionProjectId },
    ]);
    state.projectOrganizationById = computed(() =>
      // Orion project is unassigned, so PM can reach no organizations at all:
      // the derived organization options list stays empty.
      new Map([[orionProjectId, null]]),
    );
    state.organizationOptions = computed(() => []);
    reportMocks.state = state;
    const config = storedSavedReportConfigSchema.parse({
      dateRange: {
        kind: 'absolute',
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-31T00:00:00.000Z',
      },
      filters: {},
      grouping: ['project'],
      organizationIds: [foreignOrganizationId],
      projectIds: [orionProjectId],
    });
    reportMocks.listSavedReports.mockResolvedValueOnce([
      { id: 'scoped', name: 'Scoped', config },
    ]);
    const wrapper = mountReportsView(pmReportToken('workspace-a'));
    await flushPromises();
    wrapper
      .getComponent({ name: 'SavedReportsBar' })
      .vm.$emit('select', 'scoped');
    await flushPromises();

    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({
      organizationIds: null,
      projectIds: [orionProjectId],
    });
    expect(reportMocks.errorToast).toHaveBeenCalledWith(
      'This report referenced organizations you can no longer see. Showing all instead.',
    );
    wrapper.unmount();
  });

  it('derives PM organization options from the visible projects without the admin-only list', async () => {
    const orionOrganizationId = '22222222-2222-4222-8222-222222222221';
    const orionProjectId = '11111111-1111-4111-8111-111111111111';
    const unassignedProjectId = '11111111-1111-4111-8111-111111111112';
    reportMocks.useRealReportsData = true;
    const organizationsRead = vi
      .spyOn(adminOrganizationsClient, 'listOrganizations')
      .mockResolvedValue({ data: [] });
    const projectsRead = vi
      .spyOn(adminProjectsClient, 'listProjects')
      .mockResolvedValue([
        createPmProject(orionProjectId, 'Orion project', {
          classification: 'manual',
          displayName: 'Orion Group',
          id: orionOrganizationId,
        }),
        createPmProject(unassignedProjectId, 'Unassigned project'),
      ]);
    const membersRead = vi
      .spyOn(adminMembersClient, 'listMembers')
      .mockResolvedValue([]);
    const rowsRead = vi
      .spyOn(adminReportsClient, 'getTimeReport')
      .mockResolvedValue(createEmptyTimeReportResponse());
    const wrapper = mountReportsView(pmReportToken('workspace-a'));
    await flushPromises();

    // GET /organizations is admin-only and never fetched here; the org filter
    // options still exist, derived from the organizations of the PM-visible
    // projects, so the table renders the filter and saved presets gain labels.
    expect(organizationsRead).not.toHaveBeenCalled();
    expect(
      wrapper.getComponent(ReportsTableStub).props('organizationOptions'),
    ).toEqual([{ label: 'Orion Group', value: orionOrganizationId }]);
    wrapper.unmount();

    projectsRead.mockRestore();
    membersRead.mockRestore();
    organizationsRead.mockRestore();
    rowsRead.mockRestore();
  });

  it('defers the PM organization check while visible projects are still loading', async () => {
    const orionOrganizationId = '22222222-2222-4222-8222-222222222221';
    const orionProjectId = '11111111-1111-4111-8111-111111111111';
    const state = createReportState();
    state.projectsLoaded = ref(false);
    // Simulates the single query-backed option computeds: the view keeps the
    // same instances while the underlying project list resolves.
    const visibleProjects = ref<
      { id: string; label: string; organizationId: string | null }[]
    >([]);
    state.allProjectOptions = computed(() =>
      visibleProjects.value.map((project) => ({
        label: project.label,
        value: project.id,
      })),
    );
    state.projectOrganizationById = computed(
      () =>
        new Map(
          visibleProjects.value.map((project) => [
            project.id,
            project.organizationId,
          ]),
        ),
    );
    // PM organization options derive from the visible projects, mirroring the
    // real composition.
    state.organizationOptions = computed(() =>
      visibleProjects.value.flatMap((project) =>
        project.organizationId
          ? [{ label: 'Orion Group', value: project.organizationId }]
          : [],
      ),
    );
    reportMocks.state = state;
    const config = storedSavedReportConfigSchema.parse({
      dateRange: {
        kind: 'absolute',
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-31T00:00:00.000Z',
      },
      filters: {},
      grouping: ['project'],
      organizationIds: [orionOrganizationId],
      projectIds: [orionProjectId],
    });
    reportMocks.listSavedReports.mockResolvedValueOnce([
      { id: 'loading', name: 'Loading', config },
    ]);
    const wrapper = mountReportsView(pmReportToken('workspace-a'));
    await flushPromises();
    wrapper
      .getComponent({ name: 'SavedReportsBar' })
      .vm.$emit('select', 'loading');
    await flushPromises();

    // Both checks are skipped while the option lists are pending: identities
    // survive untouched and no fallback is reported.
    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({
      organizationIds: [orionOrganizationId],
      projectIds: [orionProjectId],
    });
    expect(reportMocks.errorToast).not.toHaveBeenCalled();

    // The visible projects arrive and still match the preset: no fallback.
    state.projectsLoaded.value = true;
    visibleProjects.value = [
      {
        id: orionProjectId,
        label: 'Orion project',
        organizationId: orionOrganizationId,
      },
    ];
    await flushPromises();

    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({
      organizationIds: [orionOrganizationId],
      projectIds: [orionProjectId],
    });
    expect(reportMocks.errorToast).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('re-reconciles a preset applied before the project options arrive', async () => {
    const orionOrganizationId = '22222222-2222-4222-8222-222222222221';
    const orionProjectId = '11111111-1111-4111-8111-111111111111';
    const missingProjectId = '11111111-1111-4111-8111-111111111112';
    const state = createReportState();
    state.projectsLoaded = ref(false);
    const visibleProjects = ref<
      { id: string; label: string; organizationId: string | null }[]
    >([]);
    state.allProjectOptions = computed(() =>
      visibleProjects.value.map((project) => ({
        label: project.label,
        value: project.id,
      })),
    );
    state.projectOrganizationById = computed(
      () =>
        new Map(
          visibleProjects.value.map((project) => [
            project.id,
            project.organizationId,
          ]),
        ),
    );
    state.organizationOptions = computed(() => [
      { label: 'Orion Group', value: orionOrganizationId },
    ]);
    reportMocks.state = state;
    const config = storedSavedReportConfigSchema.parse({
      dateRange: {
        kind: 'absolute',
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-31T00:00:00.000Z',
      },
      filters: {},
      grouping: ['project'],
      organizationIds: [orionOrganizationId],
      projectIds: [orionProjectId, missingProjectId],
    });
    reportMocks.listSavedReports.mockResolvedValueOnce([
      { id: 'deferred', name: 'Deferred', config },
    ]);
    const wrapper = mountReportsView();
    await flushPromises();
    wrapper
      .getComponent({ name: 'SavedReportsBar' })
      .vm.$emit('select', 'deferred');
    await flushPromises();

    // While the project list is pending only the organization check runs.
    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({
      organizationIds: [orionOrganizationId],
      projectIds: [orionProjectId, missingProjectId],
    });
    expect(reportMocks.errorToast).not.toHaveBeenCalled();

    // The project list arrives without missingProjectId; the owed
    // reconciliation drops it and reports the fallback.
    state.projectsLoaded.value = true;
    visibleProjects.value = [
      {
        id: orionProjectId,
        label: 'Orion project',
        organizationId: orionOrganizationId,
      },
    ];
    await flushPromises();

    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({
      organizationIds: [orionOrganizationId],
      projectIds: [orionProjectId],
    });
    expect(reportMocks.errorToast).toHaveBeenCalledWith(
      'Some projects in this report are no longer available and were removed from the filter.',
    );

    // The owed reconciliation is one-shot: replaying the option wave does not
    // re-run it.
    state.projectsLoaded.value = false;
    await flushPromises();
    state.projectsLoaded.value = true;
    await flushPromises();
    expect(reportMocks.errorToast).toHaveBeenCalledTimes(1);
    expect(
      wrapper.getComponent(ReportsTableStub).props('filters').projectIds,
    ).toEqual([orionProjectId]);
    wrapper.unmount();
  });

  it('re-reconciles the PM organization scope after visible projects arrive', async () => {
    const orionOrganizationId = '22222222-2222-4222-8222-222222222221';
    const foreignOrganizationId = '22222222-2222-4222-8222-222222222222';
    const orionProjectId = '11111111-1111-4111-8111-111111111111';
    const state = createReportState();
    state.projectsLoaded = ref(false);
    const visibleProjects = ref<
      { id: string; label: string; organizationId: string | null }[]
    >([]);
    state.allProjectOptions = computed(() =>
      visibleProjects.value.map((project) => ({
        label: project.label,
        value: project.id,
      })),
    );
    state.projectOrganizationById = computed(
      () =>
        new Map(
          visibleProjects.value.map((project) => [
            project.id,
            project.organizationId,
          ]),
        ),
    );
    // PM organization options derive from the visible projects, mirroring the
    // real composition.
    state.organizationOptions = computed(() =>
      visibleProjects.value.flatMap((project) =>
        project.organizationId
          ? [{ label: 'Orion Group', value: project.organizationId }]
          : [],
      ),
    );
    reportMocks.state = state;
    const config = storedSavedReportConfigSchema.parse({
      dateRange: {
        kind: 'absolute',
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-31T00:00:00.000Z',
      },
      filters: {},
      grouping: ['project'],
      organizationIds: [orionOrganizationId, foreignOrganizationId],
      projectIds: [orionProjectId],
    });
    reportMocks.listSavedReports.mockResolvedValueOnce([
      { id: 'deferred', name: 'Deferred', config },
    ]);
    const wrapper = mountReportsView(pmReportToken('workspace-a'));
    await flushPromises();
    wrapper
      .getComponent({ name: 'SavedReportsBar' })
      .vm.$emit('select', 'deferred');
    await flushPromises();

    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({
      organizationIds: [orionOrganizationId, foreignOrganizationId],
      projectIds: [orionProjectId],
    });
    expect(reportMocks.errorToast).not.toHaveBeenCalled();

    // The visible projects arrive: only the organizations PM can reach through
    // them survive the owed organization check.
    state.projectsLoaded.value = true;
    visibleProjects.value = [
      {
        id: orionProjectId,
        label: 'Orion project',
        organizationId: orionOrganizationId,
      },
    ];
    await flushPromises();

    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({
      organizationIds: [orionOrganizationId],
      projectIds: [orionProjectId],
    });
    expect(reportMocks.errorToast).toHaveBeenCalledWith(
      'Some organizations in this report are no longer available and were removed from the filter.',
    );
    wrapper.unmount();
  });

  it('defers the admin organization check while organizations are still loading', async () => {
    const orionOrganizationId = '22222222-2222-4222-8222-222222222221';
    const orionProjectId = '11111111-1111-4111-8111-111111111111';
    const state = createReportState();
    state.projectsLoaded = ref(false);
    state.organizationsLoaded = ref(false);
    // Simulates the single query-backed option computeds: the view keeps the
    // same instances while the underlying lists resolve.
    const visibleProjects = ref<
      { id: string; label: string; organizationId: string | null }[]
    >([]);
    state.allProjectOptions = computed(() =>
      visibleProjects.value.map((project) => ({
        label: project.label,
        value: project.id,
      })),
    );
    state.projectOrganizationById = computed(
      () =>
        new Map(
          visibleProjects.value.map((project) => [
            project.id,
            project.organizationId,
          ]),
        ),
    );
    const visibleOrganizations = ref<{ label: string; value: string }[]>([]);
    state.organizationOptions = computed(() => visibleOrganizations.value);
    reportMocks.state = state;
    const config = storedSavedReportConfigSchema.parse({
      dateRange: {
        kind: 'absolute',
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-31T00:00:00.000Z',
      },
      filters: {},
      grouping: ['project'],
      organizationIds: [orionOrganizationId],
      projectIds: [orionProjectId],
    });
    reportMocks.listSavedReports.mockResolvedValueOnce([
      { id: 'loading', name: 'Loading', config },
    ]);
    const wrapper = mountReportsView();
    await flushPromises();
    wrapper
      .getComponent({ name: 'SavedReportsBar' })
      .vm.$emit('select', 'loading');
    await flushPromises();

    // Both option lists are pending: identities survive untouched and no
    // fallback is reported.
    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({
      organizationIds: [orionOrganizationId],
      projectIds: [orionProjectId],
    });
    expect(reportMocks.errorToast).not.toHaveBeenCalled();

    // The waves arrive and still match the preset: no fallback.
    state.projectsLoaded.value = true;
    state.organizationsLoaded.value = true;
    visibleProjects.value = [
      {
        id: orionProjectId,
        label: 'Orion project',
        organizationId: orionOrganizationId,
      },
    ];
    visibleOrganizations.value = [
      { label: 'Orion Group', value: orionOrganizationId },
    ];
    await flushPromises();

    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({
      organizationIds: [orionOrganizationId],
      projectIds: [orionProjectId],
    });
    expect(reportMocks.errorToast).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('reconciles owed checks against live filter edits after the options arrive', async () => {
    const orionOrganizationId = '22222222-2222-4222-8222-222222222221';
    const orionProjectId = '11111111-1111-4111-8111-111111111111';
    const missingProjectId = '11111111-1111-4111-8111-111111111112';
    const state = createReportState();
    state.projectsLoaded = ref(false);
    const visibleProjects = ref<
      { id: string; label: string; organizationId: string | null }[]
    >([]);
    state.allProjectOptions = computed(() =>
      visibleProjects.value.map((project) => ({
        label: project.label,
        value: project.id,
      })),
    );
    state.projectOrganizationById = computed(
      () =>
        new Map(
          visibleProjects.value.map((project) => [
            project.id,
            project.organizationId,
          ]),
        ),
    );
    state.organizationOptions = computed(() => [
      { label: 'Orion Group', value: orionOrganizationId },
    ]);
    reportMocks.state = state;
    const config = storedSavedReportConfigSchema.parse({
      dateRange: {
        kind: 'absolute',
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-31T00:00:00.000Z',
      },
      filters: {},
      grouping: ['project'],
      organizationIds: [orionOrganizationId],
      projectIds: [missingProjectId, orionProjectId],
    });
    reportMocks.listSavedReports.mockResolvedValueOnce([
      { id: 'deferred', name: 'Deferred', config },
    ]);
    const wrapper = mountReportsView();
    await flushPromises();
    wrapper
      .getComponent({ name: 'SavedReportsBar' })
      .vm.$emit('select', 'deferred');
    await flushPromises();

    // The user narrows the live selection to the project that stays
    // available before the option list resolves.
    wrapper
      .getComponent(ReportsTableStub)
      .vm.$emit('update:filters', {
        ...wrapper.getComponent(ReportsTableStub).props('filters'),
        projectIds: [orionProjectId],
      });
    await flushPromises();

    // The project list arrives without the preset's other project: the live
    // selection survives and the abandoned one is not resurrected or
    // reported.
    state.projectsLoaded.value = true;
    visibleProjects.value = [
      {
        id: orionProjectId,
        label: 'Orion project',
        organizationId: orionOrganizationId,
      },
    ];
    await flushPromises();

    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({
      organizationIds: [orionOrganizationId],
      projectIds: [orionProjectId],
      memberId: null,
    });
    expect(reportMocks.errorToast).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('does not drop a preset member when organizations resolve before the member list', async () => {
    const orionOrganizationId = '22222222-2222-4222-8222-222222222221';
    const availableMemberId = '33333333-3333-4333-8333-333333333331';
    const state = createReportState();
    // Organizations are already authoritative; only the member wave is still
    // pending.
    state.membersLoaded = ref(false);
    state.organizationOptions = computed(() => [
      { label: 'Orion Group', value: orionOrganizationId },
    ]);
    // Simulates the query-backed member options resolving with their wave.
    const visibleMemberOptions = ref<{ label: string; value: string }[]>([]);
    state.memberOptions = computed(() => visibleMemberOptions.value);
    reportMocks.state = state;
    const config = storedSavedReportConfigSchema.parse({
      dateRange: {
        kind: 'absolute',
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-31T00:00:00.000Z',
      },
      filters: {},
      grouping: ['project'],
      memberId: availableMemberId,
    });
    reportMocks.listSavedReports.mockResolvedValueOnce([
      { id: 'member', name: 'Member', config },
    ]);
    const wrapper = mountReportsView();
    await flushPromises();
    wrapper
      .getComponent({ name: 'SavedReportsBar' })
      .vm.$emit('select', 'member');
    await flushPromises();

    // Member readiness is the member wave, not the organization wave: the
    // check defers instead of running against an empty list, so the preset
    // member survives untouched and no false fallback is reported.
    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({ memberId: availableMemberId });
    expect(reportMocks.errorToast).not.toHaveBeenCalled();

    // Availability resolves with the option wave: the preset member remains
    // selected without a fallback.
    state.membersLoaded.value = true;
    visibleMemberOptions.value = [
      { label: 'Alex Admin', value: availableMemberId },
    ];
    await flushPromises();

    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({ memberId: availableMemberId });
    expect(reportMocks.errorToast).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('drops a preset member that is no longer available once member options arrive', async () => {
    const orionOrganizationId = '22222222-2222-4222-8222-222222222221';
    const unavailableMemberId = '33333333-3333-4333-8333-333333333332';
    const availableMemberId = '33333333-3333-4333-8333-333333333331';
    const state = createReportState();
    state.membersLoaded = ref(false);
    state.organizationOptions = computed(() => [
      { label: 'Orion Group', value: orionOrganizationId },
    ]);
    // Simulates the query-backed member options resolving with their wave.
    const visibleMemberOptions = ref<{ label: string; value: string }[]>([]);
    state.memberOptions = computed(() => visibleMemberOptions.value);
    reportMocks.state = state;
    const config = storedSavedReportConfigSchema.parse({
      dateRange: {
        kind: 'absolute',
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-31T00:00:00.000Z',
      },
      filters: {},
      grouping: ['project'],
      memberId: unavailableMemberId,
    });
    reportMocks.listSavedReports.mockResolvedValueOnce([
      { id: 'member', name: 'Member', config },
    ]);
    const wrapper = mountReportsView();
    await flushPromises();
    wrapper
      .getComponent({ name: 'SavedReportsBar' })
      .vm.$emit('select', 'member');
    await flushPromises();

    // The member list is still pending: the identity survives untouched and
    // no false fallback is reported while the check is owed.
    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({ memberId: unavailableMemberId });
    expect(reportMocks.errorToast).not.toHaveBeenCalled();

    // The member list arrives without the preset member: the owed check
    // drops it and reports the fallback.
    state.membersLoaded.value = true;
    visibleMemberOptions.value = [
      { label: 'Alex Admin', value: availableMemberId },
    ];
    await flushPromises();

    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({ memberId: null });
    expect(reportMocks.errorToast).toHaveBeenCalledWith(
      'This report referenced a member you can no longer see. Showing all instead.',
    );
    wrapper.unmount();
  });

  it('does not schedule reconciliation when the option lists are already loaded', async () => {
    const orionOrganizationId = '22222222-2222-4222-8222-222222222221';
    const orionProjectId = '11111111-1111-4111-8111-111111111111';
    const missingProjectId = '11111111-1111-4111-8111-111111111112';
    const state = createReportState();
    state.organizationOptions = computed(() => [
      { label: 'Orion Group', value: orionOrganizationId },
    ]);
    state.allProjectOptions = computed(() => [
      { label: 'Orion project', value: orionProjectId },
    ]);
    state.projectOrganizationById = computed(
      () => new Map([[orionProjectId, orionOrganizationId]]),
    );
    reportMocks.state = state;
    const config = storedSavedReportConfigSchema.parse({
      dateRange: {
        kind: 'absolute',
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-31T00:00:00.000Z',
      },
      filters: {},
      grouping: ['project'],
      organizationIds: [orionOrganizationId],
      projectIds: [orionProjectId, missingProjectId],
    });
    reportMocks.listSavedReports.mockResolvedValueOnce([
      { id: 'ready', name: 'Ready', config },
    ]);
    const wrapper = mountReportsView();
    await flushPromises();
    wrapper
      .getComponent({ name: 'SavedReportsBar' })
      .vm.$emit('select', 'ready');
    await flushPromises();

    // The apply-time check already handled the unavailable project.
    expect(
      wrapper.getComponent(ReportsTableStub).props('filters'),
    ).toMatchObject({
      organizationIds: [orionOrganizationId],
      projectIds: [orionProjectId],
    });
    expect(reportMocks.errorToast).toHaveBeenCalledWith(
      'Some projects in this report are no longer available and were removed from the filter.',
    );

    // No owed check exists, so re-toggling the option wave stays inert.
    state.projectsLoaded.value = false;
    await flushPromises();
    state.projectsLoaded.value = true;
    await flushPromises();
    expect(reportMocks.errorToast).toHaveBeenCalledTimes(1);
    expect(
      wrapper.getComponent(ReportsTableStub).props('filters').projectIds,
    ).toEqual([orionProjectId]);
    wrapper.unmount();
  });

  it('filters displayed rows through the organization map before the scoped refetch lands', async () => {
    const orionOrganizationId = '22222222-2222-4222-8222-222222222221';
    const foreignOrganizationId = '22222222-2222-4222-8222-222222222222';
    const orionProjectId = '11111111-1111-4111-8111-111111111111';
    const foreignProjectId = '11111111-1111-4111-8111-111111111112';
    const state = createReportState({
      rows: [
        {
          ...reportRow,
          id: 'orion-row',
          projectIds: [orionProjectId],
          projectName: 'Orion project',
        },
        {
          ...reportRow,
          id: 'foreign-row',
          projectIds: [foreignProjectId],
          projectName: 'Foreign project',
        },
      ],
    });
    state.organizationOptions = computed(() => [
      { label: 'Orion Group', value: orionOrganizationId },
    ]);
    state.projectOrganizationById = computed(
      () =>
        new Map([
          [orionProjectId, orionOrganizationId],
          [foreignProjectId, foreignOrganizationId],
        ]),
    );
    reportMocks.state = state;
    const config = storedSavedReportConfigSchema.parse({
      dateRange: {
        kind: 'absolute',
        dateFrom: '2026-05-01T00:00:00.000Z',
        dateTo: '2026-05-31T00:00:00.000Z',
      },
      filters: {},
      grouping: ['project'],
      organizationIds: [orionOrganizationId],
    });
    reportMocks.listSavedReports.mockResolvedValueOnce([
      { id: 'scoped', name: 'Scoped', config },
    ]);
    const wrapper = mountReportsView();
    await flushPromises();
    wrapper
      .getComponent({ name: 'SavedReportsBar' })
      .vm.$emit('select', 'scoped');
    await flushPromises();

    // The table rows must pass through filterReportRows with the organization
    // map: a row whose project belongs to another organization stays hidden
    // until the scoped refetch replaces it.
    const table = wrapper.getComponent(ReportsTableStub);
    expect(table.props('filters')).toMatchObject({
      organizationIds: [orionOrganizationId],
      projectIds: null,
    });
    expect(table.props('rows')).toEqual([
      expect.objectContaining({
        id: 'orion-row',
        projectName: 'Orion project',
      }),
    ]);
    expect(reportMocks.errorToast).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('updates preset state quietly without replacement collection reads', async () => {
    const wrapper = mountReportsView();
    await flushPromises();
    const bar = wrapper.getComponent({ name: 'SavedReportsBar' });
    bar.vm.$emit('saveAsNew', 'Billing');
    await flushPromises();
    expect(bar.props('activeId')).toBe('preset-1');
    expect(bar.props('isDirty')).toBe(false);
    expect(bar.props('presets')).toEqual([
      expect.objectContaining({ name: 'Billing' }),
    ]);

    await wrapper
      .get('[data-testid="change-report-grouping"]')
      .trigger('click');
    expect(bar.props('isDirty')).toBe(true);
    bar.vm.$emit('save');
    await flushPromises();
    expect(bar.props('isDirty')).toBe(false);
    bar.vm.$emit('rename', 'preset-1', 'Renamed');
    await flushPromises();
    expect(bar.props('presets')).toEqual([
      expect.objectContaining({ name: 'Renamed' }),
    ]);
    bar.vm.$emit('delete', 'preset-1');
    await flushPromises();
    expect(bar.props('activeId')).toBe(null);
    expect(bar.props('presets')).toEqual([]);
    expect(reportMocks.createSavedReport).toHaveBeenCalledOnce();
    expect(reportMocks.updateSavedReport).toHaveBeenCalledTimes(2);
    expect(reportMocks.deleteSavedReport).toHaveBeenCalledExactlyOnceWith(
      'preset-1',
    );
    expect(reportMocks.listSavedReports).toHaveBeenCalledOnce();
    expect(reportMocks.successToast).not.toHaveBeenCalled();
  });

  it('shows the reports skeleton during initial load', () => {
    reportMocks.state = createReportState({
      isInitialLoading: true,
      loading: true,
    });

    const wrapper = mountReportsView();

    expect(wrapper.get('[data-testid="reports-skeleton"]').text()).toContain(
      'reports',
    );
    expect(wrapper.text()).not.toContain('Export as CSV');
  });

  it('renders request errors separately with a retry action', async () => {
    const state = createReportState({
      loadError: 'No scope',
      hasRetainedRows: false,
    });
    state.initialLoaded.value = false;
    reportMocks.state = state;
    const wrapper = mountReportsView();

    expect(wrapper.text()).toContain('Failed to load reports');
    expect(wrapper.text()).toContain('No scope');

    await wrapper.get('button').trigger('click');

    expect(reportMocks.refresh).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'keeps recovery controls and distinguishes failed results from empty results (mobile: %s)',
    async (mobile) => {
      vi.stubGlobal('matchMedia', () => ({
        matches: mobile,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }));
      onTestFinished(() => {
        vi.unstubAllGlobals();
      });
      const state = createReportState();
      reportMocks.state = state;
      const wrapper = mountReportsView(undefined, { realTable: true });
      onTestFinished(() => wrapper.unmount());
      await flushPromises();
      const table = wrapper.getComponent(ReportsTable);
      expect(table.find('table').exists()).toBe(!mobile);
      expect(wrapper.findAllComponents(StatCard)).toHaveLength(4);

      table.vm.$emit('update:filters', {
        ...createDefaultReportTableFilters(),
        projectIds: ['project-1'],
      });
      state.loadError.value = 'Scope unavailable';
      await flushPromises();
      expect(table.text()).toContain('Project Orion');
      expect(wrapper.findAllComponents(StatCard)).toHaveLength(4);

      state.rows.value = [];
      state.hasRetainedRows.value = false;
      await flushPromises();
      expect(wrapper.getComponent(ReportsTable).element).toBe(table.element);
      expect(wrapper.text()).toContain('Scope unavailable');
      expect(wrapper.text()).not.toContain('No report rows found');
      expect(wrapper.findAllComponents(StatCard)).toHaveLength(0);
      expect(wrapper.get('[data-testid="export-reports"]').attributes()).toHaveProperty('disabled');
      const retry = wrapper.findAll('button').find((button) => button.text() === 'Retry');
      await retry!.trigger('click');
      expect(reportMocks.refresh).toHaveBeenCalledOnce();
      const clear = wrapper.findAll('button').find((button) => button.text() === 'Clear filters');
      await clear!.trigger('click');
      expect(table.props('filters')).toEqual(createDefaultReportTableFilters());

      state.loadError.value = null;
      state.hasRetainedRows.value = true;
      await flushPromises();
      expect(wrapper.text()).not.toContain('Scope unavailable');
      expect(wrapper.text()).toContain('No report rows found');
      expect(wrapper.findAllComponents(StatCard)).toHaveLength(4);
    },
    15_000,
  );

  it.each([false, true])('distinguishes retained empty and populated responses from failures (mobile: %s)', async (mobile) => {
    vi.stubGlobal('matchMedia', () => ({
      matches: mobile, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    const projectId = '11111111-1111-4111-8111-111111111111';
    reportMocks.useRealReportsData = true;
    const projectsRead = vi.spyOn(adminProjectsClient, 'listProjects')
      .mockResolvedValue([createPmProject(projectId, 'Project Orion')]);
    const rowsRead = vi.spyOn(adminReportsClient, 'getTimeReport')
      .mockResolvedValueOnce(createEmptyTimeReportResponse())
      .mockRejectedValueOnce(new Error('Empty refresh failed'))
      .mockResolvedValueOnce(createPopulatedTimeReportResponse(projectId, 'Project Orion'))
      .mockRejectedValueOnce(new Error('Populated refresh failed'))
      .mockResolvedValueOnce(createEmptyTimeReportResponse())
      .mockRejectedValueOnce(new Error('Current empty report refresh failed'));
    const queryClient = createTestQueryClient();
    const wrapper = mountReportsView(pmReportToken('workspace-a'), { realTable: true, queryClient });
    onTestFinished(() => {
      wrapper.unmount();
      queryClient.clear();
      projectsRead.mockRestore();
      rowsRead.mockRestore();
      vi.unstubAllGlobals();
    });
    await flushPromises();
    const table = wrapper.getComponent(ReportsTable);
    expect(table.find('table').exists()).toBe(!mobile);
    expect(table.text()).toContain('No report rows found');
    expect(wrapper.findAllComponents(StatCard)).toHaveLength(4);
    await table.get('[aria-label="Search report rows"]').setValue('Orion');
    const changeDate = async (day: number) => {
      table.vm.$emit('update:dateRange', [new Date(2026, 4, day), new Date(2026, 4, day + 1)]);
      await flushPromises();
    };
    await changeDate(1);
    expect(wrapper.text()).toContain('Empty refresh failed');
    expect(table.text()).not.toContain('No report rows found');
    expect(wrapper.findAllComponents(StatCard)).toHaveLength(0);
    expect(wrapper.text()).not.toContain('Showing previous report results');
    expect(wrapper.findAll('button').map(button => button.text())).toEqual(
      expect.arrayContaining(['Retry', 'Clear filters']),
    );
    expect(wrapper.get('[data-testid="export-reports"]').attributes()).toHaveProperty('disabled');

    await changeDate(3);
    expect(table.text()).toContain('Project Orion');
    await changeDate(5);
    expect(wrapper.text()).toContain('Populated refresh failed');
    expect(wrapper.text()).toContain('Showing previous report results');
    expect(table.text()).toContain('Project Orion');
    expect(wrapper.findAllComponents(StatCard).map(card => card.props('value'))).toContain('2h 00m');
    expect(wrapper.get('[data-testid="export-reports"]').attributes()).toHaveProperty('disabled');

    await changeDate(7);
    expect(table.text()).toContain('No report rows found');
    expect(wrapper.findAllComponents(StatCard)).toHaveLength(4);
    expect(wrapper.text()).not.toContain('Showing previous report results');

    await queryClient.refetchQueries({ type: 'active' });
    await flushPromises();
    expect(wrapper.text()).toContain('Current empty report refresh failed');
    expect(table.text()).not.toContain('No report rows found');
    expect(wrapper.findAllComponents(StatCard)).toHaveLength(0);
    expect(rowsRead).toHaveBeenCalledTimes(6);
  }, 30_000);

  it('keeps freshly loaded report rows current when only the member options refresh fails', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    const firstProjectId = '11111111-1111-4111-8111-111111111111';
    const currentProjectId = '11111111-1111-4111-8111-111111111112';
    reportMocks.useRealReportsData = true;
    const projectsRead = vi.spyOn(adminProjectsClient, 'listProjects').mockResolvedValue([
      createPmProject(firstProjectId, 'Project Orion'),
      createPmProject(currentProjectId, 'Current project'),
    ]);
    const organizationsRead = vi.spyOn(adminOrganizationsClient, 'listOrganizations').mockResolvedValue({ data: [] });
    const membersRead = vi.spyOn(adminMembersClient, 'listMembers')
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('Members unavailable'))
      .mockResolvedValue([]);
    const currentReport = createPopulatedTimeReportResponse(currentProjectId, 'Current project');
    const rowsRead = vi.spyOn(adminReportsClient, 'getTimeReport')
      .mockResolvedValueOnce(createPopulatedTimeReportResponse(firstProjectId, 'Project Orion'))
      .mockResolvedValue(currentReport);
    const queryClient = createTestQueryClient();
    const wrapper = mountReportsView(undefined, { realTable: true, queryClient });
    onTestFinished(() => {
      wrapper.unmount();
      queryClient.clear();
      projectsRead.mockRestore();
      organizationsRead.mockRestore();
      membersRead.mockRestore();
      rowsRead.mockRestore();
      vi.unstubAllGlobals();
    });
    await flushPromises();
    const table = wrapper.getComponent(ReportsTable);
    expect(table.text()).toContain('Project Orion');
    expect(rowsRead).toHaveBeenCalledOnce();

    await queryClient.refetchQueries({ type: 'active' });
    await flushPromises();
    expect(wrapper.text()).toContain('Members unavailable');
    expect(table.text()).toContain('Current project');
    expect(table.text()).not.toContain('Project Orion');
    expect(rowsRead).toHaveBeenCalledTimes(2);
    expect(wrapper.text()).not.toContain('Showing previous report results');
    expect(wrapper.get('[data-testid="export-reports"]').attributes()).not.toHaveProperty('disabled');

    await wrapper.findAll('button').find(button => button.text() === 'Retry')!.trigger('click');
    await flushPromises();
    expect(membersRead).toHaveBeenCalledTimes(3);
    expect(rowsRead).toHaveBeenCalledTimes(3);
    expect(wrapper.text()).not.toContain('Members unavailable');
    expect(table.text()).toContain('Current project');
  }, 30_000);

  it('updates a missing report project label on screen when restored project options arrive after the report', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    const projectId = '11111111-1111-4111-8111-111111111111';
    const originalProject = createPmProject(projectId, 'Project Orion');
    const renamedProject = { ...originalProject, name: 'Project Orion (2)' };
    reportMocks.useRealReportsData = true;
    const projectsRead = vi.spyOn(adminProjectsClient, 'listProjects').mockResolvedValue([originalProject]);
    const organizationsRead = vi.spyOn(adminOrganizationsClient, 'listOrganizations').mockResolvedValue({ data: [] });
    const membersRead = vi.spyOn(adminMembersClient, 'listMembers').mockResolvedValue([]);
    const initialResponse = createPopulatedTimeReportResponse(projectId, originalProject.name);
    const missingProjectResponse = {
      ...initialResponse,
      items: initialResponse.items.map((row) => ({ ...row, project: null })),
    };
    const rowsRead = vi.spyOn(adminReportsClient, 'getTimeReport').mockImplementation(async (query) =>
      query?.projectIds?.length ? missingProjectResponse : initialResponse,
    );
    const queryClient = createTestQueryClient();
    const wrapper = mountReportsView(undefined, { realTable: true, queryClient });
    onTestFinished(() => {
      wrapper.unmount();
      queryClient.clear();
      projectsRead.mockRestore();
      organizationsRead.mockRestore();
      membersRead.mockRestore();
      rowsRead.mockRestore();
      vi.unstubAllGlobals();
    });
    await flushPromises();
    const table = wrapper.getComponent(ReportsTable);
    table.vm.$emit('update:filters', {
      ...createDefaultReportTableFilters(), projectIds: [projectId],
    });
    await flushPromises();
    expect(rowsRead).toHaveBeenCalledTimes(2);
    expect(table.text()).toContain('Project Orion');
    const rowIds = (table.props('rows') as ReportTableRow[]).map((row) => row.id);
    expect(rowIds).toHaveLength(1);
    const scope = { role: 'admin', userId: 'admin', workspaceId: 'workspace-a' };
    const filteredKey = queryClient.getQueryCache().findAll({
      type: 'active', queryKey: reportsKeys.all(scope),
    })[0]!.queryKey;

    let resolveProjects!: (value: ProjectResponse[]) => void;
    projectsRead.mockReturnValueOnce(new Promise((resolve) => {
      resolveProjects = resolve;
    }));
    const refreshing = cancelAndInvalidateOrganizationUnarchive(queryClient, scope, 'org-1');
    await flushPromises();
    expect(rowsRead).toHaveBeenCalledTimes(3);
    expect(queryClient.getQueryData<ReportTableRow[]>(filteredKey)).toEqual([
      expect.objectContaining({
        projectIds: [projectId],
        projectName: null,
      }),
    ]);
    expect(table.text()).toContain('Project Orion');
    expect(table.text()).not.toContain('Project Orion (2)');

    resolveProjects([renamedProject]);
    await refreshing;
    await flushPromises();
    expect(table.text()).toContain('Project Orion (2)');
    expect((table.props('rows') as ReportTableRow[]).map((row) => row.id)).toEqual(rowIds);
    expect(rowsRead).toHaveBeenCalledTimes(3);
    expect(queryClient.getQueryData<ReportTableRow[]>(filteredKey)?.[0]?.projectName).toBeNull();

    // Return to the identical filtered key after a date change: the cache
    // remains reusable and its retained raw row gets today's authorized name.
    const originalDate = table.props('dateRange');
    table.vm.$emit('update:dateRange', [new Date(2026, 0, 1), new Date(2026, 0, 2)]);
    await flushPromises();
    expect(rowsRead).toHaveBeenCalledTimes(4);
    table.vm.$emit('update:dateRange', originalDate);
    await flushPromises();
    expect(rowsRead).toHaveBeenCalledTimes(4);
    expect(table.text()).toContain('Project Orion (2)');
    expect((table.props('rows') as ReportTableRow[]).map((row) => row.id)).toEqual(rowIds);
  }, 30_000);

  it.each(['scope', 'date'] as const)('does not re-request the current report when Retry is superseded by a %s change', async (change) => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }));
    const projectId = '11111111-1111-4111-8111-111111111111';
    const projects = [createPmProject(projectId, 'Project Orion'), createPmProject('11111111-1111-4111-8111-111111111112', 'Another project')];
    reportMocks.useRealReportsData = true;
    const projectsRead = vi.spyOn(adminProjectsClient, 'listProjects').mockResolvedValue(projects);
    const rowsRead = vi.spyOn(adminReportsClient, 'getTimeReport')
      .mockResolvedValue(createPopulatedTimeReportResponse(projectId, 'Project Orion'));
    const wrapper = mountReportsView(pmReportToken('workspace-a'), { realTable: true });
    onTestFinished(() => {
      wrapper.unmount();
      projectsRead.mockRestore();
      rowsRead.mockRestore();
      vi.unstubAllGlobals();
    });
    await flushPromises();
    expect(rowsRead).toHaveBeenCalledOnce();
    const table = wrapper.getComponent(ReportsTable);
    const originalDate = table.props('dateRange');
    const cachedDate: ReportDateRange = [new Date(2026, 4, 14), new Date(2026, 4, 15)];
    const scopedFilters = { ...createDefaultReportTableFilters(), projectIds: [projectId] };
    if (change === 'date') {
      table.vm.$emit('update:dateRange', cachedDate);
      table.vm.$emit('update:filters', scopedFilters);
      await flushPromises();
      expect(rowsRead).toHaveBeenCalledTimes(2);
    }
    rowsRead.mockRejectedValueOnce(new Error('Scope unavailable'));
    if (change === 'scope') {
      table.vm.$emit('update:filters', scopedFilters);
    } else {
      table.vm.$emit('update:dateRange', originalDate);
    }
    await flushPromises();
    const expectedReads = change === 'scope' ? 2 : 3;
    expect(rowsRead).toHaveBeenCalledTimes(expectedReads);
    expect(wrapper.text()).toContain('Scope unavailable');

    let resolveProjects!: (value: typeof projects) => void;
    projectsRead.mockReturnValueOnce(new Promise(resolve => {
      resolveProjects = resolve;
    }));
    const action = (label: string) => wrapper.findAll('button').find(button => button.text() === label)!;
    await action('Retry').trigger('click');
    await flushPromises();
    expect(projectsRead).toHaveBeenCalledTimes(2);
    expect(rowsRead).toHaveBeenCalledTimes(expectedReads);
    if (change === 'scope') {
      await action('Clear filters').trigger('click');
    } else {
      table.vm.$emit('update:dateRange', cachedDate);
    }
    await flushPromises();
    expect(rowsRead).toHaveBeenCalledTimes(expectedReads);
    resolveProjects(projects);
    await flushPromises();
    expect(rowsRead).toHaveBeenCalledTimes(expectedReads);
    expect(wrapper.text()).not.toContain('Scope unavailable');
    expect(table.text()).toContain('Project Orion');
  }, 30_000);

  it('resets to the restored report scope using the query cache and keeps local criteria request-free', async ({
    onTestFinished,
  }) => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const organizationId = '44444444-4444-4444-8444-444444444444';
    const projectId = '11111111-1111-4111-8111-111111111111';
    const otherProjectId = '11111111-1111-4111-8111-111111111112';
    const memberId = '22222222-2222-4222-8222-222222222222';
    const organization = { classification: 'manual', displayName: 'Orion Group', id: organizationId } as const;
    reportMocks.useRealReportsData = true;
    const projectsRead = vi.spyOn(adminProjectsClient, 'listProjects').mockResolvedValue([
      {
        ...createPmProject(projectId, 'Project Orion', organization),
        members: [{
          userId: memberId,
          displayName: 'Nina PM',
          email: 'nina@example.test',
          avatarUrl: null,
          role: 'pm',
        }],
      },
      createPmProject(otherProjectId, 'Another project'),
    ]);
    const wideResponse = createPopulatedTimeReportResponse(projectId, 'Project Orion');
    const rowsRead = vi.spyOn(adminReportsClient, 'getTimeReport')
      .mockImplementation(async query =>
        query?.organizationIds?.length || query?.projectIds?.length
          ? createEmptyTimeReportResponse()
          : wideResponse,
      );
    const queryClient = createTestQueryClient();
    const wrapper = mountReportsView(pmReportToken('workspace-a'), { realTable: true, queryClient });
    onTestFinished(() => {
      wrapper.unmount();
      queryClient.clear();
      projectsRead.mockRestore();
      rowsRead.mockRestore();
      vi.unstubAllGlobals();
    });
    await vi.waitFor(() => expect(rowsRead).toHaveBeenCalledOnce());
    await flushPromises();
    const table = wrapper.getComponent(ReportsTable);
    const selectScope = async (placeholder: string, id: string) => {
      const select = table.findAllComponents(MultiSelect)
        .find((control) => control.props('placeholder') === placeholder);
      select!.vm.$emit('update:modelValue', [id]);
      await flushPromises();
    };
    await selectScope('All organizations', organizationId);
    await selectScope('All projects', projectId);
    expect(rowsRead).toHaveBeenLastCalledWith(expect.objectContaining({
      organizationIds: [organizationId],
      projectIds: [projectId],
    }));
    // Remove the inactive unfiltered result to exercise a real cold reset.
    queryClient.removeQueries({ type: 'inactive' });
    rowsRead.mockClear();

    const clickClear = () => wrapper.findAll('button')
      .find((button) => button.text() === 'Clear filters')!.trigger('click');
    await clickClear();
    await vi.waitFor(() => expect(rowsRead).toHaveBeenCalledOnce());
    await flushPromises();
    expect(rowsRead).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      organizationIds: undefined,
      page: 1,
      projectIds: undefined,
    }));

    rowsRead.mockClear();
    await table.get('[aria-label="Search report rows"]').setValue('Orion');
    table.getComponent(AutoComplete).vm.$emit('update:modelValue', { label: 'Nina PM', value: memberId });
    table.findAllComponents(Select)
      .find((control) => control.props('ariaLabel') === 'Filter report rows by hours')!
      .vm.$emit('update:modelValue', 'gte8');
    await flushPromises();
    expect(table.props('filters')).toMatchObject({
      global: 'Orion',
      hours: 'gte8',
      memberId,
    });
    await clickClear();
    await flushPromises();
    expect(table.props('filters')).toEqual(createDefaultReportTableFilters());
    expect(rowsRead).not.toHaveBeenCalled();

    let resolvePending!: (response: TimeReportResponse) => void;
    rowsRead.mockReturnValueOnce(new Promise((resolve) => {
      resolvePending = resolve;
    }));
    await selectScope('All projects', otherProjectId);
    expect(rowsRead).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      projectIds: [otherProjectId],
    }));
    expect(table.find('[data-testid="reports-desktop-loading-row"]').exists()).toBe(true);
    expect(wrapper.findAllComponents(StatCard)).toHaveLength(0);

    await clickClear();
    await flushPromises();
    expect(rowsRead).toHaveBeenCalledOnce();
    expect(wrapper.findAllComponents(StatCard)).toHaveLength(4);
    expect(table.text()).toContain('Project Orion');
    const total = table.get('[data-testid="report-total-row"]');
    expect(total.text()).toContain('2h 00m');
    expect(total.text()).toContain('50%');
    expect(wrapper.findAllComponents(StatCard).map(card => card.props('value'))).toEqual(
      expect.arrayContaining(['2h 00m', '50%']),
    );
    expect(wrapper.get('[data-testid="export-reports"]').attributes()).not.toHaveProperty('disabled');

    const response = createEmptyTimeReportResponse();
    resolvePending({
      ...response,
      items: [{
        billable: null,
        billableSeconds: 0,
        billableShare: 0,
        entryCount: 1,
        firstStartedAt: '2026-05-01T10:00:00.000Z',
        lastStartedAt: '2026-05-01T12:00:00.000Z',
        nonBillableSeconds: 7200,
        project: { id: otherProjectId, name: 'Another project' },
        task: null,
        totalSeconds: 7200,
        user: { avatarUrl: null, displayName: 'Nina PM', email: 'nina@example.test', id: memberId },
      }],
      meta: { ...response.meta, total: 1 },
      summary: { ...response.summary, billableShare: 0, entryCount: 1, nonBillableSeconds: 7200, totalSeconds: 7200 },
    });
    await flushPromises();
    expect(table.text()).toContain('Project Orion');
    expect(wrapper.findAllComponents(StatCard).map(card => card.props('value'))).toContain('2h 00m');
    expect(table.text()).not.toContain('Another project');
    expect(rowsRead).toHaveBeenCalledOnce();
  }, 15_000);

  it('exports a CSV built from the on-screen tree without hitting the backend', async () => {
    const wrapper = mountReportsView();
    await flushPromises();

    expect(wrapper.text()).toContain('Tracked Hours');
    expect(wrapper.text()).toContain('Across 1 member');
    expect(wrapper.text()).toContain('2h 00m tracked this period');
    expect(wrapper.get('[data-testid="reports-table"]').text()).toContain(
      '1 rows',
    );

    await triggerExport(wrapper, 'csv');

    // CSV never reaches the backend — it is serialised from the on-screen tree.
    expect(reportMocks.exportReportPdf).not.toHaveBeenCalled();
    expect(reportMocks.downloadReportExport).toHaveBeenCalledWith({
      blob: expect.any(Blob),
      filename: 'time-report.csv',
    });
    expect(lastDownloadedBlob().type).toBe('text/csv;charset=utf-8');
    expect(reportMocks.successToast).toHaveBeenCalledWith(
      'Download started: time-report.csv.',
    );
  });

  it('exports a CSV even when the loaded report has no rows', async () => {
    reportMocks.state = createReportState({ rows: [] });

    const wrapper = mountReportsView();
    await flushPromises();

    await triggerExport(wrapper, 'csv');

    expect(reportMocks.downloadReportExport).toHaveBeenCalledWith({
      blob: expect.any(Blob),
      filename: 'time-report.csv',
    });
    expect(lastDownloadedBlob().type).toBe('text/csv;charset=utf-8');
    expect(reportMocks.successToast).toHaveBeenCalledWith(
      'Download started: time-report.csv.',
    );
    expect(reportMocks.infoToast).not.toHaveBeenCalled();
  });

  it('renders a PDF from the on-screen document through the export menu', async () => {
    const wrapper = mountReportsView();
    await flushPromises();

    await triggerExport(wrapper, 'pdf');

    // The server only styles the document the view builds from the screen.
    expect(reportMocks.exportReportPdf).toHaveBeenCalledWith(
      expect.objectContaining({
        columns: ['NAME', 'HOURS', 'BILLABLE', 'BILL %'],
        masthead: { tag: 'TIME REPORT', wordmark: 'GiTiempo' },
        title: 'Time report',
      }),
    );
    expect(reportMocks.downloadReportExport).toHaveBeenCalledWith({
      blob: expect.any(Blob),
      filename: 'time-report.pdf',
    });
    expect(lastDownloadedBlob().type).toBe('application/pdf');
    expect(reportMocks.successToast).toHaveBeenCalledWith(
      'Download started: time-report.pdf.',
    );
  });

  it('blocks export while the report date range is invalid', async () => {
    const wrapper = mountReportsView();
    await flushPromises();

    await wrapper
      .get('[data-testid="set-invalid-report-date"]')
      .trigger('click');

    const exportButton = wrapper.get('[data-testid="export-reports"]');
    expect((exportButton.element as HTMLButtonElement).disabled).toBe(true);

    await triggerExport(wrapper, 'csv');

    expect(reportMocks.downloadReportExport).not.toHaveBeenCalled();
    expect(reportMocks.exportReportPdf).not.toHaveBeenCalled();
  });

  it('keeps rendered report content busy and blocks export while prior rows await a new date range', async () => {
    reportMocks.state = createReportState({
      isDateRangeChangePending: true,
      isShowingPreviousRows: true,
    });

    const wrapper = mountReportsView();
    await flushPromises();

    expect(wrapper.get('[data-testid="reports-table"]').text()).toContain(
      '1 rows',
    );
    expect(wrapper.find('[data-testid="reports-skeleton"]').exists()).toBe(
      false,
    );
    expect(wrapper.find('[aria-busy="true"]').exists()).toBe(true);
    expect(
      (
        wrapper.get('[data-testid="export-reports"]')
          .element as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    await triggerExport(wrapper, 'csv');
    expect(reportMocks.downloadReportExport).not.toHaveBeenCalled();
  });

  it('retains report content with retry feedback and blocks export after a changed-range failure', async () => {
    reportMocks.state = createReportState({
      loadError: 'Temporary outage',
      isShowingPreviousRows: true,
    });
    const wrapper = mountReportsView();
    await flushPromises();
    expect(wrapper.get('[data-testid="reports-table"]').text()).toContain(
      '1 rows',
    );
    expect(wrapper.text()).toContain('Temporary outage');
    expect(wrapper.text()).not.toContain('Failed to load reports');
    expect(
      (
        wrapper.get('[data-testid="export-reports"]')
          .element as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    await triggerExport(wrapper, 'csv');
    expect(reportMocks.downloadReportExport).not.toHaveBeenCalled();
    const retry = wrapper
      .findAll('button')
      .find((button) => button.text() === 'Retry');
    expect(retry).toBeDefined();
    await retry!.trigger('click');
    expect(reportMocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('surfaces PDF export failures as error toasts', async () => {
    reportMocks.exportReportPdf.mockRejectedValueOnce(
      new Error('PDF export failed'),
    );

    const wrapper = mountReportsView();
    await flushPromises();

    await triggerExport(wrapper, 'pdf');

    expect(reportMocks.downloadReportExport).not.toHaveBeenCalled();
    expect(reportMocks.errorToast).toHaveBeenCalledWith('PDF export failed', {
      error: expect.any(Error),
      logContext: { action: 'export-reports', feature: 'reports' },
    });
  });

  it('feeds header grouping back into report state and reflects it in the export', async () => {
    const wrapper = mountReportsView();
    await flushPromises();

    await wrapper
      .get('[data-testid="change-report-grouping"]')
      .trigger('click');

    // The header control drives report state, which the export mirrors.
    const state = reportMocks.state as ReturnType<typeof createReportState>;
    expect(state.grouping.value).toEqual(['member']);

    await triggerExport(wrapper, 'pdf');

    expect(reportMocks.exportReportPdf).toHaveBeenCalledWith(
      expect.objectContaining({
        filters: expect.stringContaining('Grouping: Member'),
      }),
    );
  });

  it('exports the filtered hierarchy with weighted totals even when collapsed', async ({
    onTestFinished,
  }) => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const rows = [
      {
        ...reportRow,
        totalSeconds: 16 * 3600,
        billableSeconds: 16 * 3600,
        nonBillableSeconds: 0,
        billableShare: 1,
      },
      {
        ...reportRow,
        id: 'project-2',
        projectIds: ['project-2'],
        projectName: 'Billing API',
        memberIds: ['member-2'],
        memberName: 'Nina PM',
        totalSeconds: 8 * 3600,
        billableSeconds: 0,
        nonBillableSeconds: 8 * 3600,
        billableShare: 0,
      },
      {
        ...reportRow,
        id: 'project-3',
        projectIds: ['project-3'],
        projectName: 'Short project',
      },
    ];
    const state = createReportState({ rows });
    state.summary = computed(() => deriveReportSummaryView(rows));
    state.grouping.value = ['project', 'member'];
    reportMocks.state = state;
    const wrapper = mountReportsView(undefined, { realTable: true });
    onTestFinished(() => wrapper.unmount());
    await flushPromises();

    const cards = () =>
      wrapper.findAllComponents(StatCard).map((card) => card.props('value'));
    const loaded = cards();
    expect(loaded).toContain('26h 00m');
    expect(loaded).toContain('65%');
    const hours = wrapper
      .findAllComponents(Select)
      .find(
        (control) =>
          control.props('ariaLabel') === 'Filter report rows by hours',
      );
    hours!.vm.$emit('update:modelValue', 'gte8');
    await flushPromises();
    expect(wrapper.text()).not.toContain('Short project');

    const expectedRows = [
      {
        label: 'Project Orion',
        level: 0,
        hours: '16h 00m',
        billable: '16h 00m',
        share: '100%',
      },
      {
        label: 'Alex Admin',
        level: 1,
        hours: '16h 00m',
        billable: '16h 00m',
        share: '100%',
      },
      {
        label: 'Billing API',
        level: 0,
        hours: '8h 00m',
        billable: '0m',
        share: '0%',
      },
      {
        label: 'Nina PM',
        level: 1,
        hours: '8h 00m',
        billable: '0m',
        share: '0%',
      },
    ];
    const total = {
      label: 'Total',
      hours: '24h 00m',
      billable: '16h 00m',
      share: '67%',
    };

    for (const collapsed of [false, true]) {
      if (collapsed) {
        await wrapper
          .get('[aria-label="Toggle Project Orion group"]')
          .trigger('click');
      }
      const visible = expectedRows.filter(
        (row) => !collapsed || row.label !== 'Alex Admin',
      );
      const tableRows = wrapper.findAll('tbody tr');
      expect(tableRows).toHaveLength(visible.length);
      visible.forEach(({ label, hours, billable, share }, index) => {
        const cells = tableRows[index]!.findAll('td').map((cell) =>
          cell.text(),
        );
        expect(cells[0]).toContain(label);
        expect(cells.slice(1, 4)).toEqual([hours, billable, share]);
      });
      const footer = wrapper.get('[data-testid="report-total-row"]').text();
      expect(footer).toContain(total.hours);
      expect(footer).toContain(total.billable);
      expect(footer).toContain(total.share);
      expect(cards()).toEqual(loaded);

      await triggerExport(wrapper, 'csv');
      const csv = await lastDownloadedCsv();
      const lines = csv.split('\n').slice(1);
      expect(lines).toHaveLength(expectedRows.length + 1);
      [...expectedRows, { ...total, level: 0 }].forEach((row, index) => {
        const label = '  '.repeat(row.level) + row.label;
        expect(lines[index]).toContain(
          `"${label}","${row.hours}","${row.billable}","${row.share}"`,
        );
      });

      await triggerExport(wrapper, 'pdf');
      expect(reportMocks.exportReportPdf.mock.calls.at(-1)?.[0]).toMatchObject({
        rows: expectedRows,
        total,
      });
    }

    await wrapper.get('button[aria-description]').trigger('click');
    await flushPromises();
    expect(wrapper.find('button[aria-description]').exists()).toBe(false);
    expect(wrapper.get('tbody').text()).toContain('Short project');
    expect(wrapper.get('[aria-label="Toggle Project Orion group"]').attributes('aria-expanded')).toBe('false');
    expect(wrapper.get('[data-testid="report-total-row"]').text()).toContain('65%');
    expect(cards()).toEqual(loaded);
    expect(reportMocks.refresh).not.toHaveBeenCalled();
    await triggerExport(wrapper, 'csv');
    const restoredCsv = await lastDownloadedCsv();
    expect(restoredCsv).toContain('"Short project"');
    expect(restoredCsv).toContain('"  Alex Admin","16h 00m"');
    expect(restoredCsv).toContain('"Total","26h 00m","17h 00m","65%"');
    await triggerExport(wrapper, 'pdf');
    expect(reportMocks.exportReportPdf.mock.calls.at(-1)?.[0]).toMatchObject({
      rows: expect.arrayContaining([
        expect.objectContaining({ label: 'Short project' }),
        expect.objectContaining({ label: 'Alex Admin', level: 1 }),
      ]),
      total: { hours: '26h 00m', billable: '17h 00m', share: '65%' },
    });
  });

  it('applies an aggregate table filter to the export instead of blocking it', async () => {
    const wrapper = mountReportsView();
    await flushPromises();

    // The billable-hours filter used to block export; now it flows into the
    // file so the export matches the filtered screen.
    await wrapper.get('[data-testid="set-billable-filter"]').trigger('click');

    const exportButton = wrapper.get('[data-testid="export-reports"]');
    expect((exportButton.element as HTMLButtonElement).disabled).toBe(false);

    await triggerExport(wrapper, 'csv');

    expect(reportMocks.downloadReportExport).toHaveBeenCalledWith({
      blob: expect.any(Blob),
      filename: 'time-report.csv',
    });
  });
});
