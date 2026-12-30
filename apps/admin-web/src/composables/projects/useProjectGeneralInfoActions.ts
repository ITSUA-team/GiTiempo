import { computed, ref, type ComputedRef, type Ref } from 'vue';
import type { ProjectResponse, UpdateProjectInput } from '@gitiempo/shared';
import {
  projectGeneralInfoFormSchema,
  type ProjectGeneralInfoFormInput,
} from '@gitiempo/web-shared';

import {
  adminProjectsClient,
  type AdminProjectsClient,
} from '@/services/admin-projects-client';
import {
  createMutationCurrencyGuard,
  getAdminServerStateScope,
  isAdminScope,
} from '@/lib/server-state-scope';

interface UseProjectGeneralInfoActionsOptions {
  getVisit?: () => number;
  accessToken: Ref<string | null> | ComputedRef<string | null>;
  client?: Pick<AdminProjectsClient, 'updateProject'>;
  onNoChanges?: () => void;
  onSaved: (savedProject: ProjectResponse) => void;
  openProjectBackfillDialogIfNeeded: (project: ProjectResponse) => Promise<void>;
}

export function useProjectGeneralInfoActions({
  getVisit = () => 0,
  accessToken,
  client = adminProjectsClient,
  onNoChanges,
  onSaved,
  openProjectBackfillDialogIfNeeded,
}: UseProjectGeneralInfoActionsOptions) {
  const saving = ref(false);
  const scope = computed(() => getAdminServerStateScope(accessToken.value));
  const canSave = () =>
    Boolean(accessToken.value) && isAdminScope(scope.value);

  // The PATCH carries only the fields that differ from the loaded project, so
  // a concurrent general-info edit by another admin is never overwritten by
  // this save and a no-change save sends no request at all.
  function buildChangedFields(
    project: ProjectResponse,
    values: ProjectGeneralInfoFormInput,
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
    values: ProjectGeneralInfoFormInput,
  ): Promise<void> {
    const visit = getVisit();
    if (!canSave()) {
      return;
    }

    const updateInput = buildChangedFields(project, values);
    if (Object.keys(updateInput).length === 0) {
      // No request is sent, only the acknowledgment so the save does not feel
      // like a dead click.
      onNoChanges?.();
      return;
    }

    const guard = createMutationCurrencyGuard(scope, accessToken, getVisit);
    const { isMutationCurrent, isViewCurrent } = guard;

    let savedProject: ProjectResponse | null = null;

    saving.value = true;

    try {
      savedProject = await client.updateProject(project.id, updateInput);
      if (!isMutationCurrent()) return;

      if (!isViewCurrent(visit)) return;
      onSaved(savedProject);

      if (savedProject.defaultBillableForTasks !== project.defaultBillableForTasks) {
        await openProjectBackfillDialogIfNeeded(savedProject);
        if (!isMutationCurrent()) return;
      }
    } catch (error) {
      if (!isViewCurrent(visit)) return;

      // Defensive: today no post-PATCH step throws (onSaved must not, and
      // openProjectBackfillDialogIfNeeded reports its own errors), but if an
      // injected post-PATCH step throws after a successful PATCH, the future
      // default is already saved and the backfill offer still has to open on
      // this fallback path.
      if (
        savedProject &&
        savedProject.defaultBillableForTasks !== project.defaultBillableForTasks
      ) {
        await openProjectBackfillDialogIfNeeded(savedProject);
      }

      throw error;
    } finally {
      guard.stop();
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
