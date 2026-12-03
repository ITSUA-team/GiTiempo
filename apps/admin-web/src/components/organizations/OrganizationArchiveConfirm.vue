<script setup lang="ts">
import { computed } from 'vue';
import Button from 'primevue/button';
import type { OrganizationSummary } from '@gitiempo/shared';
import { AppDialog, InlineRequestMessage } from '@gitiempo/web-shared';

import {
  organizationCountLabel,
  type OrganizationArchiveImpact,
} from './organization-dialog-helpers';

const props = withDefaults(
  defineProps<{
    busy?: boolean;
    /** Pre-mapped mutation error message from the parent. */
    error?: string;
    impact?: OrganizationArchiveImpact | null;
    isOpen: boolean;
    organization: OrganizationSummary | null;
  }>(),
  { busy: false, error: '', impact: null },
);

const emit = defineEmits<{
  archive: [];
  close: [];
}>();

const requestError = computed(() => props.error ?? '');
const organizationName = computed(() => props.organization?.displayName ?? '');
const impactParts = computed(() => {
  return [
    organizationCountLabel(
      props.impact?.projects ?? props.organization?.projectCount ?? null,
      'project',
      'projects',
    ),
    organizationCountLabel(props.impact?.tasks ?? null, 'task', 'tasks'),
    organizationCountLabel(
      props.impact?.timeEntries ?? null,
      'time entry',
      'time entries',
    ),
  ].filter((part): part is string => part !== null);
});

function handleVisibleChange(nextVisible: boolean): void {
  if (!nextVisible && !props.busy) emit('close');
}

function handleArchive(): void {
  if (!props.busy) emit('archive');
}
</script>

<template>
  <AppDialog
    :closable="!busy"
    :close-on-escape="!busy"
    :draggable="false"
    header="Archive organization"
    modal
    :style="{ width: 'min(480px, calc(100vw - 2rem))' }"
    :visible="isOpen"
    data-testid="organization-archive-confirm"
    @update:visible="handleVisibleChange"
  >
    <div class="flex flex-col gap-3">
      <p class="text-text-muted text-sm">
        This will archive {{ organizationName }} and all its projects, tasks,
        and time entries. Running timers will be stopped.
      </p>
      <p
        v-if="impactParts.length"
        class="text-text-muted text-xs"
      >
        {{ impactParts.join(', ') }}
      </p>
      <InlineRequestMessage
        v-if="requestError"
        :message="requestError"
        title="Could not archive this organization."
      />
    </div>
    <template #footer>
      <div class="flex justify-end gap-2">
        <Button
          data-testid="organization-archive-confirm-cancel"
          :disabled="busy"
          label="Cancel"
          severity="secondary"
          variant="text"
          @click="emit('close')"
        />
        <Button
          data-testid="organization-archive-confirm-submit"
          :disabled="busy"
          :loading="busy"
          label="Archive"
          severity="danger"
          @click="handleArchive"
        />
      </div>
    </template>
  </AppDialog>
</template>
