<script setup lang="ts">
import { computed } from 'vue';
import { StatCard, SurfaceCard } from '@gitiempo/web-shared';

import DashboardPageSkeleton from '@/components/dashboard/DashboardPageSkeleton.vue';
import DashboardRecentActivityFeed from '@/components/dashboard/DashboardRecentActivityFeed.vue';
import RequestErrorCard from '@/components/RequestErrorCard.vue';
import { useAdminDashboardActivity } from '@/composables/dashboard/useAdminDashboardActivity';
import { useAdminDashboardActivityFilters } from '@/composables/dashboard/useAdminDashboardActivityFilters';
import { useAdminDashboardData } from '@/composables/dashboard/useAdminDashboardData';
import { useToasts } from '@/composables/feedback/useToasts';
import { getAdminServerStateScope } from '@/lib/server-state-scope';
import { useAuthStore } from '@/stores/auth';

const authStore = useAuthStore();
const { errorToast } = useToasts();
const isAuthenticated = computed(() => Boolean(authStore.accessToken));
const scope = computed(() => getAdminServerStateScope(authStore.accessToken));

const dashboard = useAdminDashboardData({
  enabled: isAuthenticated,
  onError(message, error, action) {
    errorToast(message, {
      error,
      logContext: { action, feature: 'dashboard' },
    });
  },
  role: computed(() => authStore.profile?.role ?? null),
  scope,
});
const {
  clearFilters,
  dateRangeOptions,
  filters,
  filteredRows,
  hasActiveFilters,
  matchingCount,
  projectOptions,
  sortOptions,
  totalCount,
  typeOptions,
  updateFilters,
  userOptions,
} = useAdminDashboardActivityFilters({
  activityRows: dashboard.allActivityRows,
  members: dashboard.members,
  projects: dashboard.projects,
});
const {
  activityRows,
  hasMoreActivity,
  showAllActivity,
  toggleActivityRows,
} = useAdminDashboardActivity({
  filteredActivityRows: filteredRows,
});
const showUserFilter = computed(() => dashboard.members?.value !== undefined);
const { isInitialLoading, loadError, loading, refresh, stats } = dashboard;
</script>

<template>
  <div class="flex flex-col gap-6">
    <template v-if="isInitialLoading">
      <DashboardPageSkeleton />
    </template>

    <template v-else-if="loadError && !loading">
      <RequestErrorCard
        title="Failed to load dashboard"
        :message="loadError"
        @retry="refresh"
      />
    </template>

    <template v-else>
      <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          v-for="stat in stats"
          :key="stat.label"
          :label="stat.label"
          :value="stat.value"
          :description="stat.description"
        />
      </div>

      <SurfaceCard padding-class="p-6">
        <DashboardRecentActivityFeed
          :can-view-all="hasMoreActivity"
          :date-range-options="dateRangeOptions"
          :expanded="showAllActivity"
          :filters="filters"
          :has-active-filters="hasActiveFilters"
          :matching-count="matchingCount"
          :project-options="projectOptions"
          :rows="activityRows"
          :show-user-filter="showUserFilter"
          :sort-options="sortOptions"
          :total-count="totalCount"
          :type-options="typeOptions"
          :user-options="userOptions"
          @clear-filters="clearFilters"
          @toggle-view-all="toggleActivityRows"
          @update:filters="updateFilters"
        />
      </SurfaceCard>
    </template>
  </div>
</template>
