<script setup lang="ts">
import { computed } from 'vue';
import Button from 'primevue/button';
import { RouterLink } from 'vue-router';
import type { OrganizationSummary } from '@gitiempo/shared';

import { routeNames } from '@/constants/routes';

import OrganizationDialogShell from './OrganizationDialogShell.vue';

const props = withDefaults(
  defineProps<{
    busy?: boolean;
    error?: string;
    /** Whether the promoting admin's personal GitHub connection is active. */
    githubConnected: boolean;
    isOpen: boolean;
    organization: OrganizationSummary | null;
  }>(),
  { busy: false, error: '' },
);

const emit = defineEmits<{
  close: [];
  convertToAllowed: [];
}>();

const organizationName = computed(() => props.organization?.displayName ?? '');

function handleConvertToAllowed(): void {
  if (!props.busy && props.githubConnected) emit('convertToAllowed');
}
</script>

<template>
  <OrganizationDialogShell
    error-title="Could not promote this organization."
    header="Promote to allowed organization"
    data-testid="organization-convert-dialog"
    :is-open="isOpen"
    :busy="busy"
    :error="error"
    dismissable-mask
    @update:is-open="emit('close')"
  >
    <div class="flex flex-col gap-3">
      <p class="text-text-muted text-sm">
        This will add {{ organizationName }} to your workspace's allowed
        organizations and start GitHub App installation setup.
      </p>
      <p
        v-if="!githubConnected"
        class="text-sm"
      >
        Connect your GitHub account in
        <RouterLink
          :to="{ name: routeNames.settings }"
          class="text-brand text-sm underline"
          data-testid="organization-convert-dialog-settings-link"
        >Settings</RouterLink>
        first.
      </p>
    </div>
    <template #footer-actions>
      <Button
        data-testid="organization-convert-dialog-cancel"
        :disabled="busy"
        label="Cancel"
        severity="secondary"
        variant="text"
        @click="emit('close')"
      />
      <Button
        data-testid="organization-convert-dialog-submit"
        :disabled="!githubConnected"
        :loading="busy"
        label="Promote & Install"
        @click="handleConvertToAllowed"
      />
    </template>
  </OrganizationDialogShell>
</template>
