import { ref } from 'vue';
import type { ProjectResponse } from '@gitiempo/shared';

import {
  adminProjectsClient,
  type AdminProjectsClient,
} from '@/services/admin-projects-client';

interface ProjectBackfillDialogState {
  hasTasks: boolean;
  hasTimeEntries: boolean;
  projectId: string;
  projectName: string;
  updateTasks: boolean;
  updateTimeEntries: boolean;
}

interface UseProjectBillableBackfillFlowOptions {
  getVisit?: () => number;
  client?: Pick<
    AdminProjectsClient,
    'backfillProjectBillableDefault' | 'getProject'
  >;
  onError: (message: string, error: unknown, action: string) => void;
  onSuccess: (message: string) => void;
  refreshProjects?: () => Promise<void>;
}

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function useProjectBillableBackfillFlow({
  getVisit = () => 0,
  client = adminProjectsClient,
  onError,
  onSuccess,
  refreshProjects,
}: UseProjectBillableBackfillFlowOptions) {
  const projectBackfillDialog = ref<ProjectBackfillDialogState | null>(null);
  const submittingProjectBackfill = ref(false);

  async function openProjectBackfillDialogIfNeeded(
    project: ProjectResponse,
  ): Promise<void> {
    const visit = getVisit();
    try {
      // GET /projects/:id stays read-authorized for archived projects, unlike
      // the task-listing discovery it replaces; the optional indicators read
      // as "no records" when absent, as own-time detail reads omit them.
      const detail = await client.getProject(project.id);
      if (visit !== getVisit()) return;
      const hasTasks = detail.hasExistingTasks === true;
      const hasTimeEntries = detail.hasExistingTimeEntries === true;

      if (!hasTasks && !hasTimeEntries) {
        return;
      }

      projectBackfillDialog.value = {
        hasTasks,
        hasTimeEntries,
        projectId: project.id,
        projectName: project.name,
        updateTasks: hasTasks,
        updateTimeEntries: hasTimeEntries,
      };
    } catch (error) {
      if (visit !== getVisit()) return;
      onError(
        getErrorMessage(error, 'Failed to check existing project records'),
        error,
        'check-project-backfill',
      );
    }
  }

  function closeProjectBackfillDialog(): void {
    if (submittingProjectBackfill.value) {
      return;
    }

    projectBackfillDialog.value = null;
  }

  async function handleProjectBackfillSubmitted(): Promise<void> {
    const visit = getVisit();
    const dialog = projectBackfillDialog.value;

    if (!dialog) {
      return;
    }

    submittingProjectBackfill.value = true;

    try {
      const result = await client.backfillProjectBillableDefault(
        dialog.projectId,
        {
          updateTasks: dialog.updateTasks,
          updateTimeEntries: dialog.updateTimeEntries,
        },
      );
      if (visit !== getVisit()) return;
      const updatedCount = result.tasksUpdated + result.timeEntriesUpdated;

      onSuccess(
        `${updatedCount} existing ${updatedCount === 1 ? 'record has' : 'records have'} been updated.`,
      );
      projectBackfillDialog.value = null;
      // Optional caller hook: pages that keep no project collection to refresh
      // (for example the project edit page) simply omit the option.
      await refreshProjects?.();
      if (visit !== getVisit()) return;
    } catch (error) {
      if (visit !== getVisit()) return;
      onError(
        getErrorMessage(error, 'Failed to update existing records'),
        error,
        'backfill-project-default',
      );
    } finally {
      if (visit === getVisit()) submittingProjectBackfill.value = false;
    }
  }

  return {
    closeProjectBackfillDialog,
    handleProjectBackfillSubmitted,
    openProjectBackfillDialogIfNeeded,
    projectBackfillDialog,
    submittingProjectBackfill,
  };
}
