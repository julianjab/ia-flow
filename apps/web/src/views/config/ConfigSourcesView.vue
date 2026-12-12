<script setup lang="ts">
import { RouterLink } from 'vue-router';
import SourcesList from '@/features/sources/SourcesList.vue';

// Las fuentes de webhook genérico de una instalación de la App.
defineProps<{ installation: string }>();
</script>

<template>
  <div class="sv">
    <nav class="sv__crumbs" aria-label="Ruta">
      <RouterLink :to="{ name: 'home' }" class="link">Organizaciones</RouterLink> /
      <RouterLink :to="{ name: 'canvas', params: { installation } }" class="link">Eventos</RouterLink> /
    </nav>
    <h1 class="sv__title">Fuentes</h1>
    <SourcesList :key="installation" :installation="installation" />
  </div>
</template>

<style scoped>
.sv { display: flex; flex-direction: column; gap: 0.75rem; }
.sv__crumbs { font-size: var(--fs-chrome); color: var(--fg-dim); }
.sv__title { margin: 0; font-size: var(--fs-display); }
</style>
