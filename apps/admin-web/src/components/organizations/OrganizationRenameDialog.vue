<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Button from 'primevue/button';
import type { OrganizationSummary } from '@gitiempo/shared';

import OrganizationDialogShell from './OrganizationDialogShell.vue';
import OrganizationNameField from './OrganizationNameField.vue';
import { organizationDisplayNameSchema } from './organization-dialog-helpers';

const props = withDefaults(
  defineProps<{
    busy?: boolean;
    error?: string;
    isOpen: boolean;
    organization: OrganizationSummary | null;
  }>(),
  { busy: false, error: '' },
);

const emit = defineEmits<{
  close: [];
  rename: [input: { displayName: string }];
}>();

const displayName = ref('');
const fieldError = ref('');

const canonicalLogin = computed(() => props.organization?.canonicalLogin ?? '');
const helperText = computed(() =>
  canonicalLogin.value
    ? `This changes the display name only. The GitHub login stays ${canonicalLogin.value}.`
    : '',
);
const trimmedName = computed(() => displayName.value.trim());
const canSave = computed(
  () =>
    trimmedName.value.length > 0 &&
    trimmedName.value !== (props.organization?.displayName ?? ''),
);

watch(
  () => props.isOpen,
  (isOpen) => {
    if (isOpen) {
      displayName.value = props.organization?.displayName ?? '';
      fieldError.value = '';
    }
  },
  { immediate: true },
);

function submit(): void {
  if (props.busy) return;
  const parsed = organizationDisplayNameSchema.safeParse(trimmedName.value);

  if (!parsed.success) {
    fieldError.value =
      parsed.error.issues[0]?.message ?? 'Organization name is required.';

    return;
  }
  fieldError.value = '';
  emit('rename', { displayName: parsed.data });
}
</script>

<template>
  <OrganizationDialogShell
    error-title="Could not rename this organization."
    header="Rename organization"
    data-testid="organization-rename-dialog"
    :is-open="isOpen"
    :busy="busy"
    :error="error"
    dismissable-mask
    @update:is-open="emit('close')"
  >
    <form
      class="flex flex-col gap-4 pt-2"
      @submit.prevent="submit"
    >
      <OrganizationNameField
        v-model="displayName"
        :busy="busy"
        :error="fieldError"
        :helper-text="helperText"
      />
    </form>
    <template #footer-actions>
      <Button
        data-testid="organization-rename-dialog-cancel"
        :disabled="busy"
        label="Cancel"
        severity="secondary"
        variant="text"
        @click="emit('close')"
      />
      <Button
        data-testid="organization-rename-dialog-save"
        :disabled="!canSave"
        :loading="busy"
        label="Save"
        @click="submit"
      />
    </template>
  </OrganizationDialogShell>
</template>
