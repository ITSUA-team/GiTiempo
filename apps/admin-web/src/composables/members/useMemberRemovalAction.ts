import type { TrackMemberMutation } from './useMemberMutationCache';
import type { ComputedRef, Ref } from 'vue';
import type { WorkspaceMemberResponse } from '@gitiempo/shared';

import {
  adminMembersClient,
  type AdminMembersClient,
} from '@/services/admin-members-client';
import { getMemberDisplayName } from '@/lib/member-management';

interface UseMemberRemovalActionOptions {
  getVisit?: () => number;
  trackMutation?: TrackMemberMutation;
  accessToken: Ref<string | null> | ComputedRef<string | null>;
  client?: Pick<AdminMembersClient, 'removeMember'>;
  onError: (message: string, error: unknown, action: string) => void;
  refreshMembers: () => Promise<void>;
  requireConfirmation: (
    message: string,
    header: string,
    acceptLabel: string,
    accept: () => void,
  ) => void;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Failed to remove member';
}

export function useMemberRemovalAction({
  accessToken,
  getVisit = () => 0,
  trackMutation,
  client = adminMembersClient,
  onError,
  refreshMembers,
  requireConfirmation,
}: UseMemberRemovalActionOptions) {
  function handleRemoveMember(member: WorkspaceMemberResponse): void {
    const visit = getVisit();
    const memberName = getMemberDisplayName(member);

    requireConfirmation(
      `${memberName} will be removed from this workspace. This action cannot be undone.`,
      'Remove member?',
      'Remove',
      async () => {
        if (visit !== getVisit() || !accessToken.value) {
          return;
        }

        const cacheMutation = trackMutation?.();
        try {
          await client.removeMember(member.id);
          cacheMutation?.committed();
          if (visit !== getVisit()) return;
          await refreshMembers();
          if (visit !== getVisit()) return;
        } catch (error) {
          if (visit !== getVisit()) return;
          onError(getErrorMessage(error), error, 'remove-member');
        } finally {
          cacheMutation?.stop();
        }
      },
    );
  }

  return { handleRemoveMember };
}
