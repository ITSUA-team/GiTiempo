import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { GithubTaskMaterializationService } from './github-task-materialization.service';
import { workspaceOrganizations } from '../../organizations/schemas/workspace-organizations.schema';
import { projectExternalRefs } from '../../projects/schemas/project-external-refs.schema';
import { projects } from '../../projects/schemas/projects.schema';

function orgsMock(canonicalOwner: string | null) {
  return {
    resolveCanonicalOrganizationLogin: vi
      .fn()
      .mockResolvedValue(canonicalOwner),
  } as never;
}

describe('GithubTaskMaterializationService', () => {
  it('materializes browser context as an external reference without provider lookup', async () => {
    const organizations = {
      resolveCanonicalOrganizationLogin: vi.fn(),
    };
    const service = new GithubTaskMaterializationService(
      {} as never,
      organizations as never,
    );
    const project = {
      id: 'project-1',
      workspaceId: 'workspace-1',
      trackingMode: 'external-reference',
      defaultBillableForTasks: true,
    };
    const task = { id: 'task-1', projectId: project.id };
    const createProject = vi.fn().mockResolvedValue(project);
    const createTask = vi.fn().mockResolvedValue({ created: true, task });
    Object.defineProperty(service, 'findGitHubTaskRefInWorkspace', {
      value: vi.fn().mockResolvedValue(null),
    });
    Object.defineProperty(service, 'findGitHubProjectRef', {
      value: vi.fn().mockResolvedValue(null),
    });
    Object.defineProperty(service, 'createExternalProjectForRepo', {
      value: createProject,
    });
    Object.defineProperty(service, 'findOrCreateExternalTaskForIssue', {
      value: createTask,
    });

    await expect(
      service.materializeExternalReference(
        { execute: vi.fn().mockResolvedValue(undefined) } as never,
        {
          sub: 'user-1',
          email: 'user@example.com',
          firebaseUid: 'user-uid',
          workspaceId: 'workspace-1',
          role: 'member',
        },
        {
          githubRepo: 'Customer/API',
          issueKey: 'Customer/API#184',
          issueTitle: 'Customer issue',
          canonicalIssueUrl: 'https://github.com/Customer/API/issues/184',
        },
      ),
    ).resolves.toEqual({
      kind: 'external-reference',
      project,
      projectCreated: true,
      task,
      taskCreated: true,
    });

    expect(
      organizations.resolveCanonicalOrganizationLogin,
    ).not.toHaveBeenCalled();
    expect(createTask).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        canonicalIssueUrl: 'https://github.com/Customer/API/issues/184',
        issueTitle: 'Customer issue',
      }),
    );
  });

  it('returns a managed issue target for caller-side managed authorization', async () => {
    const service = new GithubTaskMaterializationService(
      {} as never,
      orgsMock(null),
    );
    const project = {
      id: 'project-1',
      workspaceId: 'workspace-1',
      trackingMode: 'managed',
    };
    const task = { id: 'task-1', projectId: project.id };
    Object.defineProperty(service, 'findGitHubTaskRefInWorkspace', {
      value: vi.fn().mockResolvedValue({
        projectId: project.id,
        taskId: task.id,
      }),
    });
    Object.defineProperty(service, 'requireProjectRow', {
      value: vi.fn().mockResolvedValue(project),
    });
    Object.defineProperty(service, 'requireTaskRow', {
      value: vi.fn().mockResolvedValue(task),
    });

    await expect(
      service.materializeExternalReference(
        { execute: vi.fn().mockResolvedValue(undefined) } as never,
        {
          sub: 'user-1',
          email: 'user@example.com',
          firebaseUid: 'user-uid',
          workspaceId: 'workspace-1',
          role: 'member',
        },
        {
          githubRepo: 'Customer/API',
          issueKey: 'Customer/API#184',
          issueTitle: 'Ignored request title',
          canonicalIssueUrl: 'https://github.com/Customer/API/issues/184',
        },
      ),
    ).resolves.toEqual({ kind: 'managed', project, task });
  });

  it('rewrites the issue owner to the connected organization casing', async () => {
    const createdTask = {
      id: 'task-new',
      workspaceId: 'workspace-1',
      projectId: 'project-1',
      title: 'Issue title',
      status: 'open',
      defaultBillableForTimeEntries: true,
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    const refValues: Array<{ externalKey: string }> = [];
    const values = vi
      .fn()
      .mockReturnValueOnce({
        returning: vi.fn().mockResolvedValue([createdTask]),
      })
      .mockImplementationOnce((v: { externalKey: string }) => {
        refValues.push(v);
        return {
          onConflictDoNothing: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ taskId: 'task-new' }]),
          }),
        };
      });
    const executor = {
      execute: vi.fn(),
      delete: vi.fn(),
      insert: vi.fn().mockReturnValue({ values }),
      select: vi.fn(),
    };
    // The org "ITSUA-team" is connected; the extension sent it lowercased.
    const service = new GithubTaskMaterializationService(
      {} as never,
      orgsMock('ITSUA-team'),
    );
    Object.defineProperty(service, 'findGitHubTaskRef', {
      value: vi.fn().mockResolvedValue(null),
    });

    await service.findOrCreateTaskForIssue(executor as never, {
      workspaceId: 'workspace-1',
      projectId: 'project-1',
      issueKey: 'itsua-team/gitiempo#153',
      issueTitle: 'Issue title',
      defaultBillableForTimeEntries: true,
    });

    // Stored under the connected org's canonical casing, not the input's.
    expect(refValues[0]?.externalKey).toBe('ITSUA-team/gitiempo#153');
  });

  it('leaves the owner untouched when the organization is not connected', async () => {
    const createdTask = {
      id: 'task-new',
      workspaceId: 'workspace-1',
      projectId: 'project-1',
      title: 'Issue title',
      status: 'open',
      defaultBillableForTimeEntries: true,
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    const refValues: Array<{ externalKey: string }> = [];
    const values = vi
      .fn()
      .mockReturnValueOnce({
        returning: vi.fn().mockResolvedValue([createdTask]),
      })
      .mockImplementationOnce((v: { externalKey: string }) => {
        refValues.push(v);
        return {
          onConflictDoNothing: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ taskId: 'task-new' }]),
          }),
        };
      });
    const executor = {
      execute: vi.fn(),
      delete: vi.fn(),
      insert: vi.fn().mockReturnValue({ values }),
      select: vi.fn(),
    };
    const service = new GithubTaskMaterializationService(
      {} as never,
      orgsMock(null),
    );
    Object.defineProperty(service, 'findGitHubTaskRef', {
      value: vi.fn().mockResolvedValue(null),
    });

    await service.findOrCreateTaskForIssue(executor as never, {
      workspaceId: 'workspace-1',
      projectId: 'project-1',
      issueKey: 'some-org/repo#9',
      issueTitle: 'Issue title',
      defaultBillableForTimeEntries: true,
    });

    expect(refValues[0]?.externalKey).toBe('some-org/repo#9');
  });

  it('fails closed when a GitHub repository ref points outside the current workspace', async () => {
    const executor = {
      execute: vi.fn(),
      select: vi.fn(),
    };
    const service = new GithubTaskMaterializationService(
      {} as never,
      orgsMock(null),
    );

    Object.defineProperty(service, 'findGitHubProjectRef', {
      value: vi.fn().mockResolvedValue({
        projectId: 'foreign-project',
      }),
    });
    Object.defineProperty(service, 'requireProjectRow', {
      value: vi
        .fn()
        .mockRejectedValue(new NotFoundException('GitHub project not found')),
    });

    await expect(
      service.findOrCreateProjectForRepo(
        executor as never,
        {
          sub: 'user-1',
          email: 'user@example.com',
          firebaseUid: 'user-uid',
          workspaceId: 'workspace-1',
          role: 'admin',
        },
        'octo/repo',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('derives a free name when a manual project already holds the repository name', async () => {
    const projectValues = vi.fn().mockReturnValue({
      returning: vi.fn().mockResolvedValue([{ id: 'project-new' }]),
    });
    const refValues = vi.fn().mockReturnValue({
      onConflictDoNothing: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{ projectId: 'project-new' }]),
      }),
    });
    const orgInsertValues: Array<Record<string, unknown>> = [];
    const orgValues = vi
      .fn()
      .mockImplementation((v: Record<string, unknown>) => {
        orgInsertValues.push(v);
        return {
          onConflictDoNothing: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ id: 'org-1' }]),
          }),
        };
      });
    const executor = {
      execute: vi.fn(),
      delete: vi.fn(),
      insert: vi.fn((table) =>
        table === projects
          ? { values: projectValues }
          : table === workspaceOrganizations
            ? { values: orgValues }
            : { values: refValues },
      ),
      select: vi.fn().mockImplementation(() => ({
        from: (table: unknown) =>
          table === workspaceOrganizations
            ? {
                where: vi.fn().mockReturnValue({
                  for: vi.fn().mockReturnValue({
                    limit: vi.fn().mockResolvedValue([]),
                  }),
                }),
              }
            : {
                where: vi
                  .fn()
                  .mockResolvedValue([{ name: 'ITSUA-team/Kesher' }]),
              },
      })),
    };
    const service = new GithubTaskMaterializationService(
      {} as never,
      orgsMock(null),
    );
    Object.defineProperty(service, 'findGitHubProjectRef', {
      value: vi.fn().mockResolvedValue(null),
    });

    await service.findOrCreateProjectForRepo(
      executor as never,
      {
        sub: 'user-1',
        email: 'user@example.com',
        firebaseUid: 'user-uid',
        workspaceId: 'workspace-1',
        role: 'admin',
      },
      'ITSUA-team/Kesher',
    );

    expect(projectValues).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'ITSUA-team/Kesher (2)',
        organizationId: 'org-1',
      }),
    );
    expect(orgInsertValues[0]).toMatchObject({
      workspaceId: 'workspace-1',
      classification: 'external',
      normalizedLogin: 'itsua-team',
    });
  });

  it('attaches the managed project to an existing owner entity without inserting a duplicate', async () => {
    const projectValues = vi.fn().mockReturnValue({
      returning: vi.fn().mockResolvedValue([{ id: 'project-new' }]),
    });
    const refValues = vi.fn().mockReturnValue({
      onConflictDoNothing: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{ projectId: 'project-new' }]),
      }),
    });
    const orgInsert = vi.fn();
    const executor = {
      execute: vi.fn(),
      delete: vi.fn(),
      insert: vi.fn((table) =>
        table === projects
          ? { values: projectValues }
          : table === workspaceOrganizations
            ? { values: orgInsert }
            : { values: refValues },
      ),
      select: vi.fn().mockImplementation(() => ({
        from: (table: unknown) =>
          table === workspaceOrganizations
            ? {
                where: vi.fn().mockReturnValue({
                  for: vi.fn().mockReturnValue({
                    limit: vi
                      .fn()
                      .mockResolvedValue([{ id: 'org-1', isArchived: false }]),
                  }),
                }),
              }
            : {
                where: vi.fn().mockResolvedValue([]),
              },
      })),
    };
    const service = new GithubTaskMaterializationService(
      {} as never,
      orgsMock('Octo-Org'),
    );
    Object.defineProperty(service, 'findGitHubProjectRef', {
      value: vi.fn().mockResolvedValue(null),
    });

    await service.findOrCreateProjectForRepo(
      executor as never,
      {
        sub: 'user-1',
        email: 'user@example.com',
        firebaseUid: 'user-uid',
        workspaceId: 'workspace-1',
        role: 'admin',
      },
      'octo-org/Kesher',
    );

    expect(projectValues).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org-1' }),
    );
    expect(orgInsert).not.toHaveBeenCalled();
  });

  it('resolves a repository to one project by a stable order', async () => {
    const limit = vi.fn().mockResolvedValue([{ projectId: 'project-older' }]);
    const orderBy = vi.fn().mockReturnValue({ limit });
    const where = vi.fn().mockReturnValue({ orderBy });
    const innerJoin = vi.fn().mockReturnValue({ where });
    const executor = {
      execute: vi.fn(),
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({ innerJoin }),
      }),
    };
    const service = new GithubTaskMaterializationService(
      {} as never,
      orgsMock(null),
    );
    Object.defineProperty(service, 'requireProjectRow', {
      value: vi.fn().mockResolvedValue({ id: 'project-older' }),
    });

    const result = await service.findOrCreateProjectForRepo(
      executor as never,
      {
        sub: 'user-1',
        email: 'user@example.com',
        firebaseUid: 'user-uid',
        workspaceId: 'workspace-1',
        role: 'admin',
      },
      'ITSUA-team/Kesher',
    );

    expect(result).toEqual({
      created: false,
      project: { id: 'project-older' },
    });
    expect(innerJoin).toHaveBeenCalledWith(projects, expect.anything());
    expect(orderBy).toHaveBeenCalledWith(
      expect.anything(),
      projectExternalRefs.createdAt,
      projectExternalRefs.projectId,
    );
  });

  it('fails closed when a GitHub issue ref already belongs to a different project', async () => {
    const createdTask = {
      id: 'task-new',
      workspaceId: 'workspace-1',
      projectId: 'project-1',
      title: 'Issue title',
      status: 'open',
      defaultBillableForTimeEntries: true,
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    const returningTask = vi.fn().mockResolvedValue([createdTask]);
    const onConflictDoNothing = vi
      .fn()
      .mockReturnValue({ returning: vi.fn().mockResolvedValue([]) });
    const values = vi
      .fn()
      .mockReturnValueOnce({ returning: returningTask })
      .mockReturnValueOnce({ onConflictDoNothing });
    const executor = {
      execute: vi.fn(),
      delete: vi
        .fn()
        .mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) }),
      insert: vi.fn().mockReturnValue({ values }),
      select: vi.fn(),
    };
    const service = new GithubTaskMaterializationService(
      {} as never,
      orgsMock(null),
    );

    Object.defineProperty(service, 'findGitHubTaskRef', {
      value: vi.fn().mockResolvedValue(null),
    });
    Object.defineProperty(service, 'findGitHubTaskRefInWorkspace', {
      value: vi.fn().mockResolvedValue({
        taskId: 'task-existing',
        projectId: 'project-2',
      }),
    });

    await expect(
      service.findOrCreateTaskForIssue(executor as never, {
        workspaceId: 'workspace-1',
        projectId: 'project-1',
        issueKey: 'octo/repo#184',
        issueTitle: 'Issue title',
        defaultBillableForTimeEntries: true,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  function ownerEntityExecutor(options: {
    orgLookupRows: unknown[];
    orgInsertResult: unknown[] | 'conflict';
    orgRecoveryRows?: unknown[];
  }) {
    const projectInsertValues: Array<Record<string, unknown>> = [];
    const orgInsertValues: Array<Record<string, unknown>> = [];
    const orgLimit = vi
      .fn()
      .mockResolvedValueOnce(options.orgLookupRows)
      .mockResolvedValue(options.orgRecoveryRows ?? []);
    const orgLock = vi.fn().mockReturnValue({ limit: orgLimit });
    const orgWhere = vi.fn().mockReturnValue({ for: orgLock });
    const orgValues = vi
      .fn()
      .mockImplementation((v: Record<string, unknown>) => {
        orgInsertValues.push(v);
        return {
          onConflictDoNothing: vi.fn().mockReturnValue({
            returning: vi
              .fn()
              .mockResolvedValue(
                options.orgInsertResult === 'conflict'
                  ? []
                  : options.orgInsertResult,
              ),
          }),
        };
      });
    const executor = {
      execute: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn(),
      insert: vi.fn((table: unknown) => {
        if (table === workspaceOrganizations) {
          return { values: orgValues };
        }
        if (table === projects) {
          return {
            values: vi.fn().mockImplementation((v: Record<string, unknown>) => {
              projectInsertValues.push({ ...v });
              return {
                returning: vi.fn().mockResolvedValue([
                  {
                    id: 'project-new',
                    workspaceId: 'workspace-1',
                    trackingMode: 'external-reference',
                  },
                ]),
              };
            }),
          };
        }
        if (table === projectExternalRefs) {
          return {
            values: vi.fn().mockReturnValue({
              onConflictDoNothing: vi.fn().mockReturnValue({
                returning: vi
                  .fn()
                  .mockResolvedValue([{ projectId: 'project-new' }]),
              }),
            }),
          };
        }
        throw new Error('Unexpected insert table');
      }),
      select: vi.fn().mockImplementation(() => ({
        from: (table: unknown) =>
          table === workspaceOrganizations
            ? { where: orgWhere }
            : { where: vi.fn().mockResolvedValue([]) },
      })),
    };
    return { executor, orgInsertValues, orgLock, projectInsertValues };
  }

  function externalMaterializationInput(repo: string) {
    return {
      githubRepo: repo,
      issueKey: `${repo}#184`,
      issueTitle: 'Customer issue',
      canonicalIssueUrl: `https://github.com/${repo}/issues/184`,
    };
  }

  it('persists the external owner organization for a first tracked repository', async () => {
    const organizations = {
      resolveCanonicalOrganizationLogin: vi.fn().mockResolvedValue(null),
    };
    const { executor, orgInsertValues, projectInsertValues } =
      ownerEntityExecutor({
        orgLookupRows: [],
        orgInsertResult: [{ id: 'org-1' }],
      });
    const service = new GithubTaskMaterializationService(
      {} as never,
      organizations as never,
    );
    Object.defineProperty(service, 'findGitHubTaskRefInWorkspace', {
      value: vi.fn().mockResolvedValue(null),
    });
    Object.defineProperty(service, 'findGitHubProjectRef', {
      value: vi.fn().mockResolvedValue(null),
    });
    Object.defineProperty(service, 'findOrCreateExternalTaskForIssue', {
      value: vi.fn().mockResolvedValue({
        task: { id: 'task-1' },
        created: true,
      }),
    });

    await service.materializeExternalReference(
      executor as never,
      {
        sub: 'user-1',
        email: 'user@example.com',
        firebaseUid: 'user-uid',
        workspaceId: 'workspace-1',
        role: 'member',
      },
      externalMaterializationInput('OctoOrg/API'),
    );

    expect(
      organizations.resolveCanonicalOrganizationLogin,
    ).toHaveBeenCalledWith('workspace-1', 'OctoOrg', executor);
    expect(orgInsertValues[0]).toMatchObject({
      workspaceId: 'workspace-1',
      classification: 'external',
      normalizedLogin: 'octoorg',
    });
    expect(projectInsertValues[0]).toMatchObject({ organizationId: 'org-1' });
  });

  it('skips an archived owner entity and leaves the new project organization-less', async () => {
    const organizations = {
      resolveCanonicalOrganizationLogin: vi.fn().mockResolvedValue(null),
    };
    const { executor, orgInsertValues, projectInsertValues } =
      ownerEntityExecutor({
        orgLookupRows: [{ id: 'org-1', isArchived: true }],
        orgInsertResult: [{ id: 'org-1' }],
      });
    const service = new GithubTaskMaterializationService(
      {} as never,
      organizations as never,
    );
    Object.defineProperty(service, 'findGitHubTaskRefInWorkspace', {
      value: vi.fn().mockResolvedValue(null),
    });
    Object.defineProperty(service, 'findGitHubProjectRef', {
      value: vi.fn().mockResolvedValue(null),
    });
    Object.defineProperty(service, 'findOrCreateExternalTaskForIssue', {
      value: vi.fn().mockResolvedValue({
        task: { id: 'task-1' },
        created: true,
      }),
    });

    await service.materializeExternalReference(
      executor as never,
      {
        sub: 'user-1',
        email: 'user@example.com',
        firebaseUid: 'user-uid',
        workspaceId: 'workspace-1',
        role: 'member',
      },
      externalMaterializationInput('OctoOrg/API'),
    );

    expect(orgInsertValues).toHaveLength(0);
    expect(projectInsertValues[0]).toMatchObject({ organizationId: null });
  });

  it('reuses the owner organization resolved through the connected canonical login', async () => {
    const organizations = {
      resolveCanonicalOrganizationLogin: vi
        .fn()
        .mockResolvedValue('ConnectedOrg'),
    };
    const { executor, orgInsertValues, projectInsertValues } =
      ownerEntityExecutor({
        orgLookupRows: [{ id: 'org-existing' }],
        orgInsertResult: 'conflict',
      });
    const service = new GithubTaskMaterializationService(
      {} as never,
      organizations as never,
    );
    Object.defineProperty(service, 'findGitHubTaskRefInWorkspace', {
      value: vi.fn().mockResolvedValue(null),
    });
    Object.defineProperty(service, 'findGitHubProjectRef', {
      value: vi.fn().mockResolvedValue(null),
    });
    Object.defineProperty(service, 'findOrCreateExternalTaskForIssue', {
      value: vi.fn().mockResolvedValue({
        task: { id: 'task-1' },
        created: true,
      }),
    });

    await service.materializeExternalReference(
      executor as never,
      {
        sub: 'user-1',
        email: 'user@example.com',
        firebaseUid: 'user-uid',
        workspaceId: 'workspace-1',
        role: 'member',
      },
      externalMaterializationInput('connected-org/API'),
    );

    expect(
      organizations.resolveCanonicalOrganizationLogin,
    ).toHaveBeenCalledWith('workspace-1', 'connected-org', executor);
    expect(orgInsertValues).toHaveLength(0);
    expect(projectInsertValues[0]).toMatchObject({
      organizationId: 'org-existing',
    });
  });

  it('recovers the winning owner entity when a concurrent casing created it first', async () => {
    const organizations = {
      resolveCanonicalOrganizationLogin: vi.fn().mockResolvedValue(null),
    };
    const { executor, orgInsertValues, projectInsertValues } =
      ownerEntityExecutor({
        orgLookupRows: [],
        orgInsertResult: 'conflict',
        orgRecoveryRows: [{ id: 'org-winner' }],
      });
    const service = new GithubTaskMaterializationService(
      {} as never,
      organizations as never,
    );
    Object.defineProperty(service, 'findGitHubTaskRefInWorkspace', {
      value: vi.fn().mockResolvedValue(null),
    });
    Object.defineProperty(service, 'findGitHubProjectRef', {
      value: vi.fn().mockResolvedValue(null),
    });
    Object.defineProperty(service, 'findOrCreateExternalTaskForIssue', {
      value: vi.fn().mockResolvedValue({
        task: { id: 'task-1' },
        created: true,
      }),
    });

    await service.materializeExternalReference(
      executor as never,
      {
        sub: 'user-1',
        email: 'user@example.com',
        firebaseUid: 'user-uid',
        workspaceId: 'workspace-1',
        role: 'member',
      },
      externalMaterializationInput('CasE-Org/API'),
    );

    expect(orgInsertValues).toHaveLength(1);
    expect(orgInsertValues[0]).toMatchObject({ normalizedLogin: 'case-org' });
    expect(projectInsertValues[0]).toMatchObject({
      organizationId: 'org-winner',
    });
  });

  it('skips a project under an owner entity that was archived before the row lock was granted', async () => {
    const organizations = {
      resolveCanonicalOrganizationLogin: vi.fn().mockResolvedValue(null),
    };
    const { executor, orgInsertValues, orgLock, projectInsertValues } =
      ownerEntityExecutor({
        orgLookupRows: [{ id: 'org-1', isArchived: true }],
        orgInsertResult: 'conflict',
      });
    const service = new GithubTaskMaterializationService(
      {} as never,
      organizations as never,
    );
    Object.defineProperty(service, 'findGitHubTaskRefInWorkspace', {
      value: vi.fn().mockResolvedValue(null),
    });
    Object.defineProperty(service, 'findGitHubProjectRef', {
      value: vi.fn().mockResolvedValue(null),
    });
    Object.defineProperty(service, 'findOrCreateExternalTaskForIssue', {
      value: vi.fn().mockResolvedValue({
        task: { id: 'task-1' },
        created: true,
      }),
    });

    await service.materializeExternalReference(
      executor as never,
      {
        sub: 'user-1',
        email: 'user@example.com',
        firebaseUid: 'user-uid',
        workspaceId: 'workspace-1',
        role: 'member',
      },
      externalMaterializationInput('OctoOrg/API'),
    );

    // The owner read joins the archive's row lock, so the post-commit
    // archived flag is what the import decides on.
    expect(orgLock).toHaveBeenCalledWith('update');
    expect(orgInsertValues).toHaveLength(0);
    expect(projectInsertValues[0]).toMatchObject({ organizationId: null });
  });

  it('skips a project under an owner entity a concurrent archive flipped before the conflict recovery', async () => {
    const organizations = {
      resolveCanonicalOrganizationLogin: vi.fn().mockResolvedValue(null),
    };
    const { executor, orgInsertValues, orgLock, projectInsertValues } =
      ownerEntityExecutor({
        orgLookupRows: [],
        orgInsertResult: 'conflict',
        orgRecoveryRows: [{ id: 'org-1', isArchived: true }],
      });
    const service = new GithubTaskMaterializationService(
      {} as never,
      organizations as never,
    );
    Object.defineProperty(service, 'findGitHubTaskRefInWorkspace', {
      value: vi.fn().mockResolvedValue(null),
    });
    Object.defineProperty(service, 'findGitHubProjectRef', {
      value: vi.fn().mockResolvedValue(null),
    });
    Object.defineProperty(service, 'findOrCreateExternalTaskForIssue', {
      value: vi.fn().mockResolvedValue({
        task: { id: 'task-1' },
        created: true,
      }),
    });

    await service.materializeExternalReference(
      executor as never,
      {
        sub: 'user-1',
        email: 'user@example.com',
        firebaseUid: 'user-uid',
        workspaceId: 'workspace-1',
        role: 'member',
      },
      externalMaterializationInput('OctoOrg/API'),
    );

    // Both the lookup and the conflict-winner re-read take the entity lock;
    // the re-read sees the archive that committed between them.
    expect(orgLock).toHaveBeenCalledTimes(2);
    expect(orgLock).toHaveBeenCalledWith('update');
    expect(orgInsertValues).toHaveLength(1);
    expect(projectInsertValues[0]).toMatchObject({ organizationId: null });
  });
});
