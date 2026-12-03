<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import type { OrganizationSummary } from '@gitiempo/shared';
import { AppDialog, InlineRequestMessage } from '@gitiempo/web-shared';

import { organizationDisplayNameSchema } from './organization-dialog-helpers';

const props = withDefaults(
  defineProps<{
    busy?: boolean;
    /** Pre-mapped mutation error message from the parent. */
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

const requestError = computed(() => props.error ?? '');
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

function handleVisibleChange(nextVisible: boolean): void {
  if (!nextVisible && !props.busy) emit('close');
}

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
  <AppDialog
    :closable="!busy"
    :close-on-escape="!busy"
    :dismissable-mask="!busy"
    :draggable="false"
    header="Rename organization"
    modal
    :style="{ width: 'min(480px, calc(100vw - 2rem))' }"
    :visible="isOpen"
    data-testid="organization-rename-dialog"
    @update:visible="handleVisibleChange"
  >
    <InlineRequestMessage
      v-if="requestError"
      :message="requestError"
      title="Could not rename this organization."
    />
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
    <template #footer>
      <div class="flex justify-end gap-2">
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
      </div>
    </template>
  </AppDialog>
</template>
