<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import LibraryPanel from '@/features/app-config/library/LibraryPanel.vue';

const route = useRoute();
const params = computed(() => route.params as Record<string, string>);
</script>

<template>
  <div class="view">
    <h1 class="view__title">Configurar</h1>
    <LibraryPanel :params="params" :back="route.fullPath" />
  </div>
</template>

<style scoped>
.view { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; }
.view__title { margin: 0; font-size: var(--fs-display); }
</style>
