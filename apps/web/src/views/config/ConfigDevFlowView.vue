<script setup lang="ts">
import { RouterLink } from 'vue-router';
import DevFlowList from '@/features/dev-flow/DevFlowList.vue';

// El flujo de desarrollo por repo de una instalación de la App.
defineProps<{ installation: string }>();
</script>

<template>
  <div class="dv">
    <nav class="dv__crumbs" aria-label="Ruta">
      <RouterLink :to="{ name: 'home' }" class="link">Organizaciones</RouterLink> /
      <RouterLink :to="{ name: 'canvas', params: { installation } }" class="link">Eventos</RouterLink> /
    </nav>
    <h1 class="dv__title">Flujo de desarrollo</h1>
    <DevFlowList :key="installation" :installation="installation" />
  </div>
</template>

<style scoped>
.dv { display: flex; flex-direction: column; gap: 0.75rem; }
.dv__crumbs { font-size: var(--fs-chrome); color: var(--fg-dim); }
.dv__title { margin: 0; font-size: var(--fs-display); }
</style>
