import { defineComponent, ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import type { ProjectResponse, UpdateProjectInput } from '@gitiempo/shared';
import { ApiError } from '@gitiempo/web-shared/http';
import { describe, expect, it, vi, type Mock } from 'vitest';

import { useProjectArchiveActions } from './useProjectArchiveActions';

const adminWorkspaceToken = `header.${btoa(JSON.stringify({ sub: 'admin', role: 'admin', workspaceId: '44444444-4444-4444-8444-444444444444' }))}.signature`;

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

type ArchiveProjectsClient = {
	updateProject: Mock<
		(projectId: string, input: UpdateProjectInput) => Promise<ProjectResponse>
	>;
};

function createArchiveClient(): ArchiveProjectsClient {
	return {
		updateProject: vi.fn<
			(projectId: string, input: UpdateProjectInput) => Promise<ProjectResponse>
		>(),
	};
}

function mountArchiveActions(client: ArchiveProjectsClient) {
	const accessToken = ref<string | null>(adminWorkspaceToken);
	const collapseProjectRow = vi.fn();
	const onError = vi.fn();
	const onRename = vi.fn();
	const refreshProjects = vi.fn().mockResolvedValue(undefined);
	const requireConfirmation = vi.fn();
	let actions!: ReturnType<typeof useProjectArchiveActions>;

	mount(
		defineComponent({
			setup() {
				actions = useProjectArchiveActions({
					accessToken,
					client,
					collapseProjectRow,
					onError,
					onRename,
					refreshProjects,
					requireConfirmation,
				});

				return () => null;
			},
		}),
	);

	return { actions, collapseProjectRow, onError, onRename, refreshProjects };
}

describe('useProjectArchiveActions', () => {
	it('explains the rename when unarchive succeeds with a different name', async () => {
		const project = createProject({ name: 'Project Orion', isActive: false });
		const client = createArchiveClient();
		client.updateProject.mockResolvedValue(
			createProject({ name: 'Project Orion (2)', isActive: true }),
		);
		const { actions, collapseProjectRow, onError, onRename, refreshProjects } =
			mountArchiveActions(client);

		await actions.handleUnarchive(project);
		await flushPromises();

		expect(client.updateProject).toHaveBeenCalledTimes(1);
		expect(client.updateProject).toHaveBeenCalledWith(project.id, {
			isActive: true,
		});
		expect(onRename).toHaveBeenCalledTimes(1);
		expect(onRename).toHaveBeenCalledWith(
			'Project Orion is now active as "Project Orion (2)", because another project already uses the original name.',
		);
		expect(onError).not.toHaveBeenCalled();
		expect(collapseProjectRow).toHaveBeenCalledWith(project);
		expect(refreshProjects).toHaveBeenCalledTimes(1);
	});

	it('stays quiet when unarchive succeeds without a rename', async () => {
		const project = createProject({ name: 'Project Orion', isActive: false });
		const client = createArchiveClient();
		client.updateProject.mockResolvedValue(
			createProject({ name: 'Project Orion', isActive: true }),
		);
		const { actions, onError, onRename, refreshProjects } = mountArchiveActions(
			client,
		);

		await actions.handleUnarchive(project);
		await flushPromises();

		expect(onRename).not.toHaveBeenCalled();
		expect(onError).not.toHaveBeenCalled();
		expect(refreshProjects).toHaveBeenCalledTimes(1);
	});

	it('surfaces the 409 restore-conflict message as an error without renaming', async () => {
		const project = createProject({ name: 'Project Orion', isActive: false });
		const client = createArchiveClient();
		// The exact restore-conflict wording is owned by the API; the
		// composable renders the server message verbatim and never derives it.
		const conflictError = new ApiError(
			'"Project Orion" cannot be unarchived while the active project is named the same. Rename the conflicting active project first.',
			{ body: { message: 'Conflict' }, status: 409 },
		);
		client.updateProject.mockRejectedValue(conflictError);
		const {
			actions,
			collapseProjectRow,
			onError,
			onRename,
			refreshProjects,
		} = mountArchiveActions(client);

		await actions.handleUnarchive(project);
		await flushPromises();

		expect(onError).toHaveBeenCalledTimes(1);
		expect(onError).toHaveBeenCalledWith(
			conflictError.message,
			conflictError,
			'unarchive-project',
		);
		expect(onRename).not.toHaveBeenCalled();
		expect(collapseProjectRow).not.toHaveBeenCalled();
		expect(refreshProjects).not.toHaveBeenCalled();
	});
});
