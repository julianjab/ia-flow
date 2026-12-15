<script setup lang="ts">
import OrgsPanel from '@/features/app-config/OrgsPanel.vue';
</script>

<template>
  <div class="view">
    <h1 class="view__title">Configurar</h1>
    <OrgsPanel />
  </div>
</template>

<style scoped>
.view { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; }
.view__title { margin: 0; font-size: var(--fs-display); }
</style>
