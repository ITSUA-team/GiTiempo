<script setup lang="ts">
import { computed } from 'vue';
import Button from 'primevue/button';
import type { OrganizationSummary } from '@gitiempo/shared';
import { AppDialog, InlineRequestMessage } from '@gitiempo/web-shared';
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
  delete: [];
}>();

const requestError = computed(() => props.error ?? '');
const organizationName = computed(() => props.organization?.displayName ?? '');
const isArchived = computed(() => props.organization?.isArchived ?? false);
const isAllowed = computed(
  () => props.organization?.classification === 'allowed',
);

function handleVisibleChange(nextVisible: boolean): void {
  if (!nextVisible && !props.busy) emit('close');
}

function handleDelete(): void {
  if (!props.busy && isArchived.value) emit('delete');
}
</script>

<template>
  <AppDialog
    :closable="!busy"
    :close-on-escape="!busy"
    :draggable="false"
    header="Delete organization permanently"
    modal
    :style="{ width: 'min(480px, calc(100vw - 2rem))' }"
    :visible="isOpen"
    data-testid="organization-delete-confirm"
    @update:visible="handleVisibleChange"
  >
    <div class="flex flex-col gap-3">
      <p class="text-text-muted text-sm">
        This will permanently delete {{ organizationName }} and all its
        projects, tasks, and time entries. This action cannot be undone.
      </p>
      <p
        v-if="isAllowed"
        class="text-text-muted text-sm"
      >
        This will also remove the GitHub App installation and
        allowed-organization policy.
      </p>
      <p
        v-if="!isArchived"
        role="status"
        class="text-destructive text-sm"
      >
        Archive this organization first before deleting.
      </p>
      <InlineRequestMessage
        v-if="requestError"
        :message="requestError"
        title="Could not delete this organization."
      />
    </div>
    <template #footer>
      <div class="flex justify-end gap-2">
        <Button
          data-testid="organization-delete-confirm-cancel"
          :disabled="busy"
          label="Cancel"
          severity="secondary"
          variant="text"
          @click="emit('close')"
        />
        <Button
          data-testid="organization-delete-confirm-submit"
          :disabled="!isArchived"
          :loading="busy"
          label="Delete permanently"
          severity="danger"
          @click="handleDelete"
        />
      </div>
    </template>
  </AppDialog>
</template>
