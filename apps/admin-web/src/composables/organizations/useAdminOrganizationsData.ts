import { useQueryClient } from '@tanstack/vue-query';
import type {
  ArchiveOrganizationResponse,
  ConvertToAllowedResponse,
  CreateOrganizationInput,
  DeleteOrganizationResponse,
  OrganizationClassification,
  OrganizationIdQuery,
  OrganizationListSort,
  OrganizationSummary,
  RenameOrganizationInput,
  UnarchiveOrganizationResponse,
} from '@gitiempo/shared';
import { getErrorMessage } from '@gitiempo/web-shared';
import { DiscardedMutationSuccess, isApiErrorStatus } from '@gitiempo/web-shared/http';
import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  toValue,
  watch,
  type MaybeRefOrGetter,
} from 'vue';

import { invalidateQueryKeys } from '@/composables/query';
import {
  adminMutationInvalidationKeys,
  type AdminServerStateScope,
} from '@/lib/query-keys';
import {
  adminOrganizationsClient,
  type AdminOrganizationsClient,
} from '@/services/admin-organizations-client';
import {
  cancelAndInvalidateOrganizationUnarchive,
  sameOrganizationScope,
  subscribeToOrganizationUnarchive,
} from './organization-unarchive-refresh';

export const UNGROUPED_ORGANIZATION_ID = 'ungrouped';

/** null selects the "All projects" preset, `'ungrouped'` the ungrouped preset, otherwise an organization uuid. */
export type OrganizationSelection = string | null;

export type OrganizationArchivedFilter = 'active' | 'archived';

/** Maps the user-facing selection to the shared `organizationId` query param (`'none'` is reserved server-side for ungrouped). */
export function organizationIdParamForSelection(
  selection: OrganizationSelection,
): OrganizationIdQuery {
  if (selection === null) return undefined;
  if (selection === UNGROUPED_ORGANIZATION_ID) return 'none';

  return selection;
}

interface UseAdminOrganizationsDataOptions {
  onError?: (message: string, error: unknown, action: string) => void;
  organizationsClient?: AdminOrganizationsClient;
  /** Re-fetches the projects and summary data after a selection change or project-affecting mutation. */
  refreshProjects?: () => Promise<unknown> | unknown;
  refreshAfterUnarchive?: () => void;
  refreshAfterDelete?: () => void;
  refreshAfterDeleteConflict?: () => void;
  scope: MaybeRefOrGetter<AdminServerStateScope>;
}

const ORGANIZATIONS_FALLBACK_ERROR = 'Unable to load organizations.';
const ARCHIVE_BEFORE_DELETE_MESSAGE = 'The organization must be archived before it can be deleted';

export function isArchiveBeforeDeleteConflict(error: unknown): boolean {
  return isApiErrorStatus(error, [409]) &&
    error.body !== null &&
    typeof error.body === 'object' &&
    'message' in error.body &&
    error.body.message === ARCHIVE_BEFORE_DELETE_MESSAGE;
}

function byDisplayName(a: OrganizationSummary, b: OrganizationSummary): number {
  const nameA = a.displayName.toLowerCase();
  const nameB = b.displayName.toLowerCase();

  if (nameA !== nameB) return nameA < nameB ? -1 : 1;

  const loginA = (a.canonicalLogin ?? '').toLowerCase();
  const loginB = (b.canonicalLogin ?? '').toLowerCase();

  if (loginA !== loginB) return loginA < loginB ? -1 : 1;

  return 0;
}

function matchesSearch(
  organization: OrganizationSummary,
  query: string,
): boolean {
  if (organization.displayName.toLowerCase().includes(query)) return true;

  return (organization.canonicalLogin ?? '').toLowerCase().includes(query);
}

export function useAdminOrganizationsData({
  onError,
  organizationsClient = adminOrganizationsClient,
  refreshProjects,
  refreshAfterUnarchive,
  refreshAfterDelete,
  refreshAfterDeleteConflict,
  scope,
}: UseAdminOrganizationsDataOptions) {
  const queryClient = useQueryClient();
  const client = organizationsClient;

  const organizations = shallowRef<OrganizationSummary[]>([]);
  const pendingRestoreReads = shallowRef(new Set<string>());
  const pendingDeleteReads = shallowRef(new Set<string>());
  const restoreVersions = new Map<string, number>();
  const selectedOrgId = ref<OrganizationSelection>(null);
  const search = ref('');
  const sort = ref<OrganizationListSort>('name');
  const classificationFilter = ref<OrganizationClassification | 'all'>('all');
  const archivedFilter = ref<OrganizationArchivedFilter>('active');
  const loadingOrganizations = ref(false);
  const organizationsError = ref('');
  const mutating = ref(false);

  let organizationsRequest = 0;
  let generation = 0;
  let restoreRequest = 0;
  let recheckedOrganizations = false;
  let suppressSelectionRefresh = false;
  let refreshProjectsOnRecovery = false;
  let restoredSelection: string | null = null;
  let allProjectsReadForRequest: number | null = null;

  const selectedOrganization = computed<OrganizationSummary | undefined>(() => {
    const selection = selectedOrgId.value;

    if (selection === null || selection === UNGROUPED_ORGANIZATION_ID) {
      return undefined;
    }

    return organizations.value.find(
      (organization) => organization.id === selection,
    );
  });

  const filteredOrganizations = computed<OrganizationSummary[]>(() => {
    const query = search.value.trim().toLowerCase();

    return organizations.value
      .filter((organization) => {
        if (
          classificationFilter.value !== 'all' &&
          organization.classification !== classificationFilter.value
        ) {
          return false;
        }
        const archived = archivedFilter.value === 'archived';

        if (organization.isArchived !== archived) return false;
        if (query && !matchesSearch(organization, query)) return false;

        return true;
      })
      .sort((a, b) => {
        if (sort.value === 'projectCount') {
          return b.projectCount - a.projectCount || byDisplayName(a, b);
        }
        if (sort.value === 'createdAt') {
          if (a.createdAt !== b.createdAt) {
            return a.createdAt < b.createdAt ? 1 : -1;
          }

          return byDisplayName(a, b);
        }

        return byDisplayName(a, b);
      });
  });

  function notifyProjectsRefresh(): void {
    refreshProjectsOnRecovery = false;
    if (selectedOrgId.value === null && pendingDeleteReads.value.size > 0) {
      allProjectsReadForRequest = organizationsRequest;
    }
    void refreshProjects?.();
  }

  function selectOrganization(id: OrganizationSelection): void {
    restoredSelection = null;
    // A failed list recheck already reset the selection without loading All projects.
    if (refreshProjectsOnRecovery && selectedOrgId.value === id) {
      notifyProjectsRefresh();
      return;
    }
    selectedOrgId.value = id;
  }

  function reselectAfterLoad(items: readonly OrganizationSummary[]): void {
    // Failed permission checks clear visible data. Recover only an ID
    // confirmed by the new authorized list, unless the admin moved on.
    const restoredId = restoredSelection;
    restoredSelection = null;
    if (
      refreshProjectsOnRecovery &&
      restoredId !== null &&
      (restoredId === UNGROUPED_ORGANIZATION_ID ||
        items.some((item) => item.id === restoredId))
    ) {
      selectedOrgId.value = restoredId;
      return;
    }
    const selection = selectedOrgId.value;

    if (selection === null || selection === UNGROUPED_ORGANIZATION_ID) return;
    if (items.some((item) => item.id === selection)) return;

    // Exact re-fetch miss: fall back to "All projects" instead of a stuck empty right panel.
    selectedOrgId.value = null;
  }

  function handleReadFailure(error: unknown): false | Promise<boolean> {
    if (!isApiErrorStatus(error, [401, 403, 404])) {
      organizationsError.value = getErrorMessage(
        error,
        ORGANIZATIONS_FALLBACK_ERROR,
      );
      onError?.(organizationsError.value, error, 'load-organizations');

      return false;
    }
    if (recheckedOrganizations) {
      // Defer the All projects read until the organization list is available again.
      if (selectedOrgId.value !== null) refreshProjectsOnRecovery = true;
      suppressSelectionRefresh = true;
      selectedOrgId.value = null;
      suppressSelectionRefresh = false;
      organizations.value = [];
      organizationsError.value = getErrorMessage(
        error,
        ORGANIZATIONS_FALLBACK_ERROR,
      );
      onError?.(organizationsError.value, error, 'load-organizations');

      return false;
    }

    // A permission/session failure on the list is re-checked once against a fresh fetch
    // before the organizations error state is surfaced.
    recheckedOrganizations = true;
    return loadOrganizations();
  }

  async function loadOrganizations(): Promise<boolean> {
    const request = ++organizationsRequest;
    const hasScope = Boolean(toValue(scope).workspaceId);

    loadingOrganizations.value = hasScope;
    organizationsError.value = '';
    if (!hasScope) return false;

    try {
      const response = await client.listOrganizations({
        includeArchived: true,
      });
      if (request !== organizationsRequest) return false;
      const recoveredDeleteIds = pendingDeleteReads.value;
      const allProjectsRead = allProjectsReadForRequest === request;
      const previousSelection = selectedOrgId.value;
      const hadProjectsRecovery = refreshProjectsOnRecovery;
      organizations.value = response.data;
      pendingRestoreReads.value = new Set();
      pendingDeleteReads.value = new Set();
      recheckedOrganizations = false;
      reselectAfterLoad(response.data);
      if (refreshProjectsOnRecovery) notifyProjectsRefresh();
      if (recoveredDeleteIds.size > 0) {
        const selection = selectedOrgId.value;
        // A selection change or a pending All projects load already supplies
        // the panel refresh; unchanged affected selections need an explicit read.
        if (
          selection === previousSelection && !hadProjectsRecovery &&
          (selection === null ? !allProjectsRead : recoveredDeleteIds.has(selection))
        ) {
          notifyProjectsRefresh();
        }
        refreshAfterDeleteConflict?.();
      }

      return true;
    } catch (error) {
      if (request !== organizationsRequest) return false;
      return handleReadFailure(error);
    } finally {
      if (request === organizationsRequest) {
        loadingOrganizations.value = false;
      }
    }
  }

  function retryOrganizations(): void {
    recheckedOrganizations = false;
    void loadOrganizations();
  }

  function isRestoreAwaitingRead(organizationId: string): boolean {
    return pendingRestoreReads.value.has(organizationId);
  }

  function isDeleteAwaitingRead(organizationId: string): boolean {
    return pendingDeleteReads.value.has(organizationId);
  }

  function getRestoreVersion(organizationId: string): number {
    return restoreVersions.get(organizationId) ?? 0;
  }

  function replaceOrganizationSummary(updated: OrganizationSummary, requestRestoreVersion: number): void {
    // A successful restore supersedes older mutation responses, even after
    // the read has succeeded and the pending-read marker is no longer needed.
    if (requestRestoreVersion !== getRestoreVersion(updated.id)) return;
    // A cached archived summary cannot authorize another restore until a
    // fresh list confirms the current state, including after a concurrent rename.
    const summary = isRestoreAwaitingRead(updated.id) && updated.isArchived
      ? { ...updated, inactiveTaskCount: undefined }
      : updated;
    organizations.value = organizations.value.map((organization) =>
      organization.id === updated.id ? summary : organization,
    );
  }

  async function runOrganizationMutation<TResult>(
    action: string,
    mutationFn: () => Promise<TResult>,
    onResult: (result: TResult) => void,
  ): Promise<TResult> {
    const requestGeneration = generation;
    const requestScope = { ...toValue(scope) };

    mutating.value = true;

    try {
      const result = await mutationFn();
      await invalidateQueryKeys(
        queryClient,
        adminMutationInvalidationKeys.afterOrganizationMutation(requestScope),
      );
      if (requestGeneration !== generation) return result;
      onResult(result);

      return result;
    } catch (error) {
      if (requestGeneration === generation) {
        onError?.(getErrorMessage(error), error, action);
      }
      throw error;
    } finally {
      if (requestGeneration === generation) mutating.value = false;
    }
  }

  function createOrganization(
    input: CreateOrganizationInput,
  ): Promise<OrganizationSummary> {
    return runOrganizationMutation(
      'create-organization',
      () => client.createOrganization(input),
      () => {
        void loadOrganizations();
        notifyProjectsRefresh();
      },
    );
  }

  function renameOrganization(
    organizationId: string,
    input: RenameOrganizationInput,
  ): Promise<OrganizationSummary> {
    const requestRestoreVersion = getRestoreVersion(organizationId);
    return runOrganizationMutation(
      'rename-organization',
      () => client.renameOrganization(organizationId, input),
      (result) => {
        replaceOrganizationSummary(result, requestRestoreVersion);
        void loadOrganizations();
      },
    );
  }

  function archiveOrganization(
    organizationId: string,
  ): Promise<ArchiveOrganizationResponse> {
    const requestRestoreVersion = getRestoreVersion(organizationId);
    return runOrganizationMutation(
      'archive-organization',
      () => client.archiveOrganization(organizationId),
      (result) => {
        replaceOrganizationSummary(result.organization, requestRestoreVersion);
        void loadOrganizations();
        notifyProjectsRefresh();
      },
    );
  }

  async function unarchiveOrganization(
    organizationId: string,
    isCurrentDialog: () => boolean = () => true,
  ): Promise<UnarchiveOrganizationResponse | null> {
    const request = ++restoreRequest;
    const requestRestoreVersion = getRestoreVersion(organizationId);
    const requestGeneration = generation;
    const requestScope = { ...toValue(scope) };
    const isCurrent = () =>
      request === restoreRequest &&
      requestGeneration === generation &&
      isCurrentDialog();

    let result: UnarchiveOrganizationResponse | null = null;
    try {
      result = await client.unarchiveOrganization(organizationId);
    } catch (error) {
      if (!(error instanceof DiscardedMutationSuccess)) {
        if (isCurrent()) {
          onError?.(getErrorMessage(error), error, 'unarchive-organization');
        }
        throw error;
      }
    }

    if (result && isCurrent()) {
      replaceOrganizationSummary(result.organization, requestRestoreVersion);
    }

    // The write has committed. Background read failures must not turn it into
    // a failed mutation or encourage the admin to submit it again.
    void cancelAndInvalidateOrganizationUnarchive(queryClient, requestScope, organizationId)
      .catch((error: unknown) => {
        console.warn('[Organizations] Failed to refresh restore caches', error);
      });

    return result;
  }

  async function deleteOrganization(
    organizationId: string,
  ): Promise<DeleteOrganizationResponse> {
    const requestGeneration = generation;
    const requestScope = { ...toValue(scope) };
    let result: DeleteOrganizationResponse;
    try {
      result = await client.deleteOrganization(organizationId);
    } catch (error) {
      if (requestGeneration === generation) {
        if (isArchiveBeforeDeleteConflict(error)) {
          pendingDeleteReads.value = new Set([...pendingDeleteReads.value, organizationId]);
          // Supersede every read started before the server confirmed the conflict.
          void loadOrganizations();
        }
        onError?.(getErrorMessage(error), error, 'delete-organization');
      }
      throw error;
    }

    if (requestGeneration === generation) {
      organizationsRequest += 1;
      organizations.value = organizations.value.filter((organization) => organization.id !== organizationId);
      if (selectedOrgId.value === organizationId) {
        selectedOrgId.value = null;
      } else {
        notifyProjectsRefresh();
      }
      if (result.deletedProjects > 0) refreshAfterDelete?.();
      void loadOrganizations();
    }

    // The deletion is committed even when cache reconciliation fails.
    await invalidateQueryKeys(
      queryClient,
      adminMutationInvalidationKeys.afterOrganizationMutation(requestScope),
    ).catch((error: unknown) => {
      console.warn('[Organizations] Failed to refresh deletion caches', error);
    });
    return result;
  }

  function convertToAllowed(
    organizationId: string,
  ): Promise<ConvertToAllowedResponse> {
    return runOrganizationMutation(
      'convert-to-allowed',
      () => client.convertToAllowed(organizationId),
      () => {
        void loadOrganizations();
      },
    );
  }

  function unlinkFromAllowList(
    organizationId: string,
  ): Promise<OrganizationSummary> {
    return runOrganizationMutation(
      'unlink-allow-list',
      () => client.unlinkFromAllowList(organizationId),
      () => {
        void loadOrganizations();
      },
    );
  }

  watch(
    selectedOrgId,
    () => {
      if (suppressSelectionRefresh) return;
      notifyProjectsRefresh();
    },
    { flush: 'sync' },
  );
  watch(
    () => JSON.stringify(toValue(scope)),
    () => {
      generation += 1;
      restoredSelection = null;
      pendingRestoreReads.value = new Set();
      pendingDeleteReads.value = new Set();
      restoreVersions.clear();
      refreshProjectsOnRecovery = false;
      organizationsRequest += 1;
      organizations.value = [];
      suppressSelectionRefresh = true;
      selectedOrgId.value = null;
      suppressSelectionRefresh = false;
      search.value = '';
      sort.value = 'name';
      classificationFilter.value = 'all';
      archivedFilter.value = 'active';
      organizationsError.value = '';
      mutating.value = false;
      recheckedOrganizations = false;
      void loadOrganizations();
    },
    { immediate: true, flush: 'sync' },
  );

  const unsubscribe = subscribeToOrganizationUnarchive(
    queryClient,
    (requestScope, organizationId) => {
      if (!sameOrganizationScope(toValue(scope), requestScope)) return;
      const restoreVersion = getRestoreVersion(organizationId) + 1;
      restoreVersions.set(organizationId, restoreVersion);
      const previous = organizations.value.find((organization) => organization.id === organizationId);
      if (previous?.isArchived) {
        pendingRestoreReads.value = new Set([...pendingRestoreReads.value, organizationId]);
        replaceOrganizationSummary(previous, restoreVersion);
      }
      // The receiver owns the selection, including after a return to this
      // workspace. A committed restore can outlive its originating view.
      if (selectedOrgId.value !== null) {
        restoredSelection = selectedOrgId.value;
      }
      void loadOrganizations();
      if (refreshAfterUnarchive) refreshAfterUnarchive();
      else void refreshProjects?.();
    },
  );

  onScopeDispose(() => {
    unsubscribe();
    generation += 1;
    organizationsRequest += 1;
  });

  return {
    archiveOrganization,
    archivedFilter,
    classificationFilter,
    convertToAllowed,
    createOrganization,
    deleteOrganization,
    filteredOrganizations,
    isDeleteAwaitingRead,
    isRestoreAwaitingRead,
    loadOrganizations,
    loadingOrganizations,
    mutating,
    organizations,
    organizationsError,
    renameOrganization,
    retryOrganizations,
    search,
    selectOrganization,
    selectedOrganization,
    selectedOrgId,
    sort,
    unarchiveOrganization,
    unlinkFromAllowList,
  };
}
