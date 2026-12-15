<script setup lang="ts">
import { computed, useId } from 'vue';
import InputText from 'primevue/inputtext';

const displayName = defineModel<string>({ required: true });

const props = withDefaults(
  defineProps<{
    busy?: boolean;
    error?: string;
    helperText?: string;
  }>(),
  { busy: false, error: '', helperText: '' },
);

const inputId = useId();
const errorId = `${inputId}-error`;
const helperId = `${inputId}-helper`;
const describedByIds = computed(() => {
  const ids = [
    props.error ? errorId : null,
    props.helperText ? helperId : null,
  ];

  return ids.filter(Boolean).join(' ') || undefined;
});
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <label
      :for="inputId"
      class="text-sm font-medium"
    >Display name</label>
    <InputText
      :id="inputId"
      v-model="displayName"
      class="h-[38px] w-full"
      :disabled="busy"
      :invalid="Boolean(error)"
      :aria-describedby="describedByIds"
    />
    <small
      v-if="error"
      :id="errorId"
      class="text-destructive text-xs"
    >
      {{ error }}
    </small>
    <small
      v-if="helperText"
      :id="helperId"
      class="text-text-muted text-xs"
    >
      {{ helperText }}
    </small>
  </div>
</template>
