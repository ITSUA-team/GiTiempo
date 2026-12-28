import { describe, expect, it } from 'vitest';

import {
  archiveOrganizationResponseSchema,
  convertToAllowedResponseSchema,
  createOrganizationRequestSchema,
  deleteOrganizationResponseSchema,
  organizationSummarySchema,
  organizationsListQuerySchema,
  organizationsListResponseSchema,
  renameOrganizationRequestSchema,
  unarchiveOrganizationResponseSchema,
} from './organizations.js';

const baseSummary = {
  activeProjectCount: 3,
  activeTaskCount: 7,
  inactiveTaskCount: 4,
  avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
  canonicalLogin: 'acme-corp',
  classification: 'allowed',
  createdAt: '2026-04-01T10:00:00.000Z',
  displayName: 'Acme Corp',
  id: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9001',
  isArchived: false,
  projectCount: 5,
  runningTimeEntryCount: 1,
  updatedAt: '2026-05-01T10:00:00.000Z',
};

describe('organizationSummarySchema', () => {
  it('accepts a GitHub-linked organization summary', () => {
    const result = organizationSummarySchema.parse(baseSummary);

    expect(result.displayName).toBe('Acme Corp');
    expect(result.classification).toBe('allowed');
    expect(result.canonicalLogin).toBe('acme-corp');
    expect(result.isArchived).toBe(false);
  });

  it('accepts a manual organization without login or avatar', () => {
    const result = organizationSummarySchema.parse({
      ...baseSummary,
      avatarUrl: null,
      canonicalLogin: null,
      classification: 'manual',
    });

    expect(result.canonicalLogin).toBeNull();
    expect(result.avatarUrl).toBeNull();
    expect(result.classification).toBe('manual');
  });

  it('rejects an unknown classification', () => {
    const result = organizationSummarySchema.safeParse({
      ...baseSummary,
      classification: 'partner',
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['classification']);
  });

  it('rejects negative or fractional project counts', () => {
    const negative = organizationSummarySchema.safeParse({
      ...baseSummary,
      activeProjectCount: -1,
    });
    const fractional = organizationSummarySchema.safeParse({
      ...baseSummary,
      projectCount: 1.5,
    });

    expect(negative.success).toBe(false);
    expect(negative.error?.issues[0]?.path).toEqual(['activeProjectCount']);
    expect(fractional.success).toBe(false);
    expect(fractional.error?.issues[0]?.path).toEqual(['projectCount']);
  });

  it('rejects negative or fractional cascade-preview counts', () => {
    const negativeTask = organizationSummarySchema.safeParse({
      ...baseSummary,
      activeTaskCount: -2,
    });
    const fractionalEntry = organizationSummarySchema.safeParse({
      ...baseSummary,
      runningTimeEntryCount: 0.5,
    });

    expect(negativeTask.success).toBe(false);
    expect(negativeTask.error?.issues[0]?.path).toEqual(['activeTaskCount']);
    expect(fractionalEntry.success).toBe(false);
    expect(fractionalEntry.error?.issues[0]?.path).toEqual([
      'runningTimeEntryCount',
    ]);
  });

  it('accepts zero cascade-preview counts for empty organizations', () => {
    const result = organizationSummarySchema.parse({
      ...baseSummary,
      activeTaskCount: 0,
      inactiveTaskCount: 0,
      runningTimeEntryCount: 0,
    });

    expect(result.activeTaskCount).toBe(0);
    expect(result.inactiveTaskCount).toBe(0);
    expect(result.runningTimeEntryCount).toBe(0);
  });

  it('accepts legacy summaries without an inactive task count', () => {
    const legacy: Partial<typeof baseSummary> = { ...baseSummary };
    delete legacy.inactiveTaskCount;
    expect(organizationSummarySchema.parse(legacy)).not.toHaveProperty('inactiveTaskCount');
    expect(organizationsListResponseSchema.parse({ data: [legacy] }).data[0])
      .not.toHaveProperty('inactiveTaskCount');
    expect(archiveOrganizationResponseSchema.parse({
      organization: legacy,
      affectedProjects: 0,
      affectedTasks: 0,
      stoppedRunningEntries: 0,
    }).organization).not.toHaveProperty('inactiveTaskCount');
  });

  it.each([-1, 1.5, '0', null])('rejects invalid inactive task count %s', (count) => {
    expect(organizationSummarySchema.safeParse({ ...baseSummary, inactiveTaskCount: count }).success)
      .toBe(false);
  });

  it('rejects a malformed avatar URL', () => {
    const result = organizationSummarySchema.safeParse({
      ...baseSummary,
      avatarUrl: 'not-a-url',
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['avatarUrl']);
  });
});

describe('organizationsListResponseSchema', () => {
  it('wraps summaries in the data envelope', () => {
    const result = organizationsListResponseSchema.parse({
      data: [baseSummary],
    });

    expect(result.data).toHaveLength(1);
    expect(result.data[0]?.id).toBe(baseSummary.id);
  });

  it('accepts an empty collection', () => {
    const result = organizationsListResponseSchema.parse({ data: [] });

    expect(result.data).toEqual([]);
  });

  it('rejects a bare array without the data envelope', () => {
    const result = organizationsListResponseSchema.safeParse([baseSummary]);

    expect(result.success).toBe(false);
  });
});

describe('organizationsListQuerySchema', () => {
  it('defaults to including archived organizations', () => {
    const result = organizationsListQuerySchema.parse({});

    expect(result.includeArchived).toBe(true);
    expect(result.search).toBeUndefined();
    expect(result.sort).toBeUndefined();
    expect(result.classification).toBeUndefined();
    expect(result.archived).toBeUndefined();
  });

  it('accepts string booleans from query parameters', () => {
    expect(organizationsListQuerySchema.parse({ includeArchived: 'false' }))
      .toEqual({ includeArchived: false });
    expect(organizationsListQuerySchema.parse({ archived: 'true' }))
      .toEqual({ archived: true, includeArchived: true });
    expect(organizationsListQuerySchema.parse({ archived: 'false', includeArchived: 'true' }))
      .toEqual({ archived: false, includeArchived: true });
  });

  it('accepts search, sort, and classification filters', () => {
    const result = organizationsListQuerySchema.parse({
      search: 'acme',
      sort: 'projectCount',
      classification: 'external',
    });

    expect(result.search).toBe('acme');
    expect(result.sort).toBe('projectCount');
    expect(result.classification).toBe('external');
  });

  it('rejects an unknown sort key or classification', () => {
    expect(organizationsListQuerySchema.safeParse({ sort: 'login' }).success)
      .toBe(false);
    expect(organizationsListQuerySchema.safeParse({ classification: 'partner' }).success)
      .toBe(false);
  });

  it('rejects unknown fields', () => {
    expect(organizationsListQuerySchema.safeParse({ q: 'acme' }).success)
      .toBe(false);
  });
});

describe('createOrganizationRequestSchema', () => {
  it('accepts a display name within bounds', () => {
    const result = createOrganizationRequestSchema.parse({
      displayName: 'Acme Corp',
    });

    expect(result.displayName).toBe('Acme Corp');
  });

  it('accepts 100-character names', () => {
    const result = createOrganizationRequestSchema.parse({
      displayName: 'y'.repeat(100),
    });

    expect(result.displayName).toHaveLength(100);
  });

  it('rejects an empty display name', () => {
    const result = createOrganizationRequestSchema.safeParse({
      displayName: '',
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['displayName']);
  });

  it('rejects display names longer than 100 characters', () => {
    const result = createOrganizationRequestSchema.safeParse({
      displayName: 'y'.repeat(101),
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['displayName']);
  });

  it('rejects unknown fields', () => {
    const result = createOrganizationRequestSchema.safeParse({
      displayName: 'Acme Corp',
      organizationLogin: 'acme-corp',
    });

    expect(result.success).toBe(false);
  });
});

describe('renameOrganizationRequestSchema', () => {
  it('accepts a display name override', () => {
    const result = renameOrganizationRequestSchema.parse({
      displayName: 'Acme Renamed',
    });

    expect(result.displayName).toBe('Acme Renamed');
  });

  it('rejects an empty display name', () => {
    const result = renameOrganizationRequestSchema.safeParse({
      displayName: '',
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['displayName']);
  });
});

describe('archiveOrganizationResponseSchema', () => {
  it('parses the archived summary with cascade counts', () => {
    const result = archiveOrganizationResponseSchema.parse({
      organization: {
        ...baseSummary,
        isArchived: true,
      },
      affectedProjects: 2,
      affectedTasks: 7,
      stoppedRunningEntries: 1,
    });

    expect(result.organization.isArchived).toBe(true);
    expect(result.affectedProjects).toBe(2);
    expect(result.affectedTasks).toBe(7);
    expect(result.stoppedRunningEntries).toBe(1);
  });

  it('reports zero closed entries for archived organizations without timers', () => {
    const result = archiveOrganizationResponseSchema.parse({
      organization: baseSummary,
      affectedProjects: 0,
      affectedTasks: 0,
      stoppedRunningEntries: 0,
    });

    expect(result.stoppedRunningEntries).toBe(0);
  });

  it('rejects negative affected counts', () => {
    const result = archiveOrganizationResponseSchema.safeParse({
      organization: baseSummary,
      affectedProjects: -1,
      affectedTasks: 0,
      stoppedRunningEntries: 0,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['affectedProjects']);
  });
});

describe('unarchiveOrganizationResponseSchema', () => {
  const response = {
    organization: { ...baseSummary, inactiveTaskCount: 0 },
    affectedProjects: 2,
    affectedTasks: 4,
    renamedProjects: [{
      projectId: '018f08cc-7f7f-7f7f-8f8f-9f9f9f9f9002',
      oldName: 'Atlas',
      newName: 'Atlas (2)',
    }],
  };

  it('parses counts and exact rename records', () => {
    expect(unarchiveOrganizationResponseSchema.parse(response)).toEqual(response);
  });

  it('accepts a zero-change response', () => {
    expect(unarchiveOrganizationResponseSchema.parse({
      ...response,
      affectedProjects: 0,
      affectedTasks: 0,
      renamedProjects: [],
    }).renamedProjects).toEqual([]);
  });

  it('requires the inactive task count in the restored summary', () => {
    const legacy: Partial<typeof response.organization> = { ...response.organization };
    delete legacy.inactiveTaskCount;
    expect(unarchiveOrganizationResponseSchema.safeParse({ ...response, organization: legacy }).success)
      .toBe(false);
  });

  it.each([-1, 1.5, '0', null])('rejects invalid transition and preview counts %s', (count) => {
    expect(unarchiveOrganizationResponseSchema.safeParse({ ...response, affectedProjects: count }).success).toBe(false);
    expect(unarchiveOrganizationResponseSchema.safeParse({ ...response, affectedTasks: count }).success).toBe(false);
    expect(unarchiveOrganizationResponseSchema.safeParse({
      ...response, organization: { ...response.organization, inactiveTaskCount: count },
    }).success).toBe(false);
  });

  it.each([
    { projectId: 'not-a-uuid', oldName: 'Atlas', newName: 'Atlas (2)' },
    { projectId: response.renamedProjects[0]!.projectId, oldName: 'Atlas' },
    { projectId: response.renamedProjects[0]!.projectId, oldName: 5, newName: 'Atlas (2)' },
  ])('rejects an invalid rename record %#', (record) => {
    expect(unarchiveOrganizationResponseSchema.safeParse({ ...response, renamedProjects: [record] }).success)
      .toBe(false);
  });
});

describe('deleteOrganizationResponseSchema', () => {
  it('parses permanent-deletion counts', () => {
    const result = deleteOrganizationResponseSchema.parse({
      deletedProjects: 3,
      deletedTasks: 12,
      deletedTimeEntries: 40,
    });

    expect(result.deletedProjects).toBe(3);
    expect(result.deletedTasks).toBe(12);
    expect(result.deletedTimeEntries).toBe(40);
  });

  it('rejects negative deletion counts', () => {
    const result = deleteOrganizationResponseSchema.safeParse({
      deletedProjects: 0,
      deletedTasks: -3,
      deletedTimeEntries: 0,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['deletedTasks']);
  });
});

describe('convertToAllowedResponseSchema', () => {
  const installationSetup = {
    installationUrl:
      'https://github.com/apps/controlled-app/installations/new?state=abc123',
    state: 'a'.repeat(43),
    expiresAt: '2026-05-02T12:00:00.000Z',
  };

  it('carries the installation setup payload for the existing setup flow', () => {
    const result = convertToAllowedResponseSchema.parse({
      organization: {
        ...baseSummary,
        classification: 'external',
      },
      installationSetup,
    });

    expect(result.organization.classification).toBe('external');
    expect(result.installationSetup?.state).toBe(installationSetup.state);
    expect(result.installationSetup?.installationUrl).toBe(
      installationSetup.installationUrl,
    );
    expect(result.installationSetup?.expiresAt).toBe(
      installationSetup.expiresAt,
    );
    expect(result.installationSetup?.existingInstallationId).toBeUndefined();
  });

  it('carries the reusable existing installation id when one exists', () => {
    const result = convertToAllowedResponseSchema.parse({
      organization: {
        ...baseSummary,
        classification: 'external',
      },
      installationSetup: {
        ...installationSetup,
        existingInstallationId: '420',
      },
    });

    expect(result.installationSetup?.existingInstallationId).toBe('420');
  });

  it('reports no setup payload when the organization is already allowed', () => {
    const result = convertToAllowedResponseSchema.parse({
      organization: baseSummary,
      installationSetup: null,
    });

    expect(result.installationSetup).toBeNull();
  });

  it('requires the installationSetup envelope', () => {
    const result = convertToAllowedResponseSchema.safeParse({
      organization: baseSummary,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['installationSetup']);
  });

  it('rejects a setup payload that drifts from the installation setup flow', () => {
    const result = convertToAllowedResponseSchema.safeParse({
      organization: baseSummary,
      installationSetup: {
        installationId: '45123456',
        setupUrl: 'https://github.com/organizations/acme-corp/installations/new',
      },
    });

    expect(result.success).toBe(false);
  });
});
