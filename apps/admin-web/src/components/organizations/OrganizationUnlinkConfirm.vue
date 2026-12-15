<script setup lang="ts">
import { computed } from 'vue';
import Button from 'primevue/button';
import type { OrganizationSummary } from '@gitiempo/shared';

import OrganizationDialogShell from './OrganizationDialogShell.vue';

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
  unlink: [];
}>();

const organizationName = computed(() => props.organization?.displayName ?? '');

function handleUnlink(): void {
  if (!props.busy) emit('unlink');
}
</script>

<template>
  <OrganizationDialogShell
    destructive-confirmation
    error-title="Could not unlink this organization."
    header="Unlink organization"
    data-testid="organization-unlink-confirm"
    :is-open="isOpen"
    :busy="busy"
    :error="error"
    @update:is-open="emit('close')"
  >
    <div class="flex flex-col gap-3">
      <p class="text-text-muted text-sm">
        This will remove {{ organizationName }} from the allowed organizations
        list. The GitHub App installation and the allow-list policy will be
        removed, and the organization will become external.
      </p>
      <p class="text-text-muted text-xs">
        Projects keep their current tracking mode. If the organization has no
        projects with external references, it will be hidden from the list.
      </p>
    </div>
    <template #footer-actions>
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
        severity="danger"
        @click="handleUnlink"
      />
    </template>
  </OrganizationDialogShell>
</template>
