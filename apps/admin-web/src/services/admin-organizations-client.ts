import {
  archiveOrganizationResponseSchema,
  convertToAllowedResponseSchema,
  createOrganizationRequestSchema,
  deleteOrganizationResponseSchema,
  organizationsListQuerySchema,
  organizationsListResponseSchema,
  organizationSummarySchema,
  renameOrganizationRequestSchema,
  unarchiveOrganizationResponseSchema,
  type ArchiveOrganizationResponse,
  type ConvertToAllowedResponse,
  type CreateOrganizationInput,
  type DeleteOrganizationResponse,
  type OrganizationsListQuery,
  type OrganizationsListResponse,
  type OrganizationSummary,
  type RenameOrganizationInput,
  type UnarchiveOrganizationResponse,
} from '@gitiempo/shared';
import type { AuthenticatedApiClient } from '@gitiempo/web-shared/http';

import { getAuthenticatedAppApiClient } from '@/services/api-client';

interface AdminOrganizationsClientOptions {
  apiClient: Pick<AuthenticatedApiClient, 'requestJson'>;
}

export interface AdminOrganizationsClient {
  archiveOrganization(
    organizationId: string,
  ): Promise<ArchiveOrganizationResponse>;
  convertToAllowed(organizationId: string): Promise<ConvertToAllowedResponse>;
  createOrganization(
    input: CreateOrganizationInput,
  ): Promise<OrganizationSummary>;
  deleteOrganization(
    organizationId: string,
  ): Promise<DeleteOrganizationResponse>;
  listOrganizations(
    query?: Partial<OrganizationsListQuery>,
  ): Promise<OrganizationsListResponse>;
  renameOrganization(
    organizationId: string,
    input: RenameOrganizationInput,
  ): Promise<OrganizationSummary>;
  unarchiveOrganization(
    organizationId: string,
  ): Promise<UnarchiveOrganizationResponse>;
  unlinkFromAllowList(organizationId: string): Promise<OrganizationSummary>;
}

function organizationsListQueryString(
  query?: Partial<OrganizationsListQuery>,
): string {
  const parsed = organizationsListQuerySchema.parse(query ?? {});
  const searchParams = new URLSearchParams();

  if (query?.includeArchived !== undefined) {
    searchParams.set('includeArchived', String(parsed.includeArchived));
  }
  if (parsed.archived !== undefined) {
    searchParams.set('archived', String(parsed.archived));
  }
  if (parsed.classification) {
    searchParams.set('classification', parsed.classification);
  }
  if (parsed.search) {
    searchParams.set('search', parsed.search);
  }
  if (parsed.sort) {
    searchParams.set('sort', parsed.sort);
  }

  const search = searchParams.toString();

  return search ? `?${search}` : '';
}

export function createAdminOrganizationsClient({
  apiClient,
}: AdminOrganizationsClientOptions): AdminOrganizationsClient {
  return {
    archiveOrganization(organizationId) {
      return apiClient.requestJson({
        method: 'POST',
        path: `/organizations/${organizationId}/archive`,
        responseSchema: archiveOrganizationResponseSchema,
      });
    },

    convertToAllowed(organizationId) {
      return apiClient.requestJson({
        method: 'POST',
        path: `/organizations/${organizationId}/convert-to-allowed`,
        responseSchema: convertToAllowedResponseSchema,
      });
    },

    createOrganization(input) {
      return apiClient.requestJson({
        body: createOrganizationRequestSchema.parse(input),
        method: 'POST',
        path: '/organizations',
        responseSchema: organizationSummarySchema,
      });
    },

    deleteOrganization(organizationId) {
      return apiClient.requestJson({
        method: 'DELETE',
        path: `/organizations/${organizationId}`,
        responseSchema: deleteOrganizationResponseSchema,
      });
    },

    listOrganizations(query) {
      return apiClient.requestJson({
        path: `/organizations${organizationsListQueryString(query)}`,
        responseSchema: organizationsListResponseSchema,
      });
    },

    renameOrganization(organizationId, input) {
      return apiClient.requestJson({
        body: renameOrganizationRequestSchema.parse(input),
        method: 'PATCH',
        path: `/organizations/${organizationId}`,
        responseSchema: organizationSummarySchema,
      });
    },

    unarchiveOrganization(organizationId) {
      return apiClient.requestJson({
        method: 'POST',
        path: `/organizations/${organizationId}/unarchive`,
        reportDiscardedSuccess: true,
        responseSchema: unarchiveOrganizationResponseSchema,
      });
    },

    unlinkFromAllowList(organizationId) {
      return apiClient.requestJson({
        method: 'POST',
        path: `/organizations/${organizationId}/unlink-allow-list`,
        responseSchema: organizationSummarySchema,
      });
    },
  };
}

function createDefaultAdminOrganizationsClient(): AdminOrganizationsClient {
  return createAdminOrganizationsClient({
    apiClient: getAuthenticatedAppApiClient(),
  });
}

export const adminOrganizationsClient: AdminOrganizationsClient = {
  archiveOrganization(organizationId) {
    return createDefaultAdminOrganizationsClient().archiveOrganization(
      organizationId,
    );
  },
  convertToAllowed(organizationId) {
    return createDefaultAdminOrganizationsClient().convertToAllowed(
      organizationId,
    );
  },
  createOrganization(input) {
    return createDefaultAdminOrganizationsClient().createOrganization(input);
  },
  deleteOrganization(organizationId) {
    return createDefaultAdminOrganizationsClient().deleteOrganization(
      organizationId,
    );
  },
  listOrganizations(query) {
    return createDefaultAdminOrganizationsClient().listOrganizations(query);
  },
  renameOrganization(organizationId, input) {
    return createDefaultAdminOrganizationsClient().renameOrganization(
      organizationId,
      input,
    );
  },
  unarchiveOrganization(organizationId) {
    return createDefaultAdminOrganizationsClient().unarchiveOrganization(
      organizationId,
    );
  },
  unlinkFromAllowList(organizationId) {
    return createDefaultAdminOrganizationsClient().unlinkFromAllowList(
      organizationId,
    );
  },
};
