<script setup lang="ts">
import { computed, ref } from 'vue';
import type {
  ProjectResponse,
  WorkspaceMemberListResponse,
} from '@gitiempo/shared';
import { WorkspaceRoles } from '@gitiempo/shared';
import {
  giTiempoSelectPt,
  giTiempoSelfAppendedMultiAutoCompleteDropdownPt,
} from '@gitiempo/web-config/theme';
import {
  DialogFooterActionGroups,
  EditFormPanel,
  LabeledCheckbox,
  projectEditFormSchema,
} from '@gitiempo/web-shared';
import type { ProjectEditFormInput } from '@gitiempo/web-shared';
import { Form } from '@primevue/forms';
import { zodResolver } from '@primevue/forms/resolvers/zod';
import AutoComplete from 'primevue/autocomplete';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import Select from 'primevue/select';

import type { RoundingStepOption } from '@/lib/rounding-step-options';
import {
  getInheritRoundingStepOption,
  getRoundingStepOptions,
  toApiRoundingStepMinutes,
  toFormRoundingStepMinutes,
} from '@/lib/rounding-step-options';

const props = defineProps<{
  project: ProjectResponse;
  allMembers: WorkspaceMemberListResponse;
  saving?: boolean;
  unarchiveDisabled?: boolean;
  workspaceRoundingStepMinutes: number;
}>();

const emit = defineEmits<{
  archive: [];
  cancelled: [];
  save: [input: ProjectEditFormInput];
  unarchive: [];
}>();

const memberOptions = props.allMembers
  .filter((m) => m.role !== WorkspaceRoles.Admin)
  .map((m) => ({ label: m.displayName ?? m.email, value: m.userId }));
const memberSuggestions = ref(memberOptions.map((option) => option.value));

const managerOptions = props.allMembers
  .filter((m) => m.role === WorkspaceRoles.PM)
  .map((m) => ({ label: m.displayName ?? m.email, value: m.userId }));

const visibilityOptions = [
  { label: 'Public', value: 'public' as const },
  { label: 'Private', value: 'private' as const },
];
const roundingStepOptions = computed<RoundingStepOption[]>(() => [
  getInheritRoundingStepOption(props.workspaceRoundingStepMinutes),
  ...getRoundingStepOptions(),
]);
const isExternalProject = computed(
  () => props.project.trackingMode === 'external-reference',
);
const unarchiveBlocked = computed(
  () => !props.project.isActive && props.unarchiveDisabled,
);
const availableVisibilityOptions = computed(() =>
  isExternalProject.value
    ? visibilityOptions.filter((option) => option.value === 'private')
    : visibilityOptions,
);

interface AutoCompleteCompleteEvent {
  query: string;
}

function getMemberOptionLabel(memberId: string): string {
  return memberOptions.find((option) => option.value === memberId)?.label ?? memberId;
}

function handleMemberComplete(event: AutoCompleteCompleteEvent): void {
  const query = event.query.trim().toLowerCase();

  memberSuggestions.value = memberOptions
    .filter((option) => option.label.toLowerCase().includes(query))
    .map((option) => option.value);
}

const initialValues: ProjectEditFormInput = {
  name: props.project.name,
  defaultBillableForTasks: props.project.defaultBillableForTasks,
  timeRoundingStepMinutes: toFormRoundingStepMinutes(props.project.timeRoundingStepMinutes),
  managerUserId:
    props.project.members.find((m) => m.role === WorkspaceRoles.PM)?.userId ??
    null,
  visibility: props.project.visibility,
  memberIds: props.project.members.map((m) => m.userId),
};

const resolver = zodResolver(projectEditFormSchema);

function handleSave({
  valid,
  values,
}: {
  valid: boolean;
  values: Record<string, unknown>;
}): void {
  if (!valid || props.saving) {
    return;
  }

  const formInput = values as ProjectEditFormInput;
  emit('save', {
    ...formInput,
    timeRoundingStepMinutes: toApiRoundingStepMinutes(formInput.timeRoundingStepMinutes),
  });
}
</script>

<template>
  <EditFormPanel title="Project settings">
    <Form
      v-slot="$form"
      :resolver="resolver"
      :initial-values="initialValues"
      @submit="handleSave"
    >
      <div
        data-testid="project-edit-form-layout"
        class="flex flex-col gap-3"
      >
        <div class="flex min-w-0 flex-col gap-1.5">
          <label
            for="edit-project-name"
            class="text-text-dark font-sans text-[12px] leading-none font-medium"
          >Project name</label>
          <InputText
            id="edit-project-name"
            name="name"
            data-testid="edit-project-name"
            :invalid="$form.name?.invalid"
            :disabled="saving"
            class="h-[38px] w-full rounded-[6px] px-3 text-[14px] font-medium"
            placeholder="Customer Portal"
          />
          <small
            v-if="$form.name?.invalid"
            class="text-status-error-text text-xs"
          >{{ $form.name.error?.message }}</small>
        </div>

        <div
          v-show="($form.visibility?.value ?? initialValues.visibility) === 'private'"
          class="flex min-w-0 flex-col gap-1.5"
        >
          <label
            for="edit-members"
            class="text-text-dark font-sans text-[12px] leading-none font-medium"
          >Select members</label>
          <AutoComplete
            append-to="self"
            input-id="edit-members"
            name="memberIds"
            :suggestions="memberSuggestions"
            :option-label="getMemberOptionLabel"
            complete-on-focus
            dropdown
            dropdown-mode="blank"
            force-selection
            multiple
            :min-length="0"
            placeholder="Search members..."
            :invalid="$form.memberIds?.invalid"
            :pt="giTiempoSelfAppendedMultiAutoCompleteDropdownPt"
            fluid
            @complete="handleMemberComplete"
          />
        </div>

        <div class="flex flex-col gap-3 sm:flex-row sm:items-end sm:gap-2.5">
          <div class="flex min-w-0 flex-1 flex-col gap-1.5">
            <label
              for="edit-project-manager"
              class="text-text-dark font-sans text-[12px] leading-none font-medium"
            >Project manager</label>
            <Select
              input-id="edit-project-manager"
              name="managerUserId"
              :options="managerOptions"
              option-label="label"
              option-value="value"
              placeholder="Unassigned"
              show-clear
              :invalid="$form.managerUserId?.invalid"
              :disabled="saving"
              :pt="giTiempoSelectPt"
              fluid
            />
          </div>

          <div class="flex min-w-0 flex-col gap-1.5 sm:w-[180px] sm:shrink-0">
            <label
              for="edit-visibility"
              class="text-text-dark font-sans text-[12px] leading-none font-medium"
            >Visibility</label>
            <Select
              input-id="edit-visibility"
              name="visibility"
              :options="availableVisibilityOptions"
              option-label="label"
              option-value="value"
              :invalid="$form.visibility?.invalid"
              :disabled="saving || isExternalProject"
              :pt="giTiempoSelectPt"
              fluid
            />
            <small
              v-if="isExternalProject"
              class="text-text-muted text-xs"
            >External projects are private.</small>
          </div>

          <div class="flex min-w-0 flex-col gap-1.5 sm:w-[200px] sm:shrink-0">
            <span class="text-text-dark font-sans text-[13px] leading-none font-medium">
              New task billable default
            </span>
            <LabeledCheckbox
              input-id="edit-default-billable-for-tasks"
              label="Billable by default"
              name="defaultBillableForTasks"
              root-class="border-divider bg-surface-primary flex h-[42px] cursor-pointer items-center gap-2.5 rounded-[6px] border px-3"
              :disabled="saving"
            />
          </div>

          <div class="flex min-w-0 flex-col gap-1.5 sm:w-[250px] sm:shrink-0">
            <label
              for="edit-rounding-step"
              class="text-text-dark font-sans text-[13px] leading-none font-medium"
            >Time rounding step</label>
            <Select
              input-id="edit-rounding-step"
              name="timeRoundingStepMinutes"
              :options="roundingStepOptions"
              option-label="label"
              option-value="value"
              :invalid="$form.timeRoundingStepMinutes?.invalid"
              :disabled="saving"
              :pt="giTiempoSelectPt"
              fluid
            />
          </div>
        </div>

        <DialogFooterActionGroups
          data-testid="project-edit-form-actions"
          has-destructive-actions
          stack-on-mobile
        >
          <template #destructive>
            <Button
              type="button"
              severity="danger"
              variant="outlined"
              class="w-full gap-2 sm:w-auto"
              :disabled="saving || unarchiveBlocked"
              :title="unarchiveBlocked ? 'Cannot unarchive: organization is archived.' : undefined"
              @click="project.isActive ? emit('archive') : emit('unarchive')"
            >
              <svg
                aria-hidden="true"
                class="h-4 w-4"
                fill="none"
                stroke="currentColor"
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.8"
                viewBox="0 0 24 24"
              >
                <path d="M3.75 7.5h16.5" />
                <path d="m5.25 7.5 1.05 11.025A2.25 2.25 0 0 0 8.54 20.5h6.92a2.25 2.25 0 0 0 2.24-1.975L18.75 7.5" />
                <path d="M8.25 7.5V5.75A2.25 2.25 0 0 1 10.5 3.5h3a2.25 2.25 0 0 1 2.25 2.25V7.5" />
                <path d="M9.75 12h4.5" />
              </svg>
              {{ project.isActive ? 'Archive project' : 'Unarchive project' }}
            </Button>
          </template>
          <Button
            type="button"
            label="Cancel"
            severity="secondary"
            variant="outlined"
            class="w-full sm:w-auto"
            :disabled="saving"
            @click="emit('cancelled')"
          />
          <Button
            type="submit"
            label="Save"
            class="w-full sm:w-auto"
            :disabled="saving"
            :loading="saving"
          />
        </DialogFooterActionGroups>
      </div>
    </Form>
  </EditFormPanel>
</template>
