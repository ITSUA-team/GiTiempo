<script setup lang="ts">
import { computed } from "vue";

import Button from "primevue/button";

import { BUTTONBAR_TOUCH_TARGET_CLASS } from "../date-picker-button-bar";
import { useIsMobileViewport } from "../viewport";

defineEmits<{
  cancel: [];
  confirm: [];
}>();

// The panel-fit cap pins this bar above the scroll fold on mobile, turning
// Confirm/Cancel into the panel's always-visible primary touch actions;
// they need the 44px target there while desktop keeps the compact bar.
const isMobileViewport = useIsMobileViewport();

const actionButtonClass = computed(() =>
  isMobileViewport.value ? BUTTONBAR_TOUCH_TARGET_CLASS : "",
);
</script>

<template>
  <div class="flex w-full items-center justify-end gap-2">
    <Button
      label="Cancel"
      severity="secondary"
      size="small"
      variant="text"
      data-testid="date-picker-cancel"
      :class="actionButtonClass"
      @click="$emit('cancel')"
    />
    <Button
      label="Confirm"
      size="small"
      data-testid="date-picker-confirm"
      :class="actionButtonClass"
      @click="$emit('confirm')"
    />
  </div>
</template>