import { describe, expect, it } from 'vitest';
import {
  createSavedReportSchema,
  savedReportConfigSchema,
  savedReportDateRangeSchema,
  savedReportSchema,
  storedSavedReportConfigSchema,
  updateSavedReportSchema,
} from './saved-reports.js';
import { MAX_FILTER_IDS } from './reports.js';

const dateRange = {
  dateFrom: '2026-05-01T00:00:00.000Z',
  dateTo: '2026-06-01T00:00:00.000Z',
  kind: 'absolute' as const,
};

const buildScopedIds = (count: number) =>
  Array.from(
    { length: count },
    (_, index) =>
      `018f08cc-7f7f-7f7f-8f8f-9f9f9f9f${String(index + 1).padStart(4, '0')}`,
  );

describe('savedReportDateRangeSchema', () => {
  it('accepts an absolute window', () => {
    expect(savedReportDateRangeSchema.parse(dateRange)).toEqual(dateRange);
  });

  it('rejects a relative period and an inverted window', () => {
    expect(() =>
      savedReportDateRangeSchema.parse({ kind: 'relative', period: 'this_month' }),
    ).toThrow();
    expect(() =>
      savedReportDateRangeSchema.parse({
        ...dateRange,
        dateFrom: dateRange.dateTo,
        dateTo: dateRange.dateFrom,
      }),
    ).toThrow();
  });

  it('accepts an inclusive single-day window', () => {
    const singleDay = { ...dateRange, dateTo: dateRange.dateFrom };
    expect(savedReportDateRangeSchema.parse(singleDay)).toEqual(singleDay);
  });
});

describe('savedReportConfigSchema', () => {
  it('requires a date range but defaults omitted filters and scope', () => {
    const parsed = savedReportConfigSchema.parse({ dateRange });

    expect(parsed).toMatchObject({
      dateRange,
      filters: {
        activity: 'any',
        billable: 'any',
        billableShare: 'any',
        global: '',
        hours: 'any',
      },
      grouping: ['project'],
      memberId: null,
      projectIds: null,
      organizationIds: null,
    });
    expect(() => savedReportConfigSchema.parse({})).toThrow();
  });

  it.each(['any', 'gte8', 'gte40'])('accepts the Hours value %s', (hours) => {
    const parsed = savedReportConfigSchema.parse({ dateRange, filters: { hours } });
    expect(parsed.filters.hours).toBe(hours);
  });

  it('preserves grouping order and rejects unknown keys', () => {
    const parsed = savedReportConfigSchema.parse({
      dateRange,
      grouping: ['user', 'task', 'project'],
    });

    expect(parsed.grouping).toEqual(['user', 'task', 'project']);

    // Strict transport: an unrecognized key is a validation error, never a
    // silent strip — otherwise a legacy writer's stale field would vanish and
    // save as an unscoped/neutral preset instead of failing the write.
    const unknownKey = savedReportConfigSchema.safeParse({
      dateRange,
      grouping: ['user', 'task', 'project'],
      retiredFilter: true,
    });

    expect(unknownKey.success).toBe(false);
    expect(unknownKey.error?.issues[0]?.code).toBe('unrecognized_keys');
  });

  it('rejects an invalid grouping and a retired filter value (strict transport)', () => {
    expect(() =>
      savedReportConfigSchema.parse({ dateRange, grouping: ['project', 'client'] }),
    ).toThrow();
    // Strict transport: a filter value outside the current vocabulary is a
    // validation error, never a silent degrade — the tolerant behaviour lives in
    // storedSavedReportConfigSchema, exercised below.
    expect(() =>
      savedReportConfigSchema.parse({
        dateRange,
        filters: { billable: 'withBillable' },
      }),
    ).toThrow();
  });
});

describe('storedSavedReportConfigSchema', () => {
  it('degrades a retired filter value to the neutral option on read', () => {
    // The persistence-read boundary tolerates a value outside the current
    // vocabulary (e.g. the retired withBillable option) so a preset saved
    // against an older contract keeps loading instead of failing.
    const parsed = storedSavedReportConfigSchema.parse({
      dateRange,
      filters: { hours: 'gte100', billable: 'withBillable' },
    });

    expect(parsed.filters.hours).toBe('any');
    expect(parsed.filters.billable).toBe('any');
  });

  it('normalizes only legacy Hours on read and rejects it on writes', () => {
    const config = {
      dateRange,
      grouping: ['user', 'project'],
      memberId: '00000000-0000-4000-8000-000000000001',
      projectId: '00000000-0000-4000-8000-000000000002',
      filters: {
        activity: 'today',
        billable: 'gte8',
        billableShare: 'below50',
        global: 'orion',
        hours: 'gt0',
      },
    };

    const { projectId, ...configWithoutProjectId } = config;
    expect(storedSavedReportConfigSchema.parse(config)).toEqual({
      ...configWithoutProjectId,
      projectIds: [projectId],
      organizationIds: null,
      filters: { ...config.filters, hours: 'any' },
    });
    expect(createSavedReportSchema.safeParse({ config, name: 'Legacy' }).success).toBe(false);
    expect(updateSavedReportSchema.safeParse({ config }).success).toBe(false);
  });

  it('keeps the structural parts strict', () => {
    // Tolerance is only for filter vocabularies; a missing date range or an
    // unknown grouping dimension is still rejected on read.
    expect(() => storedSavedReportConfigSchema.parse({})).toThrow();
    expect(() =>
      storedSavedReportConfigSchema.parse({ dateRange, grouping: ['client'] }),
    ).toThrow();
  });

  it('migrates a legacy single projectId to projectIds array on read', () => {
    const legacyId = '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001';
    const parsed = storedSavedReportConfigSchema.parse({
      dateRange,
      projectId: legacyId,
    });

    expect(parsed.projectIds).toEqual([legacyId]);
    expect(parsed).not.toHaveProperty('projectId');
  });

  it('keeps projectIds null when neither projectId nor projectIds is present', () => {
    const parsed = storedSavedReportConfigSchema.parse({ dateRange });

    expect(parsed.projectIds).toBeNull();
  });

  it('keeps organizationIds null by default', () => {
    const parsed = storedSavedReportConfigSchema.parse({ dateRange });

    expect(parsed.organizationIds).toBeNull();
  });

  it('accepts a stored organizationIds array without dropping it', () => {
    const organizationId = '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9003';
    const parsed = storedSavedReportConfigSchema.parse({
      dateRange,
      organizationIds: [organizationId],
    });

    expect(parsed.organizationIds).toEqual([organizationId]);
  });

  it('prefers projectIds over legacy projectId when both are present', () => {
    const legacyId = '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001';
    const newId = '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002';
    const parsed = storedSavedReportConfigSchema.parse({
      dateRange,
      projectIds: [newId],
      projectId: legacyId,
    });

    expect(parsed.projectIds).toEqual([newId]);
    expect(parsed).not.toHaveProperty('projectId');
  });
});

describe('savedReportSchema', () => {
  const base = {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Monthly billing',
    createdBy: null,
    createdAt: '2026-07-01T10:00:00.000Z',
    updatedAt: '2026-07-01T10:00:00.000Z',
  };
  // Shape of a stored config after the read migration (storedSavedReportConfig-
  // Schema's transform output): every normalization-filled field is present.
  const normalizedConfig = {
    dateRange,
    filters: {
      activity: 'any',
      billable: 'any',
      billableShare: 'any',
      global: '',
      hours: 'gte8',
    },
    grouping: ['project'],
    memberId: null,
    projectIds: null,
    organizationIds: null,
  };

  it('accepts a preset with a valid config', () => {
    const parsed = savedReportSchema.parse({ ...base, config: normalizedConfig });

    expect(parsed.config).toEqual(normalizedConfig);
  });

  it('accepts a preset whose stored config could not be loaded (null)', () => {
    const parsed = savedReportSchema.parse({ ...base, config: null });

    expect(parsed.config).toBeNull();
  });

  it('accepts scoped projectIds and organizationIds in the response config', () => {
    const parsed = savedReportSchema.parse({
      ...base,
      config: {
        ...normalizedConfig,
        projectIds: ['018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002'],
        organizationIds: ['018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9003'],
      },
    });

    expect(parsed.config?.projectIds).toEqual([
      '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002',
    ]);
    expect(parsed.config?.organizationIds).toEqual([
      '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9003',
    ]);
  });

  it('does not expose a legacy projectId in the response config', () => {
    // Regression: the response schema mirrors the normalized stored output, so
    // the OpenAPI contract — and response parsing — never re-advertises the
    // legacy single-project key that the read migration consumes and drops.
    const parsed = savedReportSchema.parse({
      ...base,
      config: {
        ...normalizedConfig,
        projectId: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001',
      },
    });

    expect(parsed.config).not.toHaveProperty('projectId');
    expect(parsed.config?.projectIds).toBeNull();
  });
});

describe('saved report payloads', () => {
  it('trims names and accepts a config update', () => {
    expect(
      createSavedReportSchema.parse({ config: { dateRange }, name: '  Monthly billing  ' }),
    ).toMatchObject({ name: 'Monthly billing' });
    expect(updateSavedReportSchema.parse({ config: { dateRange } })).toMatchObject({
      config: { dateRange },
    });
  });

  it('rejects a create or update config carrying a legacy projectId', () => {
    // Regression: the transport config is strict, so a legacy single-project
    // writer fails validation instead of silently saving an unscoped preset
    // (projectId used to be stripped to a null projectIds). The read-side
    // migration stays tolerant — the stored schema tests below cover it.
    const legacyProjectId = '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001';
    const create = createSavedReportSchema.safeParse({
      config: { dateRange, projectId: legacyProjectId },
      name: 'Legacy scope',
    });
    const update = updateSavedReportSchema.safeParse({
      config: { dateRange, projectId: legacyProjectId },
    });

    expect(create.success).toBe(false);
    expect(create.error?.issues[0]?.code).toBe('unrecognized_keys');
    expect(create.error?.issues[0]?.message).toContain('projectId');
    expect(update.success).toBe(false);
    expect(update.error?.issues[0]?.code).toBe('unrecognized_keys');
    expect(update.error?.issues[0]?.message).toContain('projectId');
  });

  it('accepts create and update configs scoped with projectIds', () => {
    const projectIds = ['018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002'];

    expect(
      createSavedReportSchema.parse({
        config: { dateRange, projectIds },
        name: 'Scoped',
      }),
    ).toMatchObject({ config: { projectIds } });
    expect(
      updateSavedReportSchema.parse({ config: { dateRange, projectIds } }),
    ).toMatchObject({ config: { projectIds, organizationIds: null } });
  });

  it('rejects a create or update config with more project IDs than the filter cap', () => {
    // Regression: the transport .max(MAX_FILTER_IDS) cap must fail the write
    // instead of silently saving an oversized filter payload.
    expect(
      createSavedReportSchema.safeParse({
        config: { dateRange, projectIds: buildScopedIds(MAX_FILTER_IDS) },
        name: 'Fully scoped',
      }).success,
    ).toBe(true);

    const tooManyIds = buildScopedIds(MAX_FILTER_IDS + 1);
    const create = createSavedReportSchema.safeParse({
      config: { dateRange, projectIds: tooManyIds },
      name: 'Too many projects',
    });
    const update = updateSavedReportSchema.safeParse({
      config: { dateRange, projectIds: tooManyIds },
    });

    expect(create.success).toBe(false);
    expect(update.success).toBe(false);
    expect(
      create.error?.issues.some(
        (issue) => issue.code === 'too_big' && issue.path.includes('projectIds'),
      ),
    ).toBe(true);
    expect(
      update.error?.issues.some(
        (issue) => issue.code === 'too_big' && issue.path.includes('projectIds'),
      ),
    ).toBe(true);
  });

  it('rejects a create or update config with more organization IDs than the filter cap', () => {
    // Regression: organizationIds carries the same transport cap and must fail
    // the write instead of silently saving an oversized filter payload.
    expect(
      createSavedReportSchema.safeParse({
        config: {
          dateRange,
          organizationIds: buildScopedIds(MAX_FILTER_IDS),
        },
        name: 'Fully scoped',
      }).success,
    ).toBe(true);

    const tooManyIds = buildScopedIds(MAX_FILTER_IDS + 1);
    const create = createSavedReportSchema.safeParse({
      config: { dateRange, organizationIds: tooManyIds },
      name: 'Too many organizations',
    });
    const update = updateSavedReportSchema.safeParse({
      config: { dateRange, organizationIds: tooManyIds },
    });

    expect(create.success).toBe(false);
    expect(update.success).toBe(false);
    expect(
      create.error?.issues.some(
        (issue) =>
          issue.code === 'too_big' && issue.path.includes('organizationIds'),
      ),
    ).toBe(true);
    expect(
      update.error?.issues.some(
        (issue) =>
          issue.code === 'too_big' && issue.path.includes('organizationIds'),
      ),
    ).toBe(true);
  });

  it('rejects empty names, missing date ranges, and empty updates', () => {
    expect(() => createSavedReportSchema.parse({ config: { dateRange }, name: '   ' })).toThrow();
    expect(() => createSavedReportSchema.parse({ config: {}, name: 'Monthly billing' })).toThrow();
    expect(() => updateSavedReportSchema.parse({})).toThrow();
  });

  it('rejects a create or update config carrying a filter outside its vocabulary', () => {
    // Regression: billable:'not-a-real-filter' must be a validation error on the
    // write path, never silently coerced to 'any' (the tolerant read normalizer
    // must not leak into the transport contract).
    expect(() =>
      createSavedReportSchema.parse({
        config: { dateRange, filters: { billable: 'not-a-real-filter' } },
        name: 'Broken filter',
      }),
    ).toThrow();
    expect(() =>
      updateSavedReportSchema.parse({
        config: { dateRange, filters: { billable: 'not-a-real-filter' } },
      }),
    ).toThrow();
  });
});
