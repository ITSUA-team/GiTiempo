<script setup lang="ts">
import { computed, onScopeDispose, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { ProjectResponse } from '@gitiempo/shared';
import {
  BillableDefaultBackfillDialog,
  StatCard,
  SurfaceCard,
  useIsMobileViewport,
} from '@gitiempo/web-shared';

import ManagementPageSkeleton from '@/components/loading/ManagementPageSkeleton.vue';
import ProjectEditForm from '@/components/forms/ProjectEditForm.vue';
import ProjectsTable from '@/components/ProjectsTable.vue';
import RequestErrorCard from '@/components/RequestErrorCard.vue';
import { useConfirmation } from '@/composables/feedback/useConfirmation';
import { useToasts } from '@/composables/feedback/useToasts';
import { useWorkspaceRoundingSettings } from '@/composables/useWorkspaceRoundingSettings';
import { useAdminProjectsData } from '@/composables/projects/useAdminProjectsData';
import { useProjectArchiveActions } from '@/composables/projects/useProjectArchiveActions';
import { useProjectBillableBackfillFlow } from '@/composables/projects/useProjectBillableBackfillFlow';
import { useProjectEditActions } from '@/composables/projects/useProjectEditActions';
import { useProjectsTableState } from '@/composables/useProjectsTableState';
import { routeNames } from '@/router';
import { getAdminServerStateScope } from '@/lib/server-state-scope';
import { useAuthStore } from '@/stores/auth';

const router = useRouter();
const authStore = useAuthStore();
const { requireConfirmation, dismissConfirmation } = useConfirmation();
const { errorToast, successToast } = useToasts();
const isMobileViewport = useIsMobileViewport();

const accessToken = computed(() => authStore.accessToken);
let visit = 0;
const getVisit = () => visit;
const scope = computed(() => getAdminServerStateScope(accessToken.value));
const canAccessProjects = computed(() => Boolean(
  accessToken.value && scope.value.workspaceId && scope.value.userId && scope.value.role === 'admin',
));

function notifyProjectsError(
  message: string,
  error: unknown,
  action: string,
): void {
  errorToast(message, {
    error,
    logContext: { action, feature: 'projects' },
  });
}

const {
  reset: resetProjectsData,
  initialLoaded,
  loadError,
  loading,
  loadProjectsData,
  members,
  projects,
  refreshProjects,
  summary,
} = useAdminProjectsData({
  accessToken,
  onError: notifyProjectsError,
});

const { workspaceRoundingStepMinutes } = useWorkspaceRoundingSettings({
  enabled: canAccessProjects,
  fallback: 1,
  feature: 'projects',
  scope,
});

const {
  collapseRow: collapseProjectRow,
  emptyDescription: projectTableEmptyDescription,
  expandedRows: projectTableExpandedRows,
  filters: projectTableFilters,
  hasActiveFilters,
  clearFilters,
  hoursFilterOptions,
  memberFilterOptions,
  rows: projectTableRows,
  setExpandedRows: setProjectTableExpandedRows,
  sourceFilterOptions,
  toggleExpansion: toggleProjectExpansion,
  updateFilters: updateProjectTableFilters,
  visibilityFilterOptions,
} = useProjectsTableState({
  members,
  projects,
});

const {
  closeProjectBackfillDialog,
  handleProjectBackfillSubmitted,
  openProjectBackfillDialogIfNeeded,
  projectBackfillDialog,
  submittingProjectBackfill,
} = useProjectBillableBackfillFlow({
  getVisit,
  onError: notifyProjectsError,
  onSuccess: successToast,
  refreshProjects,
});

const { handleProjectEditSubmitted, savingProjectEditId } =
  useProjectEditActions({
    getVisit,
    accessToken,
    collapseProjectRow,
    onError: notifyProjectsError,
    openProjectBackfillDialogIfNeeded,
    refreshProjects,
  });

const { handleArchive, handleUnarchive } = useProjectArchiveActions({
  getVisit,
  accessToken,
  collapseProjectRow,
  onError: notifyProjectsError,
  onRename: successToast,
  refreshProjects,
  requireConfirmation,
});

async function fetchAll(): Promise<void> {
  await loadProjectsData({
    errorAction: 'load-projects',
    setError: true,
    setInitialLoaded: true,
  });
}

function handleNewProject(): void {
  router.push({ name: routeNames.addProject });
}

function handleEditProject(project: ProjectResponse): void {
  toggleProjectExpansion(project);
}

watch(
  [() => scope.value.workspaceId, () => scope.value.userId, () => scope.value.role, () => Boolean(accessToken.value)],
  () => {
    visit += 1;
    dismissConfirmation?.();
    resetProjectsData();
    projectTableFilters.memberIds = [];
    setProjectTableExpandedRows({});
    projectBackfillDialog.value = null;
    submittingProjectBackfill.value = false;
    savingProjectEditId.value = null;
    if (canAccessProjects.value) void fetchAll();
  },
  { immediate: true, flush: 'sync' },
);

onScopeDispose(() => {
  visit += 1;
  resetProjectsData();
});
</script>

<template>
  <div class="flex flex-col gap-6">
    <template v-if="loading && !initialLoaded">
      <ManagementPageSkeleton variant="projects" />
    </template>

    <template v-else-if="loadError && !loading">
      <RequestErrorCard
        title="Failed to load projects"
        :message="loadError"
        @retry="fetchAll"
      />
    </template>

    <template v-else>
      <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatCard
          label="Active Projects"
          :value="summary.activeProjects"
        />
        <StatCard
          label="Private"
          :value="summary.privateProjects"
        />
        <StatCard
          label="Public"
          :value="summary.publicProjects"
        />
      </div>

      <SurfaceCard
        data-filter-surface
        padding-class="p-6"
      >
        <ProjectsTable
          :empty-description="projectTableEmptyDescription"
          :expanded-rows="projectTableExpandedRows"
          :filters="projectTableFilters"
          :has-active-filters="hasActiveFilters"
          :hours-filter-options="hoursFilterOptions"
          :is-mobile-viewport="isMobileViewport"
          :loading="loading"
          :member-filter-options="memberFilterOptions"
          :rows="projectTableRows"
          :source-filter-options="sourceFilterOptions"
          :visibility-filter-options="visibilityFilterOptions"
          @clear-filters="clearFilters"
          @edit-project="handleEditProject"
          @new-project="handleNewProject"
          @update:expanded-rows="setProjectTableExpandedRows"
          @update:filters="updateProjectTableFilters"
        >
          <template #row-expansion="{ row }">
            <ProjectEditForm
              v-if="projectTableExpandedRows[row.id]"
              :project="row.project"
              :all-members="members"
              :saving="savingProjectEditId === row.id"
              :workspace-rounding-step-minutes="workspaceRoundingStepMinutes"
              @archive="handleArchive(row.project)"
              @save="handleProjectEditSubmitted(row.project, $event)"
              @unarchive="handleUnarchive(row.project)"
              @cancelled="collapseProjectRow(row.project)"
            />
          </template>
        </ProjectsTable>
      </SurfaceCard>

      <BillableDefaultBackfillDialog
        v-if="projectBackfillDialog"
        v-model:update-tasks="projectBackfillDialog.updateTasks"
        v-model:update-time-entries="projectBackfillDialog.updateTimeEntries"
        :entity-name="projectBackfillDialog.projectName"
        :has-tasks="projectBackfillDialog.hasTasks"
        :has-time-entries="projectBackfillDialog.hasTimeEntries"
        :is-open="true"
        :is-submitting="submittingProjectBackfill"
        variant="project"
        @close="closeProjectBackfillDialog"
        @submit="handleProjectBackfillSubmitted"
      />
    </template>
  </div>
</template>
