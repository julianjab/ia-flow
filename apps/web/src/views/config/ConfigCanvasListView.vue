<script setup lang="ts">
import { RouterLink } from 'vue-router';
import CanvasList from '@/features/canvas/CanvasList.vue';

// Las pipelines del lienzo de eventos de una instalación de la App.
defineProps<{ installation: string }>();
</script>

<template>
  <div class="cv">
    <nav class="cv__crumbs" aria-label="Ruta"><RouterLink :to="{ name: 'home' }" class="link">Organizaciones</RouterLink> /</nav>
    <h1 class="cv__title">Eventos</h1>
    <CanvasList :key="installation" :installation="installation" />
  </div>
</template>

<style scoped>
.cv { display: flex; flex-direction: column; gap: 0.75rem; }
.cv__crumbs { font-size: var(--fs-chrome); color: var(--fg-dim); }
.cv__title { margin: 0; font-size: var(--fs-display); }
</style>
