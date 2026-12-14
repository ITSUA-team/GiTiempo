import { ref, shallowRef } from 'vue';

import type { DateRangeValue } from '@gitiempo/web-shared';

import {
  defaultReportGrouping,
  getDefaultReportDateRange,
  isReportDateRangeValid,
  type ReportGrouping,
  type ReportSetupFilters,
} from '@/lib/report-view-model';

export function useReportFilters() {
  const dateRange = shallowRef<DateRangeValue>(getDefaultReportDateRange());
  const grouping = ref<ReportGrouping>(defaultReportGrouping);

  /**
   * What the table fetches. Always the finest project-member-task granularity,
   * and the configured grouping path is deliberately absent: every grouping is
   * presented from these same leaf rows, so grouping must not reach the query
   * key or changing it would refetch identical data. Identity scope is absent
   * too — the fetch always covers the visible-project loop, and export-time
   * identity comes from the table's own filters, never from here.
   */
  function getCurrentFetchFilters(): ReportSetupFilters {
    const current = dateRange.value;
    const start = current?.[0] ?? null;
    const end = current?.[1] ?? null;

    // The fetch contract only accepts complete bounds; the widened picker
    // model permits open-ended display state, which can never be applied here
    // and falls back to an unbounded fetch.
    return {
      dateRange: start && end ? [start, end] : null,
      groupBy: ['project', 'user', 'task'],
      memberId: null,
      projectId: null,
      // search is omitted: the table's global search filters loaded rows
      // client-side, so sending it would narrow the fetch and desync the table
      // from its own search box.
    };
  }

  const appliedFilters = shallowRef<ReportSetupFilters>(
    getCurrentFetchFilters(),
  );

  function applyCurrentFilters(): boolean {
    if (!isReportDateRangeValid(dateRange.value)) {
      return false;
    }

    appliedFilters.value = getCurrentFetchFilters();
    return true;
  }

  return {
    appliedFilters,
    applyCurrentFilters,
    dateRange,
    grouping,
  };
}

export type ReportFiltersState = ReturnType<typeof useReportFilters>;
