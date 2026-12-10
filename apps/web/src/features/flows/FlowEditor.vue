<script setup lang="ts">
import type { FlowAgent, FlowInput, FlowSource } from '@ia-flow/shared';
import { computed, onMounted, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import FlowAgentEditor from '@/features/flows/FlowAgentEditor.vue';
import FlowBoard from '@/features/flows/FlowBoard.vue';
import FlowSetup from '@/features/flows/FlowSetup.vue';
import { addAgent, columnsFor, freeRepos, newFlow, removeAgent, sameSource, toInput } from '@/features/flows/draft';
import { useFlowsStore } from '@/features/flows/store';

// Un flujo entero: su nombre, cómo se arma (fuente, repos, plantilla), el board con sus agentes
// y qué hace con los PRs. Se edita una copia local y se guarda completa; el runner valida lo que
// depende de los otros flujos y lo dice en el error.

const props = defineProps<{ id: string }>();
const store = useFlowsStore();
const router = useRouter();

const isNew = computed(() => props.id === 'nuevo');
const draft = ref<FlowInput | null>(null);
const saved = ref('');
const savedSource = ref<FlowSource | null>(null);
const selected = ref<string | null>(null);
const saving = ref(false);
const saveError = ref<string | null>(null);
const confirmingDelete = ref(false);
const notFound = ref(false);

function reset() {
  const catalog = store.catalog;
  if (!catalog) return;
  const flow = store.flows.find((f) => f.id === props.id);
  notFound.value = !isNew.value && !flow;
  draft.value = isNew.value ? newFlow(catalog) : flow ? toInput(flow) : null;
  saved.value = isNew.value ? '' : JSON.stringify(draft.value);
  savedSource.value = draft.value ? { ...draft.value.source } : null;
  selected.value = draft.value?.agents[0]?.agent ?? null;
  saveError.value = null;
}

onMounted(async () => {
  if (!store.catalog) await store.load();
  reset();
});
watch(() => props.id, reset);

const dirty = computed(() => draft.value !== null && JSON.stringify(draft.value) !== saved.value);
const sourceChanged = computed(
  () => !!draft.value && !!savedSource.value && !isNew.value && !sameSource(draft.value.source, savedSource.value),
);
const free = computed(() => (store.catalog ? freeRepos(store.catalog, store.flows, isNew.value ? null : props.id) : []));
const columns = computed(() => (draft.value && store.catalog ? columnsFor(draft.value.source, store.catalog) : []));
const selectedAgent = computed(() => draft.value?.agents.find((a) => a.agent === selected.value) ?? null);

function updateAgent(agent: FlowAgent) {
  if (!draft.value) return;
  draft.value = { ...draft.value, agents: draft.value.agents.map((a) => (a.agent === agent.agent ? agent : a)) };
}
function add(choice: string, column: string) {
  if (!draft.value || !store.catalog) return;
  const result = addAgent(draft.value, choice, column, store.catalog);
  draft.value = result.input;
  selected.value = result.added;
}
function removeOne(agent: string) {
  if (!draft.value) return;
  draft.value = removeAgent(draft.value, agent);
  selected.value = draft.value.agents[0]?.agent ?? null;
}
function toggle(agent: string, enabled: boolean) {
  const found = draft.value?.agents.find((a) => a.agent === agent);
  if (found) updateAgent({ ...found, enabled });
}
function setPrRule(key: keyof FlowInput['pr_rules'], value: boolean) {
  if (draft.value) draft.value = { ...draft.value, pr_rules: { ...draft.value.pr_rules, [key]: value } };
}

async function save() {
  if (!draft.value) return;
  saving.value = true;
  saveError.value = null;
  try {
    const flow = await store.save(isNew.value ? null : props.id, draft.value);
    if (isNew.value) await router.replace({ name: 'flow', params: { id: flow.id } });
    else reset();
  } catch (err) {
    saveError.value = extractErrorMessage(err);
  } finally {
    saving.value = false;
  }
}

async function remove() {
  try {
    await store.remove(props.id);
    await router.push({ name: 'flows' });
  } catch (err) {
    saveError.value = extractErrorMessage(err);
    confirmingDelete.value = false;
  }
}

const PR_RULES: Array<{ key: keyof FlowInput['pr_rules']; label: string }> = [
  { key: 'ci_failed', label: 'El CI queda en rojo: el Implementer lo corrige' },
  { key: 'changes_requested', label: 'El review pide cambios: el Implementer los aplica' },
  { key: 'mention', label: 'Alguien escribe @ia-flow: responde el agente de la columna' },
];
</script>

<template>
  <div class="fe">
    <nav class="fe__crumbs" aria-label="Ruta"><RouterLink :to="{ name: 'flows' }" class="link">Flujos</RouterLink> /</nav>

    <p v-if="store.error" class="fe__err" role="alert">✕ {{ store.error }}</p>
    <p v-else-if="notFound" class="fe__note">Ese flujo no existe. <RouterLink :to="{ name: 'flows' }" class="link">Volver a los flujos</RouterLink></p>
    <p v-else-if="!draft" class="fe__note">Leyendo el flujo…</p>

    <template v-if="draft && store.catalog">
      <div class="fe__id">
        <label class="sr-only" for="fe-name">Nombre</label>
        <input id="fe-name" v-model="draft.name" class="fe__name" maxlength="60" data-test="flow-name" />
        <label class="fe__check"><input v-model="draft.paused" type="checkbox" :true-value="false" :false-value="true" /> Flujo activo</label>
      </div>

      <section class="settings-section">
        <FlowSetup :input="draft" :catalog="store.catalog" :free-repos="free" :source-changed="sourceChanged" @update="draft = $event" />
      </section>

      <section class="fe__work" aria-labelledby="fe-board">
        <div class="fe__board">
          <h2 id="fe-board" class="fe__h">Cuando un issue pasa a…</h2>
          <FlowBoard :input="draft" :catalog="store.catalog" :selected="selected" @select="selected = $event" @toggle="toggle" @add="add" />
        </div>
        <aside v-if="selectedAgent" class="settings-section fe__agent" aria-label="Agente elegido">
          <FlowAgentEditor :agent="selectedAgent" :catalog="store.catalog" :columns="columns" @update="updateAgent" @remove="removeOne" />
        </aside>
      </section>

      <section class="settings-section" aria-labelledby="fe-pr">
        <h2 id="fe-pr" class="fe__h">Cuando un PR…</h2>
        <label v-for="rule in PR_RULES" :key="rule.key" class="fe__check">
          <input type="checkbox" :checked="draft.pr_rules[rule.key]" @change="setPrRule(rule.key, ($event.target as HTMLInputElement).checked)" />
          {{ rule.label }}
        </label>
      </section>

      <div v-if="saveError" class="fe__err" role="alert">
        <p>✕ {{ saveError }}</p>
        <p class="fe__fix">→ Corregí lo que dice y guardá de nuevo.</p>
      </div>

      <footer class="fe__foot">
        <template v-if="!isNew">
          <button v-if="!confirmingDelete" type="button" class="btn btn--danger" @click="confirmingDelete = true">Eliminar flujo…</button>
          <span v-else class="fe__confirm">
            ¿Eliminar «{{ draft.name }}»? Sus agentes dejan de correr.
            <button type="button" class="btn" @click="confirmingDelete = false">Cancelar</button>
            <button type="button" class="btn btn--destructive" data-test="delete-flow" @click="remove">Eliminar ahora</button>
          </span>
        </template>
        <span class="fe__dirty">{{ dirty ? 'Cambios sin guardar' : isNew ? '' : 'Todo guardado' }}</span>
        <RouterLink :to="{ name: 'flows' }" class="btn">Cancelar</RouterLink>
        <button type="button" class="btn btn--primary" :disabled="saving || (!dirty && !isNew)" data-test="save-flow" @click="save">
          {{ saving ? 'Guardando…' : isNew ? 'Crear flujo' : 'Guardar' }}
        </button>
      </footer>
    </template>
  </div>
</template>

<style scoped>
.fe { display: flex; flex-direction: column; gap: 1rem; }
.fe__crumbs { font-size: var(--fs-chrome); color: var(--fg-dim); }
.fe__note { margin: 0; color: var(--fg-dim); }
.fe__err { margin: 0; color: var(--danger); }
.fe__err p { margin: 0; }
.fe__fix { color: var(--info); }
.fe__id { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; }
.fe__name {
  flex: 1 1 16rem; min-width: 0; height: var(--tap-h-lg); padding: 0 0.5rem; border: 1px solid transparent; border-radius: var(--radius);
  background: none; color: var(--fg); font-family: var(--font-display); font-size: var(--fs-display); font-weight: 600;
}
.fe__name:hover { border-color: var(--border); }
.fe__name:focus { outline: none; border-color: var(--primary); }
.fe__check { display: flex; align-items: center; gap: 0.5ch; min-height: var(--tap-h); color: var(--fg-mute); font-size: var(--fs-body-sm); cursor: pointer; }
.fe__h { margin: 0 0 0.5rem; font-size: var(--fs-body); }
.fe__work { display: flex; flex-wrap: wrap; gap: 1rem; align-items: flex-start; }
.fe__board { flex: 999 1 32rem; min-width: 0; }
.fe__agent { flex: 1 1 20rem; min-width: 0; }
.fe__foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 0.5rem; padding-top: 0.75rem; border-top: 1px solid var(--border); }
.fe__foot > :first-child { margin-right: auto; }
.fe__confirm { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; color: var(--fg-mute); font-size: var(--fs-body-sm); }
.fe__dirty { color: var(--fg-dim); font-size: var(--fs-chrome); }
</style>
