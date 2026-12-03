import type {
  OrganizationClassification,
  OrganizationSummary,
} from '@gitiempo/shared';

export interface OrganizationClassificationBadge {
  class: string;
  label: string;
}

export const organizationClassificationBadges: Record<
  OrganizationClassification,
  OrganizationClassificationBadge
> = {
  allowed: { class: 'bg-accent-tint text-brand', label: 'Allowed' },
  external: { class: 'bg-app-bg text-text-muted', label: 'External' },
  manual: {
    class: 'bg-surface-primary border border-divider text-text-dark',
    label: 'Manual',
  },
};

export function canConvertToAllowed(
  organization: OrganizationSummary,
): boolean {
  return (
    !organization.isArchived &&
    organization.classification === 'external' &&
    organization.canonicalLogin !== null
  );
}

export function canUnlinkFromAllowList(
  organization: OrganizationSummary,
): boolean {
  return !organization.isArchived && organization.classification === 'allowed';
}
