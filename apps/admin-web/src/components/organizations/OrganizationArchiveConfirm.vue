<script setup lang="ts">
import { computed } from 'vue';
import Button from 'primevue/button';
import type { OrganizationSummary } from '@gitiempo/shared';

import OrganizationDialogShell from './OrganizationDialogShell.vue';
import {
  organizationCountLabel,
  type OrganizationArchiveImpact,
} from './organization-dialog-helpers';

const props = withDefaults(
  defineProps<{
    busy?: boolean;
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

const organizationName = computed(() => props.organization?.displayName ?? '');
const impactParts = computed(() => {
  // `|| null` (not `??`) skips zero tallies on purpose: only the project
  // count always renders; "0 tasks" / "0 time entries" would be noise.
  return [
    organizationCountLabel(
      // Falls back to the active count to match the impact semantic (the view
      // passes `activeProjectCount`), never the total `projectCount`.
      props.impact?.projects ?? props.organization?.activeProjectCount ?? null,
      'project',
      'projects',
    ),
    organizationCountLabel(props.impact?.tasks || null, 'task', 'tasks'),
    organizationCountLabel(
      props.impact?.timeEntries || null,
      'time entry',
      'time entries',
    ),
  ].filter((part): part is string => part !== null);
});

function handleArchive(): void {
  if (!props.busy) emit('archive');
}
</script>

<template>
  <OrganizationDialogShell
    error-title="Could not archive this organization."
    header="Archive organization"
    data-testid="organization-archive-confirm"
    destructive-confirmation
    :is-open="isOpen"
    :busy="busy"
    :error="error"
    @update:is-open="emit('close')"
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
    </div>
    <template #footer-actions>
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
    </template>
  </OrganizationDialogShell>
</template>
