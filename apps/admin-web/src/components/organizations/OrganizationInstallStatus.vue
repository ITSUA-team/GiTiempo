<script lang="ts">
export type OrganizationInstallStatusValue =
  | 'verified'
  | 'checking'
  | 'needs-install'
  | 'suspended'
  | 'unavailable'
  | null;
</script>

<script setup lang="ts">
import {
  CheckCircleIcon,
  ExclamationCircleIcon,
} from '@heroicons/vue/24/outline';

defineProps<{
  status: OrganizationInstallStatusValue;
}>();

const emit = defineEmits<{
  install: [];
}>();

const tooltips = {
  verified: 'GitHub App installed',
  checking: 'Checking App installation…',
  'needs-install': 'Install App required',
  suspended: 'App suspended — reverify needed',
  unavailable: 'App unavailable',
} as const;
</script>

<template>
  <span
    v-if="status"
    v-tooltip.bottom="tooltips[status]"
    class="inline-flex shrink-0"
    data-testid="organization-install-status"
  >
    <button
      v-if="status === 'needs-install'"
      :aria-label="tooltips[status]"
      class="focus-visible:outline-brand inline-flex size-4 focus-visible:outline-2 focus-visible:outline-offset-2"
      data-testid="organization-install-status-needs-install"
      type="button"
      @click="emit('install')"
    >
      <ExclamationCircleIcon
        aria-hidden="true"
        class="text-status-warn-text size-4"
      />
    </button>
    <span
      v-else
      :aria-label="tooltips[status]"
      class="inline-flex size-4 items-center justify-center"
      :data-testid="`organization-install-status-${status}`"
      role="img"
    >
      <i
        v-if="status === 'checking'"
        aria-hidden="true"
        class="pi pi-spinner pi-spin text-text-muted text-base"
      />
      <CheckCircleIcon
        v-else-if="status === 'verified'"
        aria-hidden="true"
        class="text-status-active-text size-4"
      />
      <ExclamationCircleIcon
        v-else
        aria-hidden="true"
        class="text-destructive size-4"
      />
    </span>
  </span>
</template>
