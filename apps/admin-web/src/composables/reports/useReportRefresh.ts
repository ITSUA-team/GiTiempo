import { watch, type ComputedRef, type Ref } from 'vue';

import type { ReportDateRange } from '@/lib/report-view-model';

interface UseReportRefreshOptions {
  applyCurrentFilters: () => boolean;
  dateRange: Ref<ReportDateRange>;
  initialLoaded: ComputedRef<boolean>;
  onRefreshScheduled: () => void;
}

/**
 * Promotes the confirmed date range into the applied fetch filters when the
 * shared DateRangePicker emits. Emissions only happen on Confirm (draft
 * changes never reach the parent) and are deduped by the picker, so each
 * emission applies directly and the TanStack Query key change triggers a
 * component-level refetch while previous rows stay visible.
 */
export function useReportRefresh({
  applyCurrentFilters,
  dateRange,
  initialLoaded,
  onRefreshScheduled,
}: UseReportRefreshOptions) {
  // Only the date range refetches. Grouping is absent by design: it regroups
  // loaded rows and needs no request.
  watch(
    [
      () => dateRange.value?.[0]?.getTime() ?? null,
      () => dateRange.value?.[1]?.getTime() ?? null,
    ],
    () => {
      if (!initialLoaded.value) {
        return;
      }

      onRefreshScheduled();
      applyCurrentFilters();
    },
  );
}
