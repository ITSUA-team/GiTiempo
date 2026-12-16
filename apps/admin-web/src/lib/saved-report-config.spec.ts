import { describe, expect, it } from 'vitest';
import type { SavedReportConfig } from '@gitiempo/shared';
import {
  applyConfigToState,
  buildConfigFromState,
  createDefaultSavedReportState,
  describeSavedReportConfig,
  isSameSavedReportConfig,
  reconcileIdentityFilters,
  toApiGrouping,
  toUiGrouping,
  type SavedReportState,
} from './saved-report-config';

const NOW = new Date(2026, 6, 15, 13, 45);
const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000003';
const OTHER_ORGANIZATION_ID = '00000000-0000-4000-8000-000000000004';
const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const OTHER_PROJECT_ID = '00000000-0000-4000-8000-000000000009';
const MEMBER_ID = '00000000-0000-4000-8000-000000000002';

function makeState(
  overrides: Partial<SavedReportState> = {},
): SavedReportState {
  return { ...createDefaultSavedReportState(NOW), ...overrides };
}

function makeConfig(
  overrides: Partial<SavedReportConfig> = {},
): SavedReportConfig {
  return {
    dateRange: {
      dateFrom: '2026-06-01T00:00:00.000Z',
      dateTo: '2026-06-30T00:00:00.000Z',
      kind: 'absolute',
    },
    filters: {
      activity: 'today',
      billable: 'gte40',
      billableShare: 'below50',
      global: 'api',
      hours: 'gte40',
    },
    grouping: ['user', 'project'],
    memberId: MEMBER_ID,
    organizationIds: null,
    projectIds: [PROJECT_ID],
    ...overrides,
  };
}

describe('grouping vocabulary mapping', () => {
  it('maps UI members to API users and preserves order on round-trip', () => {
    expect(toApiGrouping(['project', 'member', 'task'])).toEqual([
      'project',
      'user',
      'task',
    ]);
    expect(toUiGrouping(toApiGrouping(['project', 'member', 'task']))).toEqual([
      'project',
      'member',
      'task',
    ]);
  });
});

describe('buildConfigFromState', () => {
  it('stores the chosen absolute window', () => {
    const config = buildConfigFromState(
      makeState({
        dateRange: [
          new Date('2026-05-01T00:00:00.000Z'),
          new Date('2026-06-01T00:00:00.000Z'),
        ],
      }),
      NOW,
    );

    expect(config.dateRange).toEqual({
      dateFrom: '2026-05-01T00:00:00.000Z',
      dateTo: '2026-06-01T00:00:00.000Z',
      kind: 'absolute',
    });
  });

  it('uses the report default as an absolute fallback when the control is empty', () => {
    const config = buildConfigFromState(makeState({ dateRange: null }), NOW);

    expect(config.dateRange.kind).toBe('absolute');
    expect(new Date(config.dateRange.dateFrom).getTime()).toBeLessThan(
      new Date(config.dateRange.dateTo).getTime(),
    );
  });

  it('carries grouping in API vocabulary and table filters', () => {
    const config = buildConfigFromState(
      makeState({
        filters: {
          activity: 'last7',
          billable: 'gte8',
          billableShare: 'gte90',
          global: 'orion',
          hours: 'gte8',
          memberId: MEMBER_ID,
          organizationIds: [ORGANIZATION_ID],
          projectIds: [PROJECT_ID, OTHER_PROJECT_ID],
        },
        grouping: ['project', 'member'],
      }),
      NOW,
    );

    expect(config.grouping).toEqual(['project', 'user']);
    expect(config.filters).toMatchObject({ global: 'orion', hours: 'gte8' });
    expect(config.organizationIds).toEqual([ORGANIZATION_ID]);
    expect(config.projectIds).toEqual([PROJECT_ID, OTHER_PROJECT_ID]);
    expect(config.memberId).toBe(MEMBER_ID);
  });

  it('stores a null project selection when no projects are chosen', () => {
    const config = buildConfigFromState(makeState(), NOW);

    expect(config.organizationIds).toBeNull();
    expect(config.projectIds).toBeNull();
    expect(config.memberId).toBeNull();
  });
});

describe('applyConfigToState', () => {
  it('restores its absolute date range, grouping, and filters', () => {
    const { state } = applyConfigToState(makeConfig());

    expect(state.dateRange).toEqual([
      new Date('2026-06-01T00:00:00.000Z'),
      new Date('2026-06-30T00:00:00.000Z'),
    ]);
    expect(state.grouping).toEqual(['member', 'project']);
    expect(state.filters.memberId).toBe(MEMBER_ID);
    expect(state.filters.projectIds).toEqual([PROJECT_ID]);
  });

  it('keeps every selected project when all are still available', () => {
    const { fallbacks, state } = applyConfigToState(
      makeConfig({ projectIds: [OTHER_PROJECT_ID, PROJECT_ID] }),
      { availableProjectIds: [PROJECT_ID, OTHER_PROJECT_ID, MEMBER_ID] },
    );

    expect(fallbacks).toEqual([]);
    expect(state.filters.projectIds).toEqual([OTHER_PROJECT_ID, PROJECT_ID]);
  });

  it('keeps every selected organization when all are still available', () => {
    const { fallbacks, state } = applyConfigToState(
      makeConfig({ organizationIds: [ORGANIZATION_ID] }),
      { availableOrganizationIds: [ORGANIZATION_ID] },
    );

    expect(fallbacks).toEqual([]);
    expect(state.filters.organizationIds).toEqual([ORGANIZATION_ID]);
  });

  it('drops unavailable projects and reports the fallback', () => {
    const { fallbacks, state } = applyConfigToState(
      makeConfig({ projectIds: [PROJECT_ID, OTHER_PROJECT_ID] }),
      { availableProjectIds: [OTHER_PROJECT_ID] },
    );

    expect(fallbacks).toEqual(['project']);
    expect(state.filters.projectIds).toEqual([OTHER_PROJECT_ID]);
  });

  it('clears the selection when every selected project is unavailable', () => {
    const { fallbacks, state } = applyConfigToState(makeConfig(), {
      availableProjectIds: [OTHER_PROJECT_ID],
    });

    expect(fallbacks).toEqual(['project']);
    expect(state.filters.projectIds).toBeNull();
  });

  it('drops unavailable organizations and clears the selection when none remain', () => {
    const { fallbacks, state } = applyConfigToState(
      makeConfig({ organizationIds: [ORGANIZATION_ID] }),
      { availableOrganizationIds: [] },
    );

    expect(fallbacks).toEqual(['organization']);
    expect(state.filters.organizationIds).toBeNull();
  });

  it('keeps stored selections when no availability list is supplied', () => {
    const { fallbacks, state } = applyConfigToState(
      makeConfig({ projectIds: [PROJECT_ID, OTHER_PROJECT_ID] }),
      { availableProjectIds: null },
    );

    expect(fallbacks).toEqual([]);
    expect(state.filters.projectIds).toEqual([PROJECT_ID, OTHER_PROJECT_ID]);
  });

  it('restores a preset whose projects all belong to its saved organizations', () => {
    const { fallbacks, state } = applyConfigToState(
      makeConfig({
        organizationIds: [ORGANIZATION_ID],
        projectIds: [PROJECT_ID, OTHER_PROJECT_ID],
      }),
      {
        availableOrganizationIds: [ORGANIZATION_ID],
        availableProjectIds: [PROJECT_ID, OTHER_PROJECT_ID],
        projectOrganizationById: new Map([
          [PROJECT_ID, ORGANIZATION_ID],
          [OTHER_PROJECT_ID, ORGANIZATION_ID],
        ]),
      },
    );

    expect(fallbacks).toEqual([]);
    expect(state.filters).toMatchObject({
      organizationIds: [ORGANIZATION_ID],
      projectIds: [PROJECT_ID, OTHER_PROJECT_ID],
    });
  });

  it('drops projects outside the saved organizations and reports the mismatch', () => {
    const { fallbacks, state } = applyConfigToState(
      makeConfig({
        organizationIds: [ORGANIZATION_ID],
        projectIds: [PROJECT_ID, OTHER_PROJECT_ID],
      }),
      {
        availableOrganizationIds: [ORGANIZATION_ID],
        availableProjectIds: [PROJECT_ID, OTHER_PROJECT_ID],
        projectOrganizationById: new Map([
          [PROJECT_ID, ORGANIZATION_ID],
          [OTHER_PROJECT_ID, OTHER_ORGANIZATION_ID],
        ]),
      },
    );

    expect(fallbacks).toEqual(['project-org-mismatch']);
    expect(state.filters.projectIds).toEqual([PROJECT_ID]);
  });

  it('clears the project selection when no project belongs to the saved organizations', () => {
    const { fallbacks, state } = applyConfigToState(
      makeConfig({
        organizationIds: [ORGANIZATION_ID],
        projectIds: [PROJECT_ID],
      }),
      {
        availableOrganizationIds: [ORGANIZATION_ID],
        availableProjectIds: [PROJECT_ID],
        projectOrganizationById: new Map([
          [PROJECT_ID, OTHER_ORGANIZATION_ID],
        ]),
      },
    );

    expect(fallbacks).toEqual(['project-org-mismatch']);
    expect(state.filters.projectIds).toBeNull();
  });

  it('keeps the saved project scope when the preset organizations no longer resolve', () => {
    const { fallbacks, state } = applyConfigToState(
      makeConfig({
        organizationIds: [ORGANIZATION_ID],
        projectIds: [PROJECT_ID],
      }),
      {
        availableOrganizationIds: [],
        availableProjectIds: [PROJECT_ID],
        projectOrganizationById: new Map([[PROJECT_ID, ORGANIZATION_ID]]),
      },
    );

    expect(fallbacks).toEqual(['organization']);
    expect(state.filters).toMatchObject({
      organizationIds: null,
      projectIds: [PROJECT_ID],
    });
  });

  it('reports both fallbacks when availability and organization scope drop different projects', () => {
    const removedProjectId = '00000000-0000-4000-8000-000000000007';
    const { fallbacks, state } = applyConfigToState(
      makeConfig({
        organizationIds: [ORGANIZATION_ID],
        projectIds: [removedProjectId, OTHER_PROJECT_ID],
      }),
      {
        availableOrganizationIds: [ORGANIZATION_ID],
        // Only OTHER_PROJECT_ID is still visible; it belongs to another
        // organization, so the cross-check drops it too.
        availableProjectIds: [OTHER_PROJECT_ID],
        projectOrganizationById: new Map([
          [OTHER_PROJECT_ID, OTHER_ORGANIZATION_ID],
        ]),
      },
    );

    expect(fallbacks).toEqual(['project', 'project-org-mismatch']);
    expect(state.filters.projectIds).toBeNull();
  });

  it('drops unavailable identities and reports each fallback', () => {
    const { fallbacks, state } = applyConfigToState(
      makeConfig({ organizationIds: [ORGANIZATION_ID] }),
      {
        availableMemberIds: [],
        availableOrganizationIds: [],
        availableProjectIds: [OTHER_PROJECT_ID],
      },
    );

    expect(fallbacks).toEqual(['organization', 'project', 'member']);
    expect(state.filters).toMatchObject({
      memberId: null,
      organizationIds: null,
      projectIds: null,
    });
  });
});

describe('reconcileIdentityFilters', () => {
  function filtersWith(overrides: Partial<SavedReportState['filters']>) {
    return { ...createDefaultSavedReportState(NOW).filters, ...overrides };
  }

  it('leaves null identity filters untouched', () => {
    const result = reconcileIdentityFilters(filtersWith({}), {
      availableOrganizationIds: [ORGANIZATION_ID],
      availableProjectIds: [PROJECT_ID],
    });

    expect(result.fallbacks).toEqual([]);
    expect(result.organizationIds).toBeNull();
    expect(result.projectIds).toBeNull();
  });

  it('keeps identity selections that remain available and consistent', () => {
    const result = reconcileIdentityFilters(
      filtersWith({
        organizationIds: [ORGANIZATION_ID],
        projectIds: [PROJECT_ID, OTHER_PROJECT_ID],
      }),
      {
        availableOrganizationIds: [ORGANIZATION_ID, OTHER_ORGANIZATION_ID],
        availableProjectIds: [PROJECT_ID, OTHER_PROJECT_ID],
        projectOrganizationById: new Map([
          [PROJECT_ID, ORGANIZATION_ID],
          [OTHER_PROJECT_ID, ORGANIZATION_ID],
        ]),
      },
    );

    expect(result.fallbacks).toEqual([]);
    expect(result.organizationIds).toEqual([ORGANIZATION_ID]);
    expect(result.projectIds).toEqual([PROJECT_ID, OTHER_PROJECT_ID]);
  });

  it('drops identities that are no longer available once the lists resolve', () => {
    const result = reconcileIdentityFilters(
      filtersWith({
        organizationIds: [ORGANIZATION_ID, OTHER_ORGANIZATION_ID],
        projectIds: [PROJECT_ID, OTHER_PROJECT_ID],
      }),
      {
        availableOrganizationIds: [ORGANIZATION_ID],
        availableProjectIds: [PROJECT_ID],
        projectOrganizationById: new Map([[PROJECT_ID, ORGANIZATION_ID]]),
      },
    );

    expect(result.fallbacks).toEqual(['organization', 'project']);
    expect(result.organizationIds).toEqual([ORGANIZATION_ID]);
    expect(result.projectIds).toEqual([PROJECT_ID]);
  });

  it('keeps the member when the resolved member list still contains them', () => {
    const result = reconcileIdentityFilters(
      filtersWith({ memberId: MEMBER_ID }),
      {
        availableMemberIds: [MEMBER_ID],
        availableOrganizationIds: [ORGANIZATION_ID],
        availableProjectIds: [PROJECT_ID],
      },
    );

    expect(result.fallbacks).toEqual([]);
    expect(result.memberId).toBe(MEMBER_ID);
  });

  it('drops the member that is no longer available once the list resolves', () => {
    const result = reconcileIdentityFilters(
      filtersWith({ memberId: MEMBER_ID }),
      {
        availableMemberIds: [],
        availableOrganizationIds: [ORGANIZATION_ID],
        availableProjectIds: [PROJECT_ID],
      },
    );

    expect(result.fallbacks).toEqual(['member']);
    expect(result.memberId).toBeNull();
  });

  it('drops projects outside the surviving organizations once the map resolves', () => {
    const result = reconcileIdentityFilters(
      filtersWith({
        organizationIds: [ORGANIZATION_ID],
        projectIds: [PROJECT_ID, OTHER_PROJECT_ID],
      }),
      {
        availableOrganizationIds: [ORGANIZATION_ID],
        availableProjectIds: [PROJECT_ID, OTHER_PROJECT_ID],
        projectOrganizationById: new Map([
          [PROJECT_ID, ORGANIZATION_ID],
          [OTHER_PROJECT_ID, OTHER_ORGANIZATION_ID],
        ]),
      },
    );

    expect(result.fallbacks).toEqual(['project-org-mismatch']);
    expect(result.projectIds).toEqual([PROJECT_ID]);
  });

  it('skips the cross-check when availability drop clears the organizations', () => {
    const result = reconcileIdentityFilters(
      filtersWith({
        organizationIds: [ORGANIZATION_ID],
        projectIds: [PROJECT_ID, OTHER_PROJECT_ID],
      }),
      {
        availableOrganizationIds: [],
        availableProjectIds: [PROJECT_ID, OTHER_PROJECT_ID],
        projectOrganizationById: new Map([
          [PROJECT_ID, ORGANIZATION_ID],
          [OTHER_PROJECT_ID, OTHER_ORGANIZATION_ID],
        ]),
      },
    );

    expect(result.fallbacks).toEqual(['organization']);
    expect(result.organizationIds).toBeNull();
    expect(result.projectIds).toEqual([PROJECT_ID, OTHER_PROJECT_ID]);
  });
});

describe('dirty comparison', () => {
  it('treats an absolute state round-trip as unchanged', () => {
    const state = makeState({
      dateRange: [
        new Date('2026-05-01T00:00:00.000Z'),
        new Date('2026-06-01T00:00:00.000Z'),
      ],
    });
    const saved = buildConfigFromState(state, NOW);
    const { state: restored } = applyConfigToState(saved);

    expect(isSameSavedReportConfig(saved, buildConfigFromState(restored, NOW))).toBe(
      true,
    );
  });

  it('reports date-range, grouping, and filter changes', () => {
    const base = buildConfigFromState(makeState(), NOW);
    const changedRange = buildConfigFromState(
      makeState({
        dateRange: [
          new Date('2026-06-01T00:00:00.000Z'),
          new Date('2026-06-02T00:00:00.000Z'),
        ],
      }),
      NOW,
    );
    const changedGrouping = buildConfigFromState(
      makeState({ grouping: ['project', 'member'] }),
      NOW,
    );
    const changedFilter = buildConfigFromState(
      makeState({ filters: { ...makeState().filters, hours: 'gte40' } }),
      NOW,
    );
    const withProjectIds = buildConfigFromState(
      makeState({
        filters: { ...makeState().filters, projectIds: [PROJECT_ID] },
      }),
      NOW,
    );
    const withOrganizationIds = buildConfigFromState(
      makeState({
        filters: { ...makeState().filters, organizationIds: [ORGANIZATION_ID] },
      }),
      NOW,
    );

    expect(isSameSavedReportConfig(base, changedRange)).toBe(false);
    expect(isSameSavedReportConfig(base, changedGrouping)).toBe(false);
    expect(isSameSavedReportConfig(base, changedFilter)).toBe(false);
    expect(isSameSavedReportConfig(base, withProjectIds)).toBe(false);
    expect(isSameSavedReportConfig(withProjectIds, base)).toBe(false);
    expect(isSameSavedReportConfig(base, withOrganizationIds)).toBe(false);
    expect(isSameSavedReportConfig(withOrganizationIds, base)).toBe(false);
  });

  it('treats reordered project selections as unchanged', () => {
    const saved = makeConfig({ projectIds: [PROJECT_ID, OTHER_PROJECT_ID] });
    const reordered = makeConfig({
      projectIds: [OTHER_PROJECT_ID, PROJECT_ID],
    });

    expect(isSameSavedReportConfig(saved, reordered)).toBe(true);
  });

  it('treats reordered organization selections as unchanged', () => {
    const saved = makeConfig({
      organizationIds: [ORGANIZATION_ID, OTHER_ORGANIZATION_ID],
    });
    const reordered = makeConfig({
      organizationIds: [OTHER_ORGANIZATION_ID, ORGANIZATION_ID],
    });

    expect(isSameSavedReportConfig(saved, reordered)).toBe(true);
  });
});

describe('describeSavedReportConfig', () => {
  it('labels the absolute window, grouping path, and active filters', () => {
    const items = describeSavedReportConfig(
      makeConfig({
        filters: { ...makeConfig().filters, global: '', hours: 'any' },
        grouping: ['project', 'user', 'task'],
        memberId: null,
      }),
    );

    expect(items).toEqual([
      { icon: 'pi pi-calendar', label: 'Jun 1 – Jun 30' },
      { icon: 'pi pi-sitemap', label: 'Project › Member › Task' },
      { icon: 'pi pi-filter', label: '4 filters' },
    ]);
  });

  it('counts multiple selected projects as a single project filter', () => {
    const items = describeSavedReportConfig(
      makeConfig({
        filters: { ...makeConfig().filters, global: '', hours: 'any' },
        grouping: ['project', 'user', 'task'],
        memberId: null,
        projectIds: [PROJECT_ID, OTHER_PROJECT_ID],
      }),
    );

    expect(items).toEqual([
      { icon: 'pi pi-calendar', label: 'Jun 1 – Jun 30' },
      { icon: 'pi pi-sitemap', label: 'Project › Member › Task' },
      { icon: 'pi pi-filter', label: '4 filters' },
    ]);
  });

  it('ignores an empty project selection when counting filters', () => {
    const items = describeSavedReportConfig(
      makeConfig({
        filters: { ...makeConfig().filters, global: '', hours: 'any' },
        grouping: ['project', 'user', 'task'],
        memberId: null,
        projectIds: [],
      }),
    );

    expect(items).toEqual([
      { icon: 'pi pi-calendar', label: 'Jun 1 – Jun 30' },
      { icon: 'pi pi-sitemap', label: 'Project › Member › Task' },
      { icon: 'pi pi-filter', label: '3 filters' },
    ]);
  });

  it('ignores an empty organization selection when counting filters', () => {
    const items = describeSavedReportConfig(
      makeConfig({
        filters: { ...makeConfig().filters, global: '', hours: 'any' },
        grouping: ['project', 'user', 'task'],
        memberId: null,
        organizationIds: [],
        projectIds: [],
      }),
    );

    expect(items).toEqual([
      { icon: 'pi pi-calendar', label: 'Jun 1 – Jun 30' },
      { icon: 'pi pi-sitemap', label: 'Project › Member › Task' },
      { icon: 'pi pi-filter', label: '3 filters' },
    ]);
  });

  it('counts selected organizations as their own filter', () => {
    const items = describeSavedReportConfig(
      makeConfig({
        filters: { ...makeConfig().filters, global: '', hours: 'any' },
        grouping: ['project', 'user', 'task'],
        memberId: null,
        organizationIds: [ORGANIZATION_ID],
      }),
    );

    expect(items).toEqual([
      { icon: 'pi pi-calendar', label: 'Jun 1 – Jun 30' },
      { icon: 'pi pi-sitemap', label: 'Project › Member › Task' },
      { icon: 'pi pi-filter', label: '5 filters' },
    ]);
  });
});
