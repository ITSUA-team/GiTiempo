<script setup lang="ts">
import { computed } from 'vue';
import { AppDialog, InlineRequestMessage } from '@gitiempo/web-shared';

const props = withDefaults(
  defineProps<{
    busy?: boolean;
    dismissableMask?: boolean;
    /** Pre-mapped mutation error message from the parent. */
    error?: string;
    errorTitle: string;
    header: string;
    isOpen: boolean;
    width?: string;
  }>(),
  {
    busy: false,
    dismissableMask: false,
    error: '',
    width: 'min(480px, calc(100vw - 2rem))',
  },
);

const emit = defineEmits<{
  'update:isOpen': [visible: boolean];
}>();

const requestError = computed(() => props.error ?? '');

function handleVisibleChange(nextVisible: boolean): void {
  if (!nextVisible && !props.busy) emit('update:isOpen', false);
}
</script>

<template>
  <AppDialog
    :closable="!busy"
    :close-on-escape="!busy"
    :dismissable-mask="dismissableMask && !busy"
    :draggable="false"
    :header="header"
    modal
    :style="{ width }"
    :visible="isOpen"
    @update:visible="handleVisibleChange"
  >
    <InlineRequestMessage
      v-if="requestError"
      :message="requestError"
      :title="errorTitle"
    />
    <slot />
    <template #footer>
      <div class="flex justify-end gap-2">
        <slot name="footer-actions" />
      </div>
    </template>
  </AppDialog>
</template>
