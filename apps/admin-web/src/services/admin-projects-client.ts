import {
	backfillProjectBillableDefaultSchema,
	createProjectSchema,
	importGitHubProjectsResponseSchema,
	importGitHubProjectsSchema,
	projectGitHubProjectListResponseSchema,
	importGitHubRepositoriesResponseSchema,
	importGitHubRepositoriesSchema,
	projectGitHubRepositoryListResponseSchema,
	managementProjectSummaryResponseSchema,
	organizationIdQuerySchema,
	projectListResponseSchema,
	projectBillableDefaultBackfillResponseSchema,
	projectDetailResponseSchema,
	projectResponseSchema,
	taskListResponseSchema,
	taskListQuerySchema,
	timeEntryListResponseSchema,
	updateProjectSchema,
	type BackfillProjectBillableDefaultInput,
	type CreateProjectInput,
	type ImportGitHubProjectsInput,
	type ImportGitHubProjectsResponse,
	type ProjectGitHubProjectListResponse,
	type ImportGitHubRepositoriesInput,
	type ImportGitHubRepositoriesResponse,
	type ProjectGitHubRepositoryListResponse,
	type ManagementProjectSummaryResponse,
	type OrganizationIdQuery,
	type ProjectBillableDefaultBackfillResponse,
	type ProjectDetailResponse,
	type ProjectListResponse,
	type ProjectResponse,
	type TaskListResponse,
	type TaskListQuery,
	type TimeEntryListQuery,
	type TimeEntryListResponse,
	type UpdateProjectInput,
} from '@gitiempo/shared';
import type { AuthenticatedApiClient } from '@gitiempo/web-shared/http';
import { buildTimeEntryListQueryString } from '@gitiempo/web-shared/query';

import { getAuthenticatedAppApiClient } from '@/services/api-client';


interface AdminProjectsClientOptions {
	apiClient: Pick<AuthenticatedApiClient, 'requestJson' | 'requestNoContent'>;
}

export interface AdminProjectsListQuery {
	organizationId?: OrganizationIdQuery;
}

function organizationIdQueryString(
	query?: AdminProjectsListQuery,
): string {
	const parsed = organizationIdQuerySchema.parse(query?.organizationId);

	return parsed ? `?organizationId=${parsed}` : '';
}

export interface AdminProjectsClient {
	assignMember(
		projectId: string,
		userId: string,
	): Promise<void>;
	backfillProjectBillableDefault(
		projectId: string,
		input: BackfillProjectBillableDefaultInput,
	): Promise<ProjectBillableDefaultBackfillResponse>;
	importGitHubProjects(
		input: ImportGitHubProjectsInput,
	): Promise<ImportGitHubProjectsResponse>;
	listImportedGitHubProjects(): Promise<ProjectGitHubProjectListResponse>;
	importGitHubRepositories(
		input: ImportGitHubRepositoriesInput,
	): Promise<ImportGitHubRepositoriesResponse>;
	listImportedGitHubRepositories(): Promise<ProjectGitHubRepositoryListResponse>;
	createProject(
		input: CreateProjectInput,
	): Promise<ProjectResponse>;
	getManagementSummary(
		query?: AdminProjectsListQuery,
	): Promise<ManagementProjectSummaryResponse>;
	getProject(projectId: string): Promise<ProjectDetailResponse>;
	listProjectTasks(
		projectId: string,
		query?: Partial<TaskListQuery>,
	): Promise<TaskListResponse>;
	listProjectTimeEntries(
		projectId: string,
		query?: Partial<TimeEntryListQuery>,
	): Promise<TimeEntryListResponse>;
	listProjects(
		query?: AdminProjectsListQuery,
	): Promise<ProjectListResponse>;
	removeAssignment(
		projectId: string,
		userId: string,
	): Promise<void>;
	updateProject(
		projectId: string,
		input: UpdateProjectInput,
	): Promise<ProjectResponse>;
}

export function createAdminProjectsClient({
	apiClient,
}: AdminProjectsClientOptions): AdminProjectsClient {
	return {
		async assignMember(projectId, userId) {
			await apiClient.requestNoContent({
				body: { userId },
				method: 'POST',
				path: `/projects/${projectId}/assignments`,
			});
		},

		backfillProjectBillableDefault(projectId, input) {
			return apiClient.requestJson({
				body: backfillProjectBillableDefaultSchema.parse(input),
				method: 'POST',
				path: `/projects/${projectId}/billable-default/backfill`,
				responseSchema: projectBillableDefaultBackfillResponseSchema,
			});
		},

		importGitHubProjects(input) {
			return apiClient.requestJson({
				body: importGitHubProjectsSchema.parse(input),
				method: 'POST',
				path: '/projects/import/github-projects',
				responseSchema: importGitHubProjectsResponseSchema,
			});
		},
		listImportedGitHubProjects() {
			return apiClient.requestJson({
				path: '/projects/github/projects',
				responseSchema: projectGitHubProjectListResponseSchema,
			});
		},
		importGitHubRepositories(input) {
			return apiClient.requestJson({
				body: importGitHubRepositoriesSchema.parse(input),
				method: 'POST',
				path: '/projects/import/github',
				responseSchema: importGitHubRepositoriesResponseSchema,
			});
		},
		listImportedGitHubRepositories() {
			return apiClient.requestJson({
				path: '/projects/github/repositories',
				responseSchema: projectGitHubRepositoryListResponseSchema,
			});
		},
		createProject(input) {
			return apiClient.requestJson({
				body: createProjectSchema.parse(input),
				method: 'POST',
				path: '/projects',
				responseSchema: projectResponseSchema,
			});
		},

		getManagementSummary(query) {
			return apiClient.requestJson({
				path: `/projects/management-summary${organizationIdQueryString(query)}`,
				responseSchema: managementProjectSummaryResponseSchema,
			});
		},

		getProject(projectId) {
			return apiClient.requestJson({
				path: `/projects/${projectId}`,
				responseSchema: projectDetailResponseSchema,
			});
		},

		listProjects(query) {
			return apiClient.requestJson({
				path: `/projects${organizationIdQueryString(query)}`,
				responseSchema: projectListResponseSchema,
			});
		},

		listProjectTasks(projectId, query) {
			const parsed = taskListQuerySchema.parse(query ?? {});
			const searchParams = new URLSearchParams();
			if (parsed.includeInactive) {
				searchParams.set('includeInactive', 'true');
			}
			const search = searchParams.toString();
			const queryString = search ? `?${search}` : '';

			return apiClient.requestJson({
				path: `/projects/${projectId}/tasks${queryString}`,
				responseSchema: taskListResponseSchema,
			});
		},

		listProjectTimeEntries(projectId, query) {
			const search = buildTimeEntryListQueryString(query);

			return apiClient.requestJson({
				path: `/projects/${projectId}/time-entries?${search}`,
				responseSchema: timeEntryListResponseSchema,
			});
		},

		async removeAssignment(projectId, userId) {
			await apiClient.requestNoContent({
				method: 'DELETE',
				path: `/projects/${projectId}/assignments/${userId}`,
			});
		},

		updateProject(projectId, input) {
			return apiClient.requestJson({
				body: updateProjectSchema.parse(input),
				method: 'PATCH',
				path: `/projects/${projectId}`,
				responseSchema: projectResponseSchema,
			});
		},
	};
}

function createDefaultAdminProjectsClient(): AdminProjectsClient {
	return createAdminProjectsClient({
		apiClient: getAuthenticatedAppApiClient(),
	});
}

export const adminProjectsClient: AdminProjectsClient = {
	assignMember(projectId, userId) {
		return createDefaultAdminProjectsClient().assignMember(
			projectId,
			userId,
		);
	},
	backfillProjectBillableDefault(projectId, input) {
		return createDefaultAdminProjectsClient().backfillProjectBillableDefault(
			projectId,
			input,
		);
	},
	createProject(input) {
		return createDefaultAdminProjectsClient().createProject(input);
	},
	importGitHubProjects(input) {
		return createDefaultAdminProjectsClient().importGitHubProjects(input);
	},
	listImportedGitHubProjects() {
		return createDefaultAdminProjectsClient().listImportedGitHubProjects();
	},
	importGitHubRepositories(input) {
		return createDefaultAdminProjectsClient().importGitHubRepositories(input);
	},
	listImportedGitHubRepositories() {
		return createDefaultAdminProjectsClient().listImportedGitHubRepositories();
	},
	getManagementSummary(query?: AdminProjectsListQuery) {
		return createDefaultAdminProjectsClient().getManagementSummary(query);
	},
	getProject(projectId: string) {
		return createDefaultAdminProjectsClient().getProject(projectId);
	},
	listProjectTasks(projectId, query) {
		return createDefaultAdminProjectsClient().listProjectTasks(
			projectId,
			query,
		);
	},
	listProjectTimeEntries(projectId, query) {
		return createDefaultAdminProjectsClient().listProjectTimeEntries(
			projectId,
			query,
		);
	},
	listProjects(query?: AdminProjectsListQuery) {
		return createDefaultAdminProjectsClient().listProjects(query);
	},
	removeAssignment(projectId, userId) {
		return createDefaultAdminProjectsClient().removeAssignment(
			projectId,
			userId,
		);
	},
	updateProject(projectId, input) {
		return createDefaultAdminProjectsClient().updateProject(
			projectId,
			input,
		);
	},
};
