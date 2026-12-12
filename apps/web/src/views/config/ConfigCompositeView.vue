<script setup lang="ts">
import CompositeEditor from '@/features/canvas/CompositeEditor.vue';

// Una acción compuesta de una instalación de la App (`id` = `nueva` para crear).
defineProps<{ installation: string; id: string }>();
</script>

<template>
  <CompositeEditor :installation="installation" :id="id" />
</template>
