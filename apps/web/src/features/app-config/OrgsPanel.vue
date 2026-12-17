<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';
import AppLogin from './AppLogin.vue';
import OrgList from './orgs/OrgList.vue';
import { useAppConfigStore } from './store';

// 0 · Entrar y elegir la organización. Sin sesión de la App, «Entrar con GitHub»; con ella, las
// instalaciones que ve la persona.

const store = useAppConfigStore();

const installUrl = computed(() =>
  store.info?.slug ? `https://github.com/apps/${store.info.slug}/installations/new` : null,
);

function load() {
  if (store.token) void store.loadInstallations();
}
onMounted(() => {
  load();
  if (!store.info) void store.loadInfo();
});
watch(() => store.token, load);
</script>

<template>
  <div class="orgs-panel">
    <AppLogin v-if="!store.token" back="/configurar" />
    <template v-else>
      <div class="section-header orgs-panel__head">
        <div class="section-head-text">
          <h2 class="orgs-panel__title">Tus organizaciones</h2>
        </div>
        <div class="section-head-actions">
          <button type="button" class="btn btn--ghost" @click="store.logout()">Salir</button>
        </div>
      </div>
      <p v-if="store.error" class="ff-error" role="alert">
        ✕ {{ store.error }}
        <button type="button" class="btn btn--ghost" @click="load">Reintentar</button>
      </p>
      <div v-if="store.installations === null && !store.error" class="orgs-panel__loading" aria-busy="true">
        <span class="sr-only">cargando tus organizaciones</span>
        <div v-for="i in 2" :key="i" class="skeleton orgs-panel__bone" aria-hidden="true" />
      </div>
      <template v-else-if="store.installations">
        <OrgList v-if="store.installations.length > 0" :installations="store.installations" />
        <p v-else class="orgs-panel__none" data-test="no-orgs">
          La App no está instalada en ninguna organización que veas.
          <a v-if="installUrl" class="link" :href="installUrl" target="_blank" rel="noopener">
            Instalar en otra organización
          </a>
        </p>
      </template>
    </template>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.orgs-panel {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.orgs-panel__head {
  margin-bottom: 0;
}
.orgs-panel__title {
  margin: 0;
  font-size: var(--fs-num);
}
.orgs-panel .btn {
  min-height: var(--tap-h);
}
.orgs-panel__none {
  margin: 0;
  color: var(--fg-dim);
}
.orgs-panel__loading {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.orgs-panel__bone {
  height: 3.25rem;
  border-radius: var(--radius);
}
</style>
