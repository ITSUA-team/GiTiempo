<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type {
  OrganizationClassification,
  OrganizationListSort,
  ProjectResponse,
} from '@gitiempo/shared';
import {
  BillableDefaultBackfillDialog,
  StatCard,
  SurfaceCard,
  useIsMobileViewport,
} from '@gitiempo/web-shared';
import Button from 'primevue/button';
import Tag from 'primevue/tag';

import ManagementPageSkeleton from '@/components/loading/ManagementPageSkeleton.vue';
import ProjectEditForm from '@/components/forms/ProjectEditForm.vue';
import ProjectsTable from '@/components/ProjectsTable.vue';
import RequestErrorCard from '@/components/RequestErrorCard.vue';
import OrganizationArchiveConfirm from '@/components/organizations/OrganizationArchiveConfirm.vue';
import OrganizationConvertDialog from '@/components/organizations/OrganizationConvertDialog.vue';
import OrganizationCreateDialog from '@/components/organizations/OrganizationCreateDialog.vue';
import OrganizationDeleteConfirm from '@/components/organizations/OrganizationDeleteConfirm.vue';
import OrganizationRenameDialog from '@/components/organizations/OrganizationRenameDialog.vue';
import OrganizationUnlinkConfirm from '@/components/organizations/OrganizationUnlinkConfirm.vue';
import OrganizationsList from '@/components/organizations/OrganizationsList.vue';
import {
  canConvertToAllowed,
  canUnlinkFromAllowList,
  organizationClassificationBadges,
} from '@/components/organizations/organization-classification';
import {
  archiveOrganizationErrorMessage,
  createOrganizationErrorMessage,
  deleteOrganizationErrorMessage,
  promoteOrganizationErrorMessage,
  renameOrganizationErrorMessage,
  unlinkOrganizationErrorMessage,
  type OrganizationArchiveImpact,
} from '@/components/organizations/organization-dialog-helpers';
import { useConfirmation } from '@/composables/feedback/useConfirmation';
import { useToasts } from '@/composables/feedback/useToasts';
import {
  UNGROUPED_ORGANIZATION_ID,
  useAdminOrganizationsData,
  type OrganizationArchivedFilter,
} from '@/composables/organizations/useAdminOrganizationsData';
import { useAdminProjectsData } from '@/composables/projects/useAdminProjectsData';
import { useProjectArchiveActions } from '@/composables/projects/useProjectArchiveActions';
import { useProjectBillableBackfillFlow } from '@/composables/projects/useProjectBillableBackfillFlow';
import { useProjectEditActions } from '@/composables/projects/useProjectEditActions';
import { useProjectsTableState } from '@/composables/useProjectsTableState';
import { useAdminSettingsGitHubConnection } from '@/composables/settings/useAdminSettingsGitHubConnection';
import { useWorkspaceRoundingSettings } from '@/composables/useWorkspaceRoundingSettings';
import { getAdminServerStateScope } from '@/lib/server-state-scope';
import { navigateToExternalHref } from '@/services/external-navigation';
import { routeNames } from '@/router';
import { useAuthStore } from '@/stores/auth';

const router = useRouter();
const authStore = useAuthStore();
const { requireConfirmation, dismissConfirmation } = useConfirmation();
const { errorToast, successToast } = useToasts();
const mobile = useIsMobileViewport();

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

function notifyOrganizationsError(
  message: string,
  error: unknown,
  action: string,
): void {
  errorToast(message, {
    error,
    logContext: { action, feature: 'organizations' },
  });
}

// Preset counts track the workspace-wide projects data (the "All projects"
// selection) so they stay stable while an organization view is loaded.
const allProjectsCount = ref(0);
const ungroupedProjectCount = ref(0);
let refreshProjectsData: (() => Promise<void>) | undefined;

const {
  archiveOrganization,
  archivedFilter: organizationArchivedFilter,
  classificationFilter: organizationClassificationFilter,
  convertToAllowed,
  createOrganization,
  deleteOrganization,
  filteredOrganizations,
  loadingOrganizations,
  mutating: organizationMutating,
  organizations,
  organizationsError,
  renameOrganization,
  retryOrganizations,
  search: organizationSearch,
  selectedOrganization,
  selectedOrgId,
  sort: organizationSort,
  unlinkFromAllowList,
} = useAdminOrganizationsData({
  allProjectsCount,
  onError: notifyOrganizationsError,
  refreshProjects: () => void refreshProjectsData?.(),
  scope,
  ungroupedCount: ungroupedProjectCount,
});

const {
  initialLoaded,
  loadError: projectsLoadError,
  loading: projectsLoading,
  loadProjectsData,
  members,
  projects,
  refreshProjects,
  reset: resetProjectsData,
  summary,
} = useAdminProjectsData({
  accessToken,
  onError: notifyProjectsError,
  organizationId: selectedOrgId,
});
refreshProjectsData = refreshProjects;

watch(
  [projects, selectedOrgId],
  ([loadedProjects, selection]) => {
    if (selection !== null) return;
    allProjectsCount.value = loadedProjects.length;
    ungroupedProjectCount.value = loadedProjects.filter(
      (project) => !project.organization,
    ).length;
  },
  { flush: 'sync' },
);

const { isConnected: gitHubConnected } = useAdminSettingsGitHubConnection({
  enabled: canAccessProjects,
  onError: notifyOrganizationsError,
  scope,
});

const { workspaceRoundingStepMinutes } = useWorkspaceRoundingSettings({
  enabled: canAccessProjects,
  fallback: 1,
  feature: 'projects',
  scope,
});

const {
  collapseRow: collapseProjectRow,
  expandedRows: projectTableExpandedRows,
  filters: projectTableFilters,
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

const projectTableEmptyDescription = computed(() => {
  if (projects.value.length > 0) return 'No matching projects';
  if (selectedOrgId.value === UNGROUPED_ORGANIZATION_ID) {
    return 'No ungrouped projects yet';
  }
  if (selectedOrgId.value !== null) {
    return 'No projects in this organization yet';
  }
  return 'No projects have been created yet.';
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

type OrganizationDialogKind =
  | 'archive'
  | 'convert'
  | 'create'
  | 'delete'
  | 'rename'
  | 'unlink';

const openOrganizationDialogKind = ref<OrganizationDialogKind | null>(null);
const organizationDialogTargetId = ref<string | null>(null);
const organizationDialogError = ref('');

const activeOrganization = computed(() => {
  const targetId = organizationDialogTargetId.value;
  if (targetId === null) return null;

  return (
    organizations.value.find((organization) => organization.id === targetId) ??
    null
  );
});

const archiveImpact = computed<OrganizationArchiveImpact | null>(() => {
  const organization = activeOrganization.value;

  return organization ? { projects: organization.projectCount } : null;
});

const selectedPanelTitle = computed(() => {
  const organization = selectedOrganization.value;
  if (organization) return organization.displayName;

  return selectedOrgId.value === UNGROUPED_ORGANIZATION_ID
    ? 'Ungrouped'
    : 'All projects';
});

const selectedPanelBadge = computed(() => {
  const organization = selectedOrganization.value;

  return organization
    ? organizationClassificationBadges[organization.classification]
    : null;
});

function openOrganizationDialog(
  kind: OrganizationDialogKind,
  organizationId?: string,
): void {
  organizationDialogError.value = '';
  organizationDialogTargetId.value = organizationId ?? selectedOrgId.value;
  openOrganizationDialogKind.value = kind;
}

function closeOrganizationDialog(): void {
  openOrganizationDialogKind.value = null;
  organizationDialogTargetId.value = null;
  organizationDialogError.value = '';
}

function resetOrganizationDialogs(): void {
  openOrganizationDialogKind.value = null;
  organizationDialogTargetId.value = null;
  organizationDialogError.value = '';
}

function selectOrganization(id: string | null): void {
  selectedOrgId.value = id;
}

function updateOrganizationSearch(value: string): void {
  organizationSearch.value = value;
}

function updateOrganizationSort(value: OrganizationListSort): void {
  organizationSort.value = value;
}

function updateOrganizationClassificationFilter(
  value: OrganizationClassification | 'all',
): void {
  organizationClassificationFilter.value = value;
}

function updateOrganizationArchivedFilter(
  value: OrganizationArchivedFilter,
): void {
  organizationArchivedFilter.value = value;
}

async function submitCreateOrganization(input: {
  displayName: string;
}): Promise<void> {
  try {
    await createOrganization(input);
    closeOrganizationDialog();
  } catch (error) {
    organizationDialogError.value = createOrganizationErrorMessage(error);
  }
}

async function submitRenameOrganization(input: {
  displayName: string;
}): Promise<void> {
  const organization = activeOrganization.value;
  if (!organization) return;

  try {
    await renameOrganization(organization.id, input);
    closeOrganizationDialog();
  } catch (error) {
    organizationDialogError.value = renameOrganizationErrorMessage(error);
  }
}

async function submitArchiveOrganization(): Promise<void> {
  const organization = activeOrganization.value;
  if (!organization) return;

  try {
    await archiveOrganization(organization.id);
    closeOrganizationDialog();
  } catch (error) {
    organizationDialogError.value = archiveOrganizationErrorMessage(error);
  }
}

async function submitDeleteOrganization(): Promise<void> {
  const organization = activeOrganization.value;
  if (!organization) return;

  try {
    await deleteOrganization(organization.id);
    closeOrganizationDialog();
  } catch (error) {
    organizationDialogError.value = deleteOrganizationErrorMessage(error);
  }
}

async function submitUnlinkOrganization(): Promise<void> {
  const organization = activeOrganization.value;
  if (!organization) return;

  try {
    await unlinkFromAllowList(organization.id);
    closeOrganizationDialog();
  } catch (error) {
    organizationDialogError.value = unlinkOrganizationErrorMessage(error);
  }
}

async function submitConvertOrganization(): Promise<void> {
  const organization = activeOrganization.value;
  if (!organization) return;

  try {
    const result = await convertToAllowed(organization.id);
    closeOrganizationDialog();
    if (result.installationSetup) {
      navigateToExternalHref(result.installationSetup.installationUrl);
    }
  } catch (error) {
    organizationDialogError.value = promoteOrganizationErrorMessage(error);
  }
}

async function fetchAll(): Promise<void> {
  await loadProjectsData({
    errorAction: 'load-projects',
    setError: true,
    setInitialLoaded: true,
  });
}

function handleNewProject(): void {
  const selectedId = selectedOrgId.value;
  const organizationId =
    selectedId !== null && selectedId !== UNGROUPED_ORGANIZATION_ID
      ? selectedId
      : null;

  router.push({
    name: routeNames.addProject,
    ...(organizationId ? { query: { organizationId } } : {}),
  });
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
    resetOrganizationDialogs();
    projectTableFilters.memberIds = [];
    setProjectTableExpandedRows({});
    projectBackfillDialog.value = null;
    submittingProjectBackfill.value = false;
    savingProjectEditId.value = null;
    allProjectsCount.value = 0;
    ungroupedProjectCount.value = 0;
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
  <div
    class="grid min-w-0 grid-cols-1 items-start gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(20rem,2fr)] sm:gap-5 md:grid-cols-[312px_minmax(0,1fr)]"
    data-testid="projects-view"
  >
    <OrganizationsList
      :all-projects-count="allProjectsCount"
      :archived-filter="organizationArchivedFilter"
      :classification-filter="organizationClassificationFilter"
      :error="organizationsError"
      :loading="loadingOrganizations"
      :organizations="filteredOrganizations"
      :search="organizationSearch"
      :selected-id="selectedOrgId"
      :sort="organizationSort"
      :ungrouped-count="ungroupedProjectCount"
      @archive="openOrganizationDialog('archive', $event)"
      @convert-to-allowed="openOrganizationDialog('convert', $event)"
      @create="openOrganizationDialog('create')"
      @delete="openOrganizationDialog('delete', $event)"
      @rename="openOrganizationDialog('rename', $event)"
      @retry="retryOrganizations"
      @select="selectOrganization"
      @unlink="openOrganizationDialog('unlink', $event)"
      @update:archived-filter="updateOrganizationArchivedFilter"
      @update:classification-filter="updateOrganizationClassificationFilter"
      @update:search="updateOrganizationSearch"
      @update:sort="updateOrganizationSort"
    />

    <div
      class="flex min-w-0 flex-col gap-3"
      data-testid="projects-panel"
    >
      <ManagementPageSkeleton
        v-if="projectsLoading && !initialLoaded"
        variant="projects"
      />

      <RequestErrorCard
        v-else-if="projectsLoadError && !projectsLoading"
        title="Failed to load projects"
        :message="projectsLoadError"
        @retry="fetchAll"
      />

      <template v-else>
        <div
          v-if="!mobile"
          class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
          data-testid="projects-stats"
        >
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
          body-class="flex min-w-0 flex-col gap-3"
          class="projects-list-panel min-w-0"
          padding-class="p-0 sm:p-4"
        >
          <div class="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <div class="flex min-w-0 items-center gap-2">
              <h2
                class="text-text-dark text-lg font-semibold wrap-break-word"
                data-testid="projects-panel-title"
              >
                {{ selectedPanelTitle }}
              </h2>
              <Tag
                v-if="selectedPanelBadge"
                class="shrink-0"
                :pt="{ root: selectedPanelBadge.class }"
                :value="selectedPanelBadge.label"
              />
            </div>
            <div
              v-if="selectedOrganization"
              class="flex flex-wrap items-center gap-1"
              data-testid="organization-header-actions"
            >
              <Button
                data-testid="organization-rename-action"
                label="Rename"
                severity="secondary"
                size="small"
                text
                @click="openOrganizationDialog('rename')"
              />
              <Button
                v-if="!selectedOrganization.isArchived"
                data-testid="organization-archive-action"
                label="Archive"
                severity="danger"
                size="small"
                text
                @click="openOrganizationDialog('archive')"
              />
              <Button
                v-else
                data-testid="organization-delete-action"
                label="Delete"
                severity="danger"
                size="small"
                text
                @click="openOrganizationDialog('delete')"
              />
              <Button
                v-if="canConvertToAllowed(selectedOrganization)"
                data-testid="organization-convert-action"
                label="Convert to allowed"
                severity="secondary"
                size="small"
                text
                @click="openOrganizationDialog('convert')"
              />
              <Button
                v-else-if="canUnlinkFromAllowList(selectedOrganization)"
                data-testid="organization-unlink-action"
                label="Unlink"
                severity="danger"
                size="small"
                text
                @click="openOrganizationDialog('unlink')"
              />
            </div>
          </div>

          <ProjectsTable
            :empty-description="projectTableEmptyDescription"
            :expanded-rows="projectTableExpandedRows"
            :filters="projectTableFilters"
            :hours-filter-options="hoursFilterOptions"
            :is-mobile-viewport="mobile"
            :loading="projectsLoading"
            :member-filter-options="memberFilterOptions"
            :rows="projectTableRows"
            :source-filter-options="sourceFilterOptions"
            :visibility-filter-options="visibilityFilterOptions"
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
      </template>
    </div>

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

    <OrganizationCreateDialog
      :busy="organizationMutating"
      :error="organizationDialogError"
      :is-open="openOrganizationDialogKind === 'create'"
      @close="closeOrganizationDialog"
      @create="submitCreateOrganization"
    />
    <OrganizationRenameDialog
      :busy="organizationMutating"
      :error="organizationDialogError"
      :is-open="openOrganizationDialogKind === 'rename'"
      :organization="activeOrganization"
      @close="closeOrganizationDialog"
      @rename="submitRenameOrganization"
    />
    <OrganizationArchiveConfirm
      :busy="organizationMutating"
      :error="organizationDialogError"
      :impact="archiveImpact"
      :is-open="openOrganizationDialogKind === 'archive'"
      :organization="activeOrganization"
      @archive="submitArchiveOrganization"
      @close="closeOrganizationDialog"
    />
    <OrganizationDeleteConfirm
      :busy="organizationMutating"
      :error="organizationDialogError"
      :is-open="openOrganizationDialogKind === 'delete'"
      :organization="activeOrganization"
      @delete="submitDeleteOrganization"
      @close="closeOrganizationDialog"
    />
    <OrganizationConvertDialog
      :busy="organizationMutating"
      :error="organizationDialogError"
      :github-connected="gitHubConnected"
      :is-open="openOrganizationDialogKind === 'convert'"
      :organization="activeOrganization"
      @convert-to-allowed="submitConvertOrganization"
      @close="closeOrganizationDialog"
    />
    <OrganizationUnlinkConfirm
      :busy="organizationMutating"
      :error="organizationDialogError"
      :is-open="openOrganizationDialogKind === 'unlink'"
      :organization="activeOrganization"
      @close="closeOrganizationDialog"
      @unlink="submitUnlinkOrganization"
    />
  </div>
</template>

<style scoped>
@media (max-width: 639px) {
  .projects-list-panel {
    background: transparent;
    box-shadow: none;
  }
}
</style>
