<script setup lang="ts">
import { provideScopeSavedSteps } from '../blocks/savedSteps';
import { computed, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import HintIcon from '@/ui/HintIcon.vue';
import AppLogin from '../AppLogin.vue';
import { useLibraryStore } from '../libraryStore';
import { type FailureRow, failureChanges, isFailureFlow, rowsOf } from '../model/failures';
import ProblemList from '../rule/ProblemList.vue';
import { type FlowDoc, useRuleStore } from '../ruleStore';
import { scopeOfParams } from '../rules/scopeRoute';
import { useAppConfigStore } from '../store';
import FailureRows from './FailureRows.vue';

// 8 · Si algo sale mal, de un ámbito: qué pasa cuando un agente falla, se interrumpe o una regla
// agota su tope. Lee los flujos `fallas-*`, se edita como filas y al guardar escribe y borra los
// que hagan falta (`model/failures.ts`).

const props = defineProps<{ params: Record<string, string>; back: string }>();
const app = useAppConfigStore();
const rules = useRuleStore();
const library = useLibraryStore();
const scope = computed(() => scopeOfParams(props.params));
provideScopeSavedSteps();

const saved = ref<FlowDoc[] | null>(null);
const rows = ref<FailureRow[]>([]);

async function load() {
  const s = scope.value;
  if (!s || !app.token) return;
  if (app.installationId !== s.installationId || !app.installations) void app.openInstallation(s.installationId);
  await rules.load(s);
  const ids = rules.flows.map((f) => f.id).filter(isFailureFlow);
  if (!(await library.read('flows', ids))) return;
  saved.value = ids.map((id) => library.docOf('flows', id) as FlowDoc).filter(Boolean);
  rows.value = rowsOf(saved.value);
}
watch(() => [scope.value, app.token] as const, load, { immediate: true });

/** Los flujos que publican «tope agotado», según el catálogo de avisos. */
const capped = computed(() =>
  (rules.events ?? [])
    .map((e) => /^pipeline\.(.+)\.exhausted$/.exec(e.type)?.[1])
    .filter((f): f is string => !!f && !isFailureFlow(f)),
);
const agents = computed(() => rules.agents);
const changes = computed(() => (saved.value ? failureChanges(saved.value, rows.value, agents.value) : { puts: [], deletes: [] }));
const dirty = computed(() => changes.value.puts.length + changes.value.deletes.length > 0);

async function save() {
  const edits = [
    ...changes.value.puts.map((doc) => ({ kind: 'flows' as const, id: doc.id, doc })),
    ...changes.value.deletes.map((id) => ({ kind: 'flows' as const, id, doc: null })),
  ];
  if (await library.apply(edits)) await load();
}
</script>

<template>
  <div class="failures">
    <AppLogin v-if="!app.token" :back="back" />
    <p v-else-if="!scope" class="ff-error" role="alert">✕ Esta dirección no es la de un ámbito.</p>
    <template v-else>
      <nav class="failures__crumb" aria-label="Ruta">
        <RouterLink :to="{ name: 'app-rules', params: { inst: params.inst, kind: params.kind, scope: params.scope } }" class="link">Reglas</RouterLink>
        <span aria-hidden="true">›</span>
        <span>Si algo sale mal</span>
      </nav>
      <h2 class="failures__title">
        Si algo sale mal
        <HintIcon
          control="Si algo sale mal"
          text="Cada fila corre en vez de lo del motor. Al comentar, puede contestar cualquier persona con permiso de escritura; su respuesta llega como un aviso nuevo y la toma otra regla."
        />
      </h2>
      <p v-if="library.error" class="ff-error" role="alert">✕ {{ library.error }}</p>
      <div v-if="saved === null && !library.error" class="failures__loading" aria-busy="true">
        <span class="sr-only">cargando</span>
        <div v-for="i in 3" :key="i" class="skeleton failures__bone" aria-hidden="true" />
      </div>
      <template v-else-if="saved !== null">
        <FailureRows
          :rows="rows"
          :agents="agents"
          :actions="rules.actions"
          :capped="capped"
          :disabled="!app.canAdmin"
          @update="(next) => (rows = next)"
        />
        <ProblemList :problems="library.problems.filter((p) => p.severity === 'error')" />
        <footer v-if="app.canAdmin" class="failures__foot">
          <span class="failures__state">{{ dirty ? 'Sin guardar' : 'Sin cambios' }}</span>
          <button type="button" class="btn btn--primary" :disabled="!dirty || library.saving" data-test="save" @click="save">
            {{ library.saving ? 'Guardando…' : 'Guardar' }}
          </button>
        </footer>
      </template>
    </template>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.failures {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.failures__crumb {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.failures__crumb .link {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap-h);
}
.failures__title {
  display: flex;
  align-items: center;
  margin: 0;
  font-size: var(--fs-num);
}
.failures__loading {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.failures__bone {
  height: 5rem;
  border-radius: var(--radius-lg);
}
.failures__foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.75rem;
  /* Abajo, el alto del botón flotante del asistente: al final de la página no tapa Guardar. */
  padding: 0.5rem 0 calc(var(--tap-h-lg) * 1.15 + 1.5rem);
  border-top: 1px solid var(--border);
}
.failures__state {
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.failures__foot .btn {
  min-height: var(--tap-h-lg);
}
</style>
