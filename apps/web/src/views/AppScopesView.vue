<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import InstallationPanel from '@/features/app-config/InstallationPanel.vue';

const route = useRoute();
const installationId = computed(() => Number(route.params.inst));
</script>

<template>
  <div class="view">
    <h1 class="view__title">Configurar</h1>
    <InstallationPanel :installation-id="installationId" :back="route.fullPath" />
  </div>
</template>

<style scoped>
.view { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; }
.view__title { margin: 0; font-size: var(--fs-display); }
</style>
