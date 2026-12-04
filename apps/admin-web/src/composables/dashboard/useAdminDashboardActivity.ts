import { computed, ref, watch, type Ref } from 'vue';

import { ADMIN_DASHBOARD_ACTIVITY_PREVIEW_LIMIT } from '@/constants/admin-dashboard';
import type { AdminDashboardActivityRow } from '@/lib/admin-dashboard-view-model';

interface UseAdminDashboardActivityOptions {
  filteredRows: Ref<AdminDashboardActivityRow[]>;
  previewLimit?: number;
}

export function useAdminDashboardActivity({
  filteredRows,
  previewLimit = ADMIN_DASHBOARD_ACTIVITY_PREVIEW_LIMIT,
}: UseAdminDashboardActivityOptions) {
  const showAllActivity = ref(false);
  const hasMoreActivity = computed(() => filteredRows.value.length > previewLimit);
  const activityRows = computed(() =>
    showAllActivity.value
      ? filteredRows.value
      : filteredRows.value.slice(0, previewLimit),
  );

  function toggleActivityRows(): void {
    if (!hasMoreActivity.value) {
      showAllActivity.value = false;
      return;
    }

    showAllActivity.value = !showAllActivity.value;
  }

  watch(hasMoreActivity, (nextHasMoreActivity) => {
    if (!nextHasMoreActivity) {
      showAllActivity.value = false;
    }
  });

  return {
    activityRows,
    hasMoreActivity,
    showAllActivity,
    toggleActivityRows,
  };
}
