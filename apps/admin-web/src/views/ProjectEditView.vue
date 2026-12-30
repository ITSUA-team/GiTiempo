<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type {
  ProjectDetailResponse,
  ProjectResponse,
} from '@gitiempo/shared';
import { Form } from '@primevue/forms';
import { zodResolver } from '@primevue/forms/resolvers/zod';
import { giTiempoSelectPt } from '@gitiempo/web-config/theme';
import {
  BillableDefaultBackfillDialog,
  LabeledCheckbox,
  projectGeneralInfoFormSchema,
  type ProjectGeneralInfoFormInput,
} from '@gitiempo/web-shared';
import { isApiErrorStatus } from '@gitiempo/web-shared/http';
import Button from 'primevue/button';
import ColorPicker from 'primevue/colorpicker';
import InputText from 'primevue/inputtext';
import Select from 'primevue/select';
import Skeleton from 'primevue/skeleton';
import Textarea from 'primevue/textarea';

import RequestErrorCard from '@/components/RequestErrorCard.vue';
import { useToasts } from '@/composables/feedback/useToasts';
import { useProjectBillableBackfillFlow } from '@/composables/projects/useProjectBillableBackfillFlow';
import { useProjectGeneralInfoActions } from '@/composables/projects/useProjectGeneralInfoActions';
import { useWorkspaceRoundingSettings } from '@/composables/useWorkspaceRoundingSettings';
import type { RoundingStepOption } from '@/lib/rounding-step-options';
import {
  getInheritRoundingStepOption,
  getRoundingStepOptions,
  toFormRoundingStepMinutes,
} from '@/lib/rounding-step-options';
import { routeNames } from '@/router';
import { getAdminServerStateScope, isAdminScope } from '@/lib/server-state-scope';
import { adminProjectsClient } from '@/services/admin-projects-client';
import { useAuthStore } from '@/stores/auth';

const GITHUB_NAME_NOTE = 'GitHub project names cannot be changed in GiTiempo.';
const EXTERNAL_VISIBILITY_NOTE = 'External projects are private.';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const { errorToast, infoToast, successToast } = useToasts();

const projectId = computed(() => {
  const id = route.params.id;
  return Array.isArray(id) ? (id[0] ?? '') : (id ?? '');
});

const accessToken = computed(() => authStore.accessToken);
const scope = computed(() => getAdminServerStateScope(accessToken.value));
const canAccessProjectEdit = computed(
  () => Boolean(accessToken.value) && isAdminScope(scope.value),
);

const { workspaceRoundingStepMinutes } = useWorkspaceRoundingSettings({
  enabled: canAccessProjectEdit,
  fallback: 1,
  feature: 'projects',
  scope,
});

const project = ref<ProjectDetailResponse | null>(null);
const loading = ref(false);
const loadError = ref<string | null>(null);
const nameConflictError = ref<string | null>(null);

const projectEditForm = ref<{
  setFieldValue: (field: string, value: unknown) => void;
} | null>(null);

let visit = 0;
const getVisit = () => visit;
let viewActive = true;
onBeforeUnmount(() => {
  viewActive = false;
});

function notifyProjectError(
  message: string,
  error: unknown,
  action: string,
): void {
  errorToast(message, {
    error,
    logContext: { action, feature: 'projects' },
  });
}

async function loadProject(): Promise<void> {
  const currentVisit = visit;
  loading.value = true;
  loadError.value = null;

  try {
    const loadedProject = await adminProjectsClient.getProject(projectId.value);
    if (!viewActive || currentVisit !== visit) return;
    project.value = loadedProject;
  } catch (error) {
    if (!viewActive || currentVisit !== visit) return;
    loadError.value = error instanceof Error ? error.message : 'Failed to load project';
  } finally {
    if (viewActive && currentVisit === visit) loading.value = false;
  }
}

function retryLoad(): void {
  void loadProject();
}

// Watch on individual scope fields instead of the recomputed scope object, so
// a silent token rotation keeps the page (and its unsaved edits) mounted.
watch(
  [
    canAccessProjectEdit,
    () => scope.value.workspaceId,
    () => scope.value.userId,
    () => scope.value.role,
    () => Boolean(accessToken.value),
    projectId,
  ],
  () => {
    visit += 1;
    project.value = null;
    loading.value = false;
    loadError.value = null;
    nameConflictError.value = null;
    if (canAccessProjectEdit.value) void loadProject();
  },
  { immediate: true, flush: 'sync' },
);

const {
  closeProjectBackfillDialog,
  handleProjectBackfillSubmitted,
  openProjectBackfillDialogIfNeeded,
  projectBackfillDialog,
  submittingProjectBackfill,
} = useProjectBillableBackfillFlow({
  getVisit,
  onError: notifyProjectError,
  onSuccess: successToast,
});

const { saveProjectGeneralInfo, saving } = useProjectGeneralInfoActions({
  accessToken,
  getVisit,
  onNoChanges: () => infoToast('Nothing to save.'),
  onSaved: handleProjectSaved,
  openProjectBackfillDialogIfNeeded,
});

function handleProjectSaved(savedProject: ProjectResponse): void {
  const loadedProject = project.value;
  if (!loadedProject) return;
  project.value = { ...loadedProject, ...savedProject };
  successToast('Project settings saved.');
}

const isGitHubProject = computed(
  () => project.value?.source === 'github',
);
const isExternalProject = computed(
  () => project.value?.trackingMode === 'external-reference',
);

const visibilityOptions = [
  { label: 'Public', value: 'public' as const },
  { label: 'Private', value: 'private' as const },
];
const availableVisibilityOptions = computed(() =>
  isExternalProject.value
    ? visibilityOptions.filter((option) => option.value === 'private')
    : visibilityOptions,
);

const roundingStepOptions = computed<RoundingStepOption[]>(() => [
  getInheritRoundingStepOption(workspaceRoundingStepMinutes.value),
  ...getRoundingStepOptions(),
]);

const resolver = zodResolver(projectGeneralInfoFormSchema);

const initialFormValues = computed<ProjectGeneralInfoFormInput>(() => ({
  color: project.value?.color ?? '',
  defaultBillableForTasks: project.value?.defaultBillableForTasks ?? true,
  description: project.value?.description ?? '',
  name: project.value?.name ?? '',
  timeRoundingStepMinutes: toFormRoundingStepMinutes(
    project.value?.timeRoundingStepMinutes,
  ),
  visibility: project.value?.visibility ?? 'private',
}));

function handleBackToProjects(): void {
  // Keep the organization pill the Projects page had selected, mirroring the
  // add-project flow: the route query carries it.
  const organizationId = route.query.organizationId;
  void router.push({
    name: routeNames.projects,
    ...(typeof organizationId === 'string' && organizationId
      ? { query: { organizationId } }
      : {}),
  });
}

function clearColor(): void {
  projectEditForm.value?.setFieldValue('color', '');
}

// The form field stores '#RRGGBB' or the bare hex PrimeVue emits; the picker
// preview needs the canonical '#'-prefixed form because it does not sync the
// form-field value on its own.
function toPickerColor(value: unknown): string | null {
  return typeof value === 'string' && value
    ? `#${value.replace(/^#/, '')}`
    : null;
}

function isNameConflict(error: unknown): boolean {
  return (
    isApiErrorStatus(error, [409]) &&
    error.message.includes('already exists in this workspace')
  );
}

async function handleSubmit({
  valid,
  values,
}: {
  valid: boolean;
  values: Record<string, unknown>;
}): Promise<void> {
  if (!valid) return;
  const loadedProject = project.value;
  if (!loadedProject) return;

  nameConflictError.value = null;

  try {
    await saveProjectGeneralInfo(loadedProject, values as ProjectGeneralInfoFormInput);
  } catch (error) {
    if (!viewActive) return;

    if (isNameConflict(error)) {
      nameConflictError.value = error instanceof Error
        ? error.message
        : 'A project with that name already exists.';
      return;
    }

    notifyProjectError(
      error instanceof Error ? error.message : 'Failed to save project',
      error,
      'update-project-general-info',
    );
  }
}
</script>

<template>
  <div class="mx-auto flex w-full max-w-2xl flex-col gap-6">
    <div
      v-if="loading && !project"
      class="flex flex-col gap-4"
      data-testid="project-edit-skeleton"
    >
      <Skeleton
        height="2rem"
        width="10rem"
      />
      <div class="bg-surface-primary rounded-lg p-6">
        <div class="flex flex-col gap-5">
          <Skeleton
            height="1.5rem"
            width="9rem"
          />
          <Skeleton
            class="w-full"
            height="2.5rem"
          />
          <Skeleton
            class="w-full"
            height="5rem"
          />
          <Skeleton
            class="w-full"
            height="2.5rem"
          />
          <Skeleton
            class="w-56"
            height="2.5rem"
          />
          <Skeleton
            class="w-full"
            height="2.5rem"
          />
        </div>
      </div>
    </div>

    <RequestErrorCard
      v-else-if="loadError && !project"
      data-testid="project-load-error"
      :message="loadError"
      title="Failed to load project"
      @retry="retryLoad"
    />

    <template v-else-if="project">
      <div>
        <Button
          data-testid="project-edit-back-to-projects"
          label="← Back to projects"
          variant="text"
          class="!p-0 text-[13px] font-semibold"
          type="button"
          :disabled="saving"
          @click="handleBackToProjects"
        />
      </div>

      <div class="bg-surface-primary flex min-w-0 flex-col gap-4 rounded-lg p-6">
        <div class="flex flex-col gap-1">
          <h2 class="text-text-dark text-lg font-semibold">
            Project settings
          </h2>
          <p
            data-testid="project-edit-context-name"
            class="text-text-muted text-[13px]"
          >
            {{ project.name }}
          </p>
        </div>

        <Form
          ref="projectEditForm"
          v-slot="$form"
          :initial-values="initialFormValues"
          :resolver="resolver"
          @submit="handleSubmit"
        >
          <div class="flex flex-col gap-3">
            <div class="flex flex-col gap-1.5">
              <label
                for="project-edit-name"
                class="text-text-dark text-[13px] font-medium"
              >
                Project name
              </label>
              <InputText
                id="project-edit-name"
                name="name"
                :invalid="$form.name?.invalid || nameConflictError !== null"
                :disabled="isGitHubProject || saving"
                class="h-[38px] w-full rounded-[6px] px-3 text-[14px] font-medium"
                @input="nameConflictError = null"
              />
              <small
                v-if="$form.name?.invalid"
                role="alert"
                class="text-status-error-text text-xs"
                data-testid="project-name-field-error"
              >
                {{ $form.name.error?.message }}
              </small>
              <small
                v-else-if="nameConflictError"
                role="alert"
                class="text-status-error-text text-xs"
                data-testid="project-name-conflict"
              >
                {{ nameConflictError }}
              </small>
              <small
                v-else-if="isGitHubProject"
                class="text-text-muted text-xs"
                data-testid="project-name-github-note"
              >
                {{ GITHUB_NAME_NOTE }}
              </small>
            </div>

            <div class="flex flex-col gap-1.5">
              <label
                for="project-edit-description"
                class="text-text-dark text-[13px] font-medium"
              >
                Description
              </label>
              <Textarea
                id="project-edit-description"
                name="description"
                :invalid="$form.description?.invalid"
                :disabled="saving"
                maxlength="2000"
                rows="3"
                class="w-full rounded-[6px] px-3 py-2 text-[14px] font-medium"
              />
              <small
                v-if="$form.description?.invalid"
                role="alert"
                class="text-status-error-text text-xs"
              >
                {{ $form.description.error?.message }}
              </small>
              <small
                v-else
                class="text-text-muted text-xs"
              >
                Up to 2000 characters.
              </small>
            </div>

            <div class="flex flex-col gap-1.5">
              <label
                for="project-color"
                class="text-text-dark text-[13px] font-medium"
              >
                Color
              </label>
              <div class="flex items-center gap-2">
                <ColorPicker
                  input-id="project-color"
                  name="color"
                  data-testid="project-color"
                  :model-value="toPickerColor($form.color?.value)"
                  :disabled="saving"
                />
                <Button
                  data-testid="project-color-clear"
                  label="Clear color"
                  severity="secondary"
                  type="button"
                  variant="outlined"
                  :disabled="saving"
                  @click="clearColor"
                />
              </div>
              <small
                v-if="$form.color?.invalid"
                role="alert"
                class="text-status-error-text text-xs"
              >
                {{ $form.color.error?.message }}
              </small>
            </div>

            <div class="flex w-full flex-col gap-1.5 sm:w-48">
              <label
                for="project-edit-visibility"
                class="text-text-dark text-[13px] font-medium"
              >
                Visibility
              </label>
              <Select
                id="project-edit-visibility"
                name="visibility"
                data-testid="project-edit-visibility"
                :options="availableVisibilityOptions"
                option-label="label"
                option-value="value"
                :invalid="$form.visibility?.invalid"
                :disabled="saving || isExternalProject"
                :pt="giTiempoSelectPt"
              />
              <small
                v-if="isExternalProject"
                class="text-text-muted text-xs"
                data-testid="project-visibility-note"
              >
                {{ EXTERNAL_VISIBILITY_NOTE }}
              </small>
            </div>

            <div class="flex flex-col gap-1.5">
              <span class="text-text-dark text-[13px] font-medium">
                New task billable default
              </span>
              <LabeledCheckbox
                input-id="project-edit-billable-default"
                input-test-id="project-edit-billable-default"
                label="Billable by default"
                label-class="text-text-dark text-[14px] font-medium"
                name="defaultBillableForTasks"
                root-class="border-divider bg-surface-primary flex h-[38px] cursor-pointer items-center gap-2.5 rounded-[6px] border px-3"
                :disabled="saving"
              />
              <small class="text-text-muted text-xs">
                New tasks in this project inherit this value unless changed later.
              </small>
            </div>

            <div
              class="flex flex-col gap-1.5"
              data-testid="project-edit-rounding-step-field"
            >
              <label
                for="project-edit-rounding-step"
                class="text-text-dark text-[13px] font-medium"
              >
                Time rounding step
              </label>
              <Select
                id="project-edit-rounding-step"
                name="timeRoundingStepMinutes"
                data-testid="project-edit-rounding-step"
                :options="roundingStepOptions"
                option-label="label"
                option-value="value"
                :invalid="$form.timeRoundingStepMinutes?.invalid"
                :disabled="saving"
                :pt="giTiempoSelectPt"
              />
              <small class="text-text-muted text-xs">
                New time entries are rounded to this step. Inherit follows the
                workspace default ({{ workspaceRoundingStepMinutes }} min).
              </small>
            </div>
          </div>

          <div class="mt-4 flex items-center justify-end gap-2">
            <Button
              data-testid="project-edit-cancel"
              label="Cancel"
              severity="secondary"
              type="button"
              variant="outlined"
              :disabled="saving"
              @click="handleBackToProjects"
            />
            <Button
              data-testid="project-edit-save"
              label="Save"
              type="submit"
              :loading="saving"
            />
          </div>
        </Form>
      </div>
    </template>

    <BillableDefaultBackfillDialog
      v-if="projectBackfillDialog"
      v-model:update-tasks="projectBackfillDialog.updateTasks"
      v-model:update-time-entries="projectBackfillDialog.updateTimeEntries"
      :entity-name="projectBackfillDialog.projectName"
      :has-tasks="projectBackfillDialog.hasTasks"
      :has-time-entries="projectBackfillDialog.hasTimeEntries"
      :is-open="true"
      :is-submitting="submittingProjectBackfill"
      variant="project"
      @close="closeProjectBackfillDialog"
      @submit="handleProjectBackfillSubmitted"
    />
  </div>
</template>
