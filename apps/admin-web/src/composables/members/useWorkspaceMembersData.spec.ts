import type {
  ProjectListResponse,
  WorkspaceMemberListResponse,
  WorkspaceMemberResponse,
} from '@gitiempo/shared';
import { flushPromises } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

import { createTestQueryClient } from '@/test/query-client';
import { adminMembersKeys, adminProjectsKeys } from '@/lib/query-keys';
import { getAdminServerStateScope } from '@/lib/server-state-scope';
import { useWorkspaceMembersData } from './useWorkspaceMembersData';

const timestamp = '2026-05-01T10:00:00.000Z';
const member: WorkspaceMemberResponse = {
  id: 'member-1',
  workspaceId: 'workspace-1',
  userId: 'user-1',
  email: 'pat@example.com',
  displayName: 'Pat',
  avatarUrl: null,
  role: 'member',
  joinedAt: timestamp,
  lastActiveAt: null,
  projectsAssignedCount: 0,
  canViewInvoices: false,
};
const departingMember = { ...member, id: 'member-2', userId: 'user-2', email: 'sam@example.com' };
const project: ProjectListResponse[number] = {
  id: 'project-1',
  workspaceId: member.workspaceId,
  name: 'Project Orion',
  description: null,
  color: null,
  visibility: 'private',
  defaultBillableForTasks: true,
  timeRoundingStepMinutes: null,
  source: 'manual',
  trackingMode: 'managed',
  referenceProvenance: null,
  accessScope: 'project',
  capabilities: { canManageTasks: true },
  totalSeconds: 0,
  members: [],
  isActive: true,
  createdAt: timestamp,
  updatedAt: timestamp,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useWorkspaceMembersData', () => {
  it.each(['members', 'projects'] as const)('discards both cached lists when the %s reconciliation read fails before its sibling', async (failedRead) => {
    const pendingMembers = deferred<WorkspaceMemberListResponse>();
    const pendingProjects = deferred<ProjectListResponse>();
    const listMembers = vi.fn()
      .mockResolvedValueOnce([member, departingMember])
      .mockReturnValueOnce(pendingMembers.promise);
    const listProjects = vi.fn()
      .mockResolvedValueOnce([project])
      .mockReturnValueOnce(pendingProjects.promise);
    const queryClient = createTestQueryClient();
    const scope = getAdminServerStateScope('token');
    const membersKey = adminMembersKeys.list(scope);
    const projectsKey = adminProjectsKeys.list(scope);
    const onError = vi.fn();
    const data = useWorkspaceMembersData({
      accessToken: ref('token'),
      queryClient,
      membersClient: { listMembers },
      projectsClient: { listProjects },
      onError,
    });
    await data.loadMembersData({ errorAction: 'load-members' });
    const refresh = data.refreshMembers();
    expect(queryClient.getQueryData(membersKey)).toBeUndefined();
    expect(queryClient.getQueryData(projectsKey)).toBeUndefined();
    const saved = { ...member, role: 'pm' } as const;
    data.updateMember(saved);
    data.applyAssignmentChanges(saved, {
      projectIdsToAdd: [project.id],
      projectIdsToRemove: [],
    });
    const committedMember = { ...saved, projectsAssignedCount: 1 };
    const committedProjects = data.projects.value;
    const error = new Error('Service unavailable');

    if (failedRead === 'members') pendingMembers.reject(error);
    else pendingProjects.reject(error);
    await refresh;
    expect(data.loadError.value).toBe(error.message);
    expect(data.initialLoaded.value).toBe(false);
    expect(data.loading.value).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
    expect(data.members.value).toContainEqual(committedMember);
    expect(data.projects.value).toEqual(committedProjects);

    expect(queryClient.getQueryData(membersKey)).toBeUndefined();
    expect(queryClient.getQueryData(projectsKey)).toBeUndefined();

    listMembers.mockResolvedValueOnce([committedMember]);
    listProjects.mockResolvedValueOnce(committedProjects);
    data.resetMembersData();
    await data.loadMembersData({ errorAction: 'load-members' });
    if (failedRead === 'members') pendingProjects.resolve([project]);
    else pendingMembers.resolve([member, departingMember]);
    await flushPromises();
    expect(data.members.value).toEqual([committedMember]);
    expect(data.projects.value).toEqual(committedProjects);
    expect(queryClient.getQueryData(membersKey)).toEqual([committedMember]);
    expect(queryClient.getQueryData(projectsKey)).toEqual(committedProjects);
    expect(listMembers).toHaveBeenCalledTimes(3);
    expect(listProjects).toHaveBeenCalledTimes(3);
    expect(data.loadError.value).toBeNull();
    expect(data.initialLoaded.value).toBe(true);
    queryClient.clear();
  });

  it.each([false, true])('reconciles an older project list after a confirmed member role change (leaving=%s)', async (leave) => {
    const assigned = {
      ...project,
      members: [{
        userId: member.userId,
        email: member.email,
        displayName: member.displayName,
        avatarUrl: member.avatarUrl,
        role: member.role,
      }],
    };
    let resolveProjects!: (projects: ProjectListResponse) => void;
    const oldProjects = new Promise<ProjectListResponse>(resolve => { resolveProjects = resolve; });
    const listMembers = vi.fn().mockResolvedValue([member]);
    const listProjects = vi.fn().mockResolvedValueOnce([assigned]).mockReturnValueOnce(oldProjects);
    const queryClient = createTestQueryClient();
    const data = useWorkspaceMembersData({
      accessToken: ref('token'),
      queryClient,
      membersClient: { listMembers },
      projectsClient: { listProjects },
    });
    await data.loadMembersData({ errorAction: 'load-members' });
    const refresh = data.refreshMembers();
    const updated = { ...member, role: 'pm' } as const;
    const expectedProjects = [
      { ...assigned, members: [{ ...assigned.members[0]!, role: 'pm' }] },
    ];
    const projectsKey = adminProjectsKeys.list(getAdminServerStateScope('token'));
    data.updateMember(updated);
    expect(data.projects.value).toEqual(expectedProjects);
    expect(queryClient.getQueryData(projectsKey)).toEqual(expectedProjects);

    if (leave) {
      data.resetMembersData();
      expect(queryClient.getQueryState(projectsKey)?.isInvalidated).toBe(true);
      resolveProjects([assigned]);
      await refresh;
      expect(queryClient.getQueryState(projectsKey)?.isInvalidated).toBe(true);

      listMembers.mockResolvedValueOnce([updated]);
      listProjects.mockResolvedValueOnce(expectedProjects);
      await data.loadMembersData({ errorAction: 'load-members' });
      expect(data.members.value).toEqual([updated]);
      expect(data.projects.value).toEqual(expectedProjects);
      expect(queryClient.getQueryData(projectsKey)).toEqual(expectedProjects);
      expect(listMembers).toHaveBeenCalledTimes(3);
      expect(listProjects).toHaveBeenCalledTimes(3);
      queryClient.clear();
      return;
    }

    resolveProjects([assigned]);
    await refresh;
    expect(data.projects.value).toEqual(expectedProjects);
    expect(queryClient.getQueryData(projectsKey)).toEqual(expectedProjects);
    expect(listMembers).toHaveBeenCalledTimes(2);
    expect(listProjects).toHaveBeenCalledTimes(2);
    queryClient.clear();
  });

  it('keeps confirmed role and assignment edits when an older removal refresh completes', async () => {
    let resolveMembers!: (members: WorkspaceMemberListResponse) => void;
    const removalList = new Promise<WorkspaceMemberListResponse>((resolve) => {
      resolveMembers = resolve;
    });
    const changedOnServer = { ...member, role: 'admin' } as const;
    const listMembers = vi.fn()
      .mockResolvedValueOnce([member, departingMember])
      .mockReturnValueOnce(removalList)
      .mockResolvedValueOnce([changedOnServer]);
    const listProjects = vi.fn().mockResolvedValue([project]);
    const data = useWorkspaceMembersData({
      accessToken: ref('token'),
      queryClient: createTestQueryClient(),
      membersClient: { listMembers },
      projectsClient: { listProjects },
    });
    await data.loadMembersData({ errorAction: 'load-members' });

    const refresh = data.refreshMembers();
    const savedMember = { ...member, role: 'pm' } as const;
    data.updateMember(savedMember);
    data.applyAssignmentChanges(savedMember, {
      projectIdsToAdd: [project.id],
      projectIdsToRemove: [],
    });
    resolveMembers([member]);
    await refresh;

    expect(data.members.value).toEqual([{ ...savedMember, projectsAssignedCount: 1 }]);
    expect(data.projects.value[0]?.members).toEqual([
      { userId: member.userId, email: member.email, displayName: member.displayName, avatarUrl: null, role: 'pm' },
    ]);
    expect(listMembers).toHaveBeenCalledTimes(2);
    expect(listProjects).toHaveBeenCalledTimes(2);
    expect(data.loading.value).toBe(false);

    await data.refreshMembers();

    expect(data.members.value).toEqual([changedOnServer]);
    expect(data.projects.value).toEqual([project]);
  });
});
