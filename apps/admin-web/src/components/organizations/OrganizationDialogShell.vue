<script setup lang="ts">
import { computed } from 'vue';
import { AppDialog, InlineRequestMessage } from '@gitiempo/web-shared';

const props = withDefaults(
  defineProps<{
    busy?: boolean;
    /**
     * Destructive confirmations forward initial focus to the safe first
     * footer action (Cancel); form dialogs rely on body-target focus and the
     * built-in close control instead.
     */
    destructiveConfirmation?: boolean;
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
    destructiveConfirmation: false,
    dismissableMask: false,
    error: '',
    width: 'min(480px, calc(100vw - 2rem))',
  },
);

const emit = defineEmits<{
  'update:isOpen': [visible: boolean];
}>();

const requestError = computed(() => props.error);

function handleVisibleChange(nextVisible: boolean): void {
  if (!nextVisible && !props.busy) emit('update:isOpen', false);
}

// PrimeVue Dialog prefers a footer [autofocus] target when one exists, so
// destructive confirmations render this proxy to receive that initial focus
// and forward it to the safe first footer action (Cancel). Contract: the
// first footer action must be the safe action. Non-destructive form dialogs
// keep AppDialog's body focus target and its built-in close control, so they
// never assume a footer Cancel exists.
function focusCancelAction(event: FocusEvent): void {
  const footerActions = (event.currentTarget as HTMLElement).parentElement;

  footerActions?.querySelector<HTMLElement>('button')?.focus();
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
        <span
          v-if="destructiveConfirmation"
          autofocus
          class="sr-only"
          tabindex="-1"
          @focus="focusCancelAction"
        />
        <slot name="footer-actions" />
      </div>
    </template>
  </AppDialog>
</template>
