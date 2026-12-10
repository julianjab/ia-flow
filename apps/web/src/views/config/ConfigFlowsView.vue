<script setup lang="ts">
import { RouterLink } from 'vue-router';
import FlowList from '@/features/flows/FlowList.vue';
import { useFlowsStore } from '@/features/flows/store';

// Los flujos de una instalación de la App.
const props = defineProps<{ installation: string }>();
useFlowsStore().useBase(`/api/app/installations/${props.installation}/flows`);
</script>

<template>
  <div class="cf">
    <nav class="cf__crumbs" aria-label="Ruta"><RouterLink :to="{ name: 'home' }" class="link">Organizaciones</RouterLink> /</nav>
    <h1 class="cf__title">Flujos</h1>
    <FlowList :key="installation" />
  </div>
</template>

<style scoped>
.cf { display: flex; flex-direction: column; gap: 0.75rem; }
.cf__crumbs { font-size: var(--fs-chrome); color: var(--fg-dim); }
.cf__title { margin: 0; font-size: var(--fs-display); }
</style>
