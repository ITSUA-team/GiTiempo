import { useQueryClient } from '@tanstack/vue-query';
import type {
	ArchiveOrganizationResponse,
	ConvertToAllowedResponse,
	CreateOrganizationInput,
	DeleteOrganizationResponse,
	OrganizationClassification,
	OrganizationIdQuery,
	OrganizationListSort,
	OrganizationSummary,
	RenameOrganizationInput,
} from '@gitiempo/shared';
import { getErrorMessage } from '@gitiempo/web-shared';
import { isApiErrorStatus } from '@gitiempo/web-shared/http';
import {
	computed,
	onScopeDispose,
	ref,
	shallowRef,
	toValue,
	watch,
	type MaybeRefOrGetter,
} from 'vue';

import { invalidateQueryKeys } from '@/composables/query';
import {
	adminMutationInvalidationKeys,
	type AdminServerStateScope,
} from '@/lib/query-keys';
import {
	adminOrganizationsClient,
	type AdminOrganizationsClient,
} from '@/services/admin-organizations-client';

export const UNGROUPED_ORGANIZATION_ID = 'ungrouped';

/** null selects the "All projects" preset, `'ungrouped'` the ungrouped preset, otherwise an organization uuid. */
export type OrganizationSelection = string | null;

export type OrganizationArchivedFilter = 'active' | 'archived';

export interface OrganizationPreset {
	count: number | undefined;
	id: OrganizationSelection;
	name: string;
}

/** Maps the user-facing selection to the shared `organizationId` query param (`'none'` is reserved server-side for ungrouped). */
export function organizationIdParamForSelection(
	selection: OrganizationSelection,
): OrganizationIdQuery {
	if (selection === null) return undefined;
	if (selection === UNGROUPED_ORGANIZATION_ID) return 'none';

	return selection;
}

interface UseAdminOrganizationsDataOptions {
	/** Total workspace project count for the "All projects" preset, sourced from the projects data layer. */
	allProjectsCount?: MaybeRefOrGetter<number | undefined>;
	onError?: (message: string, error: unknown, action: string) => void;
	organizationsClient?: AdminOrganizationsClient;
	/** Re-fetches the projects and summary data after a selection change or project-affecting mutation. */
	refreshProjects?: () => Promise<unknown> | unknown;
	scope: MaybeRefOrGetter<AdminServerStateScope>;
	/** Count of projects without an organization association for the "Ungrouped" preset. */
	ungroupedCount?: MaybeRefOrGetter<number | undefined>;
}

const ORGANIZATIONS_FALLBACK_ERROR = 'Unable to load organizations.';

function byDisplayName(a: OrganizationSummary, b: OrganizationSummary): number {
	const nameA = a.displayName.toLowerCase();
	const nameB = b.displayName.toLowerCase();

	if (nameA !== nameB) return nameA < nameB ? -1 : 1;

	const loginA = (a.canonicalLogin ?? '').toLowerCase();
	const loginB = (b.canonicalLogin ?? '').toLowerCase();

	if (loginA !== loginB) return loginA < loginB ? -1 : 1;

	return 0;
}

function matchesSearch(
	organization: OrganizationSummary,
	query: string,
): boolean {
	if (organization.displayName.toLowerCase().includes(query)) return true;

	return (organization.canonicalLogin ?? '').toLowerCase().includes(query);
}

export function useAdminOrganizationsData({
	allProjectsCount,
	onError,
	organizationsClient = adminOrganizationsClient,
	refreshProjects,
	scope,
	ungroupedCount,
}: UseAdminOrganizationsDataOptions) {
	const queryClient = useQueryClient();
	const client = organizationsClient;

	const organizations = shallowRef<OrganizationSummary[]>([]);
	const selectedOrgId = ref<OrganizationSelection>(null);
	const search = ref('');
	const sort = ref<OrganizationListSort>('name');
	const classificationFilter = ref<OrganizationClassification | 'all'>('all');
	const archivedFilter = ref<OrganizationArchivedFilter>('active');
	const loadingOrganizations = ref(false);
	const organizationsError = ref('');
	const mutating = ref(false);

	let organizationsRequest = 0;
	let generation = 0;
	let recheckedOrganizations = false;
	let suppressSelectionRefresh = false;

	const selectedOrganization = computed<OrganizationSummary | undefined>(() => {
		const selection = selectedOrgId.value;

		if (selection === null || selection === UNGROUPED_ORGANIZATION_ID) {
			return undefined;
		}

		return organizations.value.find(
			organization => organization.id === selection,
		);
	});

	const presets = computed<OrganizationPreset[]>(() => [
		{
			count: toValue(allProjectsCount),
			id: null,
			name: 'All projects',
		},
		{
			count: toValue(ungroupedCount),
			id: UNGROUPED_ORGANIZATION_ID,
			name: 'Ungrouped',
		},
	]);

	const filteredOrganizations = computed<OrganizationSummary[]>(() => {
		const query = search.value.trim().toLowerCase();

		return organizations.value
			.filter((organization) => {
				if (
					classificationFilter.value !== 'all' &&
					organization.classification !== classificationFilter.value
				) {
					return false;
				}
				const archived = archivedFilter.value === 'archived';

				if (organization.isArchived !== archived) return false;
				if (query && !matchesSearch(organization, query)) return false;

				return true;
			})
			.sort((a, b) => {
				if (sort.value === 'projectCount') {
					return b.projectCount - a.projectCount || byDisplayName(a, b);
				}
				if (sort.value === 'createdAt') {
					if (a.createdAt !== b.createdAt) {
						return a.createdAt < b.createdAt ? 1 : -1;
					}

					return byDisplayName(a, b);
				}

				return byDisplayName(a, b);
			});
	});

	function notifyProjectsRefresh(): void {
		void refreshProjects?.();
	}

	function reselectAfterLoad(items: readonly OrganizationSummary[]): void {
		const selection = selectedOrgId.value;

		if (selection === null || selection === UNGROUPED_ORGANIZATION_ID) return;
		if (items.some(item => item.id === selection)) return;

		// Exact re-fetch miss: fall back to "All projects" instead of a stuck empty right panel.
		selectedOrgId.value = null;
	}

	function handleReadFailure(error: unknown): void {
		if (!isApiErrorStatus(error, [401, 403, 404])) {
			organizationsError.value = getErrorMessage(
				error,
				ORGANIZATIONS_FALLBACK_ERROR,
			);
			onError?.(organizationsError.value, error, 'load-organizations');

			return;
		}
		if (recheckedOrganizations) {
			suppressSelectionRefresh = true;
			selectedOrgId.value = null;
			suppressSelectionRefresh = false;
			organizations.value = [];
			organizationsError.value = getErrorMessage(
				error,
				ORGANIZATIONS_FALLBACK_ERROR,
			);
			onError?.(organizationsError.value, error, 'load-organizations');

			return;
		}

		// A permission/session failure on the list is re-checked once against a fresh fetch
		// before the organizations error state is surfaced.
		recheckedOrganizations = true;
		void loadOrganizations();
	}

	async function loadOrganizations(): Promise<boolean> {
		const request = ++organizationsRequest;
		const hasScope = Boolean(toValue(scope).workspaceId);

		loadingOrganizations.value = hasScope;
		organizationsError.value = '';
		if (!hasScope) return false;

		try {
			const response = await client.listOrganizations({
				includeArchived: true,
			});
			if (request !== organizationsRequest) return false;
			organizations.value = response.data;
			recheckedOrganizations = false;
			reselectAfterLoad(response.data);

			return true;
		} catch (error) {
			if (request !== organizationsRequest) return false;
			handleReadFailure(error);

			return false;
		} finally {
			if (request === organizationsRequest) {
				loadingOrganizations.value = false;
			}
		}
	}

	function retryOrganizations(): void {
		recheckedOrganizations = false;
		void loadOrganizations();
	}

	async function runOrganizationMutation<TResult>(
		action: string,
		mutationFn: () => Promise<TResult>,
		onResult: (result: TResult) => void,
	): Promise<TResult> {
		const requestGeneration = generation;
		const requestScope = { ...toValue(scope) };

		mutating.value = true;

		try {
			const result = await mutationFn();
			await invalidateQueryKeys(
				queryClient,
				adminMutationInvalidationKeys.afterOrganizationMutation(requestScope),
			);
			if (requestGeneration !== generation) return result;
			onResult(result);

			return result;
		} catch (error) {
			if (requestGeneration === generation) {
				onError?.(getErrorMessage(error), error, action);
			}
			throw error;
		} finally {
			if (requestGeneration === generation) mutating.value = false;
		}
	}

	function createOrganization(
		input: CreateOrganizationInput,
	): Promise<OrganizationSummary> {
		return runOrganizationMutation(
			'create-organization',
			() => client.createOrganization(input),
			() => {
				void loadOrganizations();
				notifyProjectsRefresh();
			},
		);
	}

	function renameOrganization(
		organizationId: string,
		input: RenameOrganizationInput,
	): Promise<OrganizationSummary> {
		return runOrganizationMutation(
			'rename-organization',
			() => client.renameOrganization(organizationId, input),
			() => {
				void loadOrganizations();
			},
		);
	}

	function archiveOrganization(
		organizationId: string,
	): Promise<ArchiveOrganizationResponse> {
		return runOrganizationMutation(
			'archive-organization',
			() => client.archiveOrganization(organizationId),
			() => {
				void loadOrganizations();
				notifyProjectsRefresh();
			},
		);
	}

	function deleteOrganization(
		organizationId: string,
	): Promise<DeleteOrganizationResponse> {
		return runOrganizationMutation(
			'delete-organization',
			() => client.deleteOrganization(organizationId),
			() => {
				if (selectedOrgId.value === organizationId) {
					// The selection watcher notifies the projects data layer with the reset selection.
					selectedOrgId.value = null;
				} else {
					notifyProjectsRefresh();
				}
				void loadOrganizations();
			},
		);
	}

	function convertToAllowed(
		organizationId: string,
	): Promise<ConvertToAllowedResponse> {
		return runOrganizationMutation(
			'convert-to-allowed',
			() => client.convertToAllowed(organizationId),
			() => {
				void loadOrganizations();
			},
		);
	}

	function unlinkFromAllowList(
		organizationId: string,
	): Promise<OrganizationSummary> {
		return runOrganizationMutation(
			'unlink-allow-list',
			() => client.unlinkFromAllowList(organizationId),
			() => {
				void loadOrganizations();
			},
		);
	}

	watch(
		selectedOrgId,
		() => {
			if (suppressSelectionRefresh) return;
			notifyProjectsRefresh();
		},
		{ flush: 'sync' },
	);
	watch(
		() => JSON.stringify(toValue(scope)),
		() => {
			generation += 1;
			organizationsRequest += 1;
			organizations.value = [];
			suppressSelectionRefresh = true;
			selectedOrgId.value = null;
			suppressSelectionRefresh = false;
			search.value = '';
			sort.value = 'name';
			classificationFilter.value = 'all';
			archivedFilter.value = 'active';
			organizationsError.value = '';
			mutating.value = false;
			recheckedOrganizations = false;
			void loadOrganizations();
		},
		{ immediate: true, flush: 'sync' },
	);

	onScopeDispose(() => {
		generation += 1;
		organizationsRequest += 1;
	});

	return {
		archiveOrganization,
		archivedFilter,
		classificationFilter,
		convertToAllowed,
		createOrganization,
		deleteOrganization,
		filteredOrganizations,
		loadOrganizations,
		loadingOrganizations,
		mutating,
		organizations,
		organizationsError,
		presets,
		renameOrganization,
		retryOrganizations,
		search,
		selectedOrganization,
		selectedOrgId,
		sort,
		unlinkFromAllowList,
	};
}
