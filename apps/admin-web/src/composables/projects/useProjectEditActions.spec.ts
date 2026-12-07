import { defineComponent, ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import type { ProjectEditFormInput } from '@gitiempo/web-shared';
import type { UpdateProjectInput, ProjectResponse } from '@gitiempo/shared';
import { describe, expect, it, vi, type Mock } from 'vitest';

import { useProjectEditActions } from './useProjectEditActions';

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

type EditProjectsClient = {
	assignMember: Mock<(projectId: string, userId: string) => Promise<void>>;
	removeAssignment: Mock<
		(projectId: string, userId: string) => Promise<void>
	>;
	updateProject: Mock<
		(projectId: string, input: UpdateProjectInput) => Promise<ProjectResponse>
	>;
};

function createEditClient(): EditProjectsClient {
	return {
		assignMember: vi
			.fn<(projectId: string, userId: string) => Promise<void>>()
			.mockResolvedValue(undefined),
		removeAssignment: vi
			.fn<(projectId: string, userId: string) => Promise<void>>()
			.mockResolvedValue(undefined),
		updateProject: vi.fn<(projectId: string, input: UpdateProjectInput) => Promise<ProjectResponse>>(),
	};
}

function mountEditActions(client: EditProjectsClient) {
	const accessToken = ref<string | null>(adminWorkspaceToken);
	let actions!: ReturnType<typeof useProjectEditActions>;

	mount(
		defineComponent({
			setup() {
				actions = useProjectEditActions({
					accessToken,
					client,
					collapseProjectRow: vi.fn(),
					onError: vi.fn(),
					openProjectBackfillDialogIfNeeded: vi.fn().mockResolvedValue(undefined),
					refreshProjects: vi.fn().mockResolvedValue(undefined),
				});

				return () => null;
			},
		}),
	);

	return { actions };
}

describe('useProjectEditActions', () => {
	it('omits an unchanged name from the project PATCH', async () => {
		const project = createProject();
		const client = createEditClient();
		client.updateProject.mockResolvedValue(project);
		const { actions } = mountEditActions(client);

		await actions.handleProjectEditSubmitted(project, {
			name: 'Project Orion',
			defaultBillableForTasks: false,
			timeRoundingStepMinutes: null,
			visibility: 'public',
			memberIds: [],
		});
		await flushPromises();

		expect(client.updateProject).toHaveBeenCalledTimes(1);
		expect(client.updateProject).toHaveBeenCalledWith(project.id, {
			defaultBillableForTasks: false,
			timeRoundingStepMinutes: null,
			visibility: 'public',
		});
		expect(client.assignMember).not.toHaveBeenCalled();
		expect(client.removeAssignment).not.toHaveBeenCalled();
	});

	it('sends the name only when the project is renamed', async () => {
		const project = createProject();
		const client = createEditClient();
		client.updateProject.mockResolvedValue(createProject({ name: 'Project Orion II' }));
		const { actions } = mountEditActions(client);

		const input: ProjectEditFormInput = {
			name: 'Project Orion II',
			defaultBillableForTasks: true,
			timeRoundingStepMinutes: 15,
			visibility: 'public',
			memberIds: [],
		};
		await actions.handleProjectEditSubmitted(project, input);
		await flushPromises();

		expect(client.updateProject).toHaveBeenCalledWith(project.id, {
			name: 'Project Orion II',
			defaultBillableForTasks: true,
			timeRoundingStepMinutes: 15,
			visibility: 'public',
		});
		expect(client.assignMember).not.toHaveBeenCalled();
		expect(client.removeAssignment).not.toHaveBeenCalled();
	});
});
