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
    /** Last status-read failure message; empty when the status is verified. */
    githubStatusError?: string;
    /** While a status read is in flight the connection state is unknown. */
    githubStatusLoading?: boolean;
    isOpen: boolean;
    organization: OrganizationSummary | null;
  }>(),
  { busy: false, error: '', githubStatusError: '', githubStatusLoading: false },
);

const emit = defineEmits<{
  close: [];
  convertToAllowed: [];
  retryGithubStatus: [];
}>();

const organizationName = computed(() => props.organization?.displayName ?? '');

// `githubConnected` is false while the status read is pending or failed, so
// pending/error states must render before the connect CTA to avoid sending an
// already connected admin to Settings on a failed status check.
const githubStatusPending = computed(
  () => props.githubStatusLoading && !props.githubConnected,
);
const showConnectCta = computed(
  () => !props.githubConnected && !githubStatusPending.value && !props.githubStatusError,
);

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
        v-if="githubStatusPending"
        class="text-text-muted flex items-center gap-2 text-sm"
        data-testid="organization-convert-dialog-github-status-loading"
        role="status"
      >
        <i
          aria-hidden="true"
          class="pi pi-spinner pi-spin"
        />
        Checking your GitHub connection…
      </p>
      <div
        v-else-if="githubStatusError"
        class="flex flex-col items-start gap-1"
        data-testid="organization-convert-dialog-github-status-error"
      >
        <p
          class="text-destructive text-sm"
          role="alert"
        >
          Could not verify your GitHub connection: {{ githubStatusError }}
        </p>
        <Button
          data-testid="organization-convert-dialog-github-status-retry"
          label="Retry"
          severity="secondary"
          size="small"
          variant="text"
          @click="emit('retryGithubStatus')"
        />
      </div>
      <p
        v-else-if="showConnectCta"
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
        :disabled="!githubConnected || githubStatusPending"
        :loading="busy"
        label="Promote & Install"
        @click="handleConvertToAllowed"
      />
    </template>
  </OrganizationDialogShell>
</template>
