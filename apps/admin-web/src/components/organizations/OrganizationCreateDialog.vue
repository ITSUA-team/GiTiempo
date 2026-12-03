<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import { AppDialog, InlineRequestMessage } from '@gitiempo/web-shared';

import { organizationDisplayNameSchema } from './organization-dialog-helpers';

const props = withDefaults(
  defineProps<{
    busy?: boolean;
    /** Pre-mapped mutation error message from the parent. */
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

const requestError = computed(() => props.error ?? '');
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
  emit('create', { displayName: parsed.data });
}
</script>

<template>
  <AppDialog
    :closable="!busy"
    :close-on-escape="!busy"
    :dismissable-mask="!busy"
    :draggable="false"
    header="Create organization"
    modal
    :style="{ width: 'min(480px, calc(100vw - 2rem))' }"
    :visible="isOpen"
    data-testid="organization-create-dialog"
    @update:visible="handleVisibleChange"
  >
    <InlineRequestMessage
      v-if="requestError"
      :message="requestError"
      title="Could not create this organization."
    />
    <form
      class="flex flex-col gap-4 pt-2"
      @submit.prevent="submit"
    >
      <p class="text-text-muted text-sm">
        Manual organizations need no GitHub connection, allow-list entry, or App
        installation. You can link them to GitHub later.
      </p>
      <div class="flex flex-col gap-1.5">
        <label
          for="organization-create-name"
          class="text-sm font-medium"
        >Display name</label>
        <InputText
          id="organization-create-name"
          v-model="displayName"
          class="h-[38px] w-full"
          :disabled="busy"
          :invalid="Boolean(fieldError)"
          :aria-describedby="fieldError ? 'organization-create-name-error' : undefined"
        />
        <small
          v-if="fieldError"
          id="organization-create-name-error"
          class="text-destructive text-xs"
        >
          {{ fieldError }}
        </small>
      </div>
    </form>
    <template #footer>
      <div class="flex justify-end gap-2">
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
      </div>
    </template>
  </AppDialog>
</template>
