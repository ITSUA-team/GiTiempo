import { defineComponent, ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import type { ProjectResponse } from '@gitiempo/shared';
import { describe, expect, it, vi, type Mock } from 'vitest';

import { useProjectEditActions } from './useProjectEditActions';

const adminWorkspaceToken = `header.${btoa(JSON.stringify({ sub: 'admin', role: 'admin', workspaceId: '44444444-4444-4444-8444-444444444444' }))}.signature`;

function createToken(claims: Record<string, unknown>): string {
	return `header.${btoa(JSON.stringify(claims))}.signature`;
}

function createProject(
	overrides: Partial<ProjectResponse> = {},
): ProjectResponse {
	return {
		accessScope: 'project',
		capabilities: { canManageTasks: true },
		color: null,
		createdAt: '2026-05-01T10:00:00.000Z',
		defaultBillableForTasks: true,
		description: null,
		id: '00000000-0000-4000-8000-000000000001',
		isActive: true,
		members: [],
		name: 'Project Orion',
		referenceProvenance: null,
		source: 'manual',
		timeRoundingStepMinutes: null,
		totalSeconds: 0,
		trackingMode: 'managed',
		updatedAt: '2026-05-01T10:00:00.000Z',
		visibility: 'public',
		workspaceId: '44444444-4444-4444-8444-444444444444',
		...overrides,
	};
}

function createMember(
	userId: string,
	overrides: Partial<ProjectResponse['members'][number]> = {},
): ProjectResponse['members'][number] {
	return {
		avatarUrl: null,
		displayName: `Member ${userId}`,
		email: `${userId}@example.com`,
		role: 'member',
		userId,
		...overrides,
	};
}

type EditProjectsClient = {
	assignMember: Mock<(projectId: string, userId: string) => Promise<void>>;
	removeAssignment: Mock<
		(projectId: string, userId: string) => Promise<void>
	>;
	updateProject: Mock;
};

function createEditClient(): EditProjectsClient {
	return {
		assignMember: vi
			.fn<(projectId: string, userId: string) => Promise<void>>()
			.mockResolvedValue(undefined),
		removeAssignment: vi
			.fn<(projectId: string, userId: string) => Promise<void>>()
			.mockResolvedValue(undefined),
		// The inline save applies assignments only: no project PATCH, no
		// general-info fields, and no unchanged-name omission anywhere.
		updateProject: vi.fn(),
	};
}

function createDeferred<T>(): {
	promise: Promise<T>;
	resolve: (value: T) => void;
} {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((settled) => {
		resolve = settled;
	});

	return { promise, resolve };
}

function mountEditActions(client: EditProjectsClient) {
	const accessToken = ref<string | null>(adminWorkspaceToken);
	const callbacks = {
		collapseProjectRow: vi.fn(),
		onError: vi.fn(),
		refreshProjects: vi.fn().mockResolvedValue(undefined),
	};
	let actions!: ReturnType<typeof useProjectEditActions>;

	mount(
		defineComponent({
			setup() {
				actions = useProjectEditActions({
					accessToken,
					client,
					...callbacks,
				});

				return () => null;
			},
		}),
	);

	return { accessToken, actions, callbacks };
}

describe('useProjectEditActions', () => {
	it('applies member assignments and the manager change without a project PATCH', async () => {
		const project = createProject({
			members: [createMember('user-2', { role: 'pm' }), createMember('user-3')],
		});
		const client = createEditClient();
		const { actions } = mountEditActions(client);

		await actions.handleProjectEditSubmitted(project, {
			managerUserId: 'user-5',
			memberIds: ['user-4', 'user-3'],
		});
		await flushPromises();

		expect(client.updateProject).not.toHaveBeenCalled();
		expect(client.assignMember.mock.calls).toEqual([
			[project.id, 'user-4'],
			[project.id, 'user-5'],
		]);
		expect(client.removeAssignment.mock.calls).toEqual([
			[project.id, 'user-2'],
		]);
	});

	it('skips the manager removal when the member diff already removes the former manager', async () => {
		const project = createProject({
			members: [createMember('user-2', { role: 'pm' }), createMember('user-3')],
		});
		const client = createEditClient();
		const { actions } = mountEditActions(client);

		await actions.handleProjectEditSubmitted(project, {
			managerUserId: 'user-4',
			memberIds: ['user-4', 'user-3'],
		});
		await flushPromises();

		expect(client.updateProject).not.toHaveBeenCalled();
		expect(client.assignMember.mock.calls).toEqual([[project.id, 'user-4']]);
		expect(client.removeAssignment.mock.calls).toEqual([
			[project.id, 'user-2'],
		]);
	});

	it('removes the former manager separately when clearing the selection', async () => {
		const project = createProject({
			members: [createMember('user-2', { role: 'pm' })],
		});
		const client = createEditClient();
		const { actions } = mountEditActions(client);

		await actions.handleProjectEditSubmitted(project, {
			managerUserId: null,
			memberIds: ['user-2'],
		});
		await flushPromises();

		expect(client.assignMember).not.toHaveBeenCalled();
		expect(client.removeAssignment).toHaveBeenCalledWith(project.id, 'user-2');
	});

	it('preserves every untouched assignment for a public project save', async () => {
		const project = createProject({
			members: [createMember('user-2', { role: 'pm' })],
		});
		const client = createEditClient();
		const { actions, callbacks } = mountEditActions(client);

		await actions.handleProjectEditSubmitted(project, {
			managerUserId: 'user-2',
			memberIds: ['user-2'],
		});
		await flushPromises();

		expect(client.updateProject).not.toHaveBeenCalled();
		expect(client.assignMember).not.toHaveBeenCalled();
		expect(client.removeAssignment).not.toHaveBeenCalled();
		expect(callbacks.collapseProjectRow).toHaveBeenCalledWith(project);
		expect(callbacks.refreshProjects).toHaveBeenCalledTimes(1);
		expect(actions.savingProjectEditId.value).toBeNull();
	});

	it('collapses the editor and refreshes after a successful assignment save', async () => {
		const project = createProject({
			members: [createMember('user-3')],
		});
		const client = createEditClient();
		const { actions, callbacks } = mountEditActions(client);

		await actions.handleProjectEditSubmitted(project, {
			managerUserId: null,
			memberIds: [],
		});
		await flushPromises();

		expect(client.removeAssignment).toHaveBeenCalledWith(project.id, 'user-3');
		expect(callbacks.collapseProjectRow).toHaveBeenCalledWith(project);
		expect(callbacks.refreshProjects).toHaveBeenCalledTimes(1);
		expect(actions.savingProjectEditId.value).toBeNull();
	});

	it('reports assignment failures through onError without refreshing', async () => {
		const project = createProject({
			members: [createMember('user-3')],
		});
		const client = createEditClient();
		client.removeAssignment.mockRejectedValue(new Error('Assignment failed'));
		const { actions, callbacks } = mountEditActions(client);

		await actions.handleProjectEditSubmitted(project, {
			managerUserId: null,
			memberIds: [],
		});
		await flushPromises();

		expect(callbacks.onError).toHaveBeenCalledWith(
			'Assignment failed',
			expect.any(Error),
			'update-project',
		);
		expect(callbacks.collapseProjectRow).not.toHaveBeenCalled();
		expect(callbacks.refreshProjects).not.toHaveBeenCalled();
		expect(actions.savingProjectEditId.value).toBeNull();
	});

	it('ignores a PM save entirely', async () => {
		const project = createProject({
			members: [createMember('user-3')],
		});
		const client = createEditClient();
		const { accessToken, actions, callbacks } = mountEditActions(client);

		accessToken.value = createToken({
			sub: 'manager',
			role: 'pm',
			workspaceId: '44444444-4444-4444-8444-444444444444',
		});
		await flushPromises();

		await actions.handleProjectEditSubmitted(project, {
			managerUserId: 'user-2',
			memberIds: ['user-3'],
		});
		await flushPromises();

		expect(client.updateProject).not.toHaveBeenCalled();
		expect(client.assignMember).not.toHaveBeenCalled();
		expect(client.removeAssignment).not.toHaveBeenCalled();
		expect(callbacks.collapseProjectRow).not.toHaveBeenCalled();
		expect(callbacks.refreshProjects).not.toHaveBeenCalled();
		expect(actions.savingProjectEditId.value).toBeNull();
	});

	it.each([
		{ description: 'pm role', claims: { sub: 'admin', role: 'pm', workspaceId: '44444444-4444-4444-8444-444444444444' } },
		{ description: 'missing sub', claims: { role: 'admin', workspaceId: '44444444-4444-4444-8444-444444444444' } },
		{ description: 'missing workspace', claims: { sub: 'admin', role: 'admin' } },
	])(
		'sends no assignment when the retained scope is not a full admin: $description',
		async ({ claims }) => {
			const project = createProject();
			const client = createEditClient();
			const { accessToken, actions, callbacks } = mountEditActions(client);

			accessToken.value = createToken(claims);
			await flushPromises();

			await actions.handleProjectEditSubmitted(project, {
				managerUserId: null,
				memberIds: [],
			});
			await flushPromises();

			expect(client.assignMember).not.toHaveBeenCalled();
			expect(client.removeAssignment).not.toHaveBeenCalled();
			expect(callbacks.refreshProjects).not.toHaveBeenCalled();
		},
	);

	it('stops the assignment chain and keeps the saving state after a scope change', async () => {
		const project = createProject({
			members: [createMember('user-2', { role: 'pm' }), createMember('user-3')],
		});
		const client = createEditClient();
		const assignment = createDeferred<void>();
		client.removeAssignment.mockReturnValueOnce(assignment.promise);
		const { accessToken, actions, callbacks } = mountEditActions(client);

		void actions.handleProjectEditSubmitted(project, {
			managerUserId: null,
			memberIds: [],
		});
		await flushPromises();

		expect(client.removeAssignment).toHaveBeenCalledTimes(1);
		expect(client.assignMember).not.toHaveBeenCalled();

		accessToken.value = createToken({
			sub: 'admin',
			role: 'admin',
			workspaceId: '55555555-5555-4555-8555-555555555555',
		});
		await flushPromises();

		assignment.resolve(undefined);
		await flushPromises();

		expect(client.removeAssignment).toHaveBeenCalledTimes(1);
		expect(client.assignMember).not.toHaveBeenCalled();
		expect(callbacks.refreshProjects).not.toHaveBeenCalled();
		expect(actions.savingProjectEditId.value).toBe(project.id);
	});

	it('clears the saving state once the view catches up after success', async () => {
		const project = createProject();
		const client = createEditClient();
		const { actions } = mountEditActions(client);

		await actions.handleProjectEditSubmitted(project, {
			managerUserId: 'user-2',
			memberIds: ['user-2'],
		});
		await flushPromises();

		expect(actions.savingProjectEditId.value).toBeNull();
	});
});
