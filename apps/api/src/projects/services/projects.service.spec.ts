import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../../auth/types/auth-user';
import { workspaceOrganizations } from '../../organizations/schemas/workspace-organizations.schema';
import { tasks } from '../../tasks/schemas/tasks.schema';
import { timeEntries } from '../../time-entries/schemas/time-entries.schema';
import { projectAssignments } from '../schemas/project-assignments.schema';
import { projectExternalRefs } from '../schemas/project-external-refs.schema';
import { projects } from '../schemas/projects.schema';
import { ProjectsService } from './projects.service';

const pmUser: AuthUser = {
  sub: 'pm-1',
  email: 'pm@example.com',
  firebaseUid: 'pm-uid',
  workspaceId: 'workspace-1',
  role: 'pm',
};

const adminUser: AuthUser = {
  ...pmUser,
  sub: 'admin-1',
  email: 'admin@example.com',
  firebaseUid: 'admin-uid',
  role: 'admin',
};

const memberUser: AuthUser = {
  ...pmUser,
  sub: 'member-1',
  email: 'member@example.com',
  firebaseUid: 'member-uid',
  role: 'member',
};

const projectRow = {
  id: 'project-1',
  workspaceId: 'workspace-1',
  organizationId: null,
  name: 'Project',
  description: 'Project description',
  color: null,
  visibility: 'private' as const,
  trackingMode: 'managed' as const,
  defaultBillableForTasks: true,
  timeRoundingStepMinutes: null,
  isActive: true,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

const projectResponseRow = {
  ...projectRow,
  source: 'manual' as const,
  referenceProvenance: null,
  totalSeconds: 0,
  members: [
    {
      userId: '00000000-0000-4000-8000-000000000001',
      displayName: 'User One',
      email: 'user1@example.com',
      avatarUrl: null,
      role: 'pm' as const,
    },
  ],
};

type UpdateCountExecutorMock = {
  update: ReturnType<typeof vi.fn>;
};

type ProjectBackfillTestHarness = {
  updateProjectTasksBillableDefault(
    db: UpdateCountExecutorMock,
    workspaceId: string,
    projectId: string,
    isBillable: boolean,
    updatedAt: Date,
  ): Promise<number>;
  updateProjectTimeEntriesBillableDefault(
    db: UpdateCountExecutorMock,
    workspaceId: string,
    projectId: string,
    isBillable: boolean,
    updatedAt: Date,
  ): Promise<number>;
};

function selectRows(rows: unknown[]) {
  const limit = vi.fn().mockResolvedValue(rows);
  const where = vi.fn().mockReturnValue({ limit });
  const from = vi.fn().mockReturnValue({
    where,
    leftJoin: vi.fn().mockReturnValue({ where }),
  });
  return { from };
}

// The name-policy helpers mix two query shapes: findActiveProjectNameConflict
// and the association lookup await `.where(...).limit(1)`, while
// resolveAvailableProjectName awaits `.where(...)` directly. A where that
// resolves to rows and still carries `.limit` serves both.
function whereRows(rows: unknown[]) {
  const limit = vi.fn().mockResolvedValue(rows);
  return vi
    .fn()
    .mockImplementation(() => Object.assign(Promise.resolve(rows), { limit }));
}

function selectRowsWithLimit(rows: unknown[]) {
  const from = vi.fn().mockReturnValue({ where: whereRows(rows) });
  return { from };
}

function selectTableRows(rowsByTable: [unknown, unknown[]][]) {
  const selectedTables: unknown[] = [];
  const select = vi.fn().mockImplementation(() => ({
    from: (table: unknown) => {
      selectedTables.push(table);
      const entry = rowsByTable.find(([key]) => key === table);
      return { where: whereRows(entry ? entry[1] : []) };
    },
  }));
  return { select, selectedTables };
}

function selectJoinedRows(rows: unknown[]) {
  const limit = vi.fn().mockResolvedValue(rows);
  const where = vi.fn().mockReturnValue({ limit });
  const leftJoin = vi.fn().mockReturnValue({ where });
  const from = vi.fn().mockReturnValue({ leftJoin });
  return { from };
}

// The detail flow queries tables with different tail shapes: projects reads
// with a direct or left-joined where plus limit, tracked summaries await the
// joined where directly, and the record-indicator probes take a joined or
// plain where with limit. Dispatch on the table so each query gets its rows.
function selectProjectDetailRows(rowsByTable: [unknown, unknown[]][]) {
  const selectedTables: unknown[] = [];
  const select = vi.fn().mockImplementation(() => ({
    from: (table: unknown) => {
      selectedTables.push(table);
      const rows = rowsByTable.find(([key]) => key === table)?.[1] ?? [];
      const where = whereRows(rows);
      return {
        where,
        leftJoin: vi.fn(() => ({ where })),
        innerJoin: vi.fn(() => ({ where })),
      };
    },
  }));
  return { select, selectedTables };
}

function updateRowCount(rowCount: number | null) {
  const where = vi.fn().mockResolvedValue({ rowCount });
  const from = vi.fn().mockReturnValue({ where });
  const set = vi.fn().mockReturnValue({ from, where });

  return { query: { set }, set, from, where };
}

function collectDateParams(value: unknown): string[] {
  const dates: string[] = [];
  const seen = new WeakSet<object>();

  const visit = (candidate: unknown): void => {
    if (candidate instanceof Date) {
      dates.push(candidate.toISOString());
      return;
    }
    if (candidate === null || typeof candidate !== 'object') return;
    if (seen.has(candidate)) return;

    seen.add(candidate);
    if (Array.isArray(candidate)) {
      for (const item of candidate) visit(item);
      return;
    }
    if ('queryChunks' in candidate) {
      visit((candidate as { queryChunks: unknown }).queryChunks);
    }
    if ('value' in candidate) {
      visit((candidate as { value: unknown }).value);
    }
    if (Object.getPrototypeOf(candidate) === Object.prototype) {
      for (const item of Object.values(candidate as Record<string, unknown>)) {
        visit(item);
      }
    }
  };

  visit(value);

  return dates;
}

type AdminUpdateHarnessOptions = {
  project: {
    id: string;
    name: string;
    isActive: boolean;
    [key: string]: unknown;
  };
  refRows?: unknown[];
  nameRows?: unknown[];
  responseRow?: Record<string, unknown>;
};

function buildAdminUpdateHarness(options: AdminUpdateHarnessOptions) {
  const returning = vi.fn().mockResolvedValue([options.project]);
  const where = vi.fn().mockReturnValue({ returning });
  const set = vi.fn().mockReturnValue({ where });
  const update = vi.fn().mockReturnValue({ set });
  const { select, selectedTables } = selectTableRows([
    [projectExternalRefs, options.refRows ?? []],
    [projects, options.nameRows ?? []],
  ]);
  const tx = { execute: vi.fn(), select, update };
  const db = { transaction: vi.fn((callback) => callback(tx)) };
  const members = {
    requireActiveMembership: vi.fn().mockResolvedValue({ role: 'admin' }),
  };
  const service = new ProjectsService(db as never, members as never);
  Object.defineProperty(service, 'requireProjectForUpdate', {
    value: vi.fn().mockResolvedValue(options.project),
  });
  Object.defineProperty(service, 'findProjectResponseInWorkspace', {
    value: vi.fn().mockResolvedValue({
      ...options.project,
      source: options.refRows?.length ? 'github' : 'manual',
      referenceProvenance: null,
      totalSeconds: 0,
      members: [],
      ...(options.responseRow ?? {}),
    }),
  });
  return { service, set, update, selectedTables, tx };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('ProjectsService', () => {
  it('refuses a name an active project already holds', async () => {
    const insert = vi.fn();
    const tx = {
      execute: vi.fn(),
      insert,
      select: vi.fn().mockReturnValue(selectRows([{ name: 'Kesher' }])),
    };
    const db = {
      insert,
      select: vi.fn(),
      transaction: vi.fn((callback) => callback(tx)),
    };
    const members = {
      requireRole: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);

    await expect(
      service.createProject(adminUser, { name: 'kesher' }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.createProject(adminUser, { name: 'kesher' }),
    ).rejects.toThrow('Kesher');
    expect(insert).not.toHaveBeenCalled();
  });

  it('refuses renaming onto a name another active project holds', async () => {
    const update = vi.fn();
    const { select } = selectTableRows([
      [projects, [{ name: 'Kesher' }]],
      [projectExternalRefs, []],
    ]);
    const tx = {
      execute: vi.fn(),
      select,
      update,
    };
    const db = {
      insert: vi.fn(),
      select: vi.fn(),
      transaction: vi.fn((callback) => callback(tx)),
      update,
    };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);
    Object.defineProperty(service, 'requireProjectForUpdate', {
      value: vi.fn().mockResolvedValue(projectRow),
    });

    await expect(
      service.updateProject(adminUser, 'project-2', { name: 'KESHER' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
  });

  it('frees a clashing stored name when a single-field update reactivates', async () => {
    const archivedRow = { ...projectRow, name: 'Kesher', isActive: false };
    const revivedRow = { ...archivedRow, isActive: true, name: 'Kesher (2)' };
    const returning = vi.fn().mockResolvedValue([revivedRow]);
    const where = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where });
    const update = vi.fn().mockReturnValue({ set });
    const { select } = selectTableRows([
      [projects, [{ name: 'KESHER' }]],
      [projectExternalRefs, []],
    ]);
    const tx = { execute: vi.fn(), select, update };
    const db = { transaction: vi.fn((callback) => callback(tx)) };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);
    Object.defineProperty(service, 'requireProjectForUpdate', {
      value: vi.fn().mockResolvedValue(archivedRow),
    });
    Object.defineProperty(service, 'findProjectResponseInWorkspace', {
      value: vi.fn().mockResolvedValue({
        ...revivedRow,
        source: 'manual',
        totalSeconds: 0,
        members: [],
      }),
    });

    const result = await service.updateProject(adminUser, archivedRow.id, {
      isActive: true,
    });

    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ isActive: true, name: 'Kesher (2)' }),
    );
    expect(result.name).toBe('Kesher (2)');
  });

  it('keeps the stored name when reactivating does not clash', async () => {
    const archivedRow = { ...projectRow, name: 'Kesher', isActive: false };
    const revivedRow = { ...archivedRow, isActive: true };
    const returning = vi.fn().mockResolvedValue([revivedRow]);
    const where = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where });
    const tx = {
      execute: vi.fn(),
      select: vi.fn().mockReturnValue(selectRowsWithLimit([])),
      update: vi.fn().mockReturnValue({ set }),
    };
    const db = { transaction: vi.fn((callback) => callback(tx)) };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);
    Object.defineProperty(service, 'requireProjectForUpdate', {
      value: vi.fn().mockResolvedValue(archivedRow),
    });
    Object.defineProperty(service, 'findProjectResponseInWorkspace', {
      value: vi.fn().mockResolvedValue({
        ...revivedRow,
        source: 'manual',
        totalSeconds: 0,
        members: [],
      }),
    });

    await service.updateProject(adminUser, archivedRow.id, { isActive: true });

    expect(set).toHaveBeenCalledWith(
      expect.not.objectContaining({ name: expect.anything() }),
    );
  });

  it('leaves an update that does not touch the name unchecked', async () => {
    const nameLookup = vi.fn();
    const where = vi.fn().mockResolvedValue([projectRow]);
    const tx = {
      execute: vi.fn(),
      select: nameLookup,
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({ returning: where }),
        }),
      }),
    };
    const db = {
      insert: vi.fn(),
      select: vi.fn().mockReturnValue(selectRows([projectResponseRow])),
      transaction: vi.fn((callback) => callback(tx)),
    };
    const members = {
      requireRole: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);
    Object.defineProperty(service, 'requireProjectForUpdate', {
      value: vi.fn().mockResolvedValue(projectRow),
    });
    Object.defineProperty(service, 'findProjectResponseInWorkspace', {
      value: vi.fn().mockResolvedValue(projectResponseRow),
    });

    await service.updateProject(adminUser, 'project-1', { color: '#ffffff' });

    expect(nameLookup).not.toHaveBeenCalled();
  });

  it('saves an archived project with its unchanged name while an active project holds it', async () => {
    const archived = { ...projectRow, name: 'Kesher', isActive: false };
    const { service, set, selectedTables } = buildAdminUpdateHarness({
      project: archived,
      nameRows: [{ id: 'holder-1', name: 'KESHER' }],
    });

    const result = await service.updateProject(adminUser, archived.id, {
      name: 'Kesher',
      description: 'Saved archive info',
    });

    expect(selectedTables).not.toContain(projects);
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Kesher',
        description: 'Saved archive info',
      }),
    );
    expect(result.isActive).toBe(false);
  });

  it('stores a casing-only rename of a manual project without the active-name check', async () => {
    const { service, set, selectedTables } = buildAdminUpdateHarness({
      project: projectRow,
      nameRows: [{ id: 'holder-1', name: 'PROJECT ACTIVE' }],
    });

    await service.updateProject(adminUser, projectRow.id, {
      name: 'PROJECT',
    });

    expect(selectedTables).not.toContain(projects);
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'PROJECT' }),
    );
  });

  it('refuses renaming a github-associated project by the stored association alone', async () => {
    const githubProject = { ...projectRow, name: 'GitHub Repo' };
    const { service, set, selectedTables } = buildAdminUpdateHarness({
      project: githubProject,
      refRows: [{ id: 'ref-1' }],
      nameRows: [{ id: 'holder-1', name: 'Active Holder' }],
    });

    await expect(
      service.updateProject(adminUser, githubProject.id, {
        name: 'Active Holder',
      }),
    ).rejects.toThrow('GitHub project names cannot be changed in GiTiempo');
    await expect(
      service.updateProject(adminUser, githubProject.id, {
        name: 'GITHUB REPO',
      }),
    ).rejects.toThrow('GitHub project names cannot be changed in GiTiempo');
    expect(set).not.toHaveBeenCalled();
    expect(selectedTables).not.toContain(projects);
  });

  it('accepts the same rename for an equal-name project without a github association', async () => {
    const githubProject = { ...projectRow, name: 'Shared Name' };
    const githubHarness = buildAdminUpdateHarness({
      project: githubProject,
      refRows: [{ id: 'ref-1' }],
    });
    await expect(
      githubHarness.service.updateProject(adminUser, githubProject.id, {
        name: 'Renamed Name',
      }),
    ).rejects.toThrow('GitHub project names cannot be changed in GiTiempo');
    expect(githubHarness.set).not.toHaveBeenCalled();

    const manualProject = { ...projectRow, name: 'Shared Name' };
    const manualHarness = buildAdminUpdateHarness({ project: manualProject });
    await manualHarness.service.updateProject(adminUser, manualProject.id, {
      name: 'Renamed Name',
    });
    expect(manualHarness.set).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Renamed Name' }),
    );
  });

  it('keeps other field updates working for a github project using its stored name', async () => {
    const githubProject = { ...projectRow, name: 'GitHub Repo' };
    const { service, set, selectedTables } = buildAdminUpdateHarness({
      project: githubProject,
      refRows: [{ id: 'ref-1' }],
      nameRows: [{ id: 'holder-1', name: 'GitHub Repo' }],
    });

    await service.updateProject(adminUser, githubProject.id, {
      name: 'GitHub Repo',
      description: 'Edited settings',
    });

    expect(selectedTables).not.toContain(projects);
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'GitHub Repo',
        description: 'Edited settings',
      }),
    );
  });

  it('refuses restoring a github project onto an active project name without renaming', async () => {
    const archived = { ...projectRow, name: 'Repo X', isActive: false };
    const { service, update } = buildAdminUpdateHarness({
      project: archived,
      refRows: [{ id: 'ref-1' }],
      nameRows: [{ id: 'holder-1', name: 'REPO X' }],
    });

    const rejection = await service
      .updateProject(adminUser, archived.id, { isActive: true })
      .catch((error: unknown) => error);
    expect(rejection).toBeInstanceOf(ConflictException);
    expect((rejection as Error).message).toBe(
      'A project named "REPO X" already exists in this workspace. Rename that project first to restore "Repo X".',
    );

    await expect(
      service.updateProject(adminUser, archived.id, {
        isActive: true,
        name: 'Repo X',
      }),
    ).rejects.toThrow(/Rename that project first/);

    expect(update).not.toHaveBeenCalled();
  });

  it('restores a github project when no active project holds its name', async () => {
    const archived = { ...projectRow, name: 'Repo X', isActive: false };
    const { service, set } = buildAdminUpdateHarness({
      project: archived,
      refRows: [{ id: 'ref-1' }],
      nameRows: [],
    });

    await service.updateProject(adminUser, archived.id, { isActive: true });
    await service.updateProject(adminUser, archived.id, {
      isActive: true,
      name: 'Repo X',
    });

    expect(set).toHaveBeenNthCalledWith(
      1,
      expect.not.objectContaining({ name: expect.anything() }),
    );
    expect(set).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ isActive: true, name: 'Repo X' }),
    );
  });

  it('refuses a github restore that supplies a different name before restore handling', async () => {
    const archived = { ...projectRow, name: 'Repo X', isActive: false };
    // nameRows seed an active project holding the stored name, so a 409
    // restore-conflict here would reveal the guard ran before the 422 did.
    const { service, update } = buildAdminUpdateHarness({
      project: archived,
      refRows: [{ id: 'ref-1' }],
      nameRows: [{ id: 'holder-1', name: 'Repo X' }],
    });

    await expect(
      service.updateProject(adminUser, archived.id, {
        isActive: true,
        name: 'Different Name',
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(
      service.updateProject(adminUser, archived.id, {
        isActive: true,
        name: 'Different Name',
      }),
    ).rejects.toThrow('GitHub project names cannot be changed in GiTiempo');
    expect(update).not.toHaveBeenCalled();
  });

  it('keeps an explicitly supplied available name when restoring', async () => {
    const archived = { ...projectRow, name: 'Kesher', isActive: false };
    const { service, set } = buildAdminUpdateHarness({
      project: archived,
      nameRows: [],
    });

    await service.updateProject(adminUser, archived.id, {
      isActive: true,
      name: 'Fresh Name',
    });

    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ isActive: true, name: 'Fresh Name' }),
    );
  });

  it('refuses an explicitly supplied conflicting name when restoring', async () => {
    const archived = { ...projectRow, name: 'Occupied', isActive: false };
    const { service, update } = buildAdminUpdateHarness({
      project: archived,
      nameRows: [{ id: 'holder-1', name: 'Occupied Elsewhere' }],
    });

    await expect(
      service.updateProject(adminUser, archived.id, {
        isActive: true,
        name: 'Occupied Elsewhere',
      }),
    ).rejects.toThrow(
      'A project named "Occupied Elsewhere" already exists in this workspace.',
    );

    // Reactivation never takes the unchanged-name skip: the stored name
    // itself counts as conflicting while an active project holds it.
    await expect(
      service.updateProject(adminUser, archived.id, {
        isActive: true,
        name: 'Occupied',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(update).not.toHaveBeenCalled();
  });

  function selectLimitedRows(rows: unknown[]) {
    const limit = vi.fn().mockResolvedValue(rows);
    const forUpdate = vi.fn().mockReturnValue({ limit });
    const where = vi.fn().mockReturnValue({ limit, for: forUpdate });
    return { where, forUpdate };
  }

  it('creates a project linked to a workspace organization', async () => {
    const assignmentValues = vi.fn();
    const insertValues = vi.fn().mockReturnValue({
      returning: vi.fn().mockResolvedValue([projectRow]),
    });
    const organizationSelect = selectLimitedRows([{ id: 'org-1' }]);
    const tx = {
      execute: vi.fn(),
      insert: vi.fn((table) => {
        if (table === projects) {
          return { values: insertValues };
        }
        if (table === projectAssignments) {
          return { values: assignmentValues };
        }
        throw new Error('Unexpected insert table');
      }),
      select: vi.fn().mockImplementation(() => ({
        from: (table: unknown) =>
          table === workspaceOrganizations
            ? organizationSelect
            : selectLimitedRows([]),
      })),
    };
    const db = { transaction: vi.fn((callback) => callback(tx)) };
    const members = {
      requireRole: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);
    Object.defineProperty(service, 'findProjectResponseInWorkspace', {
      value: vi.fn().mockResolvedValue({
        ...projectResponseRow,
        organizationId: 'org-1',
        organization: {
          id: 'org-1',
          classification: 'manual',
          displayNameOverride: 'Org Alpha',
          normalizedLogin: null,
        },
      }),
    });

    const result = await service.createProject(adminUser, {
      name: 'Project',
      organizationId: 'org-1',
    });

    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org-1' }),
    );
    expect(organizationSelect.forUpdate).toHaveBeenCalledWith('update');
    expect(assignmentValues).not.toHaveBeenCalled();
    expect(result.organization).toEqual({
      id: 'org-1',
      displayName: 'Org Alpha',
      classification: 'manual',
    });
  });

  it('takes the namespace advisory lock before the organization row lock on create', async () => {
    const organizationSelect = selectLimitedRows([{ id: 'org-1' }]);
    const tx = {
      execute: vi.fn(),
      insert: vi.fn((table) => {
        if (table === projects) {
          return {
            values: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([projectRow]),
            }),
          };
        }
        throw new Error('Unexpected insert table');
      }),
      select: vi.fn().mockImplementation(() => ({
        from: (table: unknown) =>
          table === workspaceOrganizations
            ? organizationSelect
            : selectLimitedRows([]),
      })),
    };
    const db = { transaction: vi.fn((callback) => callback(tx)) };
    const members = {
      requireRole: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);
    Object.defineProperty(service, 'findProjectResponseInWorkspace', {
      value: vi.fn().mockResolvedValue(projectResponseRow),
    });

    await service.createProject(adminUser, {
      name: 'Project',
      organizationId: 'org-1',
    });

    expect(organizationSelect.forUpdate).toHaveBeenCalledWith('update');
    expect(tx.execute).toHaveBeenCalledBefore(organizationSelect.forUpdate);
  });

  it('rejects a project creation naming an unknown or cross-workspace organization', async () => {
    const tx = {
      execute: vi.fn(),
      insert: vi.fn(),
      select: vi.fn().mockImplementation(() => ({
        from: (table: unknown) =>
          table === workspaceOrganizations
            ? selectLimitedRows([])
            : selectRows([{ name: 'Taken' }]),
      })),
    };
    const db = { transaction: vi.fn((callback) => callback(tx)) };
    const members = {
      requireRole: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);

    await expect(
      service.createProject(adminUser, {
        name: 'Project',
        organizationId: 'org-other-workspace',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.insert).not.toHaveBeenCalled();
  });

  it('rejects creating a project under an archived organization', async () => {
    const organizationSelect = selectLimitedRows([
      { id: 'org-1', isArchived: true },
    ]);
    const tx = {
      execute: vi.fn(),
      insert: vi.fn(),
      select: vi.fn().mockImplementation(() => ({
        from: (table: unknown) =>
          table === workspaceOrganizations
            ? organizationSelect
            : selectLimitedRows([]),
      })),
    };
    const db = { transaction: vi.fn((callback) => callback(tx)) };
    const members = {
      requireRole: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);

    await expect(
      service.createProject(adminUser, {
        name: 'Project',
        organizationId: 'org-1',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(organizationSelect.forUpdate).toHaveBeenCalledWith('update');
    expect(tx.insert).not.toHaveBeenCalled();
  });

  it('refuses reactivating a project whose organization is archived', async () => {
    const organizationSelect = selectLimitedRows([
      { id: 'org-1', isArchived: true },
    ]);
    const archivedProject = {
      ...projectRow,
      organizationId: 'org-1',
      isActive: false,
    };
    const tx = {
      execute: vi.fn(),
      select: vi.fn().mockImplementation(() => ({
        from: (table: unknown) =>
          table === workspaceOrganizations
            ? organizationSelect
            : { where: whereRows([]) },
      })),
      update: vi.fn(),
    };
    const db = { transaction: vi.fn((callback) => callback(tx)) };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);
    Object.defineProperty(service, 'requireProjectForUpdate', {
      value: vi.fn().mockResolvedValue(archivedProject),
    });

    await expect(
      service.updateProject(adminUser, archivedProject.id, {
        isActive: true,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(organizationSelect.forUpdate).toHaveBeenCalledWith('update');
    expect(tx.update).not.toHaveBeenCalled();
  });

  it('keeps reactivating a project whose organization is still active', async () => {
    const organizationSelect = selectLimitedRows([
      { id: 'org-1', isArchived: false },
    ]);
    const archivedProject = {
      ...projectRow,
      organizationId: 'org-1',
      isActive: false,
    };
    const revivedProject = { ...archivedProject, isActive: true };
    const returning = vi.fn().mockResolvedValue([revivedProject]);
    const where = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where });
    const tx = {
      execute: vi.fn(),
      select: vi.fn().mockImplementation(() => ({
        from: (table: unknown) =>
          table === workspaceOrganizations
            ? organizationSelect
            : { where: whereRows([]) },
      })),
      update: vi.fn().mockReturnValue({ set }),
    };
    const db = { transaction: vi.fn((callback) => callback(tx)) };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);
    Object.defineProperty(service, 'requireProjectForUpdate', {
      value: vi.fn().mockResolvedValue(archivedProject),
    });
    Object.defineProperty(service, 'findProjectResponseInWorkspace', {
      value: vi.fn().mockResolvedValue({
        ...revivedProject,
        source: 'manual',
        totalSeconds: 0,
        members: [],
      }),
    });

    const result = await service.updateProject(adminUser, archivedProject.id, {
      isActive: true,
    });

    expect(organizationSelect.forUpdate).toHaveBeenCalledWith('update');
    expect(tx.execute).toHaveBeenCalledBefore(organizationSelect.forUpdate);
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ isActive: true }),
    );
    expect(result.isActive).toBe(true);
  });

  it('takes the namespace advisory lock before the organization row lock when reactivating', async () => {
    const organizationSelect = selectLimitedRows([
      { id: 'org-1', isArchived: false },
    ]);
    const archivedProject = {
      ...projectRow,
      organizationId: 'org-1',
      isActive: false,
    };
    const revivedProject = { ...archivedProject, isActive: true };
    const returning = vi.fn().mockResolvedValue([revivedProject]);
    const where = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where });
    const tx = {
      execute: vi.fn(),
      select: vi.fn().mockImplementation(() => ({
        from: (table: unknown) =>
          table === workspaceOrganizations
            ? organizationSelect
            : { where: whereRows([]) },
      })),
      update: vi.fn().mockReturnValue({ set }),
    };
    const db = { transaction: vi.fn((callback) => callback(tx)) };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);
    Object.defineProperty(service, 'requireProjectForUpdate', {
      value: vi.fn().mockResolvedValue(archivedProject),
    });
    Object.defineProperty(service, 'findProjectResponseInWorkspace', {
      value: vi.fn().mockResolvedValue({
        ...revivedProject,
        source: 'manual',
        totalSeconds: 0,
        members: [],
      }),
    });

    await service.updateProject(adminUser, archivedProject.id, {
      isActive: true,
    });

    expect(organizationSelect.forUpdate).toHaveBeenCalledWith('update');
    expect(tx.execute).toHaveBeenCalledBefore(organizationSelect.forUpdate);
  });

  it('locks the project row before deciding whether an update reactivates', async () => {
    const limit = vi.fn().mockResolvedValue([projectRow]);
    const forUpdate = vi.fn().mockReturnValue({ limit });
    const where = vi.fn().mockReturnValue({ for: forUpdate });
    const from = vi.fn().mockReturnValue({ where });
    const returning = vi.fn().mockResolvedValue([{ ...projectRow }]);
    const updateWhere = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where: updateWhere });
    const update = vi.fn().mockReturnValue({ set });
    const tx = {
      execute: vi.fn(),
      select: vi.fn().mockReturnValue({ from }),
      update,
    };
    const db = { transaction: vi.fn((callback) => callback(tx)) };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);
    Object.defineProperty(service, 'findProjectResponseInWorkspace', {
      value: vi.fn().mockResolvedValue(projectResponseRow),
    });

    const result = await service.updateProject(adminUser, projectRow.id, {
      isActive: true,
    });

    expect(forUpdate).toHaveBeenCalledWith('update');
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ isActive: true }),
    );
    expect(result.isActive).toBe(true);
  });

  it('auto-assigns a PM to a project created by that PM', async () => {
    const assignmentValues = vi.fn().mockResolvedValue(undefined);
    const tx = {
      execute: vi.fn(),
      insert: vi.fn((table) => {
        if (table === projects) {
          return {
            values: vi.fn().mockReturnValue({
              returning: vi.fn().mockResolvedValue([projectRow]),
            }),
          };
        }
        if (table === projectAssignments) {
          return { values: assignmentValues };
        }
        throw new Error('Unexpected insert table');
      }),
      select: vi.fn().mockReturnValue(selectRows([])),
    };
    const db = {
      transaction: vi.fn((callback) => callback(tx)),
      select: vi.fn().mockReturnValue(selectRows([projectResponseRow])),
    };
    const members = {
      requireRole: vi.fn().mockResolvedValue({ role: 'pm' }),
    };
    const service = new ProjectsService(db as never, members as never);

    const result = await service.createProject(pmUser, { name: 'Project' });

    expect(result.id).toBe(projectRow.id);
    expect(result.totalSeconds).toBe(0);
    expect(result.defaultBillableForTasks).toBe(true);
    expect(result.members).toHaveLength(1);
    expect(result.members[0]?.userId).toBe(
      '00000000-0000-4000-8000-000000000001',
    );
    expect(assignmentValues).toHaveBeenCalledWith({
      workspaceId: pmUser.workspaceId,
      projectId: projectRow.id,
      userId: pmUser.sub,
      assignedBy: pmUser.sub,
    });
  });

  it('stores explicit project billable defaults on create', async () => {
    const createdRow = { ...projectRow, defaultBillableForTasks: false };
    const returning = vi.fn().mockResolvedValue([createdRow]);
    const values = vi.fn().mockReturnValue({ returning });
    const tx = {
      execute: vi.fn(),
      insert: vi.fn().mockReturnValue({ values }),
      select: vi.fn().mockReturnValue(selectRows([])),
    };
    const db = {
      insert: vi.fn(),
      transaction: vi.fn((callback) => callback(tx)),
      select: vi.fn().mockReturnValue(
        selectRows([
          {
            ...projectResponseRow,
            defaultBillableForTasks: false,
          },
        ]),
      ),
    };
    const members = {
      requireRole: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);

    const result = await service.createProject(adminUser, {
      name: 'Project',
      defaultBillableForTasks: false,
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        defaultBillableForTasks: false,
      }),
    );
    expect(result.defaultBillableForTasks).toBe(false);
  });

  it('rejects assignment targets with admin role', async () => {
    const tx = {
      execute: vi.fn(),
      select: vi
        .fn()
        .mockReturnValueOnce(selectRows([projectRow]))
        .mockReturnValueOnce(selectRows([{ role: 'admin' }])),
    };
    const db = { transaction: vi.fn((callback) => callback(tx)) };
    const members = { requireAdmin: vi.fn().mockResolvedValue(undefined) };
    const service = new ProjectsService(db as never, members as never);

    await expect(
      service.createAssignment(adminUser, projectRow.id, { userId: 'admin-2' }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('rejects duplicate assignments before insert', async () => {
    const tx = {
      execute: vi.fn(),
      select: vi
        .fn()
        .mockReturnValueOnce(selectRows([projectRow]))
        .mockReturnValueOnce(selectRows([{ role: 'member' }]))
        .mockReturnValueOnce(selectRows([{ id: 'assignment-1' }])),
    };
    const db = { transaction: vi.fn((callback) => callback(tx)) };
    const members = { requireAdmin: vi.fn().mockResolvedValue(undefined) };
    const service = new ProjectsService(db as never, members as never);

    await expect(
      service.createAssignment(adminUser, projectRow.id, { userId: 'user-2' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects PM project metadata and active state updates', async () => {
    const update = vi.fn();
    const tx = { update };
    const db = { transaction: vi.fn((callback) => callback(tx)), update };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'pm' }),
    };
    const service = new ProjectsService(db as never, members as never);
    vi.spyOn(service, 'requireVisibleProject').mockResolvedValue(projectRow);

    await expect(
      service.updateProject(pmUser, projectRow.id, { name: 'New name' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.updateProject(pmUser, projectRow.id, { isActive: false }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.update).not.toHaveBeenCalled();
  });

  it('keeps project-not-found replies for non-admins who cannot see the project', async () => {
    const update = vi.fn();
    const tx = { update };
    const db = { transaction: vi.fn((callback) => callback(tx)), update };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'pm' }),
    };
    const service = new ProjectsService(db as never, members as never);
    // Own-time participation on an external project is not project visibility,
    // so the same 404 applies to such members.
    vi.spyOn(service, 'requireVisibleProject').mockRejectedValue(
      new NotFoundException('Project not found'),
    );

    await expect(
      service.updateProject(pmUser, projectRow.id, { name: 'New name' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.updateProject(memberUser, projectRow.id, { isActive: false }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.update).not.toHaveBeenCalled();
  });

  it('rejects member project updates with forbidden', async () => {
    const update = vi.fn();
    const tx = { update };
    const db = { transaction: vi.fn((callback) => callback(tx)), update };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'member' }),
    };
    const service = new ProjectsService(db as never, members as never);
    vi.spyOn(service, 'requireVisibleProject').mockResolvedValue(projectRow);

    await expect(
      service.updateProject(memberUser, projectRow.id, { name: 'New name' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.update).not.toHaveBeenCalled();
  });

  it('applies admin updates to an archived project', async () => {
    const archived = { ...projectRow, isActive: false };
    const { service, set } = buildAdminUpdateHarness({ project: archived });

    const result = await service.updateProject(adminUser, archived.id, {
      description: 'Archived edit',
    });

    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'Archived edit' }),
    );
    expect(result.isActive).toBe(false);
  });

  it('rejects a PM billable backfill request', async () => {
    const update = vi.fn();
    const tx = { update, select: vi.fn() };
    const db = { transaction: vi.fn((callback) => callback(tx)), update };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'pm' }),
    };
    const service = new ProjectsService(db as never, members as never);
    vi.spyOn(service, 'requireVisibleProject').mockResolvedValue(projectRow);

    await expect(
      service.backfillBillableDefault(pmUser, projectRow.id, {
        updateTasks: true,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.update).not.toHaveBeenCalled();
  });

  it('allows admins to archive and unarchive with single-field updates', async () => {
    const archivedRow = { ...projectRow, isActive: false };
    const unarchivedRow = { ...projectRow, isActive: true };
    const returning = vi
      .fn()
      .mockResolvedValueOnce([archivedRow])
      .mockResolvedValueOnce([unarchivedRow]);
    const where = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where });
    const timeEntriesUpdate = updateRowCount(1);
    const tx = {
      execute: vi.fn(),
      select: vi.fn().mockReturnValue(selectRows([])),
      update: vi.fn((table: unknown) =>
        table === timeEntries ? timeEntriesUpdate.query : { set },
      ),
    };
    const db = { transaction: vi.fn((callback) => callback(tx)) };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);
    Object.defineProperty(service, 'requireProjectInWorkspace', {
      value: vi.fn().mockResolvedValue(projectRow),
    });
    Object.defineProperty(service, 'findProjectResponseInWorkspace', {
      value: vi
        .fn()
        .mockResolvedValueOnce({
          ...archivedRow,
          source: 'manual',
          totalSeconds: 0,
          members: [],
        })
        .mockResolvedValueOnce({
          ...unarchivedRow,
          source: 'manual',
          totalSeconds: 0,
          members: [],
        }),
    });

    const archived = await service.updateProject(adminUser, projectRow.id, {
      isActive: false,
    });
    const unarchived = await service.updateProject(adminUser, projectRow.id, {
      isActive: true,
    });

    expect(archived.isActive).toBe(false);
    expect(archived.totalSeconds).toBe(0);
    expect(unarchived.isActive).toBe(true);
    expect(unarchived.totalSeconds).toBe(0);
    expect(set).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ isActive: false }),
    );
    expect(set).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ isActive: true }),
    );
    expect(tx.update).toHaveBeenCalledWith(timeEntries);
    expect(timeEntriesUpdate.set).toHaveBeenCalledTimes(1);
    expect(timeEntriesUpdate.from).toHaveBeenCalledWith(tasks);
    expect(timeEntriesUpdate.where).toHaveBeenCalledTimes(1);
  });

  it('saves project billable defaults without backfilling downstream rows', async () => {
    const updatedRow = { ...projectRow, defaultBillableForTasks: false };
    const returning = vi.fn().mockResolvedValue([updatedRow]);
    const where = vi.fn().mockReturnValue({ returning });
    const set = vi.fn().mockReturnValue({ where });
    const tx = { update: vi.fn().mockReturnValue({ set }) };
    const db = { transaction: vi.fn((callback) => callback(tx)) };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);
    Object.defineProperty(service, 'requireProjectInWorkspace', {
      value: vi.fn().mockResolvedValue(projectRow),
    });
    Object.defineProperty(service, 'findProjectResponseInWorkspace', {
      value: vi.fn().mockResolvedValue({
        ...projectResponseRow,
        defaultBillableForTasks: false,
      }),
    });

    const result = await service.updateProject(adminUser, projectRow.id, {
      defaultBillableForTasks: false,
    });

    expect(result.defaultBillableForTasks).toBe(false);
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({
        defaultBillableForTasks: false,
      }),
    );
  });

  it('backfills selected project downstream billable defaults', async () => {
    const taskUpdate = updateRowCount(2);
    const timeEntryUpdate = updateRowCount(1);
    const lock = vi
      .fn()
      .mockResolvedValue([{ defaultBillableForTasks: false }]);
    const from = vi
      .fn()
      .mockReturnValue({ where: vi.fn().mockReturnValue({ for: lock }) });
    const tx = {
      execute: vi.fn(),
      select: vi.fn().mockReturnValue({ from }),
      update: vi
        .fn()
        .mockReturnValueOnce(taskUpdate.query)
        .mockReturnValueOnce(timeEntryUpdate.query),
    };
    const db = { transaction: vi.fn((callback) => callback(tx)) };
    const members = {
      requireRole: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);
    Object.defineProperty(service, 'requireProjectForUpdate', {
      value: vi.fn().mockResolvedValue(projectRow),
    });

    const result = await service.backfillBillableDefault(
      adminUser,
      projectRow.id,
      { updateTasks: true, updateTimeEntries: true },
    );

    expect(result).toEqual({ tasksUpdated: 2, timeEntriesUpdated: 1 });
    expect(from).toHaveBeenCalledWith(projects);
    expect(lock).toHaveBeenCalledWith('no key update');
    expect(lock).toHaveBeenCalledBefore(tx.update);
    expect(tx.update).toHaveBeenNthCalledWith(1, tasks);
    expect(taskUpdate.set).toHaveBeenCalledWith(
      expect.objectContaining({ defaultBillableForTimeEntries: false }),
    );
    expect(taskUpdate.where).toHaveBeenCalledOnce();
    expect(tx.update).toHaveBeenNthCalledWith(2, timeEntries);
    expect(timeEntryUpdate.set).toHaveBeenCalledWith(
      expect.objectContaining({ isBillable: false }),
    );
    expect(timeEntryUpdate.from).toHaveBeenCalledWith(tasks);
    expect(timeEntryUpdate.where).toHaveBeenCalledOnce();
  });

  it('returns the updated task count from the tasks billable backfill', async () => {
    const updatedAt = new Date('2026-01-02T00:00:00.000Z');
    const taskUpdate = updateRowCount(2);
    const db = { update: vi.fn().mockReturnValue(taskUpdate.query) };
    const service = new ProjectsService(
      {} as never,
      {} as never,
    ) as unknown as ProjectBackfillTestHarness;

    const result = await service.updateProjectTasksBillableDefault(
      db,
      adminUser.workspaceId,
      projectRow.id,
      false,
      updatedAt,
    );

    expect(result).toBe(2);
    expect(db.update).toHaveBeenCalledWith(tasks);
    expect(taskUpdate.set).toHaveBeenCalledWith({
      defaultBillableForTimeEntries: false,
      updatedAt,
    });
    expect(taskUpdate.where).toHaveBeenCalledOnce();
  });

  it('returns the updated entry count from the time entry billable backfill', async () => {
    const updatedAt = new Date('2026-01-02T00:00:00.000Z');
    const timeEntryUpdate = updateRowCount(1);
    const db = { update: vi.fn().mockReturnValue(timeEntryUpdate.query) };
    const service = new ProjectsService(
      {} as never,
      {} as never,
    ) as unknown as ProjectBackfillTestHarness;

    const result = await service.updateProjectTimeEntriesBillableDefault(
      db,
      adminUser.workspaceId,
      projectRow.id,
      false,
      updatedAt,
    );

    expect(result).toBe(1);
    expect(db.update).toHaveBeenCalledWith(timeEntries);
    expect(timeEntryUpdate.set).toHaveBeenCalledWith({
      isBillable: false,
      updatedAt,
    });
    expect(timeEntryUpdate.from).toHaveBeenCalledWith(tasks);
    expect(timeEntryUpdate.where).toHaveBeenCalledOnce();
  });

  it('uses the provided selector when checking project visibility', async () => {
    const db = { select: vi.fn() };
    const tx = {
      execute: vi.fn(),
      select: vi
        .fn()
        .mockReturnValue(selectJoinedRows([{ project: projectRow }])),
    };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'pm' }),
    };
    const service = new ProjectsService(db as never, members as never);

    const result = await service.requireVisibleProject(
      pmUser,
      projectRow.id,
      tx as never,
    );

    expect(tx.select).toHaveBeenCalledOnce();
    expect(db.select).not.toHaveBeenCalled();
    expect(result).toEqual(projectRow);
  });

  it('uses UTC ISO-week and month starts for my tracked-hour summary', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-17T12:34:56.000Z'));
    const visibleWhere = vi.fn().mockResolvedValue([{ value: 4 }]);
    const visibleFrom = vi.fn().mockReturnValue({
      leftJoin: vi.fn().mockReturnValue({ where: visibleWhere }),
    });
    const hoursWhere = vi
      .fn()
      .mockResolvedValue([{ trackedHoursWeek: 2, trackedHoursMonth: '5.5' }]);
    const hoursFrom = vi.fn().mockReturnValue({ where: hoursWhere });
    const select = vi
      .fn()
      .mockReturnValueOnce({ from: visibleFrom })
      .mockReturnValueOnce({ from: hoursFrom });
    const db = { select };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);

    const result = await service.getMySummary(adminUser);

    expect(result).toEqual({
      visibleProjects: 4,
      trackedHoursWeek: 2,
      trackedHoursMonth: 5.5,
    });
    expect(collectDateParams(select.mock.calls[1]?.[0])).toEqual([
      '2026-05-11T00:00:00.000Z',
      '2026-05-01T00:00:00.000Z',
    ]);
    expect(collectDateParams(hoursWhere.mock.calls[0]?.[0])).toEqual([
      '2026-05-01T00:00:00.000Z',
      '2026-05-17T12:34:56.000Z',
    ]);
  });

  it('returns an active project detail without existing records', async () => {
    const { select } = selectProjectDetailRows([
      [projects, [projectResponseRow]],
      [tasks, []],
      [timeEntries, []],
    ]);
    const db = { select };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);

    const detail = await service.getProject(adminUser, projectRow.id);

    expect(detail.hasExistingTasks).toBe(false);
    expect(detail.hasExistingTimeEntries).toBe(false);
    expect(detail.providerSummary).toEqual({
      source: 'manual',
      externalType: null,
      externalKey: null,
      externalUrl: null,
    });
    expect(detail.trackedSummary).toEqual({
      totalSeconds: 0,
      billableSeconds: 0,
      billableShare: null,
      lastActivityAt: null,
    });
  });

  it('reports existing records for an archived project detail to an admin', async () => {
    const archivedProject = { ...projectResponseRow, isActive: false };
    const { select, selectedTables } = selectProjectDetailRows([
      [projects, [archivedProject]],
      [
        tasks,
        [{ id: 'task-1', workspaceId: 'workspace-1', projectId: 'project-1' }],
      ],
      [
        timeEntries,
        [
          {
            id: 'entry-1',
            taskId: 'task-1',
            workspaceId: 'workspace-1',
            totalSeconds: 7200,
            billableSeconds: 3600,
            lastActivityAt: new Date('2026-01-05T10:00:00.000Z'),
          },
        ],
      ],
    ]);
    const db = { select };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);

    const detail = await service.getProject(adminUser, projectRow.id);

    expect(detail.hasExistingTasks).toBe(true);
    expect(detail.hasExistingTimeEntries).toBe(true);
    expect(detail.isActive).toBe(false);
    expect(detail.trackedSummary).toEqual({
      totalSeconds: 7200,
      billableSeconds: 3600,
      billableShare: 0.5,
      lastActivityAt: '2026-01-05T10:00:00.000Z',
    });
    expect(selectedTables).toContain(tasks);
    expect(selectedTables).toContain(timeEntries);
  });

  it('reports tasks with no time entries in the project detail', async () => {
    const { select } = selectProjectDetailRows([
      [projects, [projectResponseRow]],
      [
        tasks,
        [{ id: 'task-1', workspaceId: 'workspace-1', projectId: 'project-1' }],
      ],
      [timeEntries, []],
    ]);
    const db = { select };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);

    const detail = await service.getProject(adminUser, projectRow.id);

    expect(detail.hasExistingTasks).toBe(true);
    expect(detail.hasExistingTimeEntries).toBe(false);
  });

  it('reports time entries with no independent tasks in the project detail', async () => {
    const { select } = selectProjectDetailRows([
      [projects, [projectResponseRow]],
      [tasks, []],
      [
        timeEntries,
        [{ id: 'entry-1', taskId: 'task-1', workspaceId: 'workspace-1' }],
      ],
    ]);
    const db = { select };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'admin' }),
    };
    const service = new ProjectsService(db as never, members as never);

    const detail = await service.getProject(adminUser, projectRow.id);

    expect(detail.hasExistingTasks).toBe(false);
    expect(detail.hasExistingTimeEntries).toBe(true);
  });

  it('leaves the record indicators out of an own-time project detail', async () => {
    const externalProject = {
      ...projectRow,
      trackingMode: 'external-reference' as const,
      source: 'manual',
      referenceProvenance: null,
      totalSeconds: 0,
      members: [],
    };
    const { select } = selectProjectDetailRows([
      [projects, [externalProject]],
      [projectAssignments, []],
      [
        timeEntries,
        [{ id: 'entry-1', taskId: 'task-1', workspaceId: 'workspace-1' }],
      ],
    ]);
    const db = { select };
    const members = {
      requireActiveMembership: vi.fn().mockResolvedValue({ role: 'member' }),
    };
    const service = new ProjectsService(db as never, members as never);

    const detail = await service.getProject(memberUser, projectRow.id);

    expect(detail.accessScope).toBe('own-time');
    expect(detail).not.toHaveProperty('hasExistingTasks');
    expect(detail).not.toHaveProperty('hasExistingTimeEntries');
    expect(detail.trackedSummary).toEqual({
      totalSeconds: 0,
      billableSeconds: 0,
      billableShare: null,
      lastActivityAt: null,
    });
  });
});
