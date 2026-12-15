<script setup lang="ts">
import { watch } from 'vue';
import { RouterLink } from 'vue-router';
import AppLogin from './AppLogin.vue';
import RunnerChoice from './orgs/RunnerChoice.vue';
import ScopesPanel from './scopes/ScopesPanel.vue';
import { useAppConfigStore } from './store';

// Una organización abierta: sus ámbitos (1) y dónde corre (0). Sin sesión, entrar y volver acá.

const props = defineProps<{ installationId: number; back: string }>();
const store = useAppConfigStore();

watch(
  () => [props.installationId, store.token] as const,
  ([id, token]) => {
    if (token) void store.openInstallation(id);
  },
  { immediate: true },
);
</script>

<template>
  <div class="inst">
    <AppLogin v-if="!store.token" :back="back" />
    <template v-else>
      <nav class="inst__crumb" aria-label="Ruta">
        <RouterLink :to="{ name: 'app-orgs' }" class="link">Organizaciones</RouterLink>
        <span aria-hidden="true">›</span>
        <span>{{ store.installation?.account.login ?? '…' }}</span>
      </nav>
      <ScopesPanel />
      <RunnerChoice v-if="store.installation" :installation="store.installation" />
    </template>
  </div>
</template>

<style scoped>
.inst {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}
.inst__crumb {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.inst__crumb .link {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap-h);
}
</style>
