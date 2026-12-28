import { z } from 'zod';

import {
  githubInstallationSetupResponseSchema,
  type GitHubInstallationSetupResponse,
} from './github-installations.js';
import { optionalSearchSchema } from './common.js';

export const organizationClassificationSchema = z.enum([
  'allowed',
  'external',
  'manual',
]);

export const organizationSummarySchema = z.object({
  id: z.uuid(),
  displayName: z.string(),
  canonicalLogin: z.string().nullable(),
  classification: organizationClassificationSchema,
  isArchived: z.boolean(),
  projectCount: z.number().int().min(0),
  activeProjectCount: z.number().int().min(0),
  // Archive-cascade previews so the confirmation dialog can show the impact
  // before archiving: activeTaskCount mirrors affectedTasks (active tasks
  // under every project of the organization, archived projects included) and
  // runningTimeEntryCount mirrors stoppedRunningEntries (open-ended
  // time entries, running = ended_at still null).
  activeTaskCount: z.number().int().min(0),
  inactiveTaskCount: z.number().int().min(0).optional(),
  runningTimeEntryCount: z.number().int().min(0),
  avatarUrl: z.string().url().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const organizationsListResponseSchema = z.object({
  data: z.array(organizationSummarySchema),
});

export const organizationListSortSchema = z.enum([
  'name',
  'projectCount',
  'createdAt',
]);

const booleanQueryValueSchema = z.preprocess((value) => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}, z.boolean());

export const organizationsListQuerySchema = z
  .object({
    includeArchived: booleanQueryValueSchema.optional().default(true),
    search: optionalSearchSchema,
    sort: organizationListSortSchema.optional(),
    classification: organizationClassificationSchema.optional(),
    archived: booleanQueryValueSchema.optional(),
  })
  .strict();

export const createOrganizationRequestSchema = z
  .object({
    displayName: z.string().min(1).max(100),
  })
  .strict();

export const renameOrganizationRequestSchema = z
  .object({
    displayName: z.string().min(1).max(100),
  })
  .strict();

export const archiveOrganizationResponseSchema = z.object({
  organization: organizationSummarySchema,
  affectedProjects: z.number().int().min(0),
  affectedTasks: z.number().int().min(0),
  stoppedRunningEntries: z.number().int().min(0),
});

export const unarchiveOrganizationResponseSchema = z.object({
  organization: organizationSummarySchema.extend({
    inactiveTaskCount: z.number().int().min(0),
  }),
  affectedProjects: z.number().int().min(0),
  affectedTasks: z.number().int().min(0),
  renamedProjects: z.array(z.object({
    projectId: z.uuid(),
    oldName: z.string(),
    newName: z.string(),
  })),
});

export const deleteOrganizationResponseSchema = z.object({
  deletedProjects: z.number().int().min(0),
  deletedTasks: z.number().int().min(0),
  deletedTimeEntries: z.number().int().min(0),
});

/** Installation setup payload for the existing GitHub App flow; null when
 * the organization is already installed or was already allowed. The shape is
 * the `GithubInstallationsService.setup()` response so the admin can resume
 * that flow verbatim. */
export const organizationInstallationSetupSchema =
  githubInstallationSetupResponseSchema;

export const convertToAllowedResponseSchema = z.object({
  organization: organizationSummarySchema,
  installationSetup: organizationInstallationSetupSchema.nullable(),
});

export const organizationIdQuerySchema = z
  .union([z.uuid(), z.literal('none')])
  .optional();

export type OrganizationClassification = z.infer<
  typeof organizationClassificationSchema
>;
export type OrganizationSummary = z.infer<typeof organizationSummarySchema>;
export type OrganizationsListResponse = z.infer<
  typeof organizationsListResponseSchema
>;
export type OrganizationListSort = z.infer<typeof organizationListSortSchema>;
export type OrganizationsListQuery = z.infer<
  typeof organizationsListQuerySchema
>;
export type CreateOrganizationInput = z.infer<
  typeof createOrganizationRequestSchema
>;
export type RenameOrganizationInput = z.infer<
  typeof renameOrganizationRequestSchema
>;
export type ArchiveOrganizationResponse = z.infer<
  typeof archiveOrganizationResponseSchema
>;
export type UnarchiveOrganizationResponse = z.infer<
  typeof unarchiveOrganizationResponseSchema
>;
export type DeleteOrganizationResponse = z.infer<
  typeof deleteOrganizationResponseSchema
>;
export type OrganizationInstallationSetup = GitHubInstallationSetupResponse;
export type ConvertToAllowedResponse = z.infer<
  typeof convertToAllowedResponseSchema
>;
export type OrganizationIdQuery = z.infer<typeof organizationIdQuerySchema>;
