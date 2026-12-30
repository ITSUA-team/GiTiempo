import { computed, ref, type ComputedRef, type Ref } from 'vue';
import { WorkspaceRoles, type ProjectResponse } from '@gitiempo/shared';
import type { ProjectEditFormInput } from '@gitiempo/web-shared';

import {
  adminProjectsClient,
  type AdminProjectsClient,
} from '@/services/admin-projects-client';
import { diffProjectMemberAssignments } from '@/lib/project-management';
import {
  createMutationCurrencyGuard,
  getAdminServerStateScope,
  isAdminScope,
} from '@/lib/server-state-scope';

interface UseProjectEditActionsOptions {
  getVisit?: () => number;
  accessToken: Ref<string | null> | ComputedRef<string | null>;
  client?: Pick<AdminProjectsClient, 'assignMember' | 'removeAssignment'>;
  collapseProjectRow: (project: ProjectResponse) => void;
  onError: (message: string, error: unknown, action: string) => void;
  refreshProjects: () => Promise<void>;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Failed to save project';
}

export function useProjectEditActions({
  getVisit = () => 0,
  accessToken,
  client = adminProjectsClient,
  collapseProjectRow,
  onError,
  refreshProjects,
}: UseProjectEditActionsOptions) {
  const savingProjectEditId = ref<string | null>(null);
  const scope = computed(() => getAdminServerStateScope(accessToken.value));
  const canEdit = () =>
    Boolean(accessToken.value) && isAdminScope(scope.value);

  async function handleProjectEditSubmitted(
    project: ProjectResponse,
    input: ProjectEditFormInput,
  ): Promise<void> {
    const visit = getVisit();
    if (!canEdit()) {
      return;
    }

    const guard = createMutationCurrencyGuard(scope, accessToken, getVisit);
    const { isMutationCurrent, isViewCurrent } = guard;

    // The editor only renders the member list for stored-private projects, so
    // a public save carries the untouched memberships and produces no diff.
    const { memberIdsToAdd, memberIdsToRemove } = diffProjectMemberAssignments({
      nextMemberIds: input.memberIds,
      project,
    });

    const currentManagerUserId =
      project.members.find((m) => m.role === WorkspaceRoles.PM)?.userId ?? null;
    const nextManagerUserId = input.managerUserId ?? null;
    const managerChanged = nextManagerUserId !== currentManagerUserId;
    const managerToAdd =
      managerChanged &&
      nextManagerUserId !== null &&
      !input.memberIds.includes(nextManagerUserId)
        ? nextManagerUserId
        : null;
    const managerToRemove =
      managerChanged &&
      currentManagerUserId !== null &&
      !memberIdsToRemove.includes(currentManagerUserId)
        ? currentManagerUserId
        : null;

    savingProjectEditId.value = project.id;

    try {
      for (const userId of memberIdsToAdd) {
        await client.assignMember(project.id, userId);
        if (!isMutationCurrent()) return;
      }
      for (const userId of memberIdsToRemove) {
        await client.removeAssignment(project.id, userId);
        if (!isMutationCurrent()) return;
      }

      if (managerToAdd) {
        await client.assignMember(project.id, managerToAdd);
        if (!isMutationCurrent()) return;
      }
      if (managerToRemove) {
        await client.removeAssignment(project.id, managerToRemove);
        if (!isMutationCurrent()) return;
      }

      if (!isViewCurrent(visit)) return;
      collapseProjectRow(project);
      await refreshProjects();
    } catch (error) {
      if (!isViewCurrent(visit)) return;
      onError(getErrorMessage(error), error, 'update-project');
    } finally {
      guard.stop();
      if (isViewCurrent(visit)) savingProjectEditId.value = null;
    }
  }

  return {
    handleProjectEditSubmitted,
    savingProjectEditId,
  };
}
