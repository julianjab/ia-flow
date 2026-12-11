<script setup lang="ts">
import CanvasEditor from '@/features/canvas/CanvasEditor.vue';

// Una pipeline del lienzo de una instalación de la App (`id` = `nueva` para crear).
defineProps<{ installation: string; id: string }>();
</script>

<template>
  <CanvasEditor :installation="installation" :id="id" />
</template>
