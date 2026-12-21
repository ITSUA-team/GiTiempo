import type { TrackMemberMutation } from './useMemberMutationCache';
import { effectScope, watch, type ComputedRef, type Ref } from 'vue';
import type {
  ProjectListResponse,
  WorkspaceMemberResponse,
} from '@gitiempo/shared';
import type { MemberAssignFormInput } from '@gitiempo/web-shared';

import {
  adminProjectsClient,
  type AdminProjectsClient,
} from '@/services/admin-projects-client';
import type { MembersTableRow } from '@/lib/members-table';
import { diffMemberProjectAssignments, type MemberProjectAssignmentDiff } from '@/lib/member-management';
import { getAdminServerStateScope } from '@/lib/server-state-scope';

interface UseMemberAssignmentActionsOptions {
  getVisit?: () => number;
  trackMutation?: TrackMemberMutation;
  accessToken: Ref<string | null> | ComputedRef<string | null>;
  client?: Pick<AdminProjectsClient, 'assignMember' | 'removeAssignment'>;
  onSaved: (member: WorkspaceMemberResponse, changes: MemberProjectAssignmentDiff) => void;
  onError: (message: string, error: unknown, action: string) => void;
  projects: Ref<ProjectListResponse>;
  refreshMembers: () => Promise<void>;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Failed to save assignments';
}

export function useMemberAssignmentActions({
  accessToken,
  getVisit = () => 0,
  trackMutation,
  client = adminProjectsClient,
  onSaved,
  onError,
  projects,
  refreshMembers,
}: UseMemberAssignmentActionsOptions) {
  async function handleAssignmentsSubmitted(
    row: MembersTableRow,
    input: MemberAssignFormInput,
  ): Promise<void> {
    const scope = getAdminServerStateScope(accessToken.value);
    if (!row.canAssignPm || !accessToken.value || !scope.workspaceId || !scope.userId || scope.role !== 'admin') {
      return;
    }

    const { member } = row;
    const changes = diffMemberProjectAssignments({
      member,
      nextProjectIds: input.projectIds,
      projects: projects.value,
    });

    let mutationEligible = true;
    const mutationScope = effectScope(true);
    mutationScope.run(() => watch(
      [
        () => getAdminServerStateScope(accessToken.value).workspaceId,
        () => getAdminServerStateScope(accessToken.value).userId,
        () => getAdminServerStateScope(accessToken.value).role,
        () => Boolean(accessToken.value),
      ],
      () => { mutationEligible = false; },
      { flush: 'sync' },
    ));
    const visit = getVisit();
    const cacheMutation = trackMutation?.();
    let committed = false;
    try {
      for (const projectId of changes.projectIdsToAdd) {
        await client.assignMember(projectId, member.userId);
        committed = true;
        if (!mutationEligible) return;
      }
      for (const projectId of changes.projectIdsToRemove) {
        await client.removeAssignment(projectId, member.userId);
        committed = true;
        if (!mutationEligible) return;
      }

      if (!mutationEligible || visit !== getVisit()) return;
      onSaved(member, changes);
    } catch (error) {
      if (!mutationEligible || visit !== getVisit()) return;
      onError(getErrorMessage(error), error, 'save-project-assignments');
      await refreshMembers();
    } finally {
      if (committed) cacheMutation?.committed();
      cacheMutation?.stop();
      mutationScope.stop();
    }
  }

  return {
    handleAssignmentsSubmitted,
  };
}
