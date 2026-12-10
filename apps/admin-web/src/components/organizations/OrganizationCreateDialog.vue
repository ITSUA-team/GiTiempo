<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Button from 'primevue/button';

import OrganizationDialogShell from './OrganizationDialogShell.vue';
import OrganizationNameField from './OrganizationNameField.vue';
import { organizationDisplayNameSchema } from './organization-dialog-helpers';

const props = withDefaults(
  defineProps<{
    busy?: boolean;
    error?: string;
    isOpen: boolean;
  }>(),
  { busy: false, error: '' },
);

const emit = defineEmits<{
  close: [];
  create: [input: { displayName: string }];
}>();

const displayName = ref('');
const fieldError = ref('');

const trimmedName = computed(() => displayName.value.trim());
const canCreate = computed(() => trimmedName.value.length > 0);

watch(
  () => props.isOpen,
  (isOpen) => {
    if (isOpen) {
      displayName.value = '';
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
  emit('create', { displayName: parsed.data });
}
</script>

<template>
  <OrganizationDialogShell
    error-title="Could not create this organization."
    header="Create organization"
    data-testid="organization-create-dialog"
    :is-open="isOpen"
    :busy="busy"
    :error="error"
    @update:is-open="emit('close')"
  >
    <form
      class="flex flex-col gap-4 pt-2"
      @submit.prevent="submit"
    >
      <p class="text-text-muted text-sm">
        Manual organizations need no GitHub connection, allow-list entry, or App
        installation. You can link them to GitHub later.
      </p>
      <OrganizationNameField
        v-model="displayName"
        :busy="busy"
        :error="fieldError"
      />
    </form>
    <template #footer-actions>
      <Button
        data-testid="organization-create-dialog-cancel"
        :disabled="busy"
        label="Cancel"
        severity="secondary"
        variant="text"
        @click="emit('close')"
      />
      <Button
        data-testid="organization-create-dialog-submit"
        :disabled="!canCreate"
        :loading="busy"
        label="Create"
        @click="submit"
      />
    </template>
  </OrganizationDialogShell>
</template>
