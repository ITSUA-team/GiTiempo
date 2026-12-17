import { mount } from '@vue/test-utils';
import { computed, defineComponent, nextTick, reactive, ref, watch } from 'vue';
import AutoComplete from 'primevue/autocomplete';
import MultiSelect from 'primevue/multiselect';
import PrimeVue from 'primevue/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_FILTER_IDS,
  type ProjectListResponse,
  type ProjectResponse,
} from '@gitiempo/shared';
import {
  giTiempoPrimeVueOptions,
  giTiempoSelfAppendedAutoCompleteOverlayStyle,
} from '@gitiempo/web-config/theme';
import { managementTableFilterMultiSelectPt } from '@gitiempo/web-shared';
import { computeDateRangePeriod, type DateRangeValue } from '@gitiempo/web-shared';
import {
  buildProjectOrganizationMap,
  createDefaultReportTableFilters,
  deriveProjectOptions,
  type ReportGrouping,
  type ReportTableRow,
} from '@/lib/report-view-model';
import ReportsTable from './ReportsTable.vue';

const toastMocks = vi.hoisted(() => ({ infoToast: vi.fn() }));

vi.mock('@/composables/feedback/useToasts', () => ({
  useToasts: () => toastMocks,
}));

type AutoCompletePt = {
  overlay?: {
    class?: string;
    style?: unknown;
  };
};

const SelectStub = defineComponent({
  props: {
    modelValue: {
      default: undefined,
      type: [String, Number, Boolean, null],
    },
    optionLabel: {
      default: 'label',
      type: String,
    },
    optionValue: {
      default: 'value',
      type: String,
    },
    options: {
      default: () => [],
      type: Array,
    },
    placeholder: {
      default: undefined,
      type: String,
    },
  },
  emits: ['update:modelValue'],
  computed: {
    resolvedLabel(): string | undefined {
      const options = this.options as Record<string, unknown>[];
      const match = options.find(
        (option) => option?.[this.optionValue] === this.modelValue,
      );

      return (
        (match?.[this.optionLabel] as string | undefined) ?? this.placeholder
      );
    },
  },
  template: '<div data-testid="select-stub">{{ resolvedLabel }}</div>',
});

function findFilterMultiSelect(
  wrapper: ReturnType<typeof mount>,
  placeholder: string,
) {
  return wrapper
    .findAllComponents(MultiSelect)
    .find((component) => component.props('placeholder') === placeholder)!;
}

function findProjectMultiSelect(wrapper: ReturnType<typeof mount>) {
  return findFilterMultiSelect(wrapper, 'All projects');
}

function findMemberFilter(wrapper: ReturnType<typeof mount>) {
  return wrapper.getComponent(AutoComplete);
}

function makeLeafRow(overrides: Partial<ReportTableRow>): ReportTableRow {
  return {
    billable: null,
    billableSeconds: 3600,
    billableShare: 0.5,
    entryCount: 2,
    id: 'project-1:no-task:member-1',
    lastStartedAt: '2026-05-02T10:00:00.000Z',
    memberIds: ['member-1'],
    memberName: 'Alex Admin',
    nonBillableSeconds: 3600,
    projectIds: ['project-1'],
    projectName: 'Project Orion',
    taskId: null,
    taskName: null,
    totalSeconds: 7200,
    ...overrides,
  };
}

const rows: ReportTableRow[] = [makeLeafRow({})];

function makeCascadeProject(
  id: string,
  name: string,
  organization: ProjectResponse['organization'] = null,
): ProjectResponse {
  return {
    accessScope: 'project',
    capabilities: { canManageTasks: true },
    color: null,
    createdAt: '2026-05-01T10:00:00.000Z',
    description: null,
    id,
    isActive: true,
    members: [],
    name,
    organization,
    source: 'manual',
    referenceProvenance: null,
    timeRoundingStepMinutes: null,
    trackingMode: 'managed',
    totalSeconds: 0,
    updatedAt: '2026-05-01T10:00:00.000Z',
    visibility: 'public',
    workspaceId: 'workspace-1',
    defaultBillableForTasks: true,
  };
}

function mountTable({
  grouping = ['project'] as ReportGrouping,
  filters = createDefaultReportTableFilters(),
  loading = false,
  tableRows = rows,
  memberOptions = [{ label: 'Alex Admin', value: 'member-1' }],
  organizationOptions = [{ label: 'Orion Group', value: 'org-1' }],
  projectOptions = [{ label: 'Project Orion', value: 'project-1' }],
  projectOrganizationById = new Map<string, string | null>(),
} = {}) {
  return mount(ReportsTable, {
    props: {
      dateRange: null,
      grouping,
      filters,
      loading,
      memberOptions,
      organizationOptions,
      projectOptions,
      projectOrganizationById,
      rows: tableRows,
    },
    global: {
      plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
      stubs: {
        Select: SelectStub,
      },
    },
  });
}

type MobileViewportChangeHandler = (event: MediaQueryListEvent) => void;

const mobileViewportChangeHandlers = new Set<MobileViewportChangeHandler>();

function setMobileViewport(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      addEventListener: (_type: string, handler: MobileViewportChangeHandler) => {
        mobileViewportChangeHandlers.add(handler);
      },
      addListener: (handler: MobileViewportChangeHandler) => {
        mobileViewportChangeHandlers.add(handler);
      },
      dispatchEvent: vi.fn(),
      matches,
      media: query,
      onchange: null,
      removeEventListener: (_type: string, handler: MobileViewportChangeHandler) => {
        mobileViewportChangeHandlers.delete(handler);
      },
      removeListener: (handler: MobileViewportChangeHandler) => {
        mobileViewportChangeHandlers.delete(handler);
      },
    })),
  });

  // A viewport switch re-evaluates the media query on every mounted
  // composable, so registered handlers observe the reported match state.
  for (const handler of [...mobileViewportChangeHandlers]) {
    handler({ matches } as MediaQueryListEvent);
  }
}

describe('ReportsTable', () => {
  beforeEach(() => {
    setMobileViewport(false);
    toastMocks.infoToast.mockReset();
  });

  it.each([false, true])('offers a single table reset for effective criteria (mobile %s)', async (mobile) => {
    setMobileViewport(mobile);
    const wrapper = mountTable();
    const buttons = () => wrapper.findAll('button').filter((button) => button.text() === 'Clear filters');
    expect(wrapper.find('table').exists()).toBe(!mobile);
    expect(buttons()).toHaveLength(0);
    await wrapper.setProps({ dateRange: [new Date(2026, 1, 1), new Date(2026, 1, 3)] });
    expect(buttons()).toHaveLength(0);
    await wrapper.setProps({ dateRange: null, grouping: ['member'] });
    expect(buttons()).toHaveLength(0);
    const defaults = createDefaultReportTableFilters();
    await wrapper.setProps({ filters: { ...defaults, global: '  ', projectIds: [], organizationIds: [] } });
    expect(buttons()).toHaveLength(0);
    const criteria: Partial<typeof defaults>[] = [
      { global: 'Orion' }, { projectIds: ['project-1', 'project-2'] },
      { organizationIds: ['org-1', 'org-2'] }, { memberId: 'member-1' },
      { hours: 'gte8' }, { billable: 'gte40' }, { billableShare: 'below50' }, { activity: 'last7' },
    ];
    for (const criterion of criteria) {
      await wrapper.setProps({ filters: { ...defaults, ...criterion } });
      expect(buttons()).toHaveLength(1);
    }
    await wrapper.setProps({ rows: [] });
    expect(buttons()).toHaveLength(1);
    await wrapper.setProps({ loading: true });
    expect(buttons()).toHaveLength(1);
    expect(buttons()[0]!.attributes('aria-description')).toBe(
      'Clears table filters and keeps the date range, grouping and selected report.',
    );
    await buttons()[0]!.trigger('click');
    expect(wrapper.emitted('clearFilters')).toHaveLength(1);
    expect(wrapper.emitted('update:dateRange')).toBeUndefined();
    expect(wrapper.emitted('update:grouping')).toBeUndefined();
    await wrapper.setProps({ filters: defaults });
    expect(buttons()).toHaveLength(0);
    wrapper.unmount();
  });

  it.each([false, true])('discards a pending member autocomplete on reset (mobile: %s)', async (mobile) => {
    setMobileViewport(mobile);
    vi.useFakeTimers();
    const defaults = createDefaultReportTableFilters();
    const wrapper = mountTable({ filters: { ...defaults, global: 'Orion' } });
    try {
      const input = () => wrapper.get<HTMLInputElement>(mobile
        ? '#mobile-report-member-filter'
        : 'input[aria-label="Filter report rows by member"]');
      await input().setValue('Alex');
      await wrapper.get('button[aria-description]').trigger('click');
      await wrapper.setProps({ filters: defaults });
      await vi.advanceTimersByTimeAsync(300);

      expect(input().element.value).toBe('');
      expect(input().attributes('aria-expanded')).toBe('false');
      expect(wrapper.getComponent(AutoComplete).props('suggestions')).toEqual([]);

      await input().setValue('Alex');
      await vi.advanceTimersByTimeAsync(300);
      expect(input().attributes('aria-expanded')).toBe('true');
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it('renders grouped report rows and exposes the global report-row search control', async () => {
    const filters = createDefaultReportTableFilters();
    const wrapper = mountTable({
      filters,
      grouping: ['project', 'member'],
      memberOptions: [
        { label: 'Alex Admin', value: 'member-1' },
        { label: 'Pat PM', value: 'member-2' },
      ],
      organizationOptions: [
        { label: 'Orion Group', value: 'org-1' },
        { label: 'Billing Group', value: 'org-2' },
      ],
      projectOptions: [
        { label: 'Project Orion', value: 'project-1' },
        { label: 'Billing API', value: 'project-2' },
      ],
    });

    expect(wrapper.text()).toContain('Results');
    expect(wrapper.text()).toContain('Project / Member');
    expect(wrapper.text()).toContain('Hours');
    expect(wrapper.text()).toContain('Billable');
    expect(wrapper.text()).toContain('Billable %');
    expect(wrapper.text()).toContain('Last activity');
    expect(wrapper.text()).toContain('Project Orion');
    expect(wrapper.text()).toContain('Alex Admin');
    expect(wrapper.text()).toContain('1 member');
    expect(wrapper.text()).toContain('Any');
    expect(wrapper.text()).toContain('2h 00m');
    expect(wrapper.text()).toContain('1h 00m');
    // hours/billable/billable-share/activity filters; the grouping builder
    // control carries its own test id.
    expect(wrapper.findAll('[data-testid="select-stub"]')).toHaveLength(4);
    expect(
      wrapper.find('[data-testid="report-grouping-add-level"]').exists(),
    ).toBe(true);
    expect(wrapper.findAll('[data-testid="report-mobile-card"]')).toHaveLength(
      0,
    );

    const search = wrapper.get('input[aria-label="Search report rows"]');
    const autoCompleteControls = wrapper.findAllComponents(AutoComplete);
    const projectFilter = findProjectMultiSelect(wrapper);
    const organizationFilter = findFilterMultiSelect(
      wrapper,
      'All organizations',
    );
    const memberFilter = findMemberFilter(wrapper);

    expect(autoCompleteControls).toHaveLength(1);
    for (const autoCompleteControl of autoCompleteControls) {
      expect(autoCompleteControl.props('appendTo')).not.toBe('self');
      expect(
        (autoCompleteControl.props('pt') as AutoCompletePt).overlay,
      ).toEqual({
        class: 'overflow-hidden box-content max-w-0 pr-9',
      });
    }
    expect(search.attributes('placeholder')).toBe('Search report rows');
    expect(projectFilter.props('modelValue')).toBeNull();
    expect(projectFilter.props('options')).toEqual([
      { label: 'Project Orion', value: 'project-1' },
      { label: 'Billing API', value: 'project-2' },
    ]);
    expect(projectFilter.props('display')).toBe('chip');
    expect(projectFilter.props('placeholder')).toBe('All projects');
    expect(projectFilter.props('optionLabel')).toBe('label');
    expect(projectFilter.props('optionValue')).toBe('value');
    expect(projectFilter.props('showClear')).toBe(true);
    expect(projectFilter.props('maxSelectedLabels')).toBe(0);
    expect(projectFilter.props('filterPlaceholder')).toBe('Search projects');
    expect(projectFilter.props('selectAll')).toBe(false);
    expect(projectFilter.props('pt')).toEqual({
      ...managementTableFilterMultiSelectPt,
      pcFilter: { root: { 'aria-label': 'Search projects' } },
    });
    expect(
      projectFilter.find('[aria-label="Filter report rows by project"]').exists() ||
        projectFilter.attributes('aria-label') === 'Filter report rows by project',
    ).toBe(true);
    expect(organizationFilter.props('modelValue')).toBeNull();
    expect(organizationFilter.props('options')).toEqual([
      { label: 'Orion Group', value: 'org-1' },
      { label: 'Billing Group', value: 'org-2' },
    ]);
    expect(organizationFilter.props('display')).toBe('chip');
    expect(organizationFilter.props('placeholder')).toBe('All organizations');
    expect(organizationFilter.props('optionLabel')).toBe('label');
    expect(organizationFilter.props('optionValue')).toBe('value');
    expect(organizationFilter.props('showClear')).toBe(true);
    expect(organizationFilter.props('maxSelectedLabels')).toBe(0);
    expect(organizationFilter.props('filterPlaceholder')).toBe(
      'Search organizations',
    );
    expect(organizationFilter.props('selectAll')).toBe(false);
    expect(organizationFilter.props('pt')).toEqual({
      ...managementTableFilterMultiSelectPt,
      pcFilter: { root: { 'aria-label': 'Search organizations' } },
    });
    expect(
      organizationFilter.find('[aria-label="Filter report rows by organization"]').exists() ||
        organizationFilter.attributes('aria-label') ===
          'Filter report rows by organization',
    ).toBe(true);
    expect(memberFilter.props('forceSelection')).toBe(true);
    expect(memberFilter.props('dropdownMode')).toBe('blank');
    expect(memberFilter.props('modelValue')).toBeNull();
    expect(memberFilter.props('placeholder')).toBe('All members');

    memberFilter.vm.$emit('complete', { query: '' });
    await nextTick();

    expect(findMemberFilter(wrapper).props('suggestions')).toEqual([
      { label: 'Alex Admin', value: 'member-1' },
      { label: 'Pat PM', value: 'member-2' },
    ]);

    await search.setValue('orion');

    memberFilter.vm.$emit('complete', { query: 'alex' });
    await nextTick();

    expect(findMemberFilter(wrapper).props('suggestions')).toEqual([
      { label: 'Alex Admin', value: 'member-1' },
    ]);

    await projectFilter.vm.$emit('update:modelValue', ['project-1', 'project-2']);
    expect(filters.projectIds).toEqual(['project-1', 'project-2']);

    await projectFilter.vm.$emit('update:modelValue', []);
    expect(filters.projectIds).toBeNull();

    await organizationFilter.vm.$emit('update:modelValue', ['org-2']);
    expect(filters.organizationIds).toEqual(['org-2']);
    expect(filters.projectIds).toBeNull();

    await organizationFilter.vm.$emit('update:modelValue', []);
    expect(filters.organizationIds).toBeNull();

    await projectFilter.vm.$emit('update:modelValue', ['project-1']);
    expect(filters.projectIds).toEqual(['project-1']);
    expect(filters.organizationIds).toBeNull();

    await projectFilter.vm.$emit('update:modelValue', []);
    expect(filters.projectIds).toBeNull();

    await memberFilter.vm.$emit('update:modelValue', {
      label: 'Alex Admin',
      value: 'member-1',
    });

    expect(filters.global).toBe('orion');
    expect(filters.organizationIds).toBeNull();
    expect(filters.projectIds).toBeNull();
    expect(filters.memberId).toBe('member-1');
  });

  it('exposes grouped columns following the configured grouping order', () => {
    const wrapper = mountTable({ grouping: ['member', 'project', 'task'] });

    expect(
      wrapper
        .findAll('[data-testid^="management-table-header-"]')
        .map((header) => header.attributes('data-testid')),
    ).toEqual([
      'management-table-header-group',
      'management-table-header-hours',
      'management-table-header-billable',
      'management-table-header-billableShare',
      'management-table-header-activity',
    ]);
    expect(wrapper.text()).toContain('Member / Project / Task');
  });

  it('renders grouping chips in order and appends a level through the builder', async () => {
    const wrapper = mountTable({ grouping: ['project', 'member'] });

    const chips = wrapper.findAll('[data-testid^="report-grouping-chip-"]');
    expect(chips.map((chip) => chip.attributes('data-testid'))).toEqual([
      'report-grouping-chip-project',
      'report-grouping-chip-member',
    ]);

    const addLevel = wrapper
      .findAllComponents(SelectStub)
      .find(
        (candidate) =>
          candidate.attributes('data-testid') === 'report-grouping-add-level',
      );
    expect(addLevel).toBeDefined();
    // only the unused dimension is offered
    expect(addLevel!.props('options')).toEqual([
      { label: 'Task', value: 'task' },
      { label: 'Billable', value: 'billable' },
    ]);

    addLevel!.vm.$emit('update:modelValue', 'task');
    await nextTick();

    expect(wrapper.emitted('update:grouping')).toEqual([
      [['project', 'member', 'task']],
    ]);
  });

  it('hides the add-level control when every dimension is grouped', () => {
    const wrapper = mountTable({
      grouping: ['project', 'member', 'task', 'billable'],
    });

    expect(
      wrapper.find('[data-testid="report-grouping-add-level"]').exists(),
    ).toBe(false);
  });

  it('renders billable rows as status pills with a group share bar', () => {
    const wrapper = mountTable({
      grouping: ['project', 'billable'],
      tableRows: [
        makeLeafRow({
          billableSeconds: 3600,
          nonBillableSeconds: 1800,
          totalSeconds: 5400,
        }),
      ],
    });

    // The project splits into a Billable and a Non-billable pill row…
    expect(
      wrapper.findAll('[data-testid="report-billable-pill"]'),
    ).toHaveLength(2);
    // …and the parent project row carries the billable-share bar (67%).
    expect(
      wrapper.find('[data-testid="report-billable-share"]').exists(),
    ).toBe(true);
    expect(wrapper.text()).toContain('67% billable');
  });

  it('removes a grouping level but never the last one', async () => {
    const wrapper = mountTable({ grouping: ['project', 'member'] });

    await wrapper
      .get('[data-testid="report-grouping-remove-member"]')
      .trigger('click');

    expect(wrapper.emitted('update:grouping')).toEqual([[['project']]]);

    const single = mountTable({ grouping: ['project'] });
    expect(
      single.find('[data-testid="report-grouping-remove-project"]').exists(),
    ).toBe(false);
  });

  it('reorders grouping levels by dragging a chip onto another', async () => {
    const wrapper = mountTable({ grouping: ['project', 'member'] });
    const chips = wrapper.findAll('[data-testid^="report-grouping-chip-"]');

    await chips[0]!.trigger('dragstart');
    await chips[1]!.trigger('drop');

    expect(wrapper.emitted('update:grouping')).toEqual([
      [['member', 'project']],
    ]);
  });

  it('renders a touch reorder pipeline and reorders via the stepper on mobile', async () => {
    setMobileViewport(true);

    const wrapper = mountTable({ grouping: ['project', 'member'] });

    // numbered drill-down cards with order captions
    expect(
      wrapper.find('[data-testid="report-grouping-chip-project"]').text(),
    ).toContain('Top level');
    expect(
      wrapper.find('[data-testid="report-grouping-chip-member"]').text(),
    ).toContain('within Project');

    // reorder controls are always present on touch — no desktop hover gating
    const moveLater = wrapper.find(
      '[data-testid="report-grouping-move-later-project"]',
    );
    expect(moveLater.exists()).toBe(true);
    expect(moveLater.classes()).not.toContain('opacity-0');

    await moveLater.trigger('click');
    expect(wrapper.emitted('update:grouping')).toEqual([
      [['member', 'project']],
    ]);
  });

  it('does not let the chip grab handler hijack a nested reorder button key press', async () => {
    const wrapper = mountTable({ grouping: ['project', 'member'] });
    const chip = wrapper.find('[data-testid="report-grouping-chip-project"]');

    // Enter on the button must activate the button, not toggle the chip's grab
    await wrapper
      .find('[data-testid="report-grouping-move-later-project"]')
      .trigger('keydown.enter');

    expect(chip.attributes('aria-grabbed')).toBe('false');
  });

  it('exposes each grouping chip as a labelled sortable control', () => {
    const wrapper = mountTable({ grouping: ['project', 'member'] });
    const chip = wrapper.find('[data-testid="report-grouping-chip-project"]');

    expect(chip.attributes('role')).toBe('button');
    expect(chip.attributes('tabindex')).toBe('0');
    expect(chip.attributes('aria-roledescription')).toBe(
      'sortable grouping level',
    );
    expect(chip.attributes('aria-label')).toBe('Project, level 1 of 2');
  });

  it('reorders with space to grab and arrow keys to move', async () => {
    const wrapper = mountTable({ grouping: ['project', 'member'] });
    const chip = wrapper.find('[data-testid="report-grouping-chip-project"]');

    await chip.trigger('keydown.space');
    expect(chip.attributes('aria-grabbed')).toBe('true');
    expect(
      wrapper.find('[data-testid="report-grouping-announcement"]').text(),
    ).toBe('Project, grabbed at position 1 of 2.');

    await chip.trigger('keydown.right');

    expect(wrapper.emitted('update:grouping')).toEqual([
      [['member', 'project']],
    ]);
  });

  it('grabs with enter as well as space', async () => {
    const wrapper = mountTable({ grouping: ['project', 'member'] });
    const chip = wrapper.find('[data-testid="report-grouping-chip-project"]');

    await chip.trigger('keydown.enter');
    expect(chip.attributes('aria-grabbed')).toBe('true');

    await chip.trigger('keydown.right');
    expect(wrapper.emitted('update:grouping')).toEqual([
      [['member', 'project']],
    ]);
  });

  it('keeps the grab alive across consecutive arrow presses', async () => {
    // Reordering moves the chip's DOM node; if focus is not restored the grab
    // ends after one press and the second arrow does nothing.
    const wrapper = mountTable({ grouping: ['project', 'member', 'task'] });
    const chip = wrapper.find('[data-testid="report-grouping-chip-project"]');

    await chip.trigger('keydown.enter');
    await chip.trigger('keydown.right');
    await chip.trigger('keydown.right');

    const emitted = wrapper.emitted('update:grouping') as unknown[][];
    expect(emitted.at(-1)).toEqual([['member', 'task', 'project']]);
  });

  it('keeps the move buttons reachable by tab', () => {
    // They are hidden until hover or focus, but focus reveals them, so they
    // are a discoverable keyboard path alongside the grab model.
    const wrapper = mountTable({ grouping: ['project', 'member'] });

    expect(
      wrapper
        .find('[data-testid="report-grouping-move-later-project"]')
        .attributes('tabindex'),
    ).toBeUndefined();
  });

  it('moves repeatedly from the same chevron', async () => {
    const wrapper = mountTable({ grouping: ['project', 'member', 'task'] });

    await wrapper
      .find('[data-testid="report-grouping-move-later-project"]')
      .trigger('click');
    await wrapper
      .find('[data-testid="report-grouping-move-later-project"]')
      .trigger('click');

    const emitted = wrapper.emitted('update:grouping') as unknown[][];
    expect(emitted.at(-1)).toEqual([['member', 'task', 'project']]);
  });

  it('announces the move for screen readers', async () => {
    const wrapper = mountTable({ grouping: ['project', 'member'] });
    const chip = wrapper.find('[data-testid="report-grouping-chip-project"]');

    await chip.trigger('keydown.space');
    await chip.trigger('keydown.right');

    const live = wrapper.find('[data-testid="report-grouping-announcement"]');
    expect(live.attributes('aria-live')).toBe('assertive');
    expect(live.text()).toBe('Project, moved to position 2 of 2.');
  });

  it('does not move past either end of the path', async () => {
    const wrapper = mountTable({ grouping: ['project', 'member'] });
    const chip = wrapper.find('[data-testid="report-grouping-chip-project"]');

    await chip.trigger('keydown.space');
    await chip.trigger('keydown.left');

    expect(wrapper.emitted('update:grouping')).toBeUndefined();
  });

  it('restores the original order when the grab is cancelled', async () => {
    const wrapper = mountTable({ grouping: ['project', 'member'] });
    const chip = wrapper.find('[data-testid="report-grouping-chip-project"]');

    await chip.trigger('keydown.space');
    await chip.trigger('keydown.right');
    await chip.trigger('keydown.esc');

    const emitted = wrapper.emitted('update:grouping') as unknown[][];
    // Last emission puts the original order back.
    expect(emitted.at(-1)).toEqual([['project', 'member']]);
    expect(
      wrapper.find('[data-testid="report-grouping-announcement"]').text(),
    ).toBe('Reorder cancelled.');
  });

  it('offers a pointer alternative to dragging', async () => {
    const wrapper = mountTable({ grouping: ['project', 'member'] });

    await wrapper
      .find('[data-testid="report-grouping-move-later-project"]')
      .trigger('click');

    expect(wrapper.emitted('update:grouping')).toEqual([
      [['member', 'project']],
    ]);
  });

  it('disables the move buttons at the ends of the path', () => {
    const wrapper = mountTable({ grouping: ['project', 'member'] });

    expect(
      wrapper
        .find('[data-testid="report-grouping-move-earlier-project"]')
        .attributes('disabled'),
    ).toBeDefined();
    expect(
      wrapper
        .find('[data-testid="report-grouping-move-later-member"]')
        .attributes('disabled'),
    ).toBeDefined();
  });

  it('renders the grouping hierarchy with derived subtotals and a total row', () => {
    const tableRows = [
      makeLeafRow({}),
      makeLeafRow({
        billableSeconds: 1800,
        id: 'project-1:no-task:member-2',
        memberIds: ['member-2'],
        memberName: 'Nina PM',
        nonBillableSeconds: 1800,
        totalSeconds: 3600,
      }),
      makeLeafRow({
        billableSeconds: 900,
        id: 'project-2:no-task:member-2',
        memberIds: ['member-2'],
        memberName: 'Nina PM',
        nonBillableSeconds: 900,
        projectIds: ['project-2'],
        projectName: 'Billing API',
        totalSeconds: 1800,
      }),
    ];
    const wrapper = mountTable({
      grouping: ['project', 'member'],
      tableRows,
    });

    // Orion subtotal folds both members' leaves
    expect(wrapper.text()).toContain('3h 00m');
    expect(wrapper.text()).toContain('2 members');
    expect(wrapper.text()).toContain('Billing API');
    // grand totals over every leaf
    const totalRow = wrapper.get('[data-testid="report-total-row"]');
    expect(totalRow.text()).toContain('Total');
    expect(totalRow.text()).toContain('3h 30m');
    expect(totalRow.text()).toContain('1h 45m');
  });

  it('collapses a group subtree while keeping its subtotal row visible', async () => {
    const tableRows = [
      makeLeafRow({}),
      makeLeafRow({
        id: 'project-2:no-task:member-2',
        memberIds: ['member-2'],
        memberName: 'Nina PM',
        projectIds: ['project-2'],
        projectName: 'Billing API',
      }),
    ];
    const wrapper = mountTable({
      grouping: ['project', 'member'],
      tableRows,
    });

    expect(wrapper.text()).toContain('Alex Admin');

    // Orion sorts first only on label ties; find its toggle by row order.
    const toggles = wrapper.findAll('[data-testid="report-row-toggle"]');
    expect(toggles).toHaveLength(2);

    const orionToggle = toggles.find((toggle) =>
      toggle.attributes('aria-label')?.includes('Project Orion'),
    );
    await orionToggle!.trigger('click');

    expect(wrapper.text()).not.toContain('Alex Admin');
    expect(wrapper.text()).toContain('Project Orion');
    expect(wrapper.text()).toContain('Nina PM');
  });

  it('renders mobile filters and keeps loaded report cards during refresh loading', async () => {
    setMobileViewport(true);

    const filters = createDefaultReportTableFilters();
    const wrapper = mountTable({ filters, loading: true });

    const autoCompleteControls = wrapper.findAllComponents(AutoComplete);
    const projectFilter = findProjectMultiSelect(wrapper);
    const organizationFilter = findFilterMultiSelect(
      wrapper,
      'All organizations',
    );

    // mobile hours/billable/billable-share/activity filters; the grouping
    // builder control carries its own test id.
    expect(wrapper.findAll('[data-testid="select-stub"]')).toHaveLength(4);
    expect(autoCompleteControls).toHaveLength(1);
    for (const autoCompleteControl of autoCompleteControls) {
      expect(autoCompleteControl.props('appendTo')).toBe('self');
      expect(
        (autoCompleteControl.props('pt') as AutoCompletePt).overlay?.style,
      ).toEqual(giTiempoSelfAppendedAutoCompleteOverlayStyle);
    }
    expect(projectFilter.props('inputId')).toBe('mobile-report-project-filter');
    expect(projectFilter.props('modelValue')).toBeNull();
    expect(projectFilter.props('placeholder')).toBe('All projects');
    expect(projectFilter.props('maxSelectedLabels')).toBe(0);
    expect(projectFilter.props('filterPlaceholder')).toBe('Search projects');
    expect(projectFilter.props('selectAll')).toBe(false);
    expect(projectFilter.props('pt')).toEqual({
      ...managementTableFilterMultiSelectPt,
      pcFilter: { root: { 'aria-label': 'Search projects' } },
    });
    expect(organizationFilter.props('inputId')).toBe(
      'mobile-report-organization-filter',
    );
    expect(organizationFilter.props('modelValue')).toBeNull();
    expect(organizationFilter.props('placeholder')).toBe('All organizations');
    expect(organizationFilter.props('maxSelectedLabels')).toBe(0);
    expect(organizationFilter.props('filterPlaceholder')).toBe(
      'Search organizations',
    );
    expect(organizationFilter.props('selectAll')).toBe(false);
    expect(organizationFilter.props('pt')).toEqual({
      ...managementTableFilterMultiSelectPt,
      pcFilter: { root: { 'aria-label': 'Search organizations' } },
    });

    // The mobile cascade matches the desktop order: organizations first
    // because selecting them narrows the project options.
    const filterLabelOrder = [
      'Organizations',
      'Projects',
      'Member',
      'Hours',
      'Billable',
      'Billable %',
      'Last activity',
    ];

    expect(
      wrapper
        .findAll('label')
        .map((label) => label.text())
        .filter((text) => filterLabelOrder.includes(text)),
    ).toEqual(filterLabelOrder);

    await organizationFilter.vm.$emit('update:modelValue', ['org-1']);
    expect(filters.organizationIds).toEqual(['org-1']);
    expect(filters.projectIds).toBeNull();

    await organizationFilter.vm.$emit('update:modelValue', []);
    expect(filters.organizationIds).toBeNull();

    expect(
      wrapper.findAll('[data-testid="reports-mobile-loading-card"]'),
    ).toHaveLength(0);
    expect(wrapper.findAll('[data-testid="report-mobile-card"]')).toHaveLength(
      1,
    );
    expect(wrapper.text()).toContain('2h 00m');
  });

  it('renders mobile loading cards when loading has no report rows yet', () => {
    setMobileViewport(true);

    const wrapper = mountTable({ loading: true, tableRows: [] });

    expect(
      wrapper.findAll('[data-testid="reports-mobile-loading-card"]'),
    ).toHaveLength(3);
    expect(wrapper.findAll('[data-testid="report-mobile-card"]')).toHaveLength(
      0,
    );
    expect(wrapper.text()).not.toContain('No report rows found');
  });

  it('renders desktop skeleton rows instead of a spinner when loading has no report rows yet', () => {
    const wrapper = mountTable({ loading: true, tableRows: [] });

    expect(
      wrapper.findAll('[data-testid="reports-desktop-loading-row"]'),
    ).toHaveLength(6);
    expect(wrapper.find('.p-datatable-mask').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('No report rows found');
  });

  it('keeps loaded desktop report rows without a spinner overlay during refresh loading', () => {
    const wrapper = mountTable({ loading: true });

    expect(wrapper.text()).toContain('Project Orion');
    expect(
      wrapper.findAll('[data-testid="reports-desktop-loading-row"]'),
    ).toHaveLength(0);
    expect(wrapper.find('.p-datatable-mask').exists()).toBe(false);
  });

  it('renders non-loading mobile report cards with grouped values on small viewports', () => {
    setMobileViewport(true);

    const wrapper = mountTable({ grouping: ['project', 'member'] });

    const mobileCards = wrapper.findAll('[data-testid="report-mobile-card"]');

    // one card per visible tree row: the project subtotal and its member leaf
    expect(mobileCards).toHaveLength(2);
    expect(mobileCards[0]?.text()).toContain('Project Orion');
    expect(mobileCards[0]?.text()).toContain('1 member');
    expect(mobileCards[1]?.text()).toContain('Alex Admin');
    expect(mobileCards[0]?.text()).toContain('2h 00m');
    expect(mobileCards[0]?.text()).toContain('1h 00m');
    expect(wrapper.findAllComponents(AutoComplete)).toHaveLength(1);
    // The organization and project multi-selects both render in the mobile grid.
    expect(wrapper.findAllComponents(MultiSelect)).toHaveLength(2);
  });

  it('shows billable %, a proportional meter, dimension badges, and leaf context on mobile cards', () => {
    setMobileViewport(true);

    const wrapper = mountTable({ grouping: ['project', 'member'] });
    const mobileCards = wrapper.findAll('[data-testid="report-mobile-card"]');

    // billableShare 0.5 -> "50%" and a half-filled meter
    expect(mobileCards[0]?.text()).toContain('50%');
    const meterFill = mobileCards[0]?.find('.bg-brand');
    expect(meterFill?.attributes('style')).toContain('width: 50%');

    // grouping dimension is badged: project -> folder, member -> user
    expect(mobileCards[0]?.find('.pi-folder').exists()).toBe(true);
    expect(mobileCards[1]?.find('.pi-user').exists()).toBe(true);

    // the leaf row falls back to its entry count for context
    expect(mobileCards[1]?.text()).toContain('2 entries');
  });

  it('toggles a mobile group row through its expand control', async () => {
    setMobileViewport(true);

    const wrapper = mountTable({ grouping: ['project', 'member'] });

    expect(wrapper.findAll('[data-testid="report-mobile-card"]')).toHaveLength(
      2,
    );

    const toggle = wrapper.find('[data-testid="report-mobile-toggle"]');
    expect(toggle.exists()).toBe(true);
    expect(toggle.attributes('aria-expanded')).toBe('true');
    // only the parent group carries a toggle; the member leaf has none
    expect(
      wrapper.findAll('[data-testid="report-mobile-toggle"]'),
    ).toHaveLength(1);

    await toggle.trigger('click');

    // collapsing the group drops its child card
    expect(wrapper.findAll('[data-testid="report-mobile-card"]')).toHaveLength(
      1,
    );
    expect(
      wrapper
        .find('[data-testid="report-mobile-toggle"]')
        .attributes('aria-expanded'),
    ).toBe('false');
  });

  it('exposes billable share and activity column filters that update the filter model', async () => {
    const filters = createDefaultReportTableFilters();
    const wrapper = mountTable({ filters });

    const selects = wrapper.findAllComponents(SelectStub);
    const findByOption = (label: string) =>
      selects.find((candidate) =>
        (candidate.props('options') as { label: string }[]).some(
          (option) => option.label === label,
        ),
      );

    const shareFilter = findByOption('90%+');
    const activityFilter = findByOption('Any time');

    expect(shareFilter).toBeDefined();
    expect(activityFilter).toBeDefined();

    shareFilter!.vm.$emit('update:modelValue', 'gte90');
    activityFilter!.vm.$emit('update:modelValue', 'last7');
    await nextTick();

    expect(filters.billableShare).toBe('gte90');
    expect(filters.activity).toBe('last7');
  });

  describe('organization to project filter cascade', () => {
    // Owns the filter state and the project-to-organization data exactly like
    // ReportsView/useReportOptions do, so the narrowing upstream and the
    // selection reconciliation inside the table can be exercised together.
    const orionOrganizationId = '22222222-2222-4222-8222-222222222221';
    const otherOrganizationId = '22222222-2222-4222-8222-222222222222';
    const orionProjectIdA = '11111111-1111-4111-8111-111111111211';
    const orionProjectIdB = '11111111-1111-4111-8111-111111111212';
    const otherProjectId = '11111111-1111-4111-8111-111111111213';
    const unassignedProjectId = '11111111-1111-4111-8111-111111111214';
    const hostProjects: ProjectListResponse = [
      makeCascadeProject(orionProjectIdA, 'Orion Alpha', {
        classification: 'manual',
        displayName: 'Orion Group',
        id: orionOrganizationId,
      }),
      makeCascadeProject(orionProjectIdB, 'Orion Beta', {
        classification: 'manual',
        displayName: 'Orion Group',
        id: orionOrganizationId,
      }),
      makeCascadeProject(otherProjectId, 'Other Gamma', {
        classification: 'manual',
        displayName: 'Other Group',
        id: otherOrganizationId,
      }),
      makeCascadeProject(unassignedProjectId, 'Unassigned Delta'),
    ];

    // eslint-disable-next-line vue/one-component-per-file
    const ReportsTableCascadeHost = defineComponent({
      name: 'ReportsTableCascadeHost',
      components: { ReportsTable },
      setup() {
        const dateRange = ref<DateRangeValue>(null);
        const filters = ref(createDefaultReportTableFilters());
        const grouping = ref<ReportGrouping>(['project']);
        const projectOptions = computed(() =>
          deriveProjectOptions(hostProjects, filters.value.organizationIds),
        );

        return {
          dateRange,
          filters,
          grouping,
          memberOptions: [{ label: 'Alex Admin', value: 'member-1' }],
          organizationOptions: [
            { label: 'Orion Group', value: orionOrganizationId },
            { label: 'Other Group', value: otherOrganizationId },
          ],
          projectOptions,
          projectOrganizationById: buildProjectOrganizationMap(hostProjects),
          rows: [makeLeafRow({})],
        };
      },
      template: `
        <ReportsTable
          v-model:date-range="dateRange"
          v-model:filters="filters"
          v-model:grouping="grouping"
          :loading="false"
          :member-options="memberOptions"
          :organization-options="organizationOptions"
          :project-organization-by-id="projectOrganizationById"
          :project-options="projectOptions"
          :rows="rows"
        />
      `,
    });

    function mountCascadeTable(): ReturnType<typeof mount> {
      return mount(ReportsTableCascadeHost, {
        global: {
          plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
          stubs: {
            Select: SelectStub,
          },
        },
      });
    }

    it.each([false, true])(
      'narrows project options when organizations are selected and restores them when cleared (mobile: %s)',
      async (mobile) => {
        setMobileViewport(mobile);
        const wrapper = mountCascadeTable();
        const projectFilter = findProjectMultiSelect(wrapper);
        const organizationFilter = findFilterMultiSelect(
          wrapper,
          'All organizations',
        );
        const allOptions = [
          { label: 'Orion Alpha', value: orionProjectIdA },
          { label: 'Orion Beta', value: orionProjectIdB },
          { label: 'Other Gamma', value: otherProjectId },
          { label: 'Unassigned Delta', value: unassignedProjectId },
        ];

        expect(projectFilter.props('options')).toEqual(allOptions);

        await organizationFilter.vm.$emit('update:modelValue', [
          orionOrganizationId,
        ]);

        // The unassigned project cannot match an organization filter and
        // leaves the dropdown with the other organization's projects.
        expect(projectFilter.props('options')).toEqual([
          { label: 'Orion Alpha', value: orionProjectIdA },
          { label: 'Orion Beta', value: orionProjectIdB },
        ]);

        await organizationFilter.vm.$emit('update:modelValue', []);

        expect(projectFilter.props('options')).toEqual(allOptions);
      },
    );

    it('drops a project selection that leaves the selected organizations', async () => {
      setMobileViewport(false);
      const wrapper = mountCascadeTable();
      const projectFilter = findProjectMultiSelect(wrapper);
      const organizationFilter = findFilterMultiSelect(
        wrapper,
        'All organizations',
      );

      await projectFilter.vm.$emit('update:modelValue', [
        orionProjectIdA,
        otherProjectId,
      ]);
      expect(projectFilter.props('modelValue')).toEqual([
        orionProjectIdA,
        otherProjectId,
      ]);

      await organizationFilter.vm.$emit('update:modelValue', [
        orionOrganizationId,
      ]);

      // Other Gamma belongs to a different organization and silently drops.
      expect(projectFilter.props('modelValue')).toEqual([orionProjectIdA]);
      expect(projectFilter.props('options')).toEqual([
        { label: 'Orion Alpha', value: orionProjectIdA },
        { label: 'Orion Beta', value: orionProjectIdB },
      ]);

      // A selection with no remaining projects resolves to "all in scope".
      await organizationFilter.vm.$emit('update:modelValue', [
        otherOrganizationId,
      ]);
      expect(projectFilter.props('modelValue')).toBeNull();
    });
  });

  describe('multi-select filters', () => {
    it('keeps a hidden project selection when select all matches an active search', async () => {
      const filters = createDefaultReportTableFilters();
      filters.projectIds = ['project-1'];
      const wrapper = mountTable({
        filters,
        projectOptions: [
          { label: 'Project Orion', value: 'project-1' },
          { label: 'Billing API', value: 'project-2' },
        ],
      });
      const projectFilter = findProjectMultiSelect(wrapper);

      await projectFilter.vm.$emit('filter', { value: 'billing' });
      await nextTick();

      // The controlled checkbox reflects only the visible matching project.
      expect(projectFilter.props('selectAll')).toBe(false);

      await projectFilter.vm.$emit('selectall-change', { checked: true });
      await nextTick();

      expect(filters.projectIds).toEqual(['project-1', 'project-2']);
      expect(projectFilter.props('selectAll')).toBe(true);
    });

    it('keeps hidden organization selections when select all unchecks with an active search', async () => {
      const filters = createDefaultReportTableFilters();
      filters.organizationIds = ['org-1', 'org-2', 'org-3'];
      const wrapper = mountTable({
        filters,
        organizationOptions: [
          { label: 'Orion Group', value: 'org-1' },
          { label: 'Billing Group', value: 'org-2' },
          { label: 'Other Group', value: 'org-3' },
        ],
      });
      const organizationFilter = findFilterMultiSelect(
        wrapper,
        'All organizations',
      );

      await organizationFilter.vm.$emit('filter', { value: 'billing' });
      await nextTick();

      // Only the visible matching organization is unchecked; the ones hidden
      // by the search stay selected.
      expect(organizationFilter.props('selectAll')).toBe(true);

      await organizationFilter.vm.$emit('selectall-change', { checked: false });
      await nextTick();

      expect(filters.organizationIds).toEqual(['org-1', 'org-3']);
    });

    it('toggles every option through select all with no active search', async () => {
      const filters = createDefaultReportTableFilters();
      const wrapper = mountTable({
        filters,
        organizationOptions: [
          { label: 'Orion Group', value: 'org-1' },
          { label: 'Billing Group', value: 'org-2' },
        ],
      });
      const organizationFilter = findFilterMultiSelect(
        wrapper,
        'All organizations',
      );

      expect(organizationFilter.props('selectAll')).toBe(false);

      await organizationFilter.vm.$emit('selectall-change', { checked: true });
      await nextTick();

      expect(filters.organizationIds).toEqual(['org-1', 'org-2']);
      expect(organizationFilter.props('selectAll')).toBe(true);

      await organizationFilter.vm.$emit('selectall-change', { checked: false });
      await nextTick();

      expect(filters.organizationIds).toBeNull();
    });

    it('resets the select-all search when the viewport switches so every option stays reachable', async () => {
      const filters = createDefaultReportTableFilters();
      const wrapper = mountTable({
        filters,
        projectOptions: [
          { label: 'Project Orion', value: 'project-1' },
          { label: 'Billing API', value: 'project-2' },
        ],
      });
      const projectFilter = findProjectMultiSelect(wrapper);

      await projectFilter.vm.$emit('filter', { value: 'billing' });
      await nextTick();

      // With the search active, select all would only cover the matching
      // subset.
      expect(projectFilter.props('selectAll')).toBe(false);

      setMobileViewport(true);
      await nextTick();

      // The switch dropped the mirrored search, so the fresh mobile select all
      // targets the unfiltered option list.
      await findProjectMultiSelect(wrapper).vm.$emit('selectall-change', {
        checked: true,
      });
      await nextTick();

      expect(filters.projectIds).toEqual(['project-1', 'project-2']);
      expect(findProjectMultiSelect(wrapper).props('selectAll')).toBe(true);

      wrapper.unmount();
    });

    it('matches accented options through select all with an unaccented search', async () => {
      const filters = createDefaultReportTableFilters();
      const wrapper = mountTable({
        filters,
        projectOptions: [
          { label: 'Project Orion', value: 'project-1' },
          { label: 'Café Pro', value: 'project-2' },
          { label: 'Über Project', value: 'project-3' },
        ],
      });
      const projectFilter = findProjectMultiSelect(wrapper);

      // PrimeVue's contains filter strips accents, so an unaccented query
      // keeps the accented options visible; the bulk toggle must agree.
      await projectFilter.vm.$emit('filter', { value: 'cafe' });
      await nextTick();

      await projectFilter.vm.$emit('selectall-change', { checked: true });
      await nextTick();

      expect(filters.projectIds).toEqual(['project-2']);
      expect(projectFilter.props('selectAll')).toBe(true);

      await projectFilter.vm.$emit('filter', { value: 'uber' });
      await nextTick();

      await projectFilter.vm.$emit('selectall-change', { checked: true });
      await nextTick();

      expect(filters.projectIds).toEqual(['project-2', 'project-3']);
    });

    it('matches non-decomposable accented options through select all with an unaccented search', async () => {
      const filters = createDefaultReportTableFilters();
      const wrapper = mountTable({
        filters,
        projectOptions: [
          { label: 'Billing API', value: 'project-1' },
          { label: 'Cœur Project', value: 'project-2' },
          { label: 'Ørion Org', value: 'project-3' },
          { label: 'Æon Group', value: 'project-4' },
        ],
      });
      const projectFilter = findProjectMultiSelect(wrapper);

      // NFD cannot decompose œ, ø or æ; PrimeVue's filter maps them through
      // its lookup table, so an unaccented query must still reach those
      // labels and the mirrored bulk toggle must agree.
      await projectFilter.vm.$emit('filter', { value: 'coeur' });
      await nextTick();

      await projectFilter.vm.$emit('selectall-change', { checked: true });
      await nextTick();

      expect(filters.projectIds).toEqual(['project-2']);
      expect(projectFilter.props('selectAll')).toBe(true);

      await projectFilter.vm.$emit('filter', { value: 'orion' });
      await nextTick();

      await projectFilter.vm.$emit('selectall-change', { checked: true });
      await nextTick();

      expect(filters.projectIds).toEqual(['project-2', 'project-3']);

      await projectFilter.vm.$emit('filter', { value: 'aeon' });
      await nextTick();

      await projectFilter.vm.$emit('selectall-change', { checked: true });
      await nextTick();

      expect(filters.projectIds).toEqual([
        'project-2',
        'project-3',
        'project-4',
      ]);
    });

    it('clears the select-all search on hide so the next bulk toggle covers every option', async () => {
      const filters = createDefaultReportTableFilters();
      filters.projectIds = ['project-2'];
      const wrapper = mountTable({
        filters,
        projectOptions: [
          { label: 'Project Orion', value: 'project-1' },
          { label: 'Café Pro', value: 'project-2' },
          { label: 'Billing API', value: 'project-3' },
        ],
      });
      const projectFilter = findProjectMultiSelect(wrapper);

      // PrimeVue keeps its internal filter across hide/reopen unless
      // reset-filter-on-hide clears it alongside the mirrored query.
      expect(projectFilter.props('resetFilterOnHide')).toBe(true);

      await projectFilter.vm.$emit('filter', { value: 'billing' });
      await nextTick();

      // With 'billing' active the bulk toggle only reaches the visible match.
      await projectFilter.vm.$emit('selectall-change', { checked: true });
      await nextTick();

      expect(filters.projectIds).toEqual(['project-2', 'project-3']);

      await projectFilter.vm.$emit('hide');
      await nextTick();

      // The hide reset dropped the search, so unchecking now clears the whole
      // selection instead of only the previously visible options; a cleared
      // selection reads as null, the shared no-filter state.
      await projectFilter.vm.$emit('selectall-change', { checked: false });
      await nextTick();

      expect(filters.projectIds).toBeNull();
    });

    it('keeps hidden selections when ctrl/meta+A selects all during an active search', async () => {
      const filters = createDefaultReportTableFilters();
      const wrapper = mountTable({
        filters,
        projectOptions: [
          { label: 'Project Orion', value: 'project-1' },
          { label: 'Billing API', value: 'project-2' },
          { label: 'Cascade Suite', value: 'project-3' },
        ],
      });
      const projectFilter = findProjectMultiSelect(wrapper);

      await projectFilter.vm.$emit('update:modelValue', [
        'project-1',
        'project-2',
      ]);
      await nextTick();

      await projectFilter.vm.$emit('filter', { value: 'cascade' });
      await nextTick();

      // PrimeVue's own Meta+A would replace the model with only the visible
      // options; the capture-phase handler must route through select all so
      // the hidden selections survive.
      await projectFilter.trigger('keydown', { code: 'KeyA', metaKey: true });
      await nextTick();

      expect(filters.projectIds).toEqual([
        'project-1',
        'project-2',
        'project-3',
      ]);
    });

    it('keeps hidden options when ctrl/meta+A unchecks all during an active search', async () => {
      const filters = createDefaultReportTableFilters();
      const wrapper = mountTable({
        filters,
        projectOptions: [
          { label: 'Project Orion', value: 'project-1' },
          { label: 'Billing API', value: 'project-2' },
          { label: 'Cascade Suite', value: 'project-3' },
        ],
      });
      const projectFilter = findProjectMultiSelect(wrapper);

      await projectFilter.vm.$emit('update:modelValue', [
        'project-1',
        'project-2',
        'project-3',
      ]);
      await nextTick();

      await projectFilter.vm.$emit('filter', { value: 'billing' });
      await nextTick();

      expect(projectFilter.props('selectAll')).toBe(true);

      // Ctrl+A over the narrowed list must uncheck only the searched option
      // and keep the ones the search hides.
      await projectFilter.trigger('keydown', { code: 'KeyA', ctrlKey: true });
      await nextTick();

      expect(filters.projectIds).toEqual(['project-1', 'project-3']);
    });

    it('ignores keydowns that are not the meta/ctrl+A bulk shortcut', async () => {
      const filters = createDefaultReportTableFilters();
      const wrapper = mountTable({
        filters,
        projectOptions: [
          { label: 'Project Orion', value: 'project-1' },
          { label: 'Billing API', value: 'project-2' },
          { label: 'Cascade Suite', value: 'project-3' },
        ],
      });
      const projectFilter = findProjectMultiSelect(wrapper);

      await projectFilter.vm.$emit('update:modelValue', ['project-1']);
      await nextTick();

      // Only KeyA combined with the modifier routes through the bulk toggle;
      // anything else must leave the selection untouched.
      await projectFilter.trigger('keydown', { code: 'KeyA' });
      await projectFilter.trigger('keydown', { code: 'KeyB', metaKey: true });
      await nextTick();

      expect(filters.projectIds).toEqual(['project-1']);
    });

    it('does not retoggle the selection while the bulk shortcut auto-repeats', async () => {
      const filters = createDefaultReportTableFilters();
      const wrapper = mountTable({
        filters,
        projectOptions: [
          { label: 'Project Orion', value: 'project-1' },
          { label: 'Billing API', value: 'project-2' },
          { label: 'Cascade Suite', value: 'project-3' },
        ],
      });
      const projectFilter = findProjectMultiSelect(wrapper);

      await projectFilter.trigger('keydown', { code: 'KeyA', metaKey: true });
      await nextTick();

      expect(filters.projectIds).toEqual([
        'project-1',
        'project-2',
        'project-3',
      ]);

      // Holding the shortcut keeps firing repeat keydowns; each one must be a
      // no-op instead of toggling the freshly selected options back off, and
      // it must stay swallowed rather than falling through to PrimeVue's
      // native replace-with-visible-options handler.
      await projectFilter.trigger('keydown', {
        code: 'KeyA',
        metaKey: true,
        repeat: true,
      });
      await nextTick();

      expect(filters.projectIds).toEqual([
        'project-1',
        'project-2',
        'project-3',
      ]);
    });

    it('selects all options with ctrl/meta+A without a search and toggles back to none', async () => {
      const filters = createDefaultReportTableFilters();
      const wrapper = mountTable({
        filters,
        projectOptions: [
          { label: 'Project Orion', value: 'project-1' },
          { label: 'Billing API', value: 'project-2' },
          { label: 'Cascade Suite', value: 'project-3' },
        ],
      });
      const projectFilter = findProjectMultiSelect(wrapper);

      await projectFilter.trigger('keydown', { code: 'KeyA', metaKey: true });
      await nextTick();

      expect(filters.projectIds).toEqual([
        'project-1',
        'project-2',
        'project-3',
      ]);
      expect(projectFilter.props('selectAll')).toBe(true);

      // The bulk shortcut always toggles, so a repeat over a complete
      // selection clears it back to null, the shared no-filter state.
      await projectFilter.trigger('keydown', { code: 'KeyA', ctrlKey: true });
      await nextTick();

      expect(filters.projectIds).toBeNull();
      expect(projectFilter.props('selectAll')).toBe(false);
    });

    it('clamps multi-select selections to MAX_FILTER_IDS ids', async () => {
      const filters = createDefaultReportTableFilters();
      const wrapper = mountTable({ filters });
      const organizationFilter = findFilterMultiSelect(
        wrapper,
        'All organizations',
      );
      const ids = Array.from(
        { length: MAX_FILTER_IDS + 1 },
        (_, index) => `org-${index}`,
      );

      await organizationFilter.vm.$emit('update:modelValue', ids);

      expect(filters.organizationIds).toHaveLength(MAX_FILTER_IDS);
      expect(filters.organizationIds).toEqual(ids.slice(0, MAX_FILTER_IDS));

      // The select-all union keeps prior selections first, so the extra
      // visible options fall to the cap without dropping earlier ones.
      await organizationFilter.vm.$emit('selectall-change', { checked: true });
      await nextTick();

      expect(filters.organizationIds).toEqual(ids.slice(0, MAX_FILTER_IDS));
      expect(filters.organizationIds).toHaveLength(MAX_FILTER_IDS);
    });

    it('shows a limit info toast when a project selection exceeds MAX_FILTER_IDS', async () => {
      const filters = createDefaultReportTableFilters();
      const wrapper = mountTable({ filters });
      const projectFilter = findProjectMultiSelect(wrapper);
      const ids = Array.from(
        { length: MAX_FILTER_IDS + 1 },
        (_, index) => `project-${index}`,
      );

      await projectFilter.vm.$emit('update:modelValue', ids);

      expect(filters.projectIds).toEqual(ids.slice(0, MAX_FILTER_IDS));
      expect(filters.projectIds).toHaveLength(MAX_FILTER_IDS);
      expect(toastMocks.infoToast).toHaveBeenCalledOnce();
      expect(toastMocks.infoToast).toHaveBeenCalledWith(
        `You can filter by up to ${MAX_FILTER_IDS} projects at a time. ` +
          `Only the first ${MAX_FILTER_IDS} were applied.`,
      );
    });

    it('does not show the limit toast when the project selection fits MAX_FILTER_IDS', async () => {
      const filters = createDefaultReportTableFilters();
      const wrapper = mountTable({ filters });
      const projectFilter = findProjectMultiSelect(wrapper);
      const ids = Array.from(
        { length: MAX_FILTER_IDS },
        (_, index) => `project-${index}`,
      );

      await projectFilter.vm.$emit('update:modelValue', ids);

      expect(filters.projectIds).toEqual(ids);
      expect(toastMocks.infoToast).not.toHaveBeenCalled();
    });

    it('shows the organization limit toast when select all unions past MAX_FILTER_IDS', async () => {
      const filters = createDefaultReportTableFilters();
      const orgIds = Array.from(
        { length: MAX_FILTER_IDS + 1 },
        (_, index) => `org-${index}`,
      );
      const wrapper = mountTable({
        filters,
        organizationOptions: orgIds.map((value, index) => ({
          label: `Org ${index}`,
          value,
        })),
      });
      const organizationFilter = findFilterMultiSelect(
        wrapper,
        'All organizations',
      );

      await organizationFilter.vm.$emit('selectall-change', { checked: true });
      await nextTick();

      expect(filters.organizationIds).toEqual(orgIds.slice(0, MAX_FILTER_IDS));
      expect(filters.organizationIds).toHaveLength(MAX_FILTER_IDS);
      expect(toastMocks.infoToast).toHaveBeenCalledOnce();
      expect(toastMocks.infoToast).toHaveBeenCalledWith(
        `You can filter by up to ${MAX_FILTER_IDS} organizations at a time. ` +
          `Only the first ${MAX_FILTER_IDS} were applied.`,
      );
    });

    it.each([false, true])(
      'shows a count summary instead of chip labels for several selections (mobile: %s)',
      async (mobile) => {
        setMobileViewport(mobile);
        const filters = createDefaultReportTableFilters();
        filters.projectIds = ['project-1', 'project-2', 'project-3'];
        const wrapper = mountTable({
          filters,
          projectOptions: [
            { label: 'Project Orion', value: 'project-1' },
            { label: 'Billing API', value: 'project-2' },
            { label: 'Other API', value: 'project-3' },
          ],
        });
        const projectFilter = findProjectMultiSelect(wrapper);

        expect(projectFilter.props('maxSelectedLabels')).toBe(0);
        expect(wrapper.text()).toContain('3 items selected');
      },
    );
  });

  it.each([false, true])('selects and clears Hours (mobile: %s)', async (mobile) => {
    setMobileViewport(mobile);
    const filters = reactive(createDefaultReportTableFilters());
    const wrapper = mountTable({ filters });
    const control = wrapper.findAllComponents(SelectStub).find((select) =>
      mobile
        ? select.attributes('id') === 'mobile-report-hours-filter'
        : select.attributes('aria-label') === 'Filter report rows by hours',
    );
    expect(control?.props('options')).toEqual([
      { label: 'Any', value: 'any' },
      { label: '8h+', value: 'gte8' },
      { label: '40h+', value: 'gte40' },
    ]);
    for (const value of ['gte8', 'gte40', 'any']) {
      control!.vm.$emit('update:modelValue', value);
      await nextTick();
      expect(filters.hours).toBe(value);
      expect(control!.props('modelValue')).toBe(value);
    }
  });

  it('applies aggregate filters against displayed group totals, not leaves', async () => {
    // reactive like the view's ref-wrapped filters, so mutations re-filter
    const filters = reactive(createDefaultReportTableFilters());
    const tableRows = [
      makeLeafRow({}),
      makeLeafRow({
        id: 'project-1:no-task:member-2',
        memberIds: ['member-2'],
        memberName: 'Nina PM',
      }),
      makeLeafRow({
        id: 'project-2:no-task:member-2',
        memberIds: ['member-2'],
        memberName: 'Nina PM',
        projectIds: ['project-2'],
        projectName: 'Billing API',
      }),
    ];
    const wrapper = mountTable({
      filters,
      grouping: ['project', 'member'],
      tableRows,
    });

    expect(wrapper.text()).toContain('Project Orion');
    expect(wrapper.text()).toContain('Billing API');

    filters.hours = 'gte8';
    await nextTick();
    // Orion totals 4h at the group level — under 8h, both groups hidden and
    // the total row disappears with them
    expect(wrapper.text()).not.toContain('Project Orion');
    expect(wrapper.find('[data-testid="report-total-row"]').exists()).toBe(
      false,
    );
    expect(wrapper.text()).toContain('No report rows found');
  });

  it('shows selected filter labels in the table filter row', () => {
    const filters = createDefaultReportTableFilters();
    filters.projectIds = ['project-1'];
    filters.memberId = 'member-1';
    filters.hours = 'gte40';
    filters.billable = 'gte8';

    const wrapper = mountTable({
      filters,
      memberOptions: [{ label: 'Selected Member', value: 'member-1' }],
      projectOptions: [{ label: 'Selected Project', value: 'project-1' }],
      tableRows: [],
    });

    expect(wrapper.text()).toContain('40h+');
    expect(wrapper.text()).toContain('Billable');
    expect(findProjectMultiSelect(wrapper).props('modelValue')).toEqual([
      'project-1',
    ]);
    expect(findMemberFilter(wrapper).props('modelValue')).toEqual({
      label: 'Selected Member',
      value: 'member-1',
    });
  });

  it('filters groups by the billable hours they display, keeping subtrees', () => {
    const filters = createDefaultReportTableFilters();
    filters.billable = 'gte8';

    const wrapper = mountTable({
      filters,
      grouping: ['project', 'member'],
      tableRows: [
        // Orion's 10h billable come from two 5h member leaves — a leaf-level
        // comparison would wrongly hide it under the 8h billable threshold.
        makeLeafRow({ billableSeconds: 5 * 3600, totalSeconds: 5 * 3600 }),
        makeLeafRow({
          billableSeconds: 5 * 3600,
          id: 'project-1:no-task:member-2',
          memberIds: ['member-2'],
          memberName: 'Pat PM',
          totalSeconds: 5 * 3600,
        }),
      ],
    });

    expect(wrapper.text()).toContain('Project Orion');
    expect(wrapper.text()).toContain('10h 00m');
  });

  describe('date range picker wiring', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    // Owns the date range exactly like ReportsView does and mirrors its
    // refetch link (useReportRefresh): a picker emission (live-apply: preset
    // click or completed selection — Confirm only closes the overlay)
    // promotes the range into the fetch filters and triggers the next rows
    // request.
    // eslint-disable-next-line vue/one-component-per-file
    const ReportsTableRangeHost = defineComponent({
      name: 'ReportsTableRangeHost',
      components: { ReportsTable },
      setup() {
        const dateRange = ref<DateRangeValue>(null);
        const filters = createDefaultReportTableFilters();
        const grouping = ref<ReportGrouping>(['project']);
        const refreshed = ref(0);
        const projectOrganizationById = new Map<string, string | null>();
        watch(
          [
            () => dateRange.value?.[0]?.getTime() ?? null,
            () => dateRange.value?.[1]?.getTime() ?? null,
          ],
          () => { refreshed.value += 1; },
        );
        return { dateRange, filters, grouping, projectOrganizationById, refreshed, rows };
      },
      template: `
        <div>
          <ReportsTable
            v-model:date-range="dateRange"
            v-model:filters="filters"
            v-model:grouping="grouping"
            :loading="false"
            :member-options="[{ label: 'Alex Admin', value: 'member-1' }]"
            :organization-options="[]"
            :project-options="[{ label: 'Project Orion', value: 'project-1' }]"
            :project-organization-by-id="projectOrganizationById"
            :rows="rows"
          />
          <span data-testid="report-range-refresh-count">{{ refreshed }}</span>
        </div>
      `,
    });

    it('applies a preset range to the report model immediately and Confirm only closes', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 0, 14, 15, 30));
      const wrapper = mount(ReportsTableRangeHost, {
        global: {
          plugins: [[PrimeVue, giTiempoPrimeVueOptions]],
          stubs: {
            Select: SelectStub,
            Teleport: true,
          },
        },
      });
      await nextTick();

      await wrapper.get('input[aria-label="Report date range"]').trigger('click');
      await nextTick();
      const reportsTable = wrapper.getComponent(ReportsTable);
      const preset = wrapper.get('[data-testid="date-range-preset-this-month"]');
      const expectedRange = computeDateRangePeriod('this-month');

      await preset.trigger('click');
      await nextTick();
      // The class is asserted on a freshly-queried node: applying the preset
      // re-renders the preset bar. Live-apply pushes the complete range to
      // the report model on the preset click itself.
      expect(wrapper.get('[data-testid="date-range-preset-this-month"]').classes()).toContain('text-brand');
      expect(reportsTable.emitted('update:dateRange')).toHaveLength(1);
      expect(reportsTable.props('dateRange')).toEqual(expectedRange);

      await wrapper.get('[data-testid="date-range-confirm"]').trigger('click');
      await nextTick();

      // Confirm is a close button under live-apply: the model keeps the
      // already-applied range and no extra emission or refresh happens.
      expect(reportsTable.emitted('update:dateRange')).toHaveLength(1);
      expect(reportsTable.props('dateRange')).toEqual(expectedRange);
      expect(wrapper.get('[data-testid="report-range-refresh-count"]').text()).toBe('1');
      wrapper.unmount();
    });
  });
});
