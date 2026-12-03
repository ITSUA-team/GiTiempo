<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import type { OrganizationSummary } from '@gitiempo/shared';

import OrganizationDialogShell from './OrganizationDialogShell.vue';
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
      <div class="flex flex-col gap-1.5">
        <label
          for="organization-rename-name"
          class="text-sm font-medium"
        >Display name</label>
        <InputText
          id="organization-rename-name"
          v-model="displayName"
          class="h-[38px] w-full"
          :disabled="busy"
          :invalid="Boolean(fieldError)"
          :aria-describedby="fieldError ? 'organization-rename-name-error' : undefined"
        />
        <small
          v-if="fieldError"
          id="organization-rename-name-error"
          class="text-destructive text-xs"
        >
          {{ fieldError }}
        </small>
        <small
          v-if="canonicalLogin"
          class="text-text-muted text-xs"
        >
          This changes the display name only. The GitHub login stays
          {{ canonicalLogin }}.
        </small>
      </div>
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
