<script setup lang="ts">
import { XMarkIcon } from '@heroicons/vue/24/outline';
import Button from 'primevue/button';
import { computed, nextTick } from 'vue';

const props = withDefaults(
  defineProps<{ disabled?: boolean; outlined?: boolean }>(),
  {
    disabled: false,
    outlined: false,
  },
);
const emit = defineEmits<{ clear: [] }>();

const sharedButtonRootClass = 'min-h-[44px] min-w-[104px] shrink-0 px-3 hover:bg-accent-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand sm:h-[38px] sm:min-h-[38px]';
const sharedButtonLabelClass = 'text-[13px]';
const textButtonPt = {
  root: `${sharedButtonRootClass} rounded-sm text-brand`,
  label: `${sharedButtonLabelClass} font-semibold text-brand`,
} as const;
const outlinedButtonPt = {
  root: `${sharedButtonRootClass} border-divider bg-surface-primary text-text-dark shadow-none rounded-[6px] border`,
  label: `${sharedButtonLabelClass} font-medium text-text-dark`,
} as const;
const buttonPt = computed(() =>
  props.outlined ? outlinedButtonPt : textButtonPt,
);
const iconClass = computed(() =>
  props.outlined ? 'size-4 text-text-dark' : 'size-4 text-brand',
);

async function clear(event: MouseEvent) {
  if (props.disabled) return;
  const surface = (event.currentTarget as HTMLElement).closest('[data-filter-surface]');
  emit('clear');
  if (event.detail !== 0 || !surface) return;

  await nextTick();
  const search = surface.querySelector<HTMLElement>('[data-filter-search]:enabled');
  const fallback = surface.querySelector<HTMLElement>(
    'input:enabled:not([type="hidden"]), [role="combobox"]:not([aria-disabled="true"]):not(:disabled)',
  );
  (search ?? fallback)?.focus();
}
</script>

<template>
  <Button
    type="button"
    label="Clear filters"
    variant="text"
    :disabled="disabled"
    :pt="buttonPt"
    @click="clear"
  >
    <template #icon>
      <XMarkIcon
        aria-hidden="true"
        :class="iconClass"
      />
    </template>
  </Button>
</template>
