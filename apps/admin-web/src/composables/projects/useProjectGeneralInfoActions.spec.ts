import { defineComponent, ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import type { ProjectResponse } from '@gitiempo/shared';
import { describe, expect, it, vi, type Mock } from 'vitest';

import {
  useProjectGeneralInfoActions,
} from './useProjectGeneralInfoActions';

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

type SaveProjectClient = {
	updateProject: Mock<
		(
			projectId: string,
			input: Record<string, unknown>,
		) => Promise<ProjectResponse>
	>;
};

function createActionsClient(): SaveProjectClient {
	return {
		updateProject:
			vi.fn<
				(
					projectId: string,
					input: Record<string, unknown>,
				) => Promise<ProjectResponse>
			>(),
	};
}

interface MountGeneralInfoActionsOptions {
	client: SaveProjectClient;
	accessToken?: string;
	onSaved?: Mock<(project: ProjectResponse) => void>;
	openProjectBackfillDialogIfNeeded?: Mock<
		(project: ProjectResponse) => Promise<void>
	>;
}

function mountGeneralInfoActions({
	client,
	accessToken = adminWorkspaceToken,
	onSaved = vi.fn(),
	openProjectBackfillDialogIfNeeded = vi
		.fn()
		.mockResolvedValue(undefined),
}: MountGeneralInfoActionsOptions) {
	const accessTokenRef = ref<string | null>(accessToken);
	let actions!: ReturnType<typeof useProjectGeneralInfoActions>;

	mount(
		defineComponent({
			setup() {
				actions = useProjectGeneralInfoActions({
					accessToken: accessTokenRef,
					client,
					onSaved,
					openProjectBackfillDialogIfNeeded,
				});

				return () => null;
			},
		}),
	);

	return { actions, accessTokenRef, onSaved, openProjectBackfillDialogIfNeeded };
}

describe('useProjectGeneralInfoActions', () => {
	it('sends no PATCH when the form values match the loaded project', async () => {
		const project = createProject();
		const client = createActionsClient();
		const { actions } = mountGeneralInfoActions({ client });

		await actions.saveProjectGeneralInfo(project, {
			color: '',
			defaultBillableForTasks: true,
			description: '',
			name: 'Project Orion',
			timeRoundingStepMinutes: 0,
			visibility: 'public',
		});
		await flushPromises();

		expect(client.updateProject).not.toHaveBeenCalled();
	});

	it('sends exactly the changed fields and normalizes empty inputs to null', async () => {
		const project = createProject({
			description: 'Original description',
			color: '#00ff00',
			timeRoundingStepMinutes: 15,
		});
		const client = createActionsClient();
		client.updateProject.mockResolvedValue(project);
		const { actions } = mountGeneralInfoActions({ client });

		await actions.saveProjectGeneralInfo(project, {
			color: '',
			defaultBillableForTasks: true,
			description: '',
			name: 'Project Orion',
			timeRoundingStepMinutes: 0,
			visibility: 'public',
		});
		await flushPromises();

		expect(client.updateProject).toHaveBeenCalledTimes(1);
		expect(client.updateProject).toHaveBeenCalledWith(project.id, {
			color: null,
			description: null,
			timeRoundingStepMinutes: null,
		});
	});

	it('sends the name when the admin renamed the project, including casing-only changes', async () => {
		const project = createProject();
		const client = createActionsClient();
		client.updateProject.mockResolvedValue(
			createProject({ name: 'project orion' }),
		);
		const { actions } = mountGeneralInfoActions({ client });

		await actions.saveProjectGeneralInfo(project, {
			color: '',
			defaultBillableForTasks: true,
			description: '',
			name: 'project orion',
			timeRoundingStepMinutes: 0,
			visibility: 'public',
		});
		await flushPromises();

		expect(client.updateProject).toHaveBeenCalledWith(project.id, {
			name: 'project orion',
		});
	});

	it('keeps a concurrent rename by another admin when only the description changed', async () => {
		const project = createProject();
		const client = createActionsClient();
		client.updateProject.mockResolvedValue(
			createProject({ description: 'Handled by another team' }),
		);
		const { actions } = mountGeneralInfoActions({ client });

		await actions.saveProjectGeneralInfo(project, {
			color: '',
			defaultBillableForTasks: true,
			description: 'Handled by another team',
			name: 'Project Orion',
			timeRoundingStepMinutes: 0,
			visibility: 'public',
		});
		await flushPromises();

		expect(client.updateProject).toHaveBeenCalledWith(project.id, {
			description: 'Handled by another team',
		});
	});

	it('opens the backfill offer on the success path when the saved default changed', async () => {
		const project = createProject();
		const savedProject = createProject({ defaultBillableForTasks: false });
		const client = createActionsClient();
		client.updateProject.mockResolvedValue(savedProject);
		const { actions, openProjectBackfillDialogIfNeeded } =
			mountGeneralInfoActions({ client });

		await actions.saveProjectGeneralInfo(project, {
			color: '',
			defaultBillableForTasks: false,
			description: '',
			name: 'Project Orion',
			timeRoundingStepMinutes: 0,
			visibility: 'public',
		});
		await flushPromises();

		expect(openProjectBackfillDialogIfNeeded).toHaveBeenCalledWith(
			savedProject,
		);
	});

	it('does not open the backfill offer when the saved default is unchanged', async () => {
		const project = createProject();
		const client = createActionsClient();
		client.updateProject.mockResolvedValue(project);
		const { actions, openProjectBackfillDialogIfNeeded } =
			mountGeneralInfoActions({ client });

		await actions.saveProjectGeneralInfo(project, {
			color: '',
			defaultBillableForTasks: true,
			description: 'Description changed',
			name: 'Project Orion',
			timeRoundingStepMinutes: 0,
			visibility: 'public',
		});
		await flushPromises();

		expect(openProjectBackfillDialogIfNeeded).not.toHaveBeenCalled();
	});

	it('opens the backfill offer on the error path after the future default was saved', async () => {
		const project = createProject();
		const savedProject = createProject({ defaultBillableForTasks: false });
		const client = createActionsClient();
		client.updateProject.mockResolvedValue(savedProject);
		const onSaved = vi.fn(() => {
			throw new Error('View state update failed');
		});
		const { actions, openProjectBackfillDialogIfNeeded } =
			mountGeneralInfoActions({ client, onSaved });

		await expect(
			actions.saveProjectGeneralInfo(project, {
				color: '',
				defaultBillableForTasks: false,
				description: '',
				name: 'Project Orion',
				timeRoundingStepMinutes: 0,
				visibility: 'public',
			}),
		).rejects.toThrow('View state update failed');
		await flushPromises();

		expect(openProjectBackfillDialogIfNeeded).toHaveBeenCalledWith(
			savedProject,
		);
		expect(actions.saving.value).toBe(false);
	});

	it('propagates a name-conflict 409 to the caller', async () => {
		const project = createProject();
		const client = createActionsClient();
		client.updateProject.mockRejectedValue(
			Object.assign(
				new Error('A project named "Taken Name" already exists in this workspace.'),
				{ status: 409 },
			),
		);
		const { actions } = mountGeneralInfoActions({ client });

		await expect(
			actions.saveProjectGeneralInfo(project, {
				color: '',
				defaultBillableForTasks: true,
				description: '',
				name: 'Taken Name',
				timeRoundingStepMinutes: 0,
				visibility: 'public',
			}),
		).rejects.toThrow('already exists in this workspace');
		await flushPromises();

		expect(actions.saving.value).toBe(false);
	});

	it('sends nothing when the current user is not a workspace admin', async () => {
		const project = createProject();
		const client = createActionsClient();
		const { actions } = mountGeneralInfoActions({
			client,
			accessToken: `header.${btoa(JSON.stringify({ sub: 'member', role: 'member', workspaceId: '44444444-4444-4444-8444-444444444444' }))}.signature`,
		});

		await actions.saveProjectGeneralInfo(project, {
			color: '',
			defaultBillableForTasks: false,
			description: '',
			name: 'Project Orion',
			timeRoundingStepMinutes: 0,
			visibility: 'public',
		});
		await flushPromises();

		expect(client.updateProject).not.toHaveBeenCalled();
	});

	it('drops a save that became stale after a workspace switch', async () => {
		const project = createProject();
		const client = createActionsClient();
		client.updateProject.mockReturnValue(
			new Promise((resolve) => {
				setTimeout(
					() => resolve(createProject({ description: 'Stale' })),
					0,
				);
			}),
		);
		const { actions, accessTokenRef, onSaved } = mountGeneralInfoActions({
			client,
		});

		const saving = actions.saveProjectGeneralInfo(project, {
			color: '',
			defaultBillableForTasks: true,
			description: 'Stale',
			name: 'Project Orion',
			timeRoundingStepMinutes: 0,
			visibility: 'public',
		});
		accessTokenRef.value = `header.${btoa(JSON.stringify({ sub: 'admin', role: 'admin', workspaceId: '55555555-5555-4555-8555-555555555555' }))}.signature`;
		await expect(saving).resolves.toBeUndefined();
		await flushPromises();

		expect(onSaved).not.toHaveBeenCalled();
		expect(actions.saving.value).toBe(false);
	});
});
