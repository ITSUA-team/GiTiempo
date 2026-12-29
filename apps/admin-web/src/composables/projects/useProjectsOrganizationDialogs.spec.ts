import { computed, defineComponent, nextTick, ref, shallowRef } from 'vue';
import { mount } from '@vue/test-utils';
import type { GitHubOwner, OrganizationSummary } from '@gitiempo/shared';
import { describe, expect, it, vi } from 'vitest';

import { useProjectsOrganizationDialogs } from './useProjectsOrganizationDialogs';

const FIRST_ORG_ID = '11111111-1111-4111-8111-111111111111';
const SECOND_ORG_ID = '22222222-2222-4222-8222-222222222222';

function createOrganization(
  overrides: Partial<OrganizationSummary> & { id: string },
): OrganizationSummary {
  return {
    activeProjectCount: 1,
    activeTaskCount: 2,
    avatarUrl: null,
    canonicalLogin: null,
    classification: 'manual',
    createdAt: '2026-05-01T10:00:00.000Z',
    displayName: `Organization ${overrides.id.slice(0, 4)}`,
    isArchived: false,
    projectCount: 2,
    runningTimeEntryCount: 0,
    updatedAt: '2026-05-01T10:00:00.000Z',
    ...overrides,
  };
}

const firstOrg = createOrganization({ id: FIRST_ORG_ID });
const secondOrg = createOrganization({
  canonicalLogin: 'northwind-labs',
  classification: 'allowed',
  displayName: 'Northwind Labs',
  id: SECOND_ORG_ID,
});

function createOrganizationsData(
  overrides: {
    list?: OrganizationSummary[];
    selected?: OrganizationSummary | undefined;
  } = {},
) {
  return {
    archiveOrganization: vi.fn().mockResolvedValue(undefined),
    convertToAllowed: vi.fn(),
    createOrganization: vi.fn().mockResolvedValue(undefined),
    deleteOrganization: vi.fn().mockResolvedValue(undefined),
    isRestoreAwaitingRead: vi.fn().mockReturnValue(false),
    isDeleteAwaitingRead: vi.fn().mockReturnValue(false),
    organizations: shallowRef<OrganizationSummary[]>(
      overrides.list ?? [firstOrg, secondOrg],
    ),
    renameOrganization: vi.fn().mockResolvedValue(undefined),
    selectedOrgId: ref<string | null>(null),
    selectedOrganization: computed(() => overrides.selected ?? undefined),
    unarchiveOrganization: vi.fn(),
    unlinkFromAllowList: vi.fn().mockResolvedValue(undefined),
  };
}

function createWorkspaceGitHubOrganizations() {
  return {
    addOrganization: vi.fn().mockResolvedValue(undefined),
    organizationLoginError: ref<string | null>(null),
    recoveryChecklist: computed(() => null),
    selectedOrganization: ref<GitHubOwner | string | null>(null),
  };
}

function createWorkspaceGitHubInstallations() {
  return {
    beginInstallation: vi.fn().mockResolvedValue(undefined),
    completeSetup: vi.fn().mockResolvedValue(undefined),
  };
}

type OrganizationsDataMock = ReturnType<typeof createOrganizationsData>;
type GitHubOrganizationsMock = ReturnType<
  typeof createWorkspaceGitHubOrganizations
>;
type GitHubInstallationsMock = ReturnType<
  typeof createWorkspaceGitHubInstallations
>;

function mountDialogs(options: {
  navigateToExternalHref?: (url: string) => void;
  organizationsData?: OrganizationsDataMock;
  reloadOrganizations?: () => void;
  reloadWorkspaceCounts?: () => void;
  workspaceGitHubInstallations?: GitHubInstallationsMock;
  workspaceGitHubOrganizations?: GitHubOrganizationsMock;
} = {}) {
  let dialogs!: ReturnType<typeof useProjectsOrganizationDialogs>;

  mount(
    defineComponent({
      setup() {
        dialogs = useProjectsOrganizationDialogs({
          getVisit: () => 0,
          onUnarchiveRenames: vi.fn(),
          navigateToExternalHref:
            options.navigateToExternalHref ?? vi.fn(),
          organizations: options.organizationsData ?? createOrganizationsData(),
          reloadOrganizations: options.reloadOrganizations ?? vi.fn(),
          reloadWorkspaceCounts: options.reloadWorkspaceCounts ?? vi.fn(),
          workspaceGitHubInstallations:
            options.workspaceGitHubInstallations ??
            createWorkspaceGitHubInstallations(),
          workspaceGitHubOrganizations:
            options.workspaceGitHubOrganizations ??
            createWorkspaceGitHubOrganizations(),
        });

        return () => null;
      },
    }),
  );

  return dialogs;
}

describe('useProjectsOrganizationDialogs', () => {
  it('opens a dialog with an explicit target and clears the previous error', () => {
    const dialogs = mountDialogs({
      organizationsData: createOrganizationsData({
        selected: secondOrg,
      }),
    });
    dialogs.organizationDialogError.value = 'stale error';

    dialogs.openOrganizationDialog('rename', secondOrg.id);

    expect(dialogs.openOrganizationDialogKind.value).toBe('rename');
    expect(dialogs.organizationDialogTargetId.value).toBe(secondOrg.id);
    expect(dialogs.organizationDialogError.value).toBe('');
    expect(dialogs.activeOrganization.value).toBe(secondOrg);
  });

  it('defaults the dialog target to the current organization selection', () => {
    const organizationsData = createOrganizationsData();
    organizationsData.selectedOrgId.value = firstOrg.id;
    const dialogs = mountDialogs({ organizationsData });

    dialogs.openOrganizationDialog('create');

    expect(dialogs.organizationDialogTargetId.value).toBe(firstOrg.id);
  });

  it('resolves the active organization from the dialog target or null without one', () => {
    const dialogs = mountDialogs();

    expect(dialogs.activeOrganization.value).toBeNull();
    expect(dialogs.archiveImpact.value).toBeNull();

    dialogs.openOrganizationDialog('archive', FIRST_ORG_ID);

    expect(dialogs.activeOrganization.value).toBe(firstOrg);
    expect(dialogs.archiveImpact.value).toEqual({
      projects: 1,
      tasks: 2,
      timeEntries: 0,
    });
  });

  it('closes the dialog and clears the GitHub selection', () => {
    const workspaceGitHubOrganizations = createWorkspaceGitHubOrganizations();
    workspaceGitHubOrganizations.selectedOrganization.value = 'northwind-labs';
    const dialogs = mountDialogs({ workspaceGitHubOrganizations });
    dialogs.openOrganizationDialog('create-github');
    dialogs.organizationDialogError.value = 'boom';

    dialogs.closeOrganizationDialog();

    expect(dialogs.openOrganizationDialogKind.value).toBeNull();
    expect(dialogs.organizationDialogTargetId.value).toBeNull();
    expect(dialogs.organizationDialogError.value).toBe('');
    expect(workspaceGitHubOrganizations.selectedOrganization.value).toBeNull();
  });

  it('creates an organization with the submitted input and closes the dialog', async () => {
    const organizationsData = createOrganizationsData();
    const dialogs = mountDialogs({ organizationsData });
    dialogs.openOrganizationDialog('create');

    await dialogs.submitCreateOrganization({ displayName: 'Manual QA Team' });

    expect(organizationsData.createOrganization).toHaveBeenCalledWith({
      displayName: 'Manual QA Team',
    });
    expect(dialogs.openOrganizationDialogKind.value).toBeNull();
  });

  it('keeps the create dialog open with the helper error when creation fails', async () => {
    const organizationsData = createOrganizationsData();
    organizationsData.createOrganization.mockRejectedValue(
      new Error('Name already exists'),
    );
    const dialogs = mountDialogs({ organizationsData });
    dialogs.openOrganizationDialog('create');

    await dialogs.submitCreateOrganization({ displayName: 'Manual QA Team' });

    expect(dialogs.organizationDialogError.value).toBe('Name already exists');
    expect(dialogs.openOrganizationDialogKind.value).toBe('create');
  });

  it('renames the active organization and closes the dialog', async () => {
    const organizationsData = createOrganizationsData();
    const dialogs = mountDialogs({ organizationsData });
    dialogs.openOrganizationDialog('rename', FIRST_ORG_ID);

    await dialogs.submitRenameOrganization({ displayName: 'Renamed Org' });

    expect(organizationsData.renameOrganization).toHaveBeenCalledWith(
      FIRST_ORG_ID,
      { displayName: 'Renamed Org' },
    );
    expect(dialogs.openOrganizationDialogKind.value).toBeNull();
  });

  it('ignores rename submissions without an active organization', async () => {
    const organizationsData = createOrganizationsData();
    const dialogs = mountDialogs({ organizationsData });

    await dialogs.submitRenameOrganization({ displayName: 'Renamed Org' });

    expect(organizationsData.renameOrganization).not.toHaveBeenCalled();
  });

  it('archives the active organization and refreshes the workspace counts', async () => {
    const organizationsData = createOrganizationsData();
    const reloadWorkspaceCounts = vi.fn();
    const dialogs = mountDialogs({
      organizationsData,
      reloadWorkspaceCounts,
    });
    dialogs.openOrganizationDialog('archive', FIRST_ORG_ID);

    await dialogs.submitArchiveOrganization();

    expect(organizationsData.archiveOrganization).toHaveBeenCalledWith(
      FIRST_ORG_ID,
    );
    expect(dialogs.openOrganizationDialogKind.value).toBeNull();
    expect(reloadWorkspaceCounts).toHaveBeenCalledTimes(1);
  });

  it('keeps the archive dialog open with the helper error when archiving fails', async () => {
    const organizationsData = createOrganizationsData();
    organizationsData.archiveOrganization.mockRejectedValue(
      new Error('Organization cannot be archived'),
    );
    const reloadWorkspaceCounts = vi.fn();
    const dialogs = mountDialogs({
      organizationsData,
      reloadWorkspaceCounts,
    });
    dialogs.openOrganizationDialog('archive', FIRST_ORG_ID);

    await dialogs.submitArchiveOrganization();

    expect(dialogs.organizationDialogError.value).toBe(
      'Organization cannot be archived',
    );
    expect(dialogs.openOrganizationDialogKind.value).toBe('archive');
    expect(reloadWorkspaceCounts).not.toHaveBeenCalled();
  });

  it('deletes the active empty organization and leaves count reconciliation to the data layer', async () => {
    const organizationsData = createOrganizationsData({ list: [{ ...firstOrg, projectCount: 0, activeProjectCount: 0 }] });
    const reloadWorkspaceCounts = vi.fn();
    const dialogs = mountDialogs({
      organizationsData,
      reloadWorkspaceCounts,
    });
    dialogs.openOrganizationDialog('delete', FIRST_ORG_ID);

    await dialogs.submitDeleteOrganization();

    expect(organizationsData.deleteOrganization).toHaveBeenCalledWith(
      FIRST_ORG_ID,
    );
    expect(dialogs.openOrganizationDialogKind.value).toBeNull();
    expect(reloadWorkspaceCounts).not.toHaveBeenCalled();
  });

  it.each([0, 1])('refuses a direct submit for an active populated organization (%s active projects)', async (activeProjectCount) => {
    const organizationsData = createOrganizationsData({
      list: [{ ...firstOrg, activeProjectCount }],
    });
    const dialogs = mountDialogs({ organizationsData });
    dialogs.openOrganizationDialog('delete', FIRST_ORG_ID);
    await dialogs.submitDeleteOrganization();
    expect(organizationsData.deleteOrganization).not.toHaveBeenCalled();
  });

  it('refuses a direct submit while delete conflict recovery is pending', async () => {
    const organizationsData = createOrganizationsData({
      list: [{ ...firstOrg, projectCount: 0, activeProjectCount: 0 }],
    });
    const dialogs = mountDialogs({ organizationsData });
    dialogs.openOrganizationDialog('delete', FIRST_ORG_ID);
    organizationsData.isDeleteAwaitingRead.mockReturnValue(true);
    await dialogs.submitDeleteOrganization();
    expect(organizationsData.deleteOrganization).not.toHaveBeenCalled();
    expect(dialogs.openOrganizationDialogKind.value).toBe('delete');
  });

  it('does not delete from a confirmation opened before the restore read completed', async () => {
    const organizationsData = createOrganizationsData({ list: [{ ...firstOrg, isArchived: true }] });
    const dialogs = mountDialogs({ organizationsData });
    dialogs.openOrganizationDialog('delete', FIRST_ORG_ID);
    organizationsData.isRestoreAwaitingRead.mockReturnValue(true);
    await dialogs.submitDeleteOrganization();
    expect(organizationsData.deleteOrganization).not.toHaveBeenCalled();
    expect(dialogs.openOrganizationDialogKind.value).toBe('delete');
    expect(dialogs.organizationDialogError.value).toContain('Refresh the organization');
  });

  it('unlinks the active organization without refreshing the workspace counts', async () => {
    const organizationsData = createOrganizationsData();
    const reloadWorkspaceCounts = vi.fn();
    const dialogs = mountDialogs({
      organizationsData,
      reloadWorkspaceCounts,
    });
    dialogs.openOrganizationDialog('unlink', FIRST_ORG_ID);

    await dialogs.submitUnlinkOrganization();

    expect(organizationsData.unlinkFromAllowList).toHaveBeenCalledWith(
      FIRST_ORG_ID,
    );
    expect(dialogs.openOrganizationDialogKind.value).toBeNull();
    expect(reloadWorkspaceCounts).not.toHaveBeenCalled();
  });

  it('navigates to the installation URL when conversion returns setup data', async () => {
    const organizationsData = createOrganizationsData();
    const installationsSetup = {
      expiresAt: '2026-06-01T10:30:00.000Z',
      installationUrl: 'https://github.com/apps/example/installations/new',
      state: '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d',
    };
    organizationsData.convertToAllowed.mockResolvedValue({
      installationSetup: installationsSetup,
      organization: secondOrg,
    });
    const navigateToExternalHref = vi.fn();
    const workspaceGitHubInstallations = createWorkspaceGitHubInstallations();
    const dialogs = mountDialogs({
      navigateToExternalHref,
      organizationsData,
      workspaceGitHubInstallations,
    });
    dialogs.openOrganizationDialog('convert', FIRST_ORG_ID);

    await dialogs.submitConvertOrganization();

    expect(
      organizationsData.convertToAllowed,
    ).toHaveBeenCalledWith(FIRST_ORG_ID);
    expect(dialogs.openOrganizationDialogKind.value).toBeNull();
    expect(navigateToExternalHref).toHaveBeenCalledWith(
      installationsSetup.installationUrl,
    );
    expect(workspaceGitHubInstallations.completeSetup).not.toHaveBeenCalled();
  });

  it('completes setup without navigation when conversion returns an existing installation', async () => {
    const organizationsData = createOrganizationsData();
    organizationsData.convertToAllowed.mockResolvedValue({
      installationSetup: {
        existingInstallationId: '4',
        expiresAt: '2026-06-01T10:30:00.000Z',
        installationUrl: 'https://github.com/apps/example/installations/new',
        state: '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d',
      },
      organization: secondOrg,
    });
    const navigateToExternalHref = vi.fn();
    const workspaceGitHubInstallations = createWorkspaceGitHubInstallations();
    const dialogs = mountDialogs({
      navigateToExternalHref,
      organizationsData,
      workspaceGitHubInstallations,
    });
    dialogs.openOrganizationDialog('convert', FIRST_ORG_ID);

    await dialogs.submitConvertOrganization();

    expect(
      workspaceGitHubInstallations.completeSetup,
    ).toHaveBeenCalledWith(
      '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d',
      '4',
    );
    expect(navigateToExternalHref).not.toHaveBeenCalled();
    expect(dialogs.openOrganizationDialogKind.value).toBeNull();
  });

  it('maps conversion failures to the promote dialog error', async () => {
    const organizationsData = createOrganizationsData();
    organizationsData.convertToAllowed.mockRejectedValue(
      new Error('Organization is not promotable'),
    );
    const dialogs = mountDialogs({ organizationsData });
    dialogs.openOrganizationDialog('convert', FIRST_ORG_ID);

    await dialogs.submitConvertOrganization();

    expect(dialogs.organizationDialogError.value).toBe(
      'Organization is not promotable',
    );
    expect(dialogs.openOrganizationDialogKind.value).toBe('convert');
  });

  it('closes the dialog and reloads organizations when the GitHub add succeeds', async () => {
    const reloadOrganizations = vi.fn();
    const workspaceGitHubOrganizations = createWorkspaceGitHubOrganizations();
    workspaceGitHubOrganizations.addOrganization.mockImplementation(() => {
      workspaceGitHubOrganizations.selectedOrganization.value = null;
    });
    const dialogs = mountDialogs({
      reloadOrganizations,
      workspaceGitHubOrganizations,
    });
    dialogs.openOrganizationDialog('create-github');

    await dialogs.submitAddGitHubOrganization('acme-corp');

    expect(workspaceGitHubOrganizations.selectedOrganization.value).toBeNull();
    expect(dialogs.openOrganizationDialogKind.value).toBeNull();
    expect(dialogs.organizationDialogError.value).toBe('');
    expect(reloadOrganizations).toHaveBeenCalledTimes(1);
  });

  it('keeps the GitHub dialog open with the validation error from the add', async () => {
    const workspaceGitHubOrganizations = createWorkspaceGitHubOrganizations();
    workspaceGitHubOrganizations.organizationLoginError.value =
      'This organization is already allowed for this workspace';
    const dialogs = mountDialogs({ workspaceGitHubOrganizations });
    dialogs.openOrganizationDialog('create-github');

    await dialogs.submitAddGitHubOrganization('acme-corp');

    expect(workspaceGitHubOrganizations.selectedOrganization.value).toBe(
      'acme-corp',
    );
    expect(dialogs.organizationDialogError.value).toBe(
      'This organization is already allowed for this workspace',
    );
    expect(dialogs.openOrganizationDialogKind.value).toBe('create-github');
  });

  it('surfaces the fallback add error when neither selection nor checklist explains the rejection', async () => {
    const workspaceGitHubOrganizations = createWorkspaceGitHubOrganizations();
    const dialogs = mountDialogs({ workspaceGitHubOrganizations });
    dialogs.openOrganizationDialog('create-github');

    await dialogs.submitAddGitHubOrganization('acme-corp');

    expect(dialogs.organizationDialogError.value).toBe(
      'Unable to add this organization. Check the connection error above and try again.',
    );
    expect(dialogs.openOrganizationDialogKind.value).toBe('create-github');
  });

  it('clears the dialog error when the GitHub selection changes while the add dialog is open', async () => {
    const workspaceGitHubOrganizations = createWorkspaceGitHubOrganizations();
    const dialogs = mountDialogs({ workspaceGitHubOrganizations });
    dialogs.openOrganizationDialog('create-github');
    dialogs.organizationDialogError.value = 'boom';

    workspaceGitHubOrganizations.selectedOrganization.value = 'b-org';
    await nextTick();

    expect(dialogs.organizationDialogError.value).toBe('');
  });

  it('keeps the dialog error when the GitHub selection changes for another dialog kind', async () => {
    const workspaceGitHubOrganizations = createWorkspaceGitHubOrganizations();
    const dialogs = mountDialogs({ workspaceGitHubOrganizations });
    dialogs.openOrganizationDialog('rename', FIRST_ORG_ID);
    dialogs.organizationDialogError.value = 'boom';

    workspaceGitHubOrganizations.selectedOrganization.value = 'b-org';
    await nextTick();

    expect(dialogs.organizationDialogError.value).toBe('boom');
  });

  it('retries the add with the login the dialog targets and ignores empty logins', async () => {
    const workspaceGitHubOrganizations = createWorkspaceGitHubOrganizations();
    let loginAtAdd: string | GitHubOwner | null = null;
    workspaceGitHubOrganizations.addOrganization.mockImplementation(() => {
      loginAtAdd = workspaceGitHubOrganizations.selectedOrganization.value;
      workspaceGitHubOrganizations.selectedOrganization.value = null;
    });
    const reloadOrganizations = vi.fn();
    const dialogs = mountDialogs({
      reloadOrganizations,
      workspaceGitHubOrganizations,
    });
    dialogs.openOrganizationDialog('create-github');

    await dialogs.retryAddGitHubOrganization('');

    expect(workspaceGitHubOrganizations.addOrganization).not.toHaveBeenCalled();

    await dialogs.retryAddGitHubOrganization('b-org');

    expect(loginAtAdd).toBe('b-org');
    expect(dialogs.openOrganizationDialogKind.value).toBeNull();
    expect(reloadOrganizations).toHaveBeenCalledTimes(1);
  });

  it('syncs the GitHub selection and clears the dialog error', () => {
    const workspaceGitHubOrganizations = createWorkspaceGitHubOrganizations();
    const dialogs = mountDialogs({ workspaceGitHubOrganizations });
    dialogs.organizationDialogError.value = 'boom';

    dialogs.syncGitHubOrganizationLogin('acme-corp');

    expect(workspaceGitHubOrganizations.selectedOrganization.value).toBe(
      'acme-corp',
    );
    expect(dialogs.organizationDialogError.value).toBe('');
  });

  it('begins the installation for the selected organization login', () => {
    const organizationsData = createOrganizationsData({
      selected: secondOrg,
    });
    const workspaceGitHubInstallations = createWorkspaceGitHubInstallations();
    const dialogs = mountDialogs({
      organizationsData,
      workspaceGitHubInstallations,
    });

    dialogs.beginSelectedOrganizationInstallation();

    expect(
      workspaceGitHubInstallations.beginInstallation,
    ).toHaveBeenCalledWith('northwind-labs');
  });

  it('skips the installation flow when the selection has no canonical login', () => {
    const workspaceGitHubInstallations = createWorkspaceGitHubInstallations();
    const dialogs = mountDialogs({
      workspaceGitHubInstallations,
    });

    dialogs.beginSelectedOrganizationInstallation();

    expect(
      workspaceGitHubInstallations.beginInstallation,
    ).not.toHaveBeenCalled();
  });
});
