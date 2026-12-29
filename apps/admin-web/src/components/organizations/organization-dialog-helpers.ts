import { z } from 'zod';

import { getErrorMessage } from '@gitiempo/web-shared';
import type { OrganizationSummary } from '@gitiempo/shared';

export const ORGANIZATION_NAME_MAX_LENGTH = 100;

/** Counts a caller can attach to the archive confirmation when known
 * (from the organization summary, a pre-fetch, or the archive response). */
export interface OrganizationArchiveImpact {
  projects?: number | null;
  tasks?: number | null;
  timeEntries?: number | null;
}

/** Client-side shape of the shared `{ displayName }` create/rename payloads. */
export const organizationDisplayNameSchema = z
  .string()
  .min(1, 'Organization name is required.')
  .max(
    ORGANIZATION_NAME_MAX_LENGTH,
    `Organization name must be at most ${ORGANIZATION_NAME_MAX_LENGTH} characters.`,
  );

export function createOrganizationErrorMessage(error: unknown): string {
  return getErrorMessage(error, 'Unable to create this organization.');
}

export function renameOrganizationErrorMessage(error: unknown): string {
  return getErrorMessage(error, 'Unable to rename this organization.');
}

export function archiveOrganizationErrorMessage(error: unknown): string {
  return getErrorMessage(error, 'Unable to archive this organization.');
}

export function canUnarchiveOrganization(
  organization: OrganizationSummary | null | undefined,
): organization is OrganizationSummary & { inactiveTaskCount: number } {
  return Boolean(
    organization?.isArchived &&
      typeof organization.inactiveTaskCount === 'number' &&
      Number.isInteger(organization.inactiveTaskCount) &&
      organization.inactiveTaskCount >= 0,
  );
}

export function canDeleteOrganization(
  organization: OrganizationSummary | null | undefined,
  awaitingRead = false,
): organization is OrganizationSummary {
  return Boolean(
    !awaitingRead && organization &&
      (organization.isArchived || organization.projectCount === 0),
  );
}

export function unarchiveOrganizationErrorMessage(error: unknown): string {
  return getErrorMessage(error, 'Unable to unarchive this organization.');
}

export function unlinkOrganizationErrorMessage(error: unknown): string {
  return getErrorMessage(error, 'Unable to unlink this organization.');
}

export function promoteOrganizationErrorMessage(error: unknown): string {
  return getErrorMessage(error, 'Unable to promote this organization.');
}

/**
 * The API refuses deletion with a 409 while entries stay invoiced but does not
 * carry the linked-entry count, so the docs guard copy renders without a number.
 */
export function deleteOrganizationErrorMessage(error: unknown): string {
  const message = getErrorMessage(error, 'Unable to delete this organization.');

  return /invoice/i.test(message)
    ? 'Time entries are linked to invoices. Remove invoice links before deleting.'
    : message;
}

/** Renders `1 project`, `2 tasks`, `null` when the count is unavailable. */
export function organizationCountLabel(
  count: number | null | undefined,
  singular: string,
  plural: string,
): string | null {
  if (count === null || count === undefined) return null;

  return `${count} ${count === 1 ? singular : plural}`;
}
