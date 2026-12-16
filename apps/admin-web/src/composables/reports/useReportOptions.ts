import type {
  OrganizationsListResponse,
  ProjectListResponse,
  WorkspaceMemberListResponse,
} from '@gitiempo/shared';
import { computed, type ComputedRef } from 'vue';

import {
  buildProjectOrganizationMap,
  deriveMemberOptions,
  deriveOrganizationOptions,
  deriveOrganizationOptionsFromProjects,
  deriveProjectOptions,
  deriveWorkspaceMemberOptions,
} from '@/lib/report-view-model';

import { sortReportProjects } from './report-data-helpers';

interface UseReportOptionsOptions {
  isAdminScope: ComputedRef<boolean>;
  members: ComputedRef<WorkspaceMemberListResponse>;
  organizations: ComputedRef<OrganizationsListResponse>;
  projects: ComputedRef<ProjectListResponse>;
  /** Reads the table's organization filter selection to scope project options. */
  selectedOrganizationIds?: () => string[] | null;
}

export function useReportOptions({
  isAdminScope,
  members,
  organizations,
  projects: sourceProjects,
  selectedOrganizationIds,
}: UseReportOptionsOptions) {
  const projects = computed(() => sortReportProjects(sourceProjects.value));
  const selectedOrganizations = computed(() => {
    const ids = selectedOrganizationIds?.() ?? null;
    return ids !== null && ids.length > 0 ? ids : null;
  });
  // The dropdown only offers projects that can co-exist with the organization
  // selection (see reconcileProjectSelection). Label lookups — row names and
  // saved-report availability — still need every workspace project.
  const allProjectOptions = computed(() => deriveProjectOptions(projects.value));
  const projectOptions = computed(() =>
    deriveProjectOptions(projects.value, selectedOrganizations.value),
  );
  const projectOrganizationById = computed(() =>
    buildProjectOrganizationMap(projects.value),
  );
  const projectMemberOptions = computed(() => deriveMemberOptions(projects.value));
  const workspaceMemberOptions = computed(() =>
    deriveWorkspaceMemberOptions(members.value),
  );
  const memberOptions = computed(() =>
    isAdminScope.value ? workspaceMemberOptions.value : projectMemberOptions.value,
  );
  const organizationOptions = computed(() =>
    // GET /organizations is admin-only, so PM scope options derive from the
    // organizations their visible projects belong to (same source as the
    // project↔organization mapping) instead of the never-fetched list.
    isAdminScope.value
      ? deriveOrganizationOptions(organizations.value)
      : deriveOrganizationOptionsFromProjects(projects.value),
  );

  return {
    allProjectOptions,
    memberOptions,
    organizationOptions,
    projectOptions,
    projectOrganizationById,
    projects,
  };
}
