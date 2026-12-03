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
  unlink: [];
}>();

const requestError = computed(() => props.error ?? '');
const organizationName = computed(() => props.organization?.displayName ?? '');

function handleVisibleChange(nextVisible: boolean): void {
  if (!nextVisible && !props.busy) emit('close');
}

function handleUnlink(): void {
  if (!props.busy) emit('unlink');
}
</script>

<template>
  <AppDialog
    :closable="!busy"
    :close-on-escape="!busy"
    :draggable="false"
    header="Unlink organization"
    modal
    :style="{ width: 'min(480px, calc(100vw - 2rem))' }"
    :visible="isOpen"
    data-testid="organization-unlink-confirm"
    @update:visible="handleVisibleChange"
  >
    <div class="flex flex-col gap-3">
      <p class="text-text-muted text-sm">
        This will remove {{ organizationName }} from the allowed organizations
        list. The organization and its projects will remain as external.
      </p>
      <InlineRequestMessage
        v-if="requestError"
        :message="requestError"
        title="Could not unlink this organization."
      />
    </div>
    <template #footer>
      <div class="flex justify-end gap-2">
        <Button
          data-testid="organization-unlink-confirm-cancel"
          :disabled="busy"
          label="Cancel"
          severity="secondary"
          variant="text"
          @click="emit('close')"
        />
        <Button
          data-testid="organization-unlink-confirm-submit"
          :disabled="busy"
          :loading="busy"
          label="Unlink"
          severity="warn"
          @click="handleUnlink"
        />
      </div>
    </template>
  </AppDialog>
</template>
