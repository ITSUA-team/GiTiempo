<script setup lang="ts">
import { computed } from 'vue';
import Button from 'primevue/button';
import type { OrganizationSummary } from '@gitiempo/shared';

import OrganizationDialogShell from './OrganizationDialogShell.vue';
import {
  canUnarchiveOrganization,
  organizationCountLabel,
} from './organization-dialog-helpers';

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
  unarchive: [];
}>();

const alreadyActive = computed(() => props.organization?.isArchived === false);

const impact = computed(() => {
  const organization = props.organization;
  if (!canUnarchiveOrganization(organization)) return null;

  return [
    organizationCountLabel(
      organization.projectCount - organization.activeProjectCount,
      'project',
      'projects',
    ),
    organizationCountLabel(organization.inactiveTaskCount, 'task', 'tasks'),
  ].join(', ');
});

function handleUnarchive(): void {
  if (!props.busy && impact.value !== null) emit('unarchive');
}
</script>

<template>
  <OrganizationDialogShell
    data-testid="organization-unarchive-confirm"
    destructive-confirmation
    error-title="Could not unarchive this organization."
    header="Unarchive organization"
    :busy="busy"
    :error="error"
    :is-open="isOpen"
    @update:is-open="emit('close')"
  >
    <div class="flex flex-col gap-3">
      <p
        v-if="alreadyActive"
        class="text-text-muted text-sm"
      >
        {{ organization?.displayName }} is already active.
      </p>
      <p
        v-else-if="impact === null"
        class="text-text-muted text-sm"
      >
        Organization restoration details are unavailable. Close this dialog and
        refresh the organization list before trying again.
      </p>
      <p
        v-else
        class="text-text-muted text-sm"
      >
        This will activate {{ organization?.displayName }} and all its projects
        and tasks, including those archived separately. Stopped timers will
        stay stopped.
      </p>
      <p
        v-if="impact !== null"
        class="text-text-muted text-xs"
      >
        {{ impact }}
      </p>
    </div>
    <template #footer-actions>
      <Button
        data-testid="organization-unarchive-confirm-cancel"
        :disabled="busy"
        :label="impact === null ? 'Close' : 'Cancel'"
        severity="secondary"
        variant="text"
        @click="emit('close')"
      />
      <Button
        data-testid="organization-unarchive-confirm-submit"
        :disabled="busy || impact === null"
        :loading="busy"
        label="Unarchive"
        @click="handleUnarchive"
      />
    </template>
  </OrganizationDialogShell>
</template>
