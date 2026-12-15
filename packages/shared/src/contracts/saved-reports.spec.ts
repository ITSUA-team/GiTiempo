import { describe, expect, it } from 'vitest';
import {
  createSavedReportSchema,
  savedReportConfigSchema,
  savedReportDateRangeSchema,
  savedReportSchema,
  storedSavedReportConfigSchema,
  updateSavedReportSchema,
} from './saved-reports.js';

const dateRange = {
  dateFrom: '2026-05-01T00:00:00.000Z',
  dateTo: '2026-06-01T00:00:00.000Z',
  kind: 'absolute' as const,
};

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

  it('preserves grouping order and strips unknown keys', () => {
    const parsed = savedReportConfigSchema.parse({
      dateRange,
      grouping: ['user', 'task', 'project'],
      retiredFilter: true,
    });

    expect(parsed.grouping).toEqual(['user', 'task', 'project']);
    expect(parsed).not.toHaveProperty('retiredFilter');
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

  it('accepts a preset with a valid config', () => {
    const parsed = savedReportSchema.parse({ ...base, config: { dateRange } });

    expect(parsed.config?.dateRange).toEqual(dateRange);
  });

  it('accepts a preset whose stored config could not be loaded (null)', () => {
    const parsed = savedReportSchema.parse({ ...base, config: null });

    expect(parsed.config).toBeNull();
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
