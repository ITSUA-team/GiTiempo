import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

import type { ReportDateRange } from '@/lib/report-view-model';

import {
  REPORT_DATE_PICKER_MAX_WIDTH_PX,
  REPORT_DATE_PICKER_MIN_WIDTH_PX,
  computeReportDatePickerWidth,
  formatReportDateRangeText,
  useReportDatePickerWidth,
} from './use-report-date-picker-width';

describe('formatReportDateRangeText', () => {
  it('returns an empty string for null', () => {
    expect(formatReportDateRangeText(null)).toBe('');
  });

  it('formats both dates separated by " - "', () => {
    expect(
      formatReportDateRangeText([new Date(2026, 8, 2), new Date(2026, 8, 29)]),
    ).toBe('Sep 2, 2026 - Sep 29, 2026');
  });

  it('formats single-day ranges', () => {
    expect(
      formatReportDateRangeText([new Date(2026, 8, 15), new Date(2026, 8, 15)]),
    ).toBe('Sep 15, 2026 - Sep 15, 2026');
  });
});

describe('computeReportDatePickerWidth', () => {
  it('returns undefined when the text fits in the default width', () => {
    // 220 px default - 82 px non-text overhead = 138 px text budget.
    expect(computeReportDatePickerWidth(100)).toBeUndefined();
    expect(computeReportDatePickerWidth(138)).toBeUndefined();
  });

  it('returns a width string when the text needs more than the default', () => {
    expect(computeReportDatePickerWidth(160)).toBe('242px');
    expect(computeReportDatePickerWidth(200)).toBe('282px');
  });

  it('caps at the maximum width', () => {
    const overMax = REPORT_DATE_PICKER_MAX_WIDTH_PX + 200;
    expect(computeReportDatePickerWidth(overMax)).toBe(
      `${REPORT_DATE_PICKER_MAX_WIDTH_PX}px`,
    );
  });

  it('never returns a value below the minimum width', () => {
    expect(computeReportDatePickerWidth(0)).toBeUndefined();
    expect(computeReportDatePickerWidth(50)).toBeUndefined();
  });
});

describe('useReportDatePickerWidth', () => {
  // jsdom does not implement canvas 2d contexts, so the measurement path would
  // silently return 0 and the width would always be undefined. A deterministic
  // 7px-per-character measure stub gives the composable real text widths.
  const measurementContext = {
    font: '',
    measureText: (text: string) => ({ width: text.length * 7 }),
  };

  beforeEach(() => {
    vi.spyOn<HTMLCanvasElement, 'getContext'>(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(measurementContext as unknown as CanvasRenderingContext2D);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns undefined when the range is null', () => {
    const range = ref<ReportDateRange>(null);
    expect(useReportDatePickerWidth(range).value).toBeUndefined();
  });

  it('widens the field for even the narrowest single-day value', () => {
    const singleDay = new Date(2026, 8, 2);
    const range = ref<ReportDateRange>([singleDay, singleDay]);
    // Even the shortest rendered range ("Sep 2, 2026 - Sep 2, 2026", 25
    // chars) measures 175px and exceeds the 138px text budget inside the
    // 220px default field, so the field always widens for a real range.
    expect(useReportDatePickerWidth(range).value).toBe('257px');
  });

  it('returns a width within bounds for a full date range', () => {
    const range = ref<ReportDateRange>([
      new Date(2026, 8, 2),
      new Date(2026, 8, 29),
    ]);
    // "Sep 2, 2026 - Sep 29, 2026" measures 182px; 182px + 82px overhead
    // exceeds the 220px default, so the field widens to the required width.
    expect(useReportDatePickerWidth(range).value).toBe('264px');

    const px = Number.parseInt(useReportDatePickerWidth(range).value ?? '', 10);
    expect(px).toBeGreaterThanOrEqual(REPORT_DATE_PICKER_MIN_WIDTH_PX);
    expect(px).toBeLessThanOrEqual(REPORT_DATE_PICKER_MAX_WIDTH_PX);
  });

  it('reacts to date range changes', () => {
    const range = ref<ReportDateRange>(null);
    const computed = useReportDatePickerWidth(range);
    expect(computed.value).toBeUndefined();

    range.value = [new Date(2026, 8, 2), new Date(2026, 8, 29)];
    // The re-evaluated measurement widens the field to fit the range.
    expect(computed.value).toBe('264px');

    range.value = [new Date(2026, 8, 15), new Date(2026, 8, 15)];
    // A single-day range renders both endpoint dates: 27 chars -> 271px.
    expect(computed.value).toBe('271px');
  });
});