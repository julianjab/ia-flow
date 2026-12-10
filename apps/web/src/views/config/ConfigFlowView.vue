<script setup lang="ts">
import FlowEditor from '@/features/flows/FlowEditor.vue';
import { useFlowsStore } from '@/features/flows/store';

// Un flujo de una instalación de la App (`id` = `nuevo` para crear).
const props = defineProps<{ installation: string; id: string }>();
useFlowsStore().useBase(`/api/app/installations/${props.installation}/flows`);
</script>

<template>
  <FlowEditor :id="id" />
</template>
