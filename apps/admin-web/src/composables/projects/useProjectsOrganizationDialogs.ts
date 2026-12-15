import { computed, ref, watch } from 'vue';
import type { OrganizationSummary } from '@gitiempo/shared';

import {
  archiveOrganizationErrorMessage,
  createOrganizationErrorMessage,
  deleteOrganizationErrorMessage,
  promoteOrganizationErrorMessage,
  renameOrganizationErrorMessage,
  unlinkOrganizationErrorMessage,
  type OrganizationArchiveImpact,
} from '@/components/organizations/organization-dialog-helpers';
import type { useAdminOrganizationsData } from '@/composables/organizations/useAdminOrganizationsData';
import type { useAdminWorkspaceGitHubInstallations } from '@/composables/settings/useAdminWorkspaceGitHubInstallations';
import type { useAdminWorkspaceGitHubOrganizations } from '@/composables/settings/useAdminWorkspaceGitHubOrganizations';

export type OrganizationDialogKind =
  | 'archive'
  | 'convert'
  | 'create'
  | 'create-github'
  | 'delete'
  | 'rename'
  | 'unlink';

type ProjectsOrganizationsData = Pick<
  ReturnType<typeof useAdminOrganizationsData>,
  | 'archiveOrganization'
  | 'convertToAllowed'
  | 'createOrganization'
  | 'deleteOrganization'
  | 'organizations'
  | 'renameOrganization'
  | 'selectedOrgId'
  | 'selectedOrganization'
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
  navigateToExternalHref: (url: string) => void;
  organizations: ProjectsOrganizationsData;
  reloadOrganizations: () => void;
  /** Refreshes the workspace-wide preset counts; archive and delete keep the tag bar labels current through it. */
  reloadWorkspaceCounts: () => void;
  workspaceGitHubInstallations: ProjectsWorkspaceGitHubInstallations;
  workspaceGitHubOrganizations: ProjectsWorkspaceGitHubOrganizations;
}

const GITHUB_ADD_FALLBACK_ERROR =
  'Unable to add this organization. Check the connection error above and try again.';

export function useProjectsOrganizationDialogs({
  navigateToExternalHref,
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
    organizations,
    renameOrganization,
    selectedOrgId,
    selectedOrganization,
    unlinkFromAllowList,
  } = organizationsData;

  const openOrganizationDialogKind = ref<OrganizationDialogKind | null>(null);
  const organizationDialogTargetId = ref<string | null>(null);
  const organizationDialogError = ref('');

  const activeOrganization = computed<OrganizationSummary | null>(() => {
    const targetId = organizationDialogTargetId.value;
    if (targetId === null) return null;

    return (
      organizations.value.find((organization) => organization.id === targetId) ??
      null
    );
  });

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
    organizationDialogError.value = '';
    organizationDialogTargetId.value = organizationId ?? selectedOrgId.value;
    openOrganizationDialogKind.value = kind;
  }

  function closeOrganizationDialog(): void {
    openOrganizationDialogKind.value = null;
    organizationDialogTargetId.value = null;
    organizationDialogError.value = '';
    workspaceGitHubOrganizations.selectedOrganization.value = null;
  }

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

  async function submitDeleteOrganization(): Promise<void> {
    const organization = activeOrganization.value;
    if (!organization) return;

    try {
      await deleteOrganization(organization.id);
      closeOrganizationDialog();
      void reloadWorkspaceCounts();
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
    submitUnlinkOrganization,
    syncGitHubOrganizationLogin,
  };
}
