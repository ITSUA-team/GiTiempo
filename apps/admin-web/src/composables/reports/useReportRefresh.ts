import { watch, type ComputedRef, type Ref } from 'vue';

import type { DateRangeValue } from '@gitiempo/web-shared';

interface UseReportRefreshOptions {
  applyCurrentFilters: () => boolean;
  dateRange: Ref<DateRangeValue>;
  initialLoaded: ComputedRef<boolean>;
  onRefreshScheduled: () => void;
  /**
   * Reads the table's organization selection; promoting it into the applied
   * fetch filters is required because the fetch carries that scope itself.
   */
  selectedOrganizationIds?: () => string[] | null;
  /**
   * Reads the table's project selection; promoting it into the applied fetch
   * filters is required because the fetch carries that scope itself.
   */
  selectedProjectIds?: () => string[] | null;
}

/**
 * Promotes the selected date range and chosen project scope into the applied
 * fetch filters when their controls emit. Emissions happen immediately on
 * selection (live-apply: preset click, completed calendar selection, typed
 * parse, checkbox toggles — Confirm only closes the overlay) and are deduped
 * by the controls, so each emission applies directly and the TanStack Query
 * key change triggers a component-level refetch while previous rows stay
 * visible for a same-scope refetch.
 */
export function useReportRefresh({
  applyCurrentFilters,
  dateRange,
  initialLoaded,
  onRefreshScheduled,
  selectedOrganizationIds,
  selectedProjectIds,
}: UseReportRefreshOptions) {
  // Date range and project/organization scope refetch. Grouping is absent by
  // design: it regroups loaded rows and needs no request.
  watch(
    [
      () => dateRange.value?.[0]?.getTime() ?? null,
      () => dateRange.value?.[1]?.getTime() ?? null,
      () => JSON.stringify(selectedOrganizationIds?.() ?? null),
      () => JSON.stringify(selectedProjectIds?.() ?? null),
      // Closing the startup window re-fires this guard so selections changed
      // while !initialLoaded are promoted from their latest state, not the
      // setup-time one that the skipped emissions could not update.
      () => initialLoaded.value,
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
