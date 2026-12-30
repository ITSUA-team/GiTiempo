import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuthenticatedApiClient } from '@gitiempo/web-shared/http';

import { createAdminOrganizationsClient } from './admin-organizations-client';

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

function lastRequestUrl(fetchFn: ReturnType<typeof vi.fn<typeof fetch>>): string {
	const [url] = fetchFn.mock.calls.at(-1) ?? [];

	if (typeof url !== 'string') {
		throw new Error('Expected request url');
	}

	return url;
}

const organizationId = '55555555-5555-4555-8555-555555555555';

const organizationSummary = {
	activeProjectCount: 2,
	activeTaskCount: 4,
	avatarUrl: null,
	canonicalLogin: 'acme-corp',
	classification: 'external',
	createdAt: '2026-05-01T10:00:00.000Z',
	displayName: 'Acme Corp',
	id: organizationId,
	isArchived: false,
	projectCount: 5,
	runningTimeEntryCount: 0,
	updatedAt: '2026-05-01T10:00:00.000Z',
};

describe('createAdminOrganizationsClient', () => {
	const fetchFn = vi.fn<typeof fetch>();
	const client = createAdminOrganizationsClient({
		apiClient: createTestApiClient(fetchFn),
	});

	beforeEach(() => {
		fetchFn.mockReset();
	});

	it('lists organizations with auth headers and no default query string', async () => {
		fetchFn.mockResolvedValue(jsonResponse({ data: [organizationSummary] }));

		const result = await client.listOrganizations();

		expect(fetchFn).toHaveBeenCalledWith(
			'https://api.example.test/organizations',
			expect.objectContaining({
				headers: expect.objectContaining({
					Authorization: 'Bearer access-token',
				}),
				method: 'GET',
			}),
		);
		expect(result.data).toHaveLength(1);
		expect(result.data[0]).toEqual(
			expect.objectContaining({
				classification: 'external',
				displayName: 'Acme Corp',
				id: organizationId,
				projectCount: 5,
			}),
		);
	});

	it('passes explicit organization list filters as query parameters', async () => {
		fetchFn.mockResolvedValue(jsonResponse({ data: [] }));

		await client.listOrganizations({
			archived: false,
			classification: 'external',
			includeArchived: false,
			search: '  acme  ',
			sort: 'projectCount',
		});

		expect(lastRequestUrl(fetchFn)).toBe(
			'https://api.example.test/organizations?includeArchived=false&archived=false'
				+ '&classification=external&search=acme&sort=projectCount',
		);
	});

	it('omits unset organization list filters from the query string', async () => {
		fetchFn.mockResolvedValue(jsonResponse({ data: [] }));

		await client.listOrganizations({ classification: 'manual' });

		expect(lastRequestUrl(fetchFn)).toBe(
			'https://api.example.test/organizations?classification=manual',
		);
	});

	it('rejects invalid organization list queries before sending requests', async () => {
		expect(() => {
			void client.listOrganizations({
				classification: 'bogus' as 'manual',
			});
		}).toThrow();
		expect(fetchFn).not.toHaveBeenCalled();
	});

	it('creates a manual organization with the display-name payload', async () => {
		fetchFn.mockResolvedValue(
			jsonResponse({
				...organizationSummary,
				canonicalLogin: null,
				classification: 'manual',
			}),
		);

		const result = await client.createOrganization({
			displayName: 'Manual QA',
		});

		expect(fetchFn).toHaveBeenCalledWith(
			'https://api.example.test/organizations',
			expect.objectContaining({
				headers: expect.objectContaining({
					Authorization: 'Bearer access-token',
					'Content-Type': 'application/json',
				}),
				method: 'POST',
			}),
		);
		expect(getRequestBody(fetchFn)).toEqual({ displayName: 'Manual QA' });
		expect(result.classification).toBe('manual');
		expect(result.canonicalLogin).toBeNull();
	});

	it('rejects empty display names before sending create and rename requests', async () => {
		expect(() => {
			void client.createOrganization({ displayName: '' });
		}).toThrow();
		expect(() => {
			void client.renameOrganization(organizationId, {
				displayName: '',
			});
		}).toThrow();
		expect(fetchFn).not.toHaveBeenCalled();
	});

	it('renames an organization with a PATCH body', async () => {
		fetchFn.mockResolvedValue(
			jsonResponse({
				...organizationSummary,
				displayName: 'Acme Renamed',
			}),
		);

		const result = await client.renameOrganization(organizationId, {
			displayName: 'Acme Renamed',
		});

		expect(fetchFn).toHaveBeenCalledWith(
			`https://api.example.test/organizations/${organizationId}`,
			expect.objectContaining({
				method: 'PATCH',
			}),
		);
		expect(getRequestBody(fetchFn)).toEqual({
			displayName: 'Acme Renamed',
		});
		expect(result.displayName).toBe('Acme Renamed');
	});

	it('archives an organization and parses the affected cascade counts', async () => {
		fetchFn.mockResolvedValue(
			jsonResponse({
				affectedProjects: 2,
				affectedTasks: 7,
				organization: { ...organizationSummary, isArchived: true },
				stoppedRunningEntries: 1,
			}),
		);

		const result = await client.archiveOrganization(organizationId);

		expect(fetchFn).toHaveBeenCalledWith(
			`https://api.example.test/organizations/${organizationId}/archive`,
			expect.objectContaining({
				method: 'POST',
			}),
		);
		expect(result).toEqual(
			expect.objectContaining({
				affectedProjects: 2,
				affectedTasks: 7,
				stoppedRunningEntries: 1,
			}),
		);
		expect(result.organization.isArchived).toBe(true);
	});

	it('deletes an organization and parses the deleted-data counts', async () => {
		fetchFn.mockResolvedValue(
			jsonResponse({
				deletedProjects: 2,
				deletedTasks: 7,
				deletedTimeEntries: 12,
			}),
		);

		const result = await client.deleteOrganization(organizationId);

		expect(fetchFn).toHaveBeenCalledWith(
			`https://api.example.test/organizations/${organizationId}`,
			expect.objectContaining({
				method: 'DELETE',
			}),
		);
		expect(result).toEqual({
			deletedProjects: 2,
			deletedTasks: 7,
			deletedTimeEntries: 12,
		});
	});

	it('unarchives with a bodyless authenticated POST and validates the restore response', async () => {
		const response = {
			affectedProjects: 2,
			affectedTasks: 3,
			organization: { ...organizationSummary, inactiveTaskCount: 0 },
			renamedProjects: [{
				projectId: '11111111-1111-4111-8111-111111111111',
				oldName: 'Atlas',
				newName: 'Atlas (2)',
			}],
		};
		fetchFn.mockResolvedValueOnce(jsonResponse(response));
		expect(await client.unarchiveOrganization(organizationId)).toEqual(response);
		expect(fetchFn).toHaveBeenCalledWith(
			`https://api.example.test/organizations/${organizationId}/unarchive`,
			expect.objectContaining({
				method: 'POST',
				headers: expect.objectContaining({ Authorization: 'Bearer access-token' }),
			}),
		);
		expect(fetchFn.mock.calls[0]?.[1]?.body).toBeUndefined();

		fetchFn.mockResolvedValueOnce(jsonResponse({ ...response, organization: organizationSummary }));
		await expect(client.unarchiveOrganization(organizationId)).rejects.toThrow();
		fetchFn.mockResolvedValueOnce(jsonResponse({ ...response, affectedTasks: -1 }));
		await expect(client.unarchiveOrganization(organizationId)).rejects.toThrow();
		fetchFn.mockResolvedValueOnce(jsonResponse({ message: 'Try again.' }, 409));
		await expect(client.unarchiveOrganization(organizationId)).rejects.toMatchObject({
			message: 'Try again.',
			status: 409,
		});
	});

	it('keeps legacy list, rename and archive contracts compatible with omitted counts', async () => {
		fetchFn.mockResolvedValueOnce(jsonResponse({ data: [organizationSummary] }));
		expect((await client.listOrganizations()).data[0]?.inactiveTaskCount).toBeUndefined();
		fetchFn.mockResolvedValueOnce(jsonResponse(organizationSummary));
		expect((await client.renameOrganization(organizationId, { displayName: 'Acme Corp' })).inactiveTaskCount).toBeUndefined();
		fetchFn.mockResolvedValueOnce(jsonResponse({
			affectedProjects: 0,
			affectedTasks: 0,
			organization: { ...organizationSummary, isArchived: true },
			stoppedRunningEntries: 0,
		}));
		expect((await client.archiveOrganization(organizationId)).organization.inactiveTaskCount).toBeUndefined();
		fetchFn.mockResolvedValueOnce(jsonResponse({ data: [{ ...organizationSummary, inactiveTaskCount: 0 }] }));
		expect((await client.listOrganizations()).data[0]?.inactiveTaskCount).toBe(0);
	});

	it('converts an organization to allowed and parses the installation setup', async () => {
		fetchFn.mockResolvedValue(
			jsonResponse({
				installationSetup: {
					expiresAt: '2026-05-01T10:30:00.000Z',
					installationUrl: 'https://github.com/apps/example/installations/new',
					state: '5f8a3c9d2e7b4a1f8c6d3e9b2a7f4c8d',
				},
				organization: {
					...organizationSummary,
					classification: 'allowed',
				},
			}),
		);

		const result = await client.convertToAllowed(organizationId);

		expect(fetchFn).toHaveBeenCalledWith(
			`https://api.example.test/organizations/${organizationId}/convert-to-allowed`,
			expect.objectContaining({
				method: 'POST',
			}),
		);
		expect(result.organization.classification).toBe('allowed');
		expect(result.installationSetup).toEqual(
			expect.objectContaining({
				installationUrl: 'https://github.com/apps/example/installations/new',
			}),
		);
	});

	it('unlinks an organization from the allow list returning the updated summary', async () => {
		fetchFn.mockResolvedValue(
			jsonResponse({
				...organizationSummary,
				classification: 'external',
			}),
		);

		const result = await client.unlinkFromAllowList(organizationId);

		expect(fetchFn).toHaveBeenCalledWith(
			`https://api.example.test/organizations/${organizationId}/unlink-allow-list`,
			expect.objectContaining({
				headers: expect.objectContaining({
					Authorization: 'Bearer access-token',
				}),
				method: 'POST',
			}),
		);
		expect(result.classification).toBe('external');
	});

	it('propagates API errors using the message then error then status fallback', async () => {
		fetchFn.mockResolvedValue(
			jsonResponse(
				{ message: 'Only archived organizations can be deleted.' },
				409,
			),
		);

		await expect(client.deleteOrganization(organizationId)).rejects.toThrow(
			'Only archived organizations can be deleted.',
		);

		fetchFn.mockResolvedValue(
			jsonResponse({ error: 'Organization not found' }, 404),
		);

		await expect(client.archiveOrganization(organizationId)).rejects.toThrow(
			'Organization not found',
		);

		fetchFn.mockResolvedValue(
			new Response('<html>gateway error</html>', { status: 502 }),
		);

		await expect(client.listOrganizations()).rejects.toThrow(
			'Request failed with 502',
		);
	});
});
