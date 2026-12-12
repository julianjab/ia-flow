<script setup lang="ts">
import ConditionEditor from '@/features/canvas/ConditionEditor.vue';

// Una condición guardada de una instalación de la App (`id` = `nueva` para crear).
defineProps<{ installation: string; id: string }>();
</script>

<template>
  <ConditionEditor :installation="installation" :id="id" />
</template>
