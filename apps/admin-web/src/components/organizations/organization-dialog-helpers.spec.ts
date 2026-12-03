import { describe, expect, it } from 'vitest';
import { ApiError } from '@gitiempo/web-shared/http';

import {
  createOrganizationErrorMessage,
  deleteOrganizationErrorMessage,
  organizationCountLabel,
  organizationDisplayNameSchema,
  promoteOrganizationErrorMessage,
  renameOrganizationErrorMessage,
  unlinkOrganizationErrorMessage,
} from './organization-dialog-helpers';

describe('organization-dialog-helpers', () => {
  describe('organizationDisplayNameSchema', () => {
    it('accepts names within the contract length', () => {
      expect(
        organizationDisplayNameSchema.safeParse('Acme Corp').success,
      ).toBe(true);
    });

    it('rejects empty and over-long names with the inline copy', () => {
      const empty = organizationDisplayNameSchema.safeParse('');
      const tooLong = organizationDisplayNameSchema.safeParse('a'.repeat(101));

      expect(empty.success).toBe(false);
      expect(empty.error!.issues[0]?.message).toBe(
        'Organization name is required.',
      );
      expect(tooLong.success).toBe(false);
      expect(tooLong.error!.issues[0]?.message).toBe(
        'Organization name must be at most 100 characters.',
      );
    });
  });

  describe('createOrganizationErrorMessage', () => {
    it('surfaces the duplicate-name 409 message', () => {
      expect(
        createOrganizationErrorMessage(
          new ApiError(
            'An organization named "Acme Corp" already exists in this workspace.',
            { status: 409 },
          ),
        ),
      ).toBe('An organization named "Acme Corp" already exists in this workspace.');
    });

    it('falls back for non-API failures', () => {
      expect(createOrganizationErrorMessage(null)).toBe(
        'Unable to create this organization.',
      );
    });
  });

  describe('renameOrganizationErrorMessage', () => {
    it('surfaces 404 and 403 failures', () => {
      expect(
        renameOrganizationErrorMessage(
          new ApiError('Organization not found', { status: 404 }),
        ),
      ).toBe('Organization not found');
      expect(
        renameOrganizationErrorMessage(
          new ApiError('You are not allowed to rename organizations', {
            status: 403,
          }),
        ),
      ).toBe('You are not allowed to rename organizations');
    });
  });

  describe('deleteOrganizationErrorMessage', () => {
    it('maps the invoiced-entries 409 to the invoice-guard copy', () => {
      expect(
        deleteOrganizationErrorMessage(
          new ApiError(
            'The organization has time entries attached to invoices and cannot be deleted',
            { status: 409 },
          ),
        ),
      ).toBe(
        'Time entries are linked to invoices. Remove invoice links before deleting.',
      );
      expect(
        deleteOrganizationErrorMessage(
          new ApiError(
            'A project of this organization is linked to an invoice and cannot be deleted',
            { status: 409 },
          ),
        ),
      ).toBe(
        'Time entries are linked to invoices. Remove invoice links before deleting.',
      );
    });

    it('keeps the archive-first 409 message', () => {
      expect(
        deleteOrganizationErrorMessage(
          new ApiError(
            'The organization must be archived before it can be deleted',
            { status: 409 },
          ),
        ),
      ).toBe('The organization must be archived before it can be deleted');
    });

    it('falls back for non-API failures', () => {
      expect(deleteOrganizationErrorMessage('boom')).toBe(
        'Unable to delete this organization.',
      );
    });
  });

  describe('promoteOrganizationErrorMessage', () => {
    it('surfaces the 422 promotion validation messages', () => {
      expect(
        promoteOrganizationErrorMessage(
          new ApiError(
            'GitHub organization is not visible to your connected account',
            { code: 'organization_promotion_membership_denied', status: 422 },
          ),
        ),
      ).toBe('GitHub organization is not visible to your connected account');

      expect(
        promoteOrganizationErrorMessage(
          new ApiError(
            'Allow GitHub organization access before promoting this organization',
            {
              code: 'organization_promotion_oauth_permission_required',
              status: 422,
            },
          ),
        ),
      ).toBe(
        'Allow GitHub organization access before promoting this organization',
      );

      expect(
        promoteOrganizationErrorMessage(
          new ApiError(
            'Authorize your GitHub account before promoting this organization',
            { code: 'organization_promotion_connection_required', status: 422 },
          ),
        ),
      ).toBe(
        'Authorize your GitHub account before promoting this organization',
      );
    });

    it('falls back for unexpected failures', () => {
      expect(promoteOrganizationErrorMessage(7)).toBe(
        'Unable to promote this organization.',
      );
    });
  });

  describe('unlinkOrganizationErrorMessage', () => {
    it('surfaces the not-allowed 409 message and falls back', () => {
      expect(
        unlinkOrganizationErrorMessage(
          new ApiError(
            'Only allowed organizations can be unlinked from the allow list',
            { status: 409 },
          ),
        ),
      ).toBe('Only allowed organizations can be unlinked from the allow list');
      expect(unlinkOrganizationErrorMessage(undefined)).toBe(
        'Unable to unlink this organization.',
      );
    });
  });

  describe('organizationCountLabel', () => {
    it('renders singular and plural labels, null when unknown', () => {
      expect(organizationCountLabel(1, 'project', 'projects')).toBe(
        '1 project',
      );
      expect(organizationCountLabel(3, 'task', 'tasks')).toBe('3 tasks');
      expect(organizationCountLabel(null, 'task', 'tasks')).toBeNull();
      expect(organizationCountLabel(undefined, 'task', 'tasks')).toBeNull();
    });
  });
});
