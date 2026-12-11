<script setup lang="ts">
import type { AgentCard, CardAgent, CardPlace, Flow, FlowInput, FlowSource } from '@ia-flow/shared';
import { computed, onMounted, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { addCard, agentName, removeCard, reorder, updateAgent, updateCard } from '@/features/flows/board';
import CardDrawer from '@/features/flows/CardDrawer.vue';
import CardEditor from '@/features/flows/CardEditor.vue';
import FlowBoard from '@/features/flows/FlowBoard.vue';
import FlowExport from '@/features/flows/FlowExport.vue';
import FlowPublish from '@/features/flows/FlowPublish.vue';
import FlowSetup from '@/features/flows/FlowSetup.vue';
import { columnsFor, forSave, freeRepos, newFlow, sameSource, toInput } from '@/features/flows/draft';
import { triggerLabel } from '@/features/flows/fields';
import { overlaps } from '@/features/flows/overlaps';
import { useFlowsStore } from '@/features/flows/store';

// Un flujo entero: su nombre, cómo se arma (fuente, repos, plantilla) y el tablero con sus
// tarjetas de agente. Se edita una copia local y se guarda completa; el runner valida lo que
// depende de los otros flujos y lo dice en el error.

// `check`: cómo se valida al guardar, si no es contra un runner (la App no tiene uno).
const props = defineProps<{ id: string; check?: string }>();
const store = useFlowsStore();
const router = useRouter();

const isNew = computed(() => props.id === 'nuevo');
const draft = ref<FlowInput | null>(null);
const saved = ref('');
const savedSource = ref<FlowSource | null>(null);
const selected = ref<number | null>(null);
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
  selected.value = null;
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
const twice = computed(() => {
  const catalog = store.catalog;
  if (!draft.value || !catalog) return [];
  const where = (place: string | null) =>
    place === null ? 'cualquier columna' : (columns.value.find((column) => column.id === place)?.name ?? place);
  return overlaps(draft.value.board).map(
    (o) => `${agentName(o.agent, catalog)} corre dos veces ante «${triggerLabel(o.trigger)}» (${o.places.map(where).join(' y ')}).`,
  );
});
const saveLabel = computed(() => (saving.value ? 'Guardando…' : isNew.value ? 'Crear flujo' : 'Guardar'));
const selectedCard = computed(() => (selected.value === null ? null : (draft.value?.board.cards[selected.value] ?? null)));

function setBoard(board: FlowInput['board']) {
  if (draft.value) draft.value = { ...draft.value, board };
}
const setCard = (card: AgentCard) => draft.value && selected.value !== null && setBoard(updateCard(draft.value.board, selected.value, card));
const setAgent = (agent: CardAgent) => draft.value && setBoard(updateAgent(draft.value.board, agent));
function add(choice: string, place: CardPlace) {
  if (!draft.value || !store.catalog) return;
  const result = addCard(draft.value, choice, place, store.catalog);
  draft.value = result.input;
  selected.value = result.added;
}
function removeSelected() {
  if (!draft.value || selected.value === null) return;
  setBoard(removeCard(draft.value.board, selected.value));
  selected.value = null;
}
const move = (place: CardPlace, from: number, to: number) => draft.value && setBoard(reorder(draft.value.board, place, from, to));

async function save() {
  if (!draft.value) return;
  saving.value = true;
  saveError.value = null;
  try {
    const flow = await store.save(isNew.value ? null : props.id, forSave(draft.value));
    if (isNew.value) await router.replace({ name: 'flow', params: { id: flow.id } });
    else reset();
  } catch (err) {
    saveError.value = extractErrorMessage(err);
  } finally {
    saving.value = false;
  }
}

// Desde la tarjeta abierta: se cierra para que se vea lo que diga el runner.
function saveFromCard() {
  selected.value = null;
  return save();
}

// Lo único que cambia es el destino guardado, y no había cambios sin guardar: se toma tal cual.
function published(flow: Flow) {
  store.keep(flow);
  reset();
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

      <section aria-labelledby="fe-board">
        <div class="fe__board">
          <h2 id="fe-board" class="fe__h">Tablero</h2>
          <FlowBoard :input="draft" :catalog="store.catalog" :selected="selected" @select="selected = $event" @add="add" @reorder="move" />
        </div>
        <CardDrawer v-if="selectedCard && selected !== null" title="Tarjeta abierta" @close="selected = null">
          <template #actions>
            <button type="button" class="btn btn--primary" :disabled="saving || (!dirty && !isNew)" data-test="save-flow-card" @click="saveFromCard">{{ saveLabel }}</button>
          </template>
          <CardEditor :key="selected" :input="draft" :index="selected" :catalog="store.catalog" :columns="columns" @card="setCard" @agent="setAgent" @remove="removeSelected" />
        </CardDrawer>
      </section>

      <div v-if="twice.length" class="fe__warn" role="status" data-test="flow-overlaps">
        <p v-for="line in twice" :key="line">⚠ {{ line }}</p>
        <p class="fe__fix">→ Dejá una sola vía o separalas con condiciones.</p>
      </div>

      <div v-if="saveError" class="fe__err" role="alert">
        <p>✕ {{ saveError }}</p>
        <p class="fe__fix">→ Corregí lo que dice y guardá de nuevo.</p>
      </div>

      <p v-if="check" class="fe__note" data-test="flow-check">{{ check }}</p>

      <section v-if="!isNew && store.catalog.config_projects" class="settings-section fe__config" aria-labelledby="fe-config">
        <h2 id="fe-config" class="fe__h">En la config</h2>
        <FlowExport :id="id" :dirty="dirty" />
        <FlowPublish :id="id" :dirty="dirty" :target="draft.publish_target ?? store.catalog.publish_target" @published="published" />
      </section>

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
          {{ saveLabel }}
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
.fe__warn p { margin: 0; color: var(--warn); }
.fe__warn .fe__fix { color: var(--info); }
.fe__id { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; }
.fe__name {
  flex: 1 1 16rem; min-width: 0; height: var(--tap-h-lg); padding: 0 0.5rem; border: 1px solid transparent; border-radius: var(--radius);
  background: none; color: var(--fg); font-family: var(--font-display); font-size: var(--fs-display); font-weight: 600;
}
.fe__name:hover { border-color: var(--border); }
.fe__name:focus { outline: none; border-color: var(--primary); }
.fe__check { display: flex; align-items: center; gap: 0.5ch; min-height: var(--tap-h); color: var(--fg-mute); font-size: var(--fs-body-sm); cursor: pointer; }
.fe__h { margin: 0 0 0.5rem; font-size: var(--fs-body); }
.fe__board { min-width: 0; }
.fe__config { display: flex; flex-direction: column; gap: 1.25rem; min-width: 0; }
.fe__foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 0.5rem; padding-top: 0.75rem; border-top: 1px solid var(--border); }
.fe__foot > :first-child { margin-right: auto; }
.fe__confirm { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; color: var(--fg-mute); font-size: var(--fs-body-sm); }
.fe__dirty { color: var(--fg-dim); font-size: var(--fs-chrome); }
</style>
