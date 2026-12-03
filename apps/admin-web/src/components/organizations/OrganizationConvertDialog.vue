<script setup lang="ts">
import { computed } from 'vue';
import Button from 'primevue/button';
import { RouterLink } from 'vue-router';
import type { OrganizationSummary } from '@gitiempo/shared';
import { AppDialog, InlineRequestMessage } from '@gitiempo/web-shared';

import { routeNames } from '@/constants/routes';

const props = withDefaults(
  defineProps<{
    busy?: boolean;
    /** Pre-mapped mutation error message from the parent. */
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

const requestError = computed(() => props.error ?? '');
const organizationName = computed(() => props.organization?.displayName ?? '');

function handleVisibleChange(nextVisible: boolean): void {
  if (!nextVisible && !props.busy) emit('close');
}

function handleConvertToAllowed(): void {
  if (!props.busy && props.githubConnected) emit('convertToAllowed');
}
</script>

<template>
  <AppDialog
    :closable="!busy"
    :close-on-escape="!busy"
    :dismissable-mask="!busy"
    :draggable="false"
    header="Promote to allowed organization"
    modal
    :style="{ width: 'min(480px, calc(100vw - 2rem))' }"
    :visible="isOpen"
    data-testid="organization-convert-dialog"
    @update:visible="handleVisibleChange"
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
      <InlineRequestMessage
        v-if="requestError"
        :message="requestError"
        title="Could not promote this organization."
      />
    </div>
    <template #footer>
      <div class="flex justify-end gap-2">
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
      </div>
    </template>
  </AppDialog>
</template>
