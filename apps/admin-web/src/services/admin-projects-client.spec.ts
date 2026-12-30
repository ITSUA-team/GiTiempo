import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuthenticatedApiClient } from '@gitiempo/web-shared/http';

import { createAdminProjectsClient } from './admin-projects-client';

function createTestApiClient(fetchFn: typeof fetch) {
	return createAuthenticatedApiClient({
		apiBaseUrl: 'https://api.example.test',
		fetchFn,
		getToken: () => 'access-token',
		onRefreshFailed: vi.fn(),
		refreshAccessToken: async () => 'access-token',
	});
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		headers: { 'Content-Type': 'application/json' },
		status,
	});
}

function getRequestBody(fetchFn: ReturnType<typeof vi.fn<typeof fetch>>): unknown {
	const [, requestOptions] = fetchFn.mock.calls.at(-1) ?? [];
	const body = requestOptions?.body;

	if (typeof body !== 'string') {
		throw new Error('Expected request body');
	}

	return JSON.parse(body);
}

const projectResponse = {
	accessScope: 'project',
	capabilities: { canManageTasks: true },
	color: null,
	createdAt: '2026-05-01T10:00:00.000Z',
	defaultBillableForTasks: false,
	timeRoundingStepMinutes: null,
	description: null,
	id: '11111111-1111-4111-8111-111111111111',
	isActive: true,
	members: [],
	name: 'Project Orion',
	source: 'manual',
	referenceProvenance: null,
	trackingMode: 'managed',
	totalSeconds: 3600,
	updatedAt: '2026-05-01T10:00:00.000Z',
	visibility: 'private',
	workspaceId: '22222222-2222-4222-8222-222222222222',
};

const taskResponse = {
	accessScope: 'project',
	capabilities: { canManageTasks: true },
	createdAt: '2026-05-01T10:00:00.000Z',
	defaultBillableForTimeEntries: false,
	githubIssue: null,
	id: '33333333-3333-4333-8333-333333333333',
	isActive: true,
	projectId: projectResponse.id,
	status: 'open',
	title: 'Improve reports filters',
	updatedAt: '2026-05-01T10:00:00.000Z',
	workspaceId: projectResponse.workspaceId,
};

describe('createAdminProjectsClient', () => {
	const fetchFn = vi.fn<typeof fetch>();
	const client = createAdminProjectsClient({
		apiClient: createTestApiClient(fetchFn),
	});

	beforeEach(() => {
		fetchFn.mockReset();
	});

	it('creates projects with the billable default payload', async () => {
		fetchFn.mockResolvedValue(jsonResponse(projectResponse));

		const result = await client.createProject({
			defaultBillableForTasks: false,
			name: 'Project Orion',
			visibility: 'private',
		});

		expect(fetchFn).toHaveBeenCalledWith(
			'https://api.example.test/projects',
			expect.objectContaining({
				headers: expect.objectContaining({
					Authorization: 'Bearer access-token',
					'Content-Type': 'application/json',
				}),
				method: 'POST',
			}),
		);
		expect(getRequestBody(fetchFn)).toEqual({
			defaultBillableForTasks: false,
			name: 'Project Orion',
			visibility: 'private',
		});
		expect(result.defaultBillableForTasks).toBe(false);
	});

	it('sends the time rounding step in create and update payloads', async () => {
		fetchFn.mockResolvedValue(jsonResponse(projectResponse));

		await client.createProject({
			defaultBillableForTasks: false,
			name: 'Project Orion',
			timeRoundingStepMinutes: null,
			visibility: 'private',
		});

		expect(getRequestBody(fetchFn)).toMatchObject({
			timeRoundingStepMinutes: null,
		});

		fetchFn.mockResolvedValue(jsonResponse(projectResponse));

		await client.updateProject(projectResponse.id, {
			timeRoundingStepMinutes: 15,
		});

		expect(getRequestBody(fetchFn)).toEqual({
			timeRoundingStepMinutes: 15,
		});
	});

	it('updates projects with the future default only', async () => {
		fetchFn.mockResolvedValue(
			jsonResponse({ ...projectResponse, defaultBillableForTasks: true }),
		);

		await client.updateProject(projectResponse.id, {
			defaultBillableForTasks: true,
			visibility: 'public',
		});

		expect(fetchFn).toHaveBeenCalledWith(
			`https://api.example.test/projects/${projectResponse.id}`,
			expect.objectContaining({
				method: 'PATCH',
			}),
		);
		expect(getRequestBody(fetchFn)).toEqual({
			defaultBillableForTasks: true,
			visibility: 'public',
		});
	});

	it('loads downstream tasks and project time entries for backfill detection', async () => {
		fetchFn
			.mockResolvedValueOnce(jsonResponse([taskResponse]))
			.mockResolvedValueOnce(
				jsonResponse({
					items: [],
					meta: { limit: 1, page: 1, total: 3, totalPages: 3 },
				}),
			);

		await expect(
			client.listProjectTasks(projectResponse.id, { includeInactive: true }),
		).resolves.toHaveLength(1);
		await expect(
			client.listProjectTimeEntries(projectResponse.id, { limit: 1 }),
		).resolves.toEqual(
			expect.objectContaining({
				meta: expect.objectContaining({ total: 3 }),
			}),
		);

		expect(fetchFn).toHaveBeenNthCalledWith(
			1,
			`https://api.example.test/projects/${projectResponse.id}/tasks?includeInactive=true`,
			expect.objectContaining({ method: 'GET' }),
		);
		expect(fetchFn).toHaveBeenNthCalledWith(
			2,
			`https://api.example.test/projects/${projectResponse.id}/time-entries?page=1&limit=1`,
			expect.objectContaining({ method: 'GET' }),
		);
	});

	it('requests projects without an organization filter by default', async () => {
		fetchFn.mockImplementation(() => Promise.resolve(jsonResponse([])));

		await client.listProjects();

		expect(fetchFn).toHaveBeenCalledWith(
			'https://api.example.test/projects',
			expect.objectContaining({ method: 'GET' }),
		);
	});

	it('requests projects filtered by organization id or the ungrouped sentinel', async () => {
		fetchFn.mockImplementation(() => Promise.resolve(jsonResponse([])));

		await client.listProjects({
			organizationId: '44444444-4444-4444-8444-444444444444',
		});
		await client.listProjects({ organizationId: 'none' });

		expect(fetchFn).toHaveBeenNthCalledWith(
			1,
			'https://api.example.test/projects?organizationId=44444444-4444-4444-8444-444444444444',
			expect.objectContaining({ method: 'GET' }),
		);
		expect(fetchFn).toHaveBeenNthCalledWith(
			2,
			'https://api.example.test/projects?organizationId=none',
			expect.objectContaining({ method: 'GET' }),
		);
	});

	it('rejects invalid organization filters before sending projects requests', async () => {
		expect(() => {
			void client.listProjects({ organizationId: 'ungrouped' });
		}).toThrow();
		expect(fetchFn).not.toHaveBeenCalled();
	});

	it('requests a project detail with the server-derived provider summary', async () => {
		fetchFn.mockResolvedValue(
			jsonResponse({
				...projectResponse,
				hasExistingTasks: true,
				hasExistingTimeEntries: false,
				providerSummary: {
					source: 'github',
					externalType: 'repository',
					externalKey: 'itsua-team/gitiempo',
					externalUrl: 'https://github.com/itsua-team/gitiempo',
				},
				trackedSummary: {
					billableSeconds: 1800,
					billableShare: 0.5,
					lastActivityAt: '2026-05-02T10:00:00.000Z',
					totalSeconds: 3600,
				},
				assignedMembersSummary: {
					count: 0,
					previewMembers: [],
					remainingCount: 0,
				},
			}),
		);

		const result = await client.getProject(projectResponse.id);

		expect(fetchFn).toHaveBeenCalledWith(
			`https://api.example.test/projects/${projectResponse.id}`,
			expect.objectContaining({
				headers: expect.objectContaining({
					Authorization: 'Bearer access-token',
				}),
				method: 'GET',
			}),
		);
		expect(result.providerSummary).toEqual({
			source: 'github',
			externalType: 'repository',
			externalKey: 'itsua-team/gitiempo',
			externalUrl: 'https://github.com/itsua-team/gitiempo',
		});
		expect(result.hasExistingTasks).toBe(true);
		expect(result.hasExistingTimeEntries).toBe(false);
	});

	it('requests the management summary scoped by organization context', async () => {
		fetchFn.mockImplementation(() =>
			Promise.resolve(
				jsonResponse({ activeProjects: 0, privateProjects: 0, publicProjects: 0 }),
			),
		);

		await client.getManagementSummary();
		await client.getManagementSummary({ organizationId: 'none' });

		expect(fetchFn).toHaveBeenNthCalledWith(
			1,
			'https://api.example.test/projects/management-summary',
			expect.objectContaining({ method: 'GET' }),
		);
		expect(fetchFn).toHaveBeenNthCalledWith(
			2,
			'https://api.example.test/projects/management-summary?organizationId=none',
			expect.objectContaining({ method: 'GET' }),
		);
	});

	it('posts explicit billable-default backfills', async () => {
		fetchFn.mockResolvedValue(
			jsonResponse({ tasksUpdated: 2, timeEntriesUpdated: 5 }),
		);

		const result = await client.backfillProjectBillableDefault(projectResponse.id, {
			updateTasks: true,
			updateTimeEntries: true,
		});

		expect(fetchFn).toHaveBeenCalledWith(
			`https://api.example.test/projects/${projectResponse.id}/billable-default/backfill`,
			expect.objectContaining({
				headers: expect.objectContaining({
					Authorization: 'Bearer access-token',
					'Content-Type': 'application/json',
				}),
				method: 'POST',
			}),
		);
		expect(getRequestBody(fetchFn)).toEqual({
			updateTasks: true,
			updateTimeEntries: true,
		});
		expect(result).toEqual({ tasksUpdated: 2, timeEntriesUpdated: 5 });
	});

	it('rejects empty backfill selections before sending requests', async () => {
		expect(() => {
			void client.backfillProjectBillableDefault(projectResponse.id, {});
		}).toThrow('At least one existing record type must be selected');
		expect(fetchFn).not.toHaveBeenCalled();
	});
});
