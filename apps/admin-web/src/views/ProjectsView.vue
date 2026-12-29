<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { EllipsisHorizontalIcon } from '@heroicons/vue/24/outline';
import type { ProjectResponse } from '@gitiempo/shared';
import {
  BillableDefaultBackfillDialog,
  StatCard,
  SurfaceCard,
  useIsMobileViewport,
} from '@gitiempo/web-shared';
import Button from 'primevue/button';
import Menu from 'primevue/menu';
import type { MenuItem } from 'primevue/menuitem';
import Tag from 'primevue/tag';

import ManagementPageSkeleton from '@/components/loading/ManagementPageSkeleton.vue';
import ProjectEditForm from '@/components/forms/ProjectEditForm.vue';
import ProjectsTable from '@/components/ProjectsTable.vue';
import RequestErrorCard from '@/components/RequestErrorCard.vue';
import OrganizationAddGitHubDialog from '@/components/organizations/OrganizationAddGitHubDialog.vue';
import OrganizationInstallStatus, { type OrganizationInstallStatusValue } from '@/components/organizations/OrganizationInstallStatus.vue';
import OrganizationTagBar from '@/components/organizations/OrganizationTagBar.vue';
import OrganizationArchiveConfirm from '@/components/organizations/OrganizationArchiveConfirm.vue';
import OrganizationConvertDialog from '@/components/organizations/OrganizationConvertDialog.vue';
import OrganizationCreateDialog from '@/components/organizations/OrganizationCreateDialog.vue';
import OrganizationDeleteConfirm from '@/components/organizations/OrganizationDeleteConfirm.vue';
import OrganizationRenameDialog from '@/components/organizations/OrganizationRenameDialog.vue';
import OrganizationUnlinkConfirm from '@/components/organizations/OrganizationUnlinkConfirm.vue';
import OrganizationUnarchiveConfirm from '@/components/organizations/OrganizationUnarchiveConfirm.vue';
import OrganizationRenameNotice from '@/components/organizations/OrganizationRenameNotice.vue';
import { canDeleteOrganization, canUnarchiveOrganization } from '@/components/organizations/organization-dialog-helpers';
import {
  canConvertToAllowed,
  canUnlinkFromAllowList,
  organizationClassificationBadges,
} from '@/components/organizations/organization-classification';
import { useConfirmation } from '@/composables/feedback/useConfirmation';
import { useToasts } from '@/composables/feedback/useToasts';
import {
  UNGROUPED_ORGANIZATION_ID,
  useAdminOrganizationsData,
} from '@/composables/organizations/useAdminOrganizationsData';
import { useAdminProjectsData } from '@/composables/projects/useAdminProjectsData';
import { useProjectArchiveActions } from '@/composables/projects/useProjectArchiveActions';
import { useProjectBillableBackfillFlow } from '@/composables/projects/useProjectBillableBackfillFlow';
import { useProjectEditActions } from '@/composables/projects/useProjectEditActions';
import { useProjectsInstallationCallback } from '@/composables/projects/useProjectsInstallationCallback';
import { useProjectsOrganizationDialogs } from '@/composables/projects/useProjectsOrganizationDialogs';
import { useProjectsTableState } from '@/composables/useProjectsTableState';
import { useAdminSettingsGitHubConnection } from '@/composables/settings/useAdminSettingsGitHubConnection';
import { useAdminWorkspaceGitHubInstallations } from '@/composables/settings/useAdminWorkspaceGitHubInstallations';
import { useAdminWorkspaceGitHubOrganizations } from '@/composables/settings/useAdminWorkspaceGitHubOrganizations';
import { appEnv } from '@/config/env';
import { useWorkspaceRoundingSettings } from '@/composables/useWorkspaceRoundingSettings';
import type { ProjectsTableExpandedRows } from '@/lib/projects-table';
import { getAdminServerStateScope } from '@/lib/server-state-scope';
import { adminProjectsClient } from '@/services/admin-projects-client';
import { navigateToExternalHref } from '@/services/external-navigation';
import { routeNames } from '@/router';
import { useAuthStore } from '@/stores/auth';

const router = useRouter();
const route = useRoute();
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
let workspaceCountsRequest = 0;
let workspaceCountsCommitted = false;
let workspaceCountsInFlight: number | null = null;

function invalidateWorkspaceProjectCounts(): void {
  workspaceCountsRequest += 1;
  workspaceCountsInFlight = null;
  workspaceCountsCommitted = false;
}

async function refreshWorkspaceProjectCounts(): Promise<void> {
  if (!accessToken.value) return;
  const request = ++workspaceCountsRequest;
  workspaceCountsInFlight = request;
  try {
    const workspaceProjects = await adminProjectsClient.listProjects({
      organizationId: undefined,
    });
    if (request !== workspaceCountsRequest) return;
    allProjectsCount.value = workspaceProjects.length;
    ungroupedProjectCount.value = workspaceProjects.filter(
      (project) => !project.organization,
    ).length;
    workspaceCountsCommitted = true;
  } catch {
    // The tag bar keeps its committed counts; the next mutation refresh or
    // All projects load re-commits them.
    if (request === workspaceCountsRequest) {
      console.warn('[ProjectsView] Failed to refresh workspace project counts');
    }
  } finally {
    if (workspaceCountsInFlight === request) workspaceCountsInFlight = null;
  }
}

const {
  archiveOrganization,
  convertToAllowed,
  createOrganization,
  deleteOrganization,
  isDeleteAwaitingRead,
  isRestoreAwaitingRead,
  loadOrganizations,
  loadingOrganizations,
  mutating: organizationMutating,
  organizations,
  organizationsError,
  renameOrganization,
  retryOrganizations,
  selectOrganization,
  selectedOrganization,
  selectedOrgId,
  unarchiveOrganization,
  unlinkFromAllowList,
} = useAdminOrganizationsData({
  onError: notifyOrganizationsError,
  refreshProjects: () => void refreshProjectsData?.(),
  refreshAfterUnarchive: refreshProjectsAfterUnarchive,
  refreshAfterDelete: reconcileWorkspaceCountsAfterDelete,
  refreshAfterDeleteConflict: reconcileWorkspaceCountsAfterDelete,
  scope,
});

// One-time mount read: the add-project flow passes the organization the user
// was viewing and ProjectsView remounts on return. Scope changes must not
// re-read the URL; a stale id falls back to "All projects" through the
// composable's reselectAfterLoad once the list loads.
const queryOrganizationId = route.query.organizationId;
if (
  typeof queryOrganizationId === 'string' &&
  queryOrganizationId.length > 0 &&
  queryOrganizationId !== UNGROUPED_ORGANIZATION_ID
) {
  selectedOrgId.value = queryOrganizationId;
}

const {
  dataOrganizationId: projectsDataOrganizationId,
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
  [projects, projectsDataOrganizationId, initialLoaded],
  ([loadedProjects, dataOrganizationId, loaded]) => {
    // Counts update only from a committed "All projects" fetch: skipping
    // in-flight and switched-away selections keeps the preset labels stable.
    if (!loaded || selectedOrgId.value !== null || dataOrganizationId !== null) return;
    workspaceCountsRequest += 1;
    workspaceCountsInFlight = null;
    allProjectsCount.value = loadedProjects.length;
    ungroupedProjectCount.value = loadedProjects.filter(
      (project) => !project.organization,
    ).length;
    workspaceCountsCommitted = true;
  },
);

function reconcileWorkspaceCountsAfterDelete(): void {
  if (selectedOrgId.value !== null) {
    void refreshWorkspaceProjectCounts();
  } else if (projectsLoading.value || projectsLoadError.value) {
    // A selection change can supersede the panel before it commits the new counts.
    invalidateWorkspaceProjectCounts();
  }
}

function refreshProjectsAfterUnarchive(): void {
  invalidateWorkspaceProjectCounts();
  if (initialLoaded.value && selectedOrgId.value !== null) {
    void refreshWorkspaceProjectCounts();
  }
  // Initial organization-specific loads run the preset-count watcher once;
  // an All projects load supplies both preset counts itself.
  void refreshProjects();
}

// Landing on an organization (e.g. returning from Add Project) never commits
// a workspace-wide load, so the presets need their own one-time fetch.
watch(
  [canAccessProjects, selectedOrgId, initialLoaded],
  ([canAccess, selection, loaded]) => {
    if (
      !canAccess ||
      selection === null ||
      !loaded ||
      workspaceCountsCommitted ||
      workspaceCountsInFlight !== null
    ) {
      return;
    }
    void refreshWorkspaceProjectCounts();
  },
);

const {
  connection: gitHubConnection,
  isConnected: gitHubConnected,
  loading: gitHubStatusLoading,
  requestError: gitHubStatusError,
  retryLoad: retryGitHubConnectionLoad,
} = useAdminSettingsGitHubConnection({
  enabled: canAccessProjects,
  onError: notifyOrganizationsError,
  scope,
});

const canAddGitHubOrganization = computed(
  () =>
    canAccessProjects.value &&
    gitHubConnected.value &&
    gitHubConnection.value?.capabilities?.organizationDiscovery === 'ready' &&
    !gitHubStatusLoading.value &&
    !gitHubStatusError.value,
);

const canLoadAvailableGitHubOrganizations = computed(() =>
  canAccessProjects.value &&
  gitHubConnected.value &&
  gitHubConnection.value?.capabilities?.organizationDiscovery === 'ready' &&
  !gitHubStatusError.value,
);

const workspaceGitHubOrganizations = useAdminWorkspaceGitHubOrganizations({
  availableOrganizationsEnabled: canLoadAvailableGitHubOrganizations,
  enabled: canAccessProjects,
  onError: notifyOrganizationsError,
  refetchGitHubConnectionStatus: retryGitHubConnectionLoad,
  scope,
  userAppUrl: appEnv.userAppUrl,
});

const workspaceGitHubInstallations = useAdminWorkspaceGitHubInstallations({
  canConfigure: canAddGitHubOrganization,
  enabled: canAccessProjects,
  onError: notifyOrganizationsError,
  organizations: workspaceGitHubOrganizations.items,
  scope,
});
const { installingOrganizationLogin } = workspaceGitHubInstallations;

const selectedOrgInstallStatus = computed<OrganizationInstallStatusValue>(() => {
  const organization = selectedOrganization.value;
  if (!organization || !organization.canonicalLogin) return null;

  const canonicalLogin = organization.canonicalLogin.toLowerCase();

  if (
    workspaceGitHubInstallations.checkingOrganizationLogins.value.includes(
      canonicalLogin,
    ) ||
    installingOrganizationLogin.value?.toLowerCase() === canonicalLogin
  ) {
    return 'checking';
  }

  // An installation row is only trustworthy once the installations request
  // has finished without an error.
  if (workspaceGitHubInstallations.requestError.value) {
    return null;
  }

  if (
    workspaceGitHubInstallations.loading.value ||
    !workspaceGitHubInstallations.isLoaded.value
  ) {
    return 'checking';
  }

  const installation = workspaceGitHubInstallations.items.value.find(
    (item) => item.organizationLogin.toLowerCase() === canonicalLogin,
  );

  if (!installation) {
    return organization.classification === 'allowed' ? 'needs-install' : null;
  }

  switch (installation.status) {
    case 'verified':
      return 'verified';
    case 'suspended':
      return 'suspended';
    case 'unavailable':
      return 'unavailable';
    case 'disconnected':
      return null;
    default:
      return 'needs-install';
  }
});

const isAppInstallationPending = computed(
  () => installingOrganizationLogin.value !== null,
);

// The same conditions the install status uses, plus the locally disconnected
// state the background recovery refuses to touch: those organizations still
// support an explicit manual setup, so their Install App action must appear.
const canInstallApp = computed(() => {
  const organization = selectedOrganization.value;
  if (
    !organization ||
    organization.classification !== 'allowed' ||
    organization.isArchived ||
    !organization.canonicalLogin
  ) {
    return false;
  }

  const canonicalLogin = organization.canonicalLogin.toLowerCase();

  if (
    workspaceGitHubInstallations.checkingOrganizationLogins.value.includes(
      canonicalLogin,
    )
  ) {
    return false;
  }

  if (workspaceGitHubInstallations.requestError.value) {
    return false;
  }

  if (
    workspaceGitHubInstallations.loading.value ||
    !workspaceGitHubInstallations.isLoaded.value
  ) {
    return false;
  }

  const installation = workspaceGitHubInstallations.items.value.find(
    (item) => item.organizationLogin.toLowerCase() === canonicalLogin,
  );

  return !installation || installation.status === 'disconnected';
});

const gitHubAddGateMessage = computed(() => {
  if (gitHubStatusLoading.value) {
    return 'Confirming your GitHub account connection before organization setup.';
  }

  if (gitHubStatusError.value) {
    return 'Reload your GitHub account status before adding workspace organizations.';
  }

  if (!gitHubConnected.value) {
    return 'Connect your GitHub account before adding workspace organizations.';
  }

  if (
    gitHubConnection.value?.capabilities?.organizationDiscovery ===
    'authorization_required'
  ) {
    return 'Reconnect GitHub from your profile before adding workspace organizations.';
  }

  if (
    gitHubConnection.value?.capabilities?.organizationDiscovery ===
    'permission_required'
  ) {
    return 'Grant GitHub organization permission from your profile before adding workspace organizations.';
  }

  return null;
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

const PROJECTS_ROWS_PER_PAGE = 20;

// While a selection switch is in flight the committed data still belongs to
// the previous context, so the panel renders an empty loading state instead
// of the previous organization's editable rows under the new heading.
const selectionDataReady = computed(
  () => projectsDataOrganizationId.value === selectedOrgId.value,
);
const panelProjectRows = computed(() =>
  selectionDataReady.value ? projectTableRows.value : [],
);
const panelSummary = computed(() =>
  selectionDataReady.value
    ? summary.value
    : { activeProjects: 0, privateProjects: 0, publicProjects: 0 },
);

// Filters and selection reset pagination; row-count shrinkage clamps it.
const projectsCurrentPage = ref(1);
watch(
  [selectedOrgId, projectTableFilters],
  () => {
    projectsCurrentPage.value = 1;
  },
);
watch(
  () => panelProjectRows.value.length,
  (totalRows) => {
    const totalPages = Math.max(
      1,
      Math.ceil(totalRows / PROJECTS_ROWS_PER_PAGE),
    );
    if (projectsCurrentPage.value > totalPages) {
      projectsCurrentPage.value = totalPages;
    }
  },
);

function updateProjectsPage(page: number): void {
  projectsCurrentPage.value = page;
}

function retryGitHubConnectionStatus(): void {
  void retryGitHubConnectionLoad();
}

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

function handleClearFilters(): void {
  if (savingProjectEditId.value === null) clearFilters();
}

// A save in flight must not lose its open form: expansion updates that
// would drop the saving row are ignored until the mutation settles.
function setProjectTableExpandedRowsGuarded(
  nextRows: ProjectsTableExpandedRows | undefined,
): void {
  const savingId = savingProjectEditId.value;

  if (savingId === null || (nextRows ?? {})[savingId]) {
    setProjectTableExpandedRows(nextRows);
  }
}

const {
  activeOrganization,
  archiveImpact,
  beginSelectedOrganizationInstallation,
  closeOrganizationDialog,
  deleteAwaitingRead,
  deleteSubmitting,
  openOrganizationDialog,
  openOrganizationDialogKind,
  organizationDialogError,
  retryAddGitHubOrganization,
  submitAddGitHubOrganization,
  submitArchiveOrganization,
  submitConvertOrganization,
  submitCreateOrganization,
  submitDeleteOrganization,
  submitRenameOrganization,
  submitUnarchiveOrganization,
  submitUnlinkOrganization,
  syncGitHubOrganizationLogin,
  unarchiveRenameNotice,
  unarchiveSubmitting,
} = useProjectsOrganizationDialogs({
  getVisit,
  navigateToExternalHref,
  onUnarchiveRenames: successToast,
  organizations: {
    archiveOrganization,
    convertToAllowed,
    createOrganization,
    deleteOrganization,
    isDeleteAwaitingRead,
    isRestoreAwaitingRead,
    organizations,
    renameOrganization,
    selectedOrgId,
    selectedOrganization,
    unarchiveOrganization,
    unlinkFromAllowList,
  },
  reloadOrganizations: loadOrganizations,
  reloadWorkspaceCounts: () => {
    if (selectedOrgId.value !== null) void refreshWorkspaceProjectCounts();
  },
  workspaceGitHubInstallations,
  workspaceGitHubOrganizations,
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

const archivedOrganizationIds = computed<Set<string>>(
  () =>
    new Set(
      organizations.value
        .filter((organization) => organization.isArchived)
        .map((organization) => organization.id),
    ),
);

const isNewProjectDisabled = computed(() => {
  const organizationId = selectedOrgId.value;

  return organizationId !== null && organizationId !== UNGROUPED_ORGANIZATION_ID
    ? archivedOrganizationIds.value.has(organizationId)
    : false;
});

function isProjectUnderArchivedOrganization(project: ProjectResponse): boolean {
  const organizationId = project.organization?.id;

  return organizationId
    ? archivedOrganizationIds.value.has(organizationId)
    : false;
}

function isProjectEditSaving(project: ProjectResponse): boolean {
  return savingProjectEditId.value === project.id;
}

const projectArchiveActions = useProjectArchiveActions({
  getVisit,
  accessToken,
  collapseProjectRow,
  onError: notifyProjectsError,
  onRename: successToast,
  refreshProjects: refreshProjectsAndOrganizationAggregates,
  requireConfirmation,
});
function handleArchive(project: ProjectResponse): void {
  if (isProjectEditSaving(project)) {
    return;
  }

  projectArchiveActions.handleArchive(project);
}

// Project archive/unarchive also changes the organization aggregates the
// archive confirmation dialog and the tag bar show, plus the workspace-wide
// preset counts.
async function refreshProjectsAndOrganizationAggregates(): Promise<void> {
  await refreshProjects();
  void loadOrganizations();
  void refreshWorkspaceProjectCounts();
}

function handleUnarchive(project: ProjectResponse): void {
  if (isProjectEditSaving(project)) {
    return;
  }

  if (isProjectUnderArchivedOrganization(project)) {
    errorToast('Cannot unarchive a project whose organization is archived.', {
      logContext: { action: 'unarchive-project', feature: 'projects' },
    });
    return;
  }

  void projectArchiveActions.handleUnarchive(project);
}

const createMenu = ref<InstanceType<typeof Menu>>();

const createMenuItems = computed<MenuItem[]>(() => [
  {
    label: 'Manual organization',
    command: () => openOrganizationDialog('create'),
  },
  // The dialog opens even without a ready connection: its gate message and
  // the canAdd-gated add button keep the recovery guidance reachable.
  {
    label: 'GitHub organization',
    command: () => openOrganizationDialog('create-github'),
  },
]);

const manageMenu = ref<InstanceType<typeof Menu>>();

const manageMenuItems = computed<MenuItem[]>(() => {
  const organization = selectedOrganization.value;
  if (!organization) return [];

  const items: MenuItem[] = [
    {
      label: 'Rename',
      command: () => openOrganizationDialog('rename', organization.id),
    },
  ];

  if (isRestoreAwaitingRead(organization.id)) {
    items.push({
      label: 'Delete permanently',
      disabled: true,
      title: 'Refresh the organization before changing its archive state.',
    });
    return items;
  }

  if (!organization.isArchived) {
    items.push({
      label: 'Archive',
      command: () => openOrganizationDialog('archive', organization.id),
    });
  } else {
    if (canUnarchiveOrganization(organization)) {
      items.push({
        label: 'Unarchive',
        command: () => openOrganizationDialog('unarchive', organization.id),
      });
    }
  }

  const awaitingDeleteRead = isDeleteAwaitingRead(organization.id);
  items.push(canDeleteOrganization(organization, awaitingDeleteRead)
    ? {
        label: 'Delete permanently',
        command: () => openOrganizationDialog('delete', organization.id),
      }
    : {
        label: 'Delete permanently',
        disabled: true,
        title: awaitingDeleteRead
          ? 'Refresh the organization before deleting.'
          : 'Archive the organization first to enable deletion.',
      },
  );

  if (canConvertToAllowed(organization)) {
    items.push({
      label: 'Promote to allowed',
      command: () => openOrganizationDialog('convert', organization.id),
    });
  } else if (canUnlinkFromAllowList(organization)) {
    items.push({
      label: 'Unlink',
      command: () => openOrganizationDialog('unlink', organization.id),
    });
  }

  if (
    organization.classification === 'allowed' &&
    !organization.isArchived &&
    organization.canonicalLogin
  ) {
    const canonicalLogin = organization.canonicalLogin.toLowerCase();
    const installStatus = selectedOrgInstallStatus.value;

    if (canInstallApp.value) {
      items.push({
        label: 'Install App',
        disabled: isAppInstallationPending.value,
        icon: isAppInstallationPending.value
          ? 'pi pi-spinner pi-spin'
          : undefined,
        command: () =>
          void workspaceGitHubInstallations.beginInstallation(canonicalLogin),
      });
    } else if (installStatus === 'suspended' || installStatus === 'unavailable') {
      const installation = workspaceGitHubInstallations.items.value.find(
        (item) => item.organizationLogin.toLowerCase() === canonicalLogin,
      );

      if (installation) {
        items.push({
          label: 'Reverify App',
          command: () =>
            void workspaceGitHubInstallations.reverifyInstallation(
              installation.id,
            ),
        });
      }
    }
  }

  return items;
});

const { handledInstallationCallback } = useProjectsInstallationCallback({
  canAccessProjects,
  completeSetup: workspaceGitHubInstallations.completeSetup,
  onCallbackComplete: () => void loadOrganizations(),
});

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

  if (
    organizationId !== null &&
    archivedOrganizationIds.value.has(organizationId)
  ) {
    errorToast('Cannot create projects in an archived organization.', {
      logContext: { action: 'open-add-project', feature: 'projects' },
    });
    return;
  }

  router.push({
    name: routeNames.addProject,
    ...(organizationId ? { query: { organizationId } } : {}),
  });
}

function handleEditProject(project: ProjectResponse): void {
  if (isProjectEditSaving(project)) {
    return;
  }

  toggleProjectExpansion(project);
}

watch(
  [() => scope.value.workspaceId, () => scope.value.userId, () => scope.value.role, () => Boolean(accessToken.value)],
  () => {
    visit += 1;
    dismissConfirmation?.();
    resetProjectsData();
    closeOrganizationDialog();
    unarchiveRenameNotice.value = null;
    handledInstallationCallback.value = false;
    projectTableFilters.memberIds = [];
    setProjectTableExpandedRows({});
    projectBackfillDialog.value = null;
    submittingProjectBackfill.value = false;
    savingProjectEditId.value = null;
    allProjectsCount.value = 0;
    ungroupedProjectCount.value = 0;
    invalidateWorkspaceProjectCounts();
    if (canAccessProjects.value) void fetchAll();
  },
  { immediate: true, flush: 'sync' },
);

onScopeDispose(() => {
  visit += 1;
  workspaceCountsRequest += 1;
  resetProjectsData();
});
</script>

<template>
  <div
    class="flex min-w-0 flex-col gap-4"
    data-testid="projects-view"
  >
    <OrganizationTagBar
      :all-projects-count="allProjectsCount"
      :error="organizationsError"
      :loading="loadingOrganizations"
      :organizations="organizations"
      :selected-id="selectedOrgId"
      :ungrouped-count="ungroupedProjectCount"
      @create="createMenu?.toggle($event)"
      @retry="retryOrganizations"
      @select="selectOrganization"
    />

    <OrganizationRenameNotice
      v-if="unarchiveRenameNotice"
      :organization-name="unarchiveRenameNotice.organization.displayName"
      :renames="unarchiveRenameNotice.renamedProjects"
      @dismiss="unarchiveRenameNotice = null"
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
            :value="panelSummary.activeProjects"
          />
          <StatCard
            label="Private"
            :value="panelSummary.privateProjects"
          />
          <StatCard
            label="Public"
            :value="panelSummary.publicProjects"
          />
        </div>

        <SurfaceCard
          body-class="flex min-w-0 flex-col gap-3"
          class="projects-list-panel min-w-0"
          data-filter-surface
          padding-class="p-0 sm:p-4"
        >
          <ProjectsTable
            :archived-organization-ids="archivedOrganizationIds"
            :busy-project-id="savingProjectEditId"
            :empty-description="projectTableEmptyDescription"
            :expanded-rows="projectTableExpandedRows"
            :filters="projectTableFilters"
            :has-active-filters="hasActiveFilters"
            :hours-filter-options="hoursFilterOptions"
            :is-mobile-viewport="mobile"
            :loading="projectsLoading"
            :member-filter-options="memberFilterOptions"
            :new-project-disabled="isNewProjectDisabled"
            :page="projectsCurrentPage"
            :rows="panelProjectRows"
            :rows-per-page="PROJECTS_ROWS_PER_PAGE"
            :source-filter-options="sourceFilterOptions"
            :title="selectedPanelTitle"
            :visibility-filter-options="visibilityFilterOptions"
            @archive-project="handleArchive"
            @clear-filters="handleClearFilters"
            @edit-project="handleEditProject"
            @new-project="handleNewProject"
            @unarchive-project="handleUnarchive"
            @update:expanded-rows="setProjectTableExpandedRowsGuarded"
            @update:filters="updateProjectTableFilters"
            @update:page="updateProjectsPage"
          >
            <template #badge>
              <Tag
                v-if="selectedPanelBadge"
                class="shrink-0"
                :pt="{ root: selectedPanelBadge.class }"
                :value="selectedPanelBadge.label"
              />
              <OrganizationInstallStatus
                v-if="selectedOrgInstallStatus"
                class="shrink-0"
                :status="selectedOrgInstallStatus"
                @install="beginSelectedOrganizationInstallation"
              />
              <Button
                v-if="selectedOrganization"
                :aria-label="`Manage ${selectedOrganization.displayName}`"
                aria-haspopup="menu"
                class="size-8 shrink-0"
                data-testid="organization-manage-menu"
                rounded
                severity="secondary"
                text
                @click="manageMenu?.toggle($event)"
              >
                <template #icon>
                  <EllipsisHorizontalIcon
                    aria-hidden="true"
                    class="size-5"
                  />
                </template>
              </Button>
            </template>
            <template #row-expansion="{ row }">
              <ProjectEditForm
                v-if="projectTableExpandedRows[row.id]"
                :project="row.project"
                :all-members="members"
                :saving="savingProjectEditId === row.id"
                :unarchive-disabled="isProjectUnderArchivedOrganization(row.project)"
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

    <Menu
      ref="createMenu"
      aria-label="Create organization"
      :model="createMenuItems"
      popup
    />

    <Menu
      ref="manageMenu"
      aria-label="Organization actions"
      :model="manageMenuItems"
      popup
    >
      <template #item="{ item, label, props }">
        <a
          v-bind="props.action"
          :title="item.title ?? undefined"
        >
          <i
            v-if="item.icon"
            aria-hidden="true"
            v-bind="props.icon"
          />
          <span v-bind="props.label">{{ label }}</span>
        </a>
      </template>
    </Menu>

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
    <OrganizationAddGitHubDialog
      :available-organizations="workspaceGitHubOrganizations.selectableOrganizations.value"
      :available-organizations-empty-message="workspaceGitHubOrganizations.availableOrganizationsEmptyMessage.value"
      :available-organizations-initial-loading="workspaceGitHubOrganizations.availableOrganizationsInitialLoading.value"
      :available-organizations-loading="workspaceGitHubOrganizations.availableOrganizationsLoading.value"
      :available-organizations-request-error="workspaceGitHubOrganizations.availableOrganizationsRequestError.value"
      :busy="workspaceGitHubOrganizations.adding.value"
      :can-add="canAddGitHubOrganization"
      :error="organizationDialogError"
      :gate-message="gitHubAddGateMessage"
      :is-open="openOrganizationDialogKind === 'create-github'"
      :recovery-checklist="workspaceGitHubOrganizations.recoveryChecklist.value"
      @add="submitAddGitHubOrganization"
      @close="closeOrganizationDialog"
      @retry="retryAddGitHubOrganization"
      @retry-available="workspaceGitHubOrganizations.retryAvailableOrganizations"
      @update:login="syncGitHubOrganizationLogin"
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
    <OrganizationUnarchiveConfirm
      :busy="unarchiveSubmitting"
      :error="organizationDialogError"
      :is-open="openOrganizationDialogKind === 'unarchive'"
      :organization="activeOrganization"
      @close="closeOrganizationDialog"
      @unarchive="submitUnarchiveOrganization"
    />
    <OrganizationDeleteConfirm
      :awaiting-read="deleteAwaitingRead"
      :busy="deleteSubmitting"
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
      :github-status-error="gitHubStatusError ?? ''"
      :github-status-loading="gitHubStatusLoading"
      :is-open="openOrganizationDialogKind === 'convert'"
      :organization="activeOrganization"
      @convert-to-allowed="submitConvertOrganization"
      @close="closeOrganizationDialog"
      @retry-github-status="retryGitHubConnectionStatus"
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
