import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue';
import type { OrganizationSummary, UnarchiveOrganizationResponse } from '@gitiempo/shared';
import { isApiErrorStatus } from '@gitiempo/web-shared/http';

import {
  archiveOrganizationErrorMessage,
  canDeleteOrganization,
  canUnarchiveOrganization,
  createOrganizationErrorMessage,
  deleteOrganizationErrorMessage,
  promoteOrganizationErrorMessage,
  renameOrganizationErrorMessage,
  unarchiveOrganizationErrorMessage,
  unlinkOrganizationErrorMessage,
  type OrganizationArchiveImpact,
} from '@/components/organizations/organization-dialog-helpers';
import {
  isArchiveBeforeDeleteConflict,
  type useAdminOrganizationsData,
} from '@/composables/organizations/useAdminOrganizationsData';
import type { useAdminWorkspaceGitHubInstallations } from '@/composables/settings/useAdminWorkspaceGitHubInstallations';
import type { useAdminWorkspaceGitHubOrganizations } from '@/composables/settings/useAdminWorkspaceGitHubOrganizations';

export type OrganizationDialogKind =
  | 'archive'
  | 'convert'
  | 'create'
  | 'create-github'
  | 'delete'
  | 'rename'
  | 'unarchive'
  | 'unlink';

type ProjectsOrganizationsData = Pick<
  ReturnType<typeof useAdminOrganizationsData>,
  | 'archiveOrganization'
  | 'convertToAllowed'
  | 'createOrganization'
  | 'deleteOrganization'
  | 'isDeleteAwaitingRead'
  | 'isRestoreAwaitingRead'
  | 'organizations'
  | 'renameOrganization'
  | 'selectedOrgId'
  | 'selectedOrganization'
  | 'unarchiveOrganization'
  | 'unlinkFromAllowList'
>;

type ProjectsWorkspaceGitHubOrganizations = Pick<
  ReturnType<typeof useAdminWorkspaceGitHubOrganizations>,
  | 'addOrganization'
  | 'organizationLoginError'
  | 'recoveryChecklist'
  | 'selectedOrganization'
>;

type ProjectsWorkspaceGitHubInstallations = Pick<
  ReturnType<typeof useAdminWorkspaceGitHubInstallations>,
  'beginInstallation' | 'completeSetup'
>;

interface UseProjectsOrganizationDialogsOptions {
  getVisit: () => number;
  navigateToExternalHref: (url: string) => void;
  onUnarchiveRenames: (message: string) => void;
  organizations: ProjectsOrganizationsData;
  reloadOrganizations: () => Promise<boolean> | void;
  /** Refreshes the workspace-wide preset counts after archival. */
  reloadWorkspaceCounts: () => void;
  workspaceGitHubInstallations: ProjectsWorkspaceGitHubInstallations;
  workspaceGitHubOrganizations: ProjectsWorkspaceGitHubOrganizations;
}

const GITHUB_ADD_FALLBACK_ERROR =
  'Unable to add this organization. Check the connection error above and try again.';

const MAX_TOAST_PAIRS = 2;
const MAX_TOAST_LENGTH = 120;

function renameToast(renames: UnarchiveOrganizationResponse['renamedProjects']): string | null {
  if (renames.length > MAX_TOAST_PAIRS) return null;
  const pairs = renames
    .map(({ oldName, newName }) => `"${oldName}" → "${newName}"`)
    .join(', ');
  const message = `Project names changed because of name conflicts: ${pairs}.`;
  return message.length <= MAX_TOAST_LENGTH ? message : null;
}

export function useProjectsOrganizationDialogs({
  getVisit,
  navigateToExternalHref,
  onUnarchiveRenames,
  organizations: organizationsData,
  reloadOrganizations,
  reloadWorkspaceCounts,
  workspaceGitHubInstallations,
  workspaceGitHubOrganizations,
}: UseProjectsOrganizationDialogsOptions) {
  const {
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
  } = organizationsData;

  const openOrganizationDialogKind = ref<OrganizationDialogKind | null>(null);
  const organizationDialogTargetId = ref<string | null>(null);
  const organizationDialogError = ref('');
  const deleteSubmitting = ref(false);
  const unarchiveSubmitting = ref(false);
  const unarchiveRenameNotice = shallowRef<UnarchiveOrganizationResponse | null>(null);
  let dialogIdentity = 0;
  const archiveConflictIdentity = ref<number | null>(null);

  const activeOrganization = computed<OrganizationSummary | null>(() => {
    const targetId = organizationDialogTargetId.value;
    if (targetId === null) return null;

    return (
      organizations.value.find((organization) => organization.id === targetId) ??
      null
    );
  });

  const deleteAwaitingRead = computed(() => {
    const targetId = organizationDialogTargetId.value;
    return targetId !== null && (
      isRestoreAwaitingRead(targetId) || isDeleteAwaitingRead(targetId)
    );
  });

  watch(
    [activeOrganization, deleteAwaitingRead, archiveConflictIdentity],
    ([organization, awaitingRead, identity]) => {
      if (
        identity === dialogIdentity &&
        canDeleteOrganization(organization, awaitingRead)
      ) {
        archiveConflictIdentity.value = null;
        organizationDialogError.value = '';
      }
    },
  );

  const archiveImpact = computed<OrganizationArchiveImpact | null>(() => {
    const organization = activeOrganization.value;

    return organization
      ? {
          projects: organization.activeProjectCount,
          tasks: organization.activeTaskCount,
          timeEntries: organization.runningTimeEntryCount,
        }
      : null;
  });

  function openOrganizationDialog(
    kind: OrganizationDialogKind,
    organizationId?: string,
  ): void {
    const targetId = organizationId ?? selectedOrgId.value;
    if (
      kind === 'unarchive' &&
      !canUnarchiveOrganization(
        organizations.value.find((organization) => organization.id === targetId),
      )
    ) {
      return;
    }
    dialogIdentity += 1;
    deleteSubmitting.value = false;
    unarchiveSubmitting.value = false;
    organizationDialogError.value = '';
    organizationDialogTargetId.value = targetId;
    openOrganizationDialogKind.value = kind;
  }

  function closeOrganizationDialog(): void {
    dialogIdentity += 1;
    deleteSubmitting.value = false;
    unarchiveSubmitting.value = false;
    openOrganizationDialogKind.value = null;
    organizationDialogTargetId.value = null;
    organizationDialogError.value = '';
    workspaceGitHubOrganizations.selectedOrganization.value = null;
  }

  onScopeDispose(() => {
    dialogIdentity += 1;
  });

  // The GitHub composable clears its validation error on selection change;
  // keep the copied dialog error in sync so it never goes stale.
  watch(
    () => workspaceGitHubOrganizations.selectedOrganization.value,
    () => {
      if (openOrganizationDialogKind.value === 'create-github') {
        organizationDialogError.value = '';
      }
    },
  );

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
      void reloadWorkspaceCounts();
    } catch (error) {
      organizationDialogError.value = archiveOrganizationErrorMessage(error);
    }
  }

  async function submitUnarchiveOrganization(): Promise<void> {
    const organization = activeOrganization.value;
    if (
      openOrganizationDialogKind.value !== 'unarchive' ||
      !canUnarchiveOrganization(organization) ||
      unarchiveSubmitting.value
    ) {
      return;
    }

    const visit = getVisit();
    const identity = dialogIdentity;
    const isCurrent = () =>
      visit === getVisit() &&
      identity === dialogIdentity &&
      openOrganizationDialogKind.value === 'unarchive';

    unarchiveSubmitting.value = true;
    organizationDialogError.value = '';

    try {
      const result = await unarchiveOrganization(organization.id, isCurrent);
      if (!isCurrent()) return;
      closeOrganizationDialog();
      unarchiveRenameNotice.value = null;
      if (result && result.renamedProjects.length > 0) {
        const message = renameToast(result.renamedProjects);
        if (message) onUnarchiveRenames(message);
        else unarchiveRenameNotice.value = result;
      }
    } catch (error) {
      if (!isCurrent()) return;
      organizationDialogError.value = unarchiveOrganizationErrorMessage(error);
      if (isApiErrorStatus(error, [404])) {
        await reloadOrganizations();
        if (isCurrent() && !canUnarchiveOrganization(activeOrganization.value)) {
          closeOrganizationDialog();
        }
      }
    } finally {
      if (isCurrent()) unarchiveSubmitting.value = false;
    }
  }

  async function submitDeleteOrganization(): Promise<void> {
    const organization = activeOrganization.value;
    if (
      openOrganizationDialogKind.value !== 'delete' ||
      !organization ||
      deleteSubmitting.value
    ) return;
    if (isRestoreAwaitingRead(organization.id)) {
      organizationDialogError.value = 'Refresh the organization before changing its archive state.';
      return;
    }
    if (!canDeleteOrganization(organization, deleteAwaitingRead.value)) return;

    const visit = getVisit();
    const identity = dialogIdentity;
    const organizationId = organization.id;
    const isCurrent = () =>
      visit === getVisit() &&
      identity === dialogIdentity &&
      openOrganizationDialogKind.value === 'delete' &&
      organizationDialogTargetId.value === organizationId;

    deleteSubmitting.value = true;
    organizationDialogError.value = '';

    try {
      await deleteOrganization(organizationId);
      if (!isCurrent()) return;
      closeOrganizationDialog();
    } catch (error) {
      if (!isCurrent()) return;
      archiveConflictIdentity.value = isArchiveBeforeDeleteConflict(error) ? identity : null;
      organizationDialogError.value = deleteOrganizationErrorMessage(error);
    } finally {
      if (isCurrent()) deleteSubmitting.value = false;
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
      const installationSetup = result.installationSetup;
      if (installationSetup) {
        if (installationSetup.existingInstallationId) {
          await workspaceGitHubInstallations.completeSetup(
            installationSetup.state,
            installationSetup.existingInstallationId,
          );
        } else {
          navigateToExternalHref(installationSetup.installationUrl);
        }
      }
    } catch (error) {
      organizationDialogError.value = promoteOrganizationErrorMessage(error);
    }
  }

  async function submitAddGitHubOrganization(login: string): Promise<void> {
    workspaceGitHubOrganizations.selectedOrganization.value = login;
    organizationDialogError.value = '';

    await workspaceGitHubOrganizations.addOrganization();

    // The GitHub composable clears its selection on success and keeps it, with
    // either a validation message or a recovery checklist, when the add fails.
    const validationError =
      workspaceGitHubOrganizations.organizationLoginError.value;
    if (validationError) {
      organizationDialogError.value = validationError;
      return;
    }

    if (workspaceGitHubOrganizations.selectedOrganization.value === null) {
      closeOrganizationDialog();
      // The add refreshes the GitHub policy query by itself; the tag bar reads
      // the separate organizations list, so reload it too.
      reloadOrganizations();
      return;
    }

    if (!workspaceGitHubOrganizations.recoveryChecklist.value) {
      organizationDialogError.value = GITHUB_ADD_FALLBACK_ERROR;
    }
  }

  async function retryAddGitHubOrganization(login: string): Promise<void> {
    if (!login) return;

    await submitAddGitHubOrganization(login);
  }

  function syncGitHubOrganizationLogin(login: string): void {
    workspaceGitHubOrganizations.selectedOrganization.value = login;
    organizationDialogError.value = '';
  }

  function beginSelectedOrganizationInstallation(): void {
    const canonicalLogin = selectedOrganization.value?.canonicalLogin;
    if (!canonicalLogin) return;

    void workspaceGitHubInstallations.beginInstallation(canonicalLogin);
  }

  return {
    activeOrganization,
    archiveImpact,
    beginSelectedOrganizationInstallation,
    closeOrganizationDialog,
    deleteAwaitingRead,
    deleteSubmitting,
    openOrganizationDialog,
    openOrganizationDialogKind,
    organizationDialogError,
    organizationDialogTargetId,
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
  };
}
