import { defineComponent, nextTick, shallowRef, type ShallowRef } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import type { QueryClient } from '@tanstack/vue-query';
import type {
	OrganizationsListResponse,
	OrganizationSummary,
} from '@gitiempo/shared';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@gitiempo/web-shared/http';

import type { AdminServerStateScope } from '@/lib/query-keys';
import { adminOrganizationsKeys, adminProjectsKeys } from '@/lib/query-keys';
import {
	createTestQueryClient,
	createTestQueryPlugin,
} from '@/test/query-client';
import {
	UNGROUPED_ORGANIZATION_ID,
	organizationIdParamForSelection,
	useAdminOrganizationsData,
} from './useAdminOrganizationsData';

const workspaceScope: AdminServerStateScope = {
	role: 'admin',
	userId: 'user-1',
	workspaceId: '44444444-4444-4444-8444-444444444444',
};
const otherScope: AdminServerStateScope = {
	role: 'admin',
	userId: 'user-1',
	workspaceId: '55555555-5555-4555-8555-555555555555',
};

function organizationSummary(
	overrides: Partial<OrganizationSummary> & { id: string },
): OrganizationSummary {
	return {
		activeProjectCount: 1,
		avatarUrl: null,
		canonicalLogin: null,
		classification: 'manual',
		createdAt: '2026-05-01T10:00:00.000Z',
		displayName: `Organization ${overrides.id.slice(0, 4)}`,
		isArchived: false,
		projectCount: 2,
		updatedAt: '2026-05-01T10:00:00.000Z',
		...overrides,
	};
}

const allowedOrg = organizationSummary({
	canonicalLogin: 'octo-labs',
	classification: 'allowed',
	createdAt: '2026-05-02T10:00:00.000Z',
	displayName: 'Octo Labs',
	id: '11111111-1111-4111-8111-111111111111',
});
const externalOrg = organizationSummary({
	canonicalLogin: 'acme-corp',
	classification: 'external',
	createdAt: '2026-05-03T10:00:00.000Z',
	displayName: 'Acme Corp',
	id: '22222222-2222-4222-8222-222222222222',
	projectCount: 5,
});
const manualOrg = organizationSummary({
	createdAt: '2026-05-01T10:00:00.000Z',
	displayName: 'Manual QA',
	id: '33333333-3333-4333-8333-333333333333',
});
const archivedExternalOrg = organizationSummary({
	canonicalLogin: 'archived-co',
	classification: 'external',
	createdAt: '2026-05-01T10:00:00.000Z',
	displayName: 'Archived Co',
	id: '66666666-6666-4666-8666-666666666666',
	isArchived: true,
});
const fullList = [
	allowedOrg,
	externalOrg,
	manualOrg,
	archivedExternalOrg,
];

function listResponse(
	data: OrganizationSummary[],
): OrganizationsListResponse {
	return { data };
}

function createClientMock() {
	return {
		archiveOrganization: vi.fn(),
		convertToAllowed: vi.fn(),
		createOrganization: vi.fn(),
		deleteOrganization: vi.fn(),
		listOrganizations: vi.fn(),
		renameOrganization: vi.fn(),
		unlinkFromAllowList: vi.fn(),
	};
}

type OrganizationsClientMock = ReturnType<typeof createClientMock>;

function primeCaches(queryClient: QueryClient): void {
	queryClient.setQueryData(adminOrganizationsKeys.all(workspaceScope), {
		data: [],
	});
	queryClient.setQueryData(adminProjectsKeys.list(workspaceScope), []);
	queryClient.setQueryData(adminProjectsKeys.summary(workspaceScope), {
		activeProjects: 0,
		privateProjects: 0,
		publicProjects: 0,
	});
	queryClient.setQueryData(adminOrganizationsKeys.all(otherScope), {
		data: [],
	});
	queryClient.setQueryData(adminProjectsKeys.list(otherScope), []);
}

function mountOrganizationsData(
	options: {
		allProjectsCount?: number | undefined;
		client: OrganizationsClientMock;
		onError?: (message: string, error: unknown, action: string) => void;
		refreshProjects?: () => Promise<unknown> | unknown;
		scope?: ShallowRef<AdminServerStateScope>;
		ungroupedCount?: number | undefined;
	},
	queryClient = createTestQueryClient(),
) {
	let data!: ReturnType<typeof useAdminOrganizationsData>;

	mount(
		defineComponent({
			setup() {
				data = useAdminOrganizationsData({
					allProjectsCount: options.allProjectsCount,
					onError: options.onError,
					organizationsClient: options.client,
					refreshProjects: options.refreshProjects,
					scope: options.scope ?? shallowRef(workspaceScope),
					ungroupedCount: options.ungroupedCount,
				});

				return () => null;
			},
		}),
		{
			global: {
				plugins: [createTestQueryPlugin(queryClient)],
			},
		},
	);

	return { data, queryClient };
}

describe('useAdminOrganizationsData', () => {
	it('maps the selection to the shared organizationId query param', () => {
		expect(organizationIdParamForSelection(null)).toBeUndefined();
		expect(
			organizationIdParamForSelection(UNGROUPED_ORGANIZATION_ID),
		).toBe('none');
		expect(organizationIdParamForSelection(externalOrg.id)).toBe(
			externalOrg.id,
		);
	});

	it('loads organizations on mount and defaults the selection to All projects', async () => {
		const client = createClientMock();
		client.listOrganizations.mockResolvedValue(listResponse(fullList));
		const { data } = mountOrganizationsData({ client });
		await flushPromises();

		expect(client.listOrganizations).toHaveBeenCalledWith({
			includeArchived: true,
		});
		expect(data.organizations.value).toEqual(fullList);
		expect(data.selectedOrgId.value).toBeNull();
		expect(data.selectedOrganization.value).toBeUndefined();
		expect(data.loadingOrganizations.value).toBe(false);
		expect(data.organizationsError.value).toBe('');
		expect(
			data.filteredOrganizations.value.map(org => org.displayName),
		).toEqual(['Acme Corp', 'Manual QA', 'Octo Labs']);
	});

	it('does not fetch without a workspace scope', async () => {
		const client = createClientMock();
		const { data } = mountOrganizationsData({
			client,
			scope: shallowRef({ workspaceId: null }),
		});
		await flushPromises();

		expect(client.listOrganizations).not.toHaveBeenCalled();
		expect(data.organizations.value).toEqual([]);
		expect(data.loadingOrganizations.value).toBe(false);
	});

	it('applies client-side search, classification, and archived filters with deterministic sorting', async () => {
		const client = createClientMock();
		client.listOrganizations.mockResolvedValue(listResponse(fullList));
		const { data } = mountOrganizationsData({ client });
		await flushPromises();

		data.archivedFilter.value = 'archived';
		expect(
			data.filteredOrganizations.value.map(org => org.displayName),
		).toEqual(['Archived Co']);

		data.archivedFilter.value = 'active';
		expect(data.filteredOrganizations.value).toHaveLength(3);

		data.classificationFilter.value = 'external';
		expect(
			data.filteredOrganizations.value.map(org => org.displayName),
		).toEqual(['Acme Corp']);

		data.classificationFilter.value = 'all';
		data.sort.value = 'projectCount';
		expect(
			data.filteredOrganizations.value.map(org => org.displayName),
		).toEqual(['Acme Corp', 'Manual QA', 'Octo Labs']);

		data.sort.value = 'createdAt';
		expect(
			data.filteredOrganizations.value.map(org => org.displayName),
		).toEqual(['Acme Corp', 'Octo Labs', 'Manual QA']);

		data.sort.value = 'name';
		data.search.value = '  ACME  ';
		expect(
			data.filteredOrganizations.value.map(org => org.displayName),
		).toEqual(['Acme Corp']);

		data.search.value = 'octo';
		expect(
			data.filteredOrganizations.value.map(org => org.displayName),
		).toEqual(['Octo Labs']);

		data.search.value = 'nonexistent';
		expect(data.filteredOrganizations.value).toEqual([]);

		data.search.value = '';
		expect(
			data.filteredOrganizations.value.map(org => org.displayName),
		).toEqual(['Acme Corp', 'Manual QA', 'Octo Labs']);
	});

	it('exposes presets with the provided workspace and ungrouped counts', async () => {
		const client = createClientMock();
		client.listOrganizations.mockResolvedValue(listResponse(fullList));
		const { data } = mountOrganizationsData({
			allProjectsCount: 24,
			client,
			ungroupedCount: 3,
		});
		await flushPromises();

		expect(data.presets.value).toEqual([
			{ count: 24, id: null, name: 'All projects' },
			{
				count: 3,
				id: UNGROUPED_ORGANIZATION_ID,
				name: 'Ungrouped',
			},
		]);
	});

	it('notifies the projects data layer on every selection change', async () => {
		const client = createClientMock();
		client.listOrganizations.mockResolvedValue(listResponse(fullList));
		const refreshProjects = vi.fn();
		const { data } = mountOrganizationsData({ client, refreshProjects });
		await flushPromises();

		expect(refreshProjects).not.toHaveBeenCalled();

		data.selectedOrgId.value = externalOrg.id;
		expect(refreshProjects).toHaveBeenCalledTimes(1);

		data.selectedOrgId.value = UNGROUPED_ORGANIZATION_ID;
		expect(refreshProjects).toHaveBeenCalledTimes(2);

		data.selectedOrgId.value = null;
		expect(refreshProjects).toHaveBeenCalledTimes(3);
	});

	it('falls back to All projects when the selected organization misses the re-fetch', async () => {
		const client = createClientMock();
		client.listOrganizations
			.mockResolvedValueOnce(listResponse(fullList))
			.mockResolvedValueOnce(listResponse([allowedOrg, manualOrg]));
		const refreshProjects = vi.fn();
		const { data } = mountOrganizationsData({ client, refreshProjects });
		await flushPromises();

		data.selectedOrgId.value = externalOrg.id;
		expect(refreshProjects).toHaveBeenCalledTimes(1);

		await data.loadOrganizations();
		await flushPromises();

		expect(data.selectedOrgId.value).toBeNull();
		expect(data.selectedOrganization.value).toBeUndefined();
		expect(refreshProjects).toHaveBeenCalledTimes(2);
	});

	it('keeps the Ungrouped preset selection across list reloads', async () => {
		const client = createClientMock();
		client.listOrganizations.mockResolvedValue(listResponse(fullList));
		const { data } = mountOrganizationsData({ client });
		await flushPromises();

		data.selectedOrgId.value = UNGROUPED_ORGANIZATION_ID;

		await data.loadOrganizations();
		await flushPromises();

		expect(data.selectedOrgId.value).toBe(UNGROUPED_ORGANIZATION_ID);
		expect(data.selectedOrganization.value).toBeUndefined();
	});

	it('creates organizations, invalidates the org and project caches, and refreshes the projects data', async () => {
		const client = createClientMock();
		client.listOrganizations.mockResolvedValue(listResponse(fullList));
		const refreshProjects = vi.fn();
		const { data, queryClient } = mountOrganizationsData(
			{ client, refreshProjects },
			createTestQueryClient(),
		);
		primeCaches(queryClient);
		await flushPromises();

		const created = organizationSummary({
			classification: 'manual',
			displayName: 'Fresh Org',
			id: '77777777-7777-4777-8777-777777777777',
		});
		client.createOrganization.mockResolvedValue(created);

		const result = await data.createOrganization({
			displayName: 'Fresh Org',
		});
		await flushPromises();

		expect(client.createOrganization).toHaveBeenCalledWith({
			displayName: 'Fresh Org',
		});
		expect(result).toEqual(created);
		expect(client.listOrganizations).toHaveBeenCalledTimes(2);
		expect(refreshProjects).toHaveBeenCalledTimes(1);
		expect(
			queryClient.getQueryState(
				adminOrganizationsKeys.all(workspaceScope),
			)?.isInvalidated,
		).toBe(true);
		expect(
			queryClient.getQueryState(adminProjectsKeys.list(workspaceScope))
				?.isInvalidated,
		).toBe(true);
		expect(
			queryClient.getQueryState(adminProjectsKeys.summary(workspaceScope))
				?.isInvalidated,
		).toBe(true);
		expect(
			queryClient.getQueryState(
				adminOrganizationsKeys.all(otherScope),
			)?.isInvalidated,
		).toBe(false);
	});

	it('renames organizations while keeping the selection and filter state', async () => {
		const client = createClientMock();
		client.listOrganizations.mockResolvedValue(listResponse(fullList));
		const refreshProjects = vi.fn();
		const { data } = mountOrganizationsData({ client, refreshProjects });
		await flushPromises();

		data.selectedOrgId.value = allowedOrg.id;
		expect(refreshProjects).toHaveBeenCalledTimes(1);

		data.search.value = 'octo';
		client.renameOrganization.mockResolvedValue({
			...allowedOrg,
			displayName: 'Octo Labs Renamed',
		});

		const result = await data.renameOrganization(allowedOrg.id, {
			displayName: 'Octo Labs Renamed',
		});
		await flushPromises();

		expect(client.renameOrganization).toHaveBeenCalledWith(allowedOrg.id, {
			displayName: 'Octo Labs Renamed',
		});
		expect(result.displayName).toBe('Octo Labs Renamed');
		expect(data.selectedOrgId.value).toBe(allowedOrg.id);
		expect(data.search.value).toBe('octo');
		expect(client.listOrganizations).toHaveBeenCalledTimes(2);
		expect(refreshProjects).toHaveBeenCalledTimes(1);
	});

	it('archives organizations while keeping the selection on the archived entry', async () => {
		const client = createClientMock();
		client.listOrganizations
			.mockResolvedValueOnce(listResponse(fullList))
			.mockResolvedValueOnce(
				listResponse([
					{ ...allowedOrg, isArchived: true },
					externalOrg,
					manualOrg,
					archivedExternalOrg,
				]),
			);
		const refreshProjects = vi.fn();
		const { data } = mountOrganizationsData({ client, refreshProjects });
		await flushPromises();

		data.selectedOrgId.value = allowedOrg.id;
		expect(refreshProjects).toHaveBeenCalledTimes(1);

		client.archiveOrganization.mockResolvedValue({
			affectedProjects: 1,
			affectedTasks: 3,
			organization: { ...allowedOrg, isArchived: true },
			stoppedRunningEntries: 2,
		});

		const result = await data.archiveOrganization(allowedOrg.id);
		await flushPromises();

		expect(client.archiveOrganization).toHaveBeenCalledWith(allowedOrg.id);
		expect(result.affectedProjects).toBe(1);
		expect(data.selectedOrgId.value).toBe(allowedOrg.id);
		expect(
			data.organizations.value.find(org => org.id === allowedOrg.id)
				?.isArchived,
		).toBe(true);
		expect(refreshProjects).toHaveBeenCalledTimes(2);
	});

	it('resets the selection to All projects when the selected organization is deleted', async () => {
		const client = createClientMock();
		client.listOrganizations
			.mockResolvedValueOnce(listResponse(fullList))
			.mockResolvedValueOnce(listResponse([allowedOrg, manualOrg]));
		const refreshProjects = vi.fn();
		const { data } = mountOrganizationsData({ client, refreshProjects });
		await flushPromises();

		data.selectedOrgId.value = externalOrg.id;
		expect(refreshProjects).toHaveBeenCalledTimes(1);

		client.deleteOrganization.mockResolvedValue({
			deletedProjects: 2,
			deletedTasks: 3,
			deletedTimeEntries: 4,
		});

		const result = await data.deleteOrganization(externalOrg.id);
		await flushPromises();

		expect(client.deleteOrganization).toHaveBeenCalledWith(externalOrg.id);
		expect(result.deletedProjects).toBe(2);
		expect(data.selectedOrgId.value).toBeNull();
		expect(
			data.organizations.value.some(org => org.id === externalOrg.id),
		).toBe(false);
		expect(refreshProjects).toHaveBeenCalledTimes(2);
	});

	it('keeps the selection when a different organization is deleted', async () => {
		const client = createClientMock();
		client.listOrganizations
			.mockResolvedValueOnce(listResponse(fullList))
			.mockResolvedValueOnce(listResponse([allowedOrg, manualOrg]));
		const refreshProjects = vi.fn();
		const { data } = mountOrganizationsData({ client, refreshProjects });
		await flushPromises();

		data.selectedOrgId.value = allowedOrg.id;
		expect(refreshProjects).toHaveBeenCalledTimes(1);

		client.deleteOrganization.mockResolvedValue({
			deletedProjects: 2,
			deletedTasks: 3,
			deletedTimeEntries: 4,
		});

		await data.deleteOrganization(externalOrg.id);
		await flushPromises();

		expect(data.selectedOrgId.value).toBe(allowedOrg.id);
		expect(refreshProjects).toHaveBeenCalledTimes(2);
	});

	it('converts organizations to allowed while keeping the selection with the updated classification', async () => {
		const client = createClientMock();
		client.listOrganizations
			.mockResolvedValueOnce(listResponse(fullList))
			.mockResolvedValueOnce(
				listResponse([{ ...externalOrg, classification: 'allowed' }, manualOrg]),
			);
		const refreshProjects = vi.fn();
		const { data } = mountOrganizationsData({ client, refreshProjects });
		await flushPromises();

		data.selectedOrgId.value = externalOrg.id;
		expect(refreshProjects).toHaveBeenCalledTimes(1);

		client.convertToAllowed.mockResolvedValue({
			installationSetup: {
				expiresAt: '2026-05-01T10:30:00.000Z',
				installationUrl: 'https://github.com/apps/example/installations/new',
				state: '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d',
			},
			organization: { ...externalOrg, classification: 'allowed' },
		});

		const result = await data.convertToAllowed(externalOrg.id);
		await flushPromises();

		expect(client.convertToAllowed).toHaveBeenCalledWith(externalOrg.id);
		expect(result.organization.classification).toBe('allowed');
		expect(result.installationSetup?.installationUrl).toBe(
			'https://github.com/apps/example/installations/new',
		);
		expect(data.selectedOrgId.value).toBe(externalOrg.id);
		expect(data.selectedOrganization.value?.classification).toBe('allowed');
		expect(refreshProjects).toHaveBeenCalledTimes(1);
	});

	it('falls back to All projects when the unlinked organization leaves the list', async () => {
		const client = createClientMock();
		client.listOrganizations
			.mockResolvedValueOnce(listResponse(fullList))
			.mockResolvedValueOnce(listResponse([externalOrg, manualOrg]));
		const refreshProjects = vi.fn();
		const { data } = mountOrganizationsData({ client, refreshProjects });
		await flushPromises();

		data.selectedOrgId.value = allowedOrg.id;
		expect(refreshProjects).toHaveBeenCalledTimes(1);

		client.unlinkFromAllowList.mockResolvedValue({
			...allowedOrg,
			classification: 'external',
		});

		const result = await data.unlinkFromAllowList(allowedOrg.id);
		await flushPromises();

		expect(client.unlinkFromAllowList).toHaveBeenCalledWith(allowedOrg.id);
		expect(result.classification).toBe('external');
		expect(data.selectedOrgId.value).toBeNull();
		expect(
			data.organizations.value.some(org => org.id === allowedOrg.id),
		).toBe(false);
		expect(refreshProjects).toHaveBeenCalledTimes(2);
	});

	it('suppresses stale mutation side effects after a scope change', async () => {
		const scope = shallowRef(workspaceScope);
		const client = createClientMock();
		client.listOrganizations.mockResolvedValue(listResponse(fullList));
		const refreshProjects = vi.fn();
		const { data, queryClient } = mountOrganizationsData(
			{ client, refreshProjects, scope },
			createTestQueryClient(),
		);
		primeCaches(queryClient);
		await flushPromises();

		const created = organizationSummary({
			classification: 'external',
			displayName: 'Fresh Org',
			id: '77777777-7777-4777-8777-777777777777',
		});
		let resolveCreate!: (value: OrganizationSummary) => void;
		client.createOrganization.mockReturnValue(
			new Promise<OrganizationSummary>((resolve) => {
				resolveCreate = resolve;
			}),
		);

		const pending = data.createOrganization({ displayName: 'Fresh Org' });
		await flushPromises();
		expect(data.mutating.value).toBe(true);

		scope.value = otherScope;
		await nextTick();
		resolveCreate(created);
		await expect(pending).resolves.toEqual(created);
		await flushPromises();

		expect(data.mutating.value).toBe(false);
		expect(data.selectedOrgId.value).toBeNull();
		expect(refreshProjects).not.toHaveBeenCalled();
		expect(client.listOrganizations).toHaveBeenCalledTimes(2);
		expect(
			queryClient.getQueryState(
				adminOrganizationsKeys.all(workspaceScope),
			)?.isInvalidated,
		).toBe(true);
		expect(
			queryClient.getQueryState(
				adminOrganizationsKeys.all(otherScope),
			)?.isInvalidated,
		).toBe(false);
	});

	it('ignores stale organizations responses superseded by a later request', async () => {
		const client = createClientMock();
		let resolveFirst!: (value: OrganizationsListResponse) => void;
		client.listOrganizations.mockReturnValueOnce(
			new Promise<OrganizationsListResponse>((resolve) => {
				resolveFirst = resolve;
			}),
		);
		const { data } = mountOrganizationsData({ client });
		await flushPromises();

		const secondLoad = ((): Promise<boolean> => {
			client.listOrganizations.mockResolvedValueOnce(
				listResponse([externalOrg]),
			);

			return data.loadOrganizations();
		})();
		await secondLoad;
		await flushPromises();

		expect(data.organizations.value).toEqual([externalOrg]);

		resolveFirst(listResponse(fullList));
		await flushPromises();

		expect(data.organizations.value).toEqual([externalOrg]);
	});

	it('reports mutation failures to onError without invalidating caches', async () => {
		const client = createClientMock();
		client.listOrganizations.mockResolvedValue(listResponse(fullList));
		const onError = vi.fn();
		const refreshProjects = vi.fn();
		const { data, queryClient } = mountOrganizationsData(
			{ client, onError, refreshProjects },
			createTestQueryClient(),
		);
		primeCaches(queryClient);
		await flushPromises();

		const conflict = new ApiError(
			'Only archived organizations can be deleted.',
			{ code: 'org_not_archived', status: 409 },
		);
		client.archiveOrganization.mockRejectedValue(conflict);

		await expect(data.archiveOrganization(externalOrg.id)).rejects.toBe(
			conflict,
		);
		await flushPromises();

		expect(onError).toHaveBeenCalledWith(
			'Only archived organizations can be deleted.',
			conflict,
			'archive-organization',
		);
		expect(queryClient.getQueryState(
			adminOrganizationsKeys.all(workspaceScope),
		)?.isInvalidated).toBe(false);
		expect(refreshProjects).not.toHaveBeenCalled();
		expect(data.mutating.value).toBe(false);
		expect(client.listOrganizations).toHaveBeenCalledTimes(1);
	});

	it('re-checks 401/403/404 read failures once before surfacing the error', async () => {
		const client = createClientMock();
		client.listOrganizations.mockRejectedValue(
			new ApiError('Session expired', { status: 401 }),
		);
		const onError = vi.fn();
		const { data } = mountOrganizationsData({ client, onError });
		await flushPromises();

		expect(client.listOrganizations).toHaveBeenCalledTimes(2);
		expect(data.organizations.value).toEqual([]);
		expect(data.selectedOrgId.value).toBeNull();
		expect(data.organizationsError.value).toBe('Session expired');
		expect(onError).toHaveBeenCalledTimes(1);
		expect(onError).toHaveBeenCalledWith(
			'Session expired',
			expect.anything(),
			'load-organizations',
		);
	});

	it('surfaces non-auth failures from organizations loads immediately', async () => {
		const client = createClientMock();
		client.listOrganizations.mockRejectedValue(
			new ApiError('Organizations store unavailable', { status: 500 }),
		);
		const onError = vi.fn();
		const { data } = mountOrganizationsData({ client, onError });
		await flushPromises();

		expect(client.listOrganizations).toHaveBeenCalledTimes(1);
		expect(data.organizationsError.value).toBe(
			'Organizations store unavailable',
		);
		expect(onError).toHaveBeenCalledTimes(1);
	});

	it('grants a fresh escalation cycle after an explicit retry', async () => {
		const client = createClientMock();
		client.listOrganizations.mockRejectedValue(
			new ApiError('Session expired', { status: 403 }),
		);
		const onError = vi.fn();
		const { data } = mountOrganizationsData({ client, onError });
		await flushPromises();

		expect(client.listOrganizations).toHaveBeenCalledTimes(2);

		data.retryOrganizations();
		await flushPromises();

		expect(client.listOrganizations).toHaveBeenCalledTimes(4);
		expect(data.organizationsError.value).toBe('Session expired');
		expect(onError).toHaveBeenCalledTimes(2);
	});

	it('resets selection and filter state and reloads when the scope changes', async () => {
		const scope = shallowRef(workspaceScope);
		const client = createClientMock();
		client.listOrganizations.mockResolvedValue(listResponse(fullList));
		const { data } = mountOrganizationsData({ client, scope });
		await flushPromises();

		data.selectedOrgId.value = externalOrg.id;
		data.search.value = 'acme';
		data.archivedFilter.value = 'archived';

		scope.value = otherScope;
		await nextTick();
		await flushPromises();

		expect(data.selectedOrgId.value).toBeNull();
		expect(data.search.value).toBe('');
		expect(data.archivedFilter.value).toBe('active');
		expect(data.organizationsError.value).toBe('');
		expect(client.listOrganizations).toHaveBeenCalledTimes(2);
	});
});
