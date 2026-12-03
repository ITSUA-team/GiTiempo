import {
  ref,
  toValue,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref,
} from 'vue';
import type {
  ManagementProjectSummaryResponse,
  ProjectListResponse,
  WorkspaceMemberListResponse,
} from '@gitiempo/shared';

import {
  organizationIdParamForSelection,
  type OrganizationSelection,
} from '@/composables/organizations/useAdminOrganizationsData';
import {
  adminMembersClient,
  type AdminMembersClient,
} from '@/services/admin-members-client';
import {
  adminProjectsClient,
  type AdminProjectsClient,
} from '@/services/admin-projects-client';
import { sortActiveProjectsFirst } from '@/lib/project-management';

interface LoadProjectsDataOptions {
  errorAction: string;
  setError?: boolean;
  setInitialLoaded?: boolean;
}

interface UseAdminProjectsDataOptions {
  accessToken: Ref<string | null> | ComputedRef<string | null>;
  /**
   * Selected organization context: `null` (All projects), `'ungrouped'`
   * (unassociated projects), or an organization uuid. Sampled at fetch time;
   * the caller owns fetching when the selection changes. In ProjectsView the
   * organizations composable's selection watcher drives this via the
   * `refreshProjects` callback, keeping a single refresh path.
   */
  organizationId?: MaybeRefOrGetter<OrganizationSelection>;
  membersClient?: Pick<AdminMembersClient, 'listMembers'>;
  onError?: (message: string, error: unknown, action: string) => void;
  projectsClient?: Pick<
    AdminProjectsClient,
    'getManagementSummary' | 'listProjects'
  >;
}

function createEmptySummary(): ManagementProjectSummaryResponse {
  return {
    activeProjects: 0,
    privateProjects: 0,
    publicProjects: 0,
  };
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'An unexpected error occurred';
}

export function useAdminProjectsData({
  accessToken,
  membersClient = adminMembersClient,
  onError,
  organizationId,
  projectsClient = adminProjectsClient,
}: UseAdminProjectsDataOptions) {
  const projects = ref<ProjectListResponse>([]);
  const summary = ref<ManagementProjectSummaryResponse>(createEmptySummary());
  const members = ref<WorkspaceMemberListResponse>([]);
  const loading = ref(true);
  const loadError = ref<string | null>(null);
  const initialLoaded = ref(false);

  let requestId = 0;

  function reset(): void {
    requestId += 1;
    projects.value = [];
    summary.value = createEmptySummary();
    members.value = [];
    loading.value = true;
    loadError.value = null;
    initialLoaded.value = false;
  }

  async function loadProjectsData({
    errorAction,
    setError = false,
    setInitialLoaded = false,
  }: LoadProjectsDataOptions): Promise<void> {
    if (!accessToken.value) {
      return;
    }

    const currentRequest = ++requestId;
    const organizationIdQuery = organizationIdParamForSelection(
      toValue(organizationId) ?? null,
    );
    loading.value = true;
    if (setError) {
      loadError.value = null;
    }

    try {
      const [projectsData, summaryData, membersData] = await Promise.all([
        projectsClient.listProjects({ organizationId: organizationIdQuery }),
        projectsClient.getManagementSummary({
          organizationId: organizationIdQuery,
        }),
        membersClient.listMembers(),
      ]);

      if (currentRequest !== requestId) return;
      projects.value = sortActiveProjectsFirst(projectsData);
      summary.value = summaryData;
      members.value = membersData;
      if (setInitialLoaded) {
        initialLoaded.value = true;
      }
    } catch (error) {
      if (currentRequest !== requestId) return;
      const message = getErrorMessage(error);
      if (setError) {
        loadError.value = message;
      }
      onError?.(message, error, errorAction);
    } finally {
      if (currentRequest === requestId) loading.value = false;
    }
  }

  async function refreshProjects(): Promise<void> {
    await loadProjectsData({ errorAction: 'refresh-projects' });
  }

  return {
    reset,
    initialLoaded,
    loadError,
    loading,
    loadProjectsData,
    members,
    projects,
    refreshProjects,
    summary,
  };
}
