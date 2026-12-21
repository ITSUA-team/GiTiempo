import { ref, type ComputedRef, type Ref } from 'vue';
import { isCancelledError, type QueryClient } from '@tanstack/vue-query';
import type {
  ProjectListResponse,
  WorkspaceMemberListResponse,
  WorkspaceMemberResponse,
} from '@gitiempo/shared';

import { adminMembersKeys, adminProjectsKeys } from '@/lib/query-keys';
import { getAdminServerStateScope } from '@/lib/server-state-scope';
import type { MemberProjectAssignmentDiff } from '@/lib/member-management';
import {
  adminMembersClient,
  type AdminMembersClient,
} from '@/services/admin-members-client';
import {
  adminProjectsClient,
  type AdminProjectsClient,
} from '@/services/admin-projects-client';

interface LoadMembersDataOptions {
  errorAction: string;
  force?: boolean;
}

interface UseWorkspaceMembersDataOptions {
  accessToken: Ref<string | null> | ComputedRef<string | null>;
  membersClient?: Pick<AdminMembersClient, 'listMembers'>;
  onError?: (message: string, error: unknown, action: string) => void;
  projectsClient?: Pick<AdminProjectsClient, 'listProjects'>;
  queryClient: QueryClient;
}

interface ConfirmedAssignmentChange {
  member: WorkspaceMemberResponse;
  changes: MemberProjectAssignmentDiff;
}

function updateProjectAssignments(
  projects: ProjectListResponse,
  { member, changes }: ConfirmedAssignmentChange,
): ProjectListResponse {
  const { userId, displayName, email, avatarUrl, role } = member;
  const projectMember = { userId, displayName, email, avatarUrl, role };
  const added = new Set(changes.projectIdsToAdd);
  const removed = new Set(changes.projectIdsToRemove);
  return projects.map((project) => {
    if (added.has(project.id) && !project.members.some((item) => item.userId === userId)) {
      return { ...project, members: [...project.members, projectMember] };
    }
    if (removed.has(project.id)) {
      return { ...project, members: project.members.filter((item) => item.userId !== userId) };
    }
    return project;
  });
}

function updateProjectMemberRoles(
  projects: ProjectListResponse,
  members: Iterable<WorkspaceMemberResponse>,
): ProjectListResponse {
  const roles = new Map(Array.from(members, ({ userId, role }) => [userId, role]));
  let changed = false;
  const updated = projects.map((project) => {
    if (!project.members.some((member) => roles.has(member.userId) && roles.get(member.userId) !== member.role)) {
      return project;
    }

    changed = true;
    return {
      ...project,
      members: project.members.map((member) => ({
        ...member,
        role: roles.get(member.userId) ?? member.role,
      })),
    };
  });
  return changed ? updated : projects;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred';
}

export function useWorkspaceMembersData({
  accessToken,
  membersClient = adminMembersClient,
  onError,
  projectsClient = adminProjectsClient,
  queryClient,
}: UseWorkspaceMembersDataOptions) {
  const members = ref<WorkspaceMemberListResponse>([]);
  const projects = ref<ProjectListResponse>([]);
  const loading = ref(true);
  const loadError = ref<string | null>(null);
  const initialLoaded = ref(false);

  let loadedScope: ReturnType<typeof getAdminServerStateScope> | null = null;
  let pendingLoad: {
    updatedMembers: Map<string, WorkspaceMemberResponse>;
    assignmentChanges: ConfirmedAssignmentChange[];
  } | null = null;

  function resetMembersData(discardCache = false): void {
    if (discardCache && loadedScope) {
      queryClient.removeQueries({ queryKey: adminMembersKeys.list(loadedScope), exact: true });
      queryClient.removeQueries({ queryKey: adminProjectsKeys.list(loadedScope), exact: true });
    } else if (loadedScope && (pendingLoad?.updatedMembers.size || pendingLoad?.assignmentChanges.length)) {
      // Leaving the route also discards its pending response reconciliation.
      // Require a new read instead of accepting an older result on the next visit.
      for (const queryKey of [adminMembersKeys.list(loadedScope), adminProjectsKeys.list(loadedScope)]) {
        void queryClient.cancelQueries({ queryKey, exact: true });
        void queryClient.invalidateQueries({ queryKey, exact: true, refetchType: 'none' });
      }
    }
    loadedScope = null;
    pendingLoad = null;
    members.value = [];
    projects.value = [];
    loadError.value = null;
    loading.value = false;
    initialLoaded.value = false;
  }

  async function loadMembersData({
    errorAction,
    force = false,
  }: LoadMembersDataOptions): Promise<void> {
    if (!accessToken.value) {
      return;
    }

    loading.value = true;
    loadError.value = null;

    const currentLoad = {
      updatedMembers: new Map<string, WorkspaceMemberResponse>(),
      assignmentChanges: new Array<ConfirmedAssignmentChange>(),
    };
    pendingLoad = currentLoad;
    const scope = getAdminServerStateScope(accessToken.value);
    loadedScope = scope;
    const membersKey = adminMembersKeys.list(scope);
    const projectsKey = adminProjectsKeys.list(scope);
    const freshness = force ? { staleTime: 0 } : {};
    try {
      if (force) {
        // A route return during reconciliation must not reuse the pre-mutation lists.
        queryClient.removeQueries({ queryKey: membersKey, exact: true });
        queryClient.removeQueries({ queryKey: projectsKey, exact: true });
      }
      const [membersData, projectsData] = await Promise.all([
        queryClient.fetchQuery({ queryKey: membersKey, queryFn: () => membersClient.listMembers(), ...freshness }),
        queryClient.fetchQuery({ queryKey: projectsKey, queryFn: () => projectsClient.listProjects(), ...freshness }),
      ]);

      if (currentLoad !== pendingLoad) return;
      // A list requested before a save can return after it. Keep confirmed edits
      // while accepting unrelated changes and removals from the response.
      members.value = membersData.map((member) => currentLoad.updatedMembers.get(member.id) ?? member);
      const memberIds = new Set(membersData.map((member) => member.id));
      const reconciledProjects = currentLoad.assignmentChanges
        .filter(({ member }) => memberIds.has(member.id))
        .reduce(updateProjectAssignments, projectsData);
      const updatedProjects = updateProjectMemberRoles(
        reconciledProjects,
        [...currentLoad.updatedMembers.values()].filter(member => memberIds.has(member.id)),
      );
      projects.value = updatedProjects;
      if (currentLoad.updatedMembers.size) queryClient.setQueryData(membersKey, members.value);
      if (updatedProjects !== projectsData) queryClient.setQueryData(projectsKey, projects.value);
      initialLoaded.value = true;
    } catch (error) {
      if (currentLoad !== pendingLoad || isCancelledError(error)) return;
      if (force || currentLoad.updatedMembers.size || currentLoad.assignmentChanges.length) {
        // The failed pair cannot reconcile confirmed edits. Cancel any surviving
        // pre-commit read and discard both results before a later consumer mounts.
        queryClient.removeQueries({ queryKey: membersKey, exact: true });
        queryClient.removeQueries({ queryKey: projectsKey, exact: true });
      }
      const message = getErrorMessage(error);
      initialLoaded.value = false;
      loadError.value = message;
      onError?.(message, error, errorAction);
    } finally {
      if (currentLoad === pendingLoad) {
        pendingLoad = null;
        loading.value = false;
      }
    }
  }

  async function refreshMembers(): Promise<void> {
    await loadMembersData({ errorAction: 'refresh-members', force: true });
  }

  function updateMember(updated: WorkspaceMemberResponse): void {
    pendingLoad?.updatedMembers.set(updated.id, updated);
    const scope = getAdminServerStateScope(accessToken.value);
    members.value = members.value.map((member) => member.id === updated.id ? updated : member);
    queryClient.setQueryData(adminMembersKeys.list(scope), members.value);
    const updatedProjects = updateProjectMemberRoles(projects.value, [updated]);
    if (updatedProjects !== projects.value) {
      projects.value = updatedProjects;
      queryClient.setQueryData(adminProjectsKeys.list(scope), updatedProjects);
    }
  }

  function applyAssignmentChanges(
    member: WorkspaceMemberResponse,
    changes: MemberProjectAssignmentDiff,
  ): void {
    const { projectIdsToAdd, projectIdsToRemove } = changes;
    if (!projectIdsToAdd.length && !projectIdsToRemove.length) return;

    const confirmed = { member, changes };
    pendingLoad?.assignmentChanges.push(confirmed);
    projects.value = updateProjectAssignments(projects.value, confirmed);
    queryClient.setQueryData(adminProjectsKeys.list(getAdminServerStateScope(accessToken.value)), projects.value);
    updateMember({
      ...member,
      projectsAssignedCount:
        member.projectsAssignedCount + new Set(projectIdsToAdd).size - new Set(projectIdsToRemove).size,
    });
  }

  return {
    applyAssignmentChanges,
    resetMembersData,
    initialLoaded,
    loadError,
    loading,
    loadMembersData,
    members,
    projects,
    refreshMembers,
    updateMember,
  };
}
