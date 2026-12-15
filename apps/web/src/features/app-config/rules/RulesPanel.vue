<script setup lang="ts">
import { computed, watch } from 'vue';
import { RouterLink } from 'vue-router';
import AppLogin from '../AppLogin.vue';
import { isFailureFlow } from '../model/failures';
import { useRuleStore } from '../ruleStore';
import { useAppConfigStore } from '../store';
import RuleList from './RuleList.vue';
import { scopeOfParams } from './scopeRoute';

// Las reglas de un ámbito (de 7 · Guardar): la lista y «+ Regla». Sin sesión, entrar y volver.

const props = defineProps<{ params: Record<string, string>; back: string }>();
const app = useAppConfigStore();
const rules = useRuleStore();
const scope = computed(() => scopeOfParams(props.params));
/** Las reglas, sin las de «Si algo sale mal» (se editan en su pantalla). */
const ownFlows = computed(() => rules.flows.filter((f) => !isFailureFlow(f.id)));

watch(
  () => [scope.value, app.token] as const,
  ([s, token]) => {
    if (!s || !token) return;
    if (app.installationId !== s.installationId || !app.installations) void app.openInstallation(s.installationId);
    void rules.load(s);
  },
  { immediate: true },
);
</script>

<template>
  <div class="rules-panel">
    <AppLogin v-if="!app.token" :back="back" />
    <p v-else-if="!scope" class="ff-error" role="alert">✕ Esta dirección no es la de un ámbito.</p>
    <template v-else>
      <nav class="rules-panel__crumb" aria-label="Ruta">
        <RouterLink :to="{ name: 'app-scopes', params: { inst: params.inst } }" class="link">
          {{ app.installation?.account.login ?? 'Ámbitos' }}
        </RouterLink>
        <span aria-hidden="true">›</span>
        <span>Reglas</span>
      </nav>
      <div class="section-header rules-panel__head">
        <div class="section-head-text">
          <h2 class="rules-panel__title">Reglas</h2>
        </div>
        <div class="section-head-actions">
          <RouterLink :to="{ name: 'app-failures', params }" class="btn" data-test="failures">Si algo sale mal</RouterLink>
          <RouterLink :to="{ name: 'app-library', params }" class="btn" data-test="library">Bloques propios</RouterLink>
          <RouterLink
            v-if="app.canAdmin" :to="{ name: 'app-rule', params: { ...params, flow: 'nueva' } }" class="btn btn--primary" data-test="new-rule">
            + Regla
          </RouterLink>
        </div>
      </div>
      <p v-if="rules.error" class="ff-error" role="alert">
        ✕ {{ rules.error }}
        <button type="button" class="btn btn--ghost" @click="rules.load(scope)">Reintentar</button>
      </p>
      <div v-if="!rules.summary && !rules.error" class="rules-panel__loading" aria-busy="true">
        <span class="sr-only">cargando las reglas</span>
        <div v-for="i in 3" :key="i" class="skeleton rules-panel__bone" aria-hidden="true" />
      </div>
      <template v-else-if="rules.summary">
        <p v-if="ownFlows.length === 0" class="rules-panel__empty">Todavía no hay reglas.</p>
        <RuleList v-else :flows="ownFlows" :problems="rules.summary.problems" :params="params" />
      </template>
    </template>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.rules-panel {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.rules-panel__crumb {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.rules-panel__crumb .link {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap-h);
}
.rules-panel__head {
  margin-bottom: 0;
}
.rules-panel__title {
  margin: 0;
  font-size: var(--fs-num);
}
.rules-panel .btn {
  min-height: var(--tap-h);
}
.rules-panel .section-head-actions {
  flex-wrap: wrap;
}
.rules-panel .section-head-actions .btn:hover {
  text-decoration: none;
}
.rules-panel__empty {
  margin: 0;
  color: var(--fg-dim);
}
.rules-panel__loading {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.rules-panel__bone {
  height: 3rem;
  border-radius: var(--radius);
}
</style>
