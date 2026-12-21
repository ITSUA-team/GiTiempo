<script setup lang="ts">
import Button from "primevue/button";

defineProps<{
  loading: boolean;
  disabled?: boolean;
}>();

const emit = defineEmits<{ refresh: [] }>();
</script>

<template>
  <Button
    class="self-start"
    :disabled="disabled || loading"
    label="Refresh projects"
    :loading="loading"
    severity="secondary"
    size="small"
    text
    @click="emit('refresh')"
  />
</template>
