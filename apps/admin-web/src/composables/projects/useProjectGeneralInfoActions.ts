import { computed, effectScope, ref, watch, type ComputedRef, type Ref } from 'vue';
import type { z } from 'zod';
import {
  WorkspaceRoles,
  type ProjectResponse,
  type UpdateProjectInput,
} from '@gitiempo/shared';
import { projectGeneralInfoFormSchema } from '@gitiempo/web-shared';

import {
  adminProjectsClient,
  type AdminProjectsClient,
} from '@/services/admin-projects-client';
import { getAdminServerStateScope } from '@/lib/server-state-scope';

// Form-model side of the schema: the rounding inherit sentinel is `0` and
// description/color may still be `''` before the schema parse normalizes them.
export type ProjectGeneralInfoFormModel = z.input<
  typeof projectGeneralInfoFormSchema
>;

interface UseProjectGeneralInfoActionsOptions {
  getVisit?: () => number;
  accessToken: Ref<string | null> | ComputedRef<string | null>;
  client?: Pick<AdminProjectsClient, 'updateProject'>;
  onSaved: (savedProject: ProjectResponse) => void;
  openProjectBackfillDialogIfNeeded: (project: ProjectResponse) => Promise<void>;
}

export function useProjectGeneralInfoActions({
  getVisit = () => 0,
  accessToken,
  client = adminProjectsClient,
  onSaved,
  openProjectBackfillDialogIfNeeded,
}: UseProjectGeneralInfoActionsOptions) {
  const saving = ref(false);
  const scope = computed(() => getAdminServerStateScope(accessToken.value));
  const canSave = () => Boolean(
    accessToken.value && scope.value.workspaceId && scope.value.userId &&
    scope.value.role === WorkspaceRoles.Admin,
  );

  // The PATCH carries only the fields that differ from the loaded project, so
  // a concurrent general-info edit by another admin is never overwritten by
  // this save and a no-change save sends no request at all.
  function buildChangedFields(
    project: ProjectResponse,
    values: ProjectGeneralInfoFormModel,
  ): UpdateProjectInput {
    const parsed = projectGeneralInfoFormSchema.parse(values);
    const nextValues = {
      name: parsed.name,
      description: parsed.description ?? null,
      color: parsed.color ?? null,
      visibility: parsed.visibility,
      defaultBillableForTasks: parsed.defaultBillableForTasks,
      timeRoundingStepMinutes: parsed.timeRoundingStepMinutes ?? null,
    };

    const updateInput: UpdateProjectInput = {};
    if (nextValues.name !== project.name) {
      updateInput.name = nextValues.name;
    }
    if (nextValues.description !== project.description) {
      updateInput.description = nextValues.description;
    }
    if (nextValues.color !== project.color) {
      updateInput.color = nextValues.color;
    }
    if (nextValues.visibility !== project.visibility) {
      updateInput.visibility = nextValues.visibility;
    }
    if (nextValues.defaultBillableForTasks !== project.defaultBillableForTasks) {
      updateInput.defaultBillableForTasks = nextValues.defaultBillableForTasks;
    }
    if (nextValues.timeRoundingStepMinutes !== project.timeRoundingStepMinutes) {
      updateInput.timeRoundingStepMinutes = nextValues.timeRoundingStepMinutes;
    }

    return updateInput;
  }

  async function saveProjectGeneralInfo(
    project: ProjectResponse,
    values: ProjectGeneralInfoFormModel,
  ): Promise<void> {
    const visit = getVisit();
    if (!canSave()) {
      return;
    }

    const updateInput = buildChangedFields(project, values);
    if (Object.keys(updateInput).length === 0) {
      return;
    }

    let eligible = true;
    const mutationScope = effectScope(true);
    mutationScope.run(() => {
      watch(
        [
          () => scope.value.workspaceId,
          () => scope.value.userId,
          () => scope.value.role,
          () => Boolean(accessToken.value),
        ],
        () => { eligible = false; },
        { flush: 'sync' },
      );
    });
    const isMutationCurrent = () => eligible && canSave();
    const isViewCurrent = () => isMutationCurrent() && visit === getVisit();

    let savedProject: ProjectResponse | null = null;

    saving.value = true;

    try {
      savedProject = await client.updateProject(project.id, updateInput);
      if (!isMutationCurrent()) return;

      if (!isViewCurrent()) return;
      onSaved(savedProject);

      if (savedProject.defaultBillableForTasks !== project.defaultBillableForTasks) {
        await openProjectBackfillDialogIfNeeded(savedProject);
        if (!isMutationCurrent()) return;
      }
    } catch (error) {
      if (!isViewCurrent()) return;

      // The future default was saved even when a later save step failed, so
      // the backfill offer follows the same error/fallback path.
      if (
        savedProject &&
        savedProject.defaultBillableForTasks !== project.defaultBillableForTasks
      ) {
        await openProjectBackfillDialogIfNeeded(savedProject);
      }

      throw error;
    } finally {
      mutationScope.stop();
      // Single-save slot for the page: unlike the list page's per-row flag,
      // releasing the indicator after a stale save cannot clobber another
      // in-flight save from this view.
      saving.value = false;
    }
  }

  return {
    saveProjectGeneralInfo,
    saving,
  };
}
