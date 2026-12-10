<script setup lang="ts">
import FlowEditor from '@/features/flows/FlowEditor.vue';

// Un flujo: `id` es el del runner, o `nuevo` para crear uno.
defineProps<{ id: string }>();
</script>

<template>
  <div class="view">
    <FlowEditor :id="id" />
  </div>
</template>

<style scoped>
.view { display: flex; flex-direction: column; min-width: 0; }
</style>
