<script setup lang="ts">
import { computed } from 'vue';
import Button from 'primevue/button';
import type { OrganizationSummary } from '@gitiempo/shared';

import OrganizationDialogShell from './OrganizationDialogShell.vue';
import { canDeleteOrganization } from './organization-dialog-helpers';

const props = withDefaults(
  defineProps<{
    awaitingRead?: boolean;
    busy?: boolean;
    error?: string;
    isOpen: boolean;
    organization: OrganizationSummary | null;
  }>(),
  { awaitingRead: false, busy: false, error: '' },
);

const emit = defineEmits<{
  close: [];
  delete: [];
}>();

const organizationName = computed(() => props.organization?.displayName ?? '');
const canDelete = computed(() =>
  canDeleteOrganization(props.organization, props.awaitingRead),
);
const isAllowed = computed(
  () => props.organization?.classification === 'allowed',
);

function handleDelete(): void {
  if (!props.busy && canDelete.value) emit('delete');
}
</script>

<template>
  <OrganizationDialogShell
    error-title="Could not delete this organization."
    header="Delete organization permanently"
    data-testid="organization-delete-confirm"
    destructive-confirmation
    :is-open="isOpen"
    :busy="busy"
    :error="error"
    @update:is-open="emit('close')"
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
        v-if="awaitingRead"
        role="status"
        class="text-destructive text-sm"
      >
        Refresh the organization before deleting.
      </p>
      <p
        v-else-if="!canDelete"
        role="status"
        class="text-destructive text-sm"
      >
        Archive this organization first before deleting.
      </p>
    </div>
    <template #footer-actions>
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
        :disabled="busy || !canDelete"
        :loading="busy"
        label="Delete permanently"
        severity="danger"
        @click="handleDelete"
      />
    </template>
  </OrganizationDialogShell>
</template>
