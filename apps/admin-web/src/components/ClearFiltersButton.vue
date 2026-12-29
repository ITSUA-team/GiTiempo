<script setup lang="ts">
import { XMarkIcon } from '@heroicons/vue/24/outline';
import Button from 'primevue/button';
import { nextTick } from 'vue';

const props = withDefaults(
  defineProps<{ disabled?: boolean }>(),
  {
    disabled: false,
  },
);
const emit = defineEmits<{ clear: [] }>();

const buttonPt = {
  root: 'min-h-[44px] min-w-[104px] shrink-0 rounded-sm px-3 text-brand hover:bg-accent-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand sm:h-[38px] sm:min-h-[38px]',
  label: 'text-[13px] font-semibold text-brand',
} as const;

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
        class="text-brand size-4"
      />
    </template>
  </Button>
</template>
