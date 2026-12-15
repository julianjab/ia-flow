<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import BlockCard from '../blocks/BlockCard.vue';
import ExitRows from '../blocks/ExitRows.vue';
import { exitsOf, type NewExit, toggleExit, withExit } from '../model/exits';
import { routesFor, type Step, withRoute } from '../model/steps';
import SaveSheet from '../rule/SaveSheet.vue';
import { type FlowDoc, useRuleStore } from '../ruleStore';
import { useAppConfigStore } from '../store';
import ExitsEditor from './ExitsEditor.vue';
import NewExitForm from './NewExitForm.vue';

// 3 · Paso: un paso de agente de la regla abierta. Agente e Instrucciones del paso (`brief`, con
// «Volver a fábrica»), qué salidas ofrece acá y a dónde lleva cada una, y + Salida, que cambia el
// agente en todo el ámbito. El paso y el agente se validan y se guardan juntos.

const props = defineProps<{ index: number; runsIn: string }>();
const emit = defineEmits<{ saved: [id: string] }>();

const app = useAppConfigStore();
const rules = useRuleStore();
const readOnly = computed(() => !app.canAdmin);

const doc = computed(() => rules.draft as FlowDoc);
const steps = computed(() => doc.value.do as Step[]);
const step = computed(() => steps.value[props.index] as Step);
const agentId = computed(() => (typeof step.value?.agent === 'string' ? step.value.agent : ''));

/** El agente como se está editando acá; `null` hasta leerlo. */
const agent = ref<Record<string, unknown> | null>(null);
const agentChanged = computed(() => agent.value !== null && JSON.stringify(agent.value) !== JSON.stringify(rules.agentDocs[agentId.value]));
watch(
  () => [agentId.value, rules.agentDocs[agentId.value]] as const,
  ([id, read]) => {
    if (id && !read) void rules.loadExits(id);
    agent.value = read ? { ...read } : null;
  },
  { immediate: true },
);

function patchStep(changes: Record<string, unknown>) {
  const next: Step = { ...step.value };
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  rules.draft = { ...doc.value, do: steps.value.map((s, i) => (i === props.index ? next : s)) };
}

const offered = computed(() => (agent.value ? exitsOf(agent.value, step.value).filter((v) => v.offered).map((v) => v.name) : []));
const routes = computed(() => routesFor(doc.value.outcomes as Record<string, unknown> | undefined, steps.value, agentId.value, offered.value));
function setRoute(exit: string, chain: Step[] | undefined) {
  const outcomes = withRoute(doc.value.outcomes as Record<string, unknown> | undefined, steps.value, agentId.value, exit, chain);
  const next: Record<string, unknown> = { ...doc.value };
  if (outcomes) next.outcomes = outcomes;
  else delete next.outcomes;
  rules.draft = next as FlowDoc;
}

function toggle(name: string, on: boolean) {
  if (agent.value) patchStep({ exits: toggleExit(agent.value, step.value, name, on) });
}

const adding = ref(false);
function addExit(exit: NewExit) {
  if (!agent.value) return;
  agent.value = withExit(agent.value, exit);
  // Si el paso nombra sus salidas, la nueva se suma a las que ofrece.
  if (step.value.exits !== undefined && !exit.optional) toggle(exit.name, true);
  adding.value = false;
}

const saving = ref(false);
const extra = computed(() => (agentChanged.value && agent.value ? [{ kind: 'agents' as const, id: agentId.value, doc: agent.value }] : []));
const dirty = computed(() => rules.dirty || agentChanged.value);
function saved(id: string) {
  saving.value = false;
  emit('saved', id);
}
</script>

<template>
  <div class="stepedit ff-col">
    <p class="stepedit__runs">Corre en <span class="mono">{{ runsIn }}</span></p>
    <p v-if="!step || !agentId" class="ff-error" role="alert">✕ Este paso no es de un agente.</p>
    <fieldset v-else class="stepedit__body" :disabled="readOnly">
      <BlockCard title="Agente">
        <label class="ff-row">
          <span class="uc-label">Agente</span>
          <select class="ff-field" :value="agentId" @change="patchStep({ agent: ($event.target as HTMLSelectElement).value, exits: undefined })">
            <option v-if="!rules.agents.includes(agentId)" :value="agentId">{{ agentId }}</option>
            <option v-for="a in rules.agents" :key="a" :value="a">{{ a }}</option>
          </select>
        </label>
        <label class="ff-row" :class="{ 'stepedit--own': typeof step.brief === 'string' }">
          <span class="uc-label">Instrucciones del paso</span>
          <textarea
            class="ff-field ff-textarea"
            rows="4"
            :value="typeof step.brief === 'string' ? step.brief : ''"
            placeholder="Por qué corre acá: lo que el agente lee antes de su prompt."
            data-test="brief"
            @input="patchStep({ brief: ($event.target as HTMLTextAreaElement).value || undefined })"
          />
        </label>
        <button
          v-if="typeof step.brief === 'string'"
          type="button"
          class="btn btn--ghost stepedit__reset"
          data-test="factory"
          @click="patchStep({ brief: undefined })"
        >
          Volver a fábrica
        </button>
      </BlockCard>

      <BlockCard title="Salidas" hint="Al terminar, el agente elige una. Cada fila dice qué pasa en este repo.">
        <p v-if="!agent" class="ff-hint" aria-busy="true">Leyendo el agente…</p>
        <template v-else>
          <ExitsEditor :agent="agent" :step="step" @toggle="toggle" />
          <ExitRows
            :exits="offered"
            :routes="routes"
            :number="String(index + 1)"
            :agents="rules.agents"
            :actions="rules.actions"
            :all-steps="steps"
            untitled
            @update="setRoute"
          />
          <NewExitForm v-if="adding" :agent="agent" @add="addExit" @cancel="adding = false" />
          <button v-else type="button" class="btn stepedit__add" data-test="add-exit" @click="adding = true">+ Salida</button>
          <p v-if="agentChanged" class="stepedit__warn" role="status">
            Cambiaste el agente <span class="mono">{{ agentId }}</span>: el cambio vale en todo el ámbito.
          </p>
        </template>
      </BlockCard>
    </fieldset>

    <footer v-if="!readOnly" class="stepedit__foot">
      <span class="stepedit__state">{{ dirty ? 'Sin guardar' : 'Sin cambios' }}</span>
      <button type="button" class="btn btn--primary" :disabled="!dirty" data-test="save" @click="saving = true">Guardar…</button>
    </footer>
    <SaveSheet :open="saving" :extra="extra" @close="saving = false" @saved="saved" @go="saving = false" @reopen="saving = false" />
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.stepedit {
  gap: 0.75rem;
}
.stepedit__runs {
  margin: 0;
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.stepedit__body {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.stepedit__body .ff-field {
  min-height: var(--tap-h);
}
.stepedit--own {
  padding-left: 0.6rem;
  border-left: 3px solid var(--info);
}
.stepedit__reset,
.stepedit__add {
  align-self: flex-start;
  min-height: var(--tap-h);
}
.stepedit__warn {
  margin: 0;
  padding: 0.4rem 0.6rem;
  border-radius: var(--radius-sm);
  background: var(--yellow-bg);
  color: var(--warn);
  font-size: var(--fs-body-sm);
}
.stepedit__foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.75rem;
  /* Abajo, el alto del botón flotante del asistente: al final de la página no tapa Guardar. */
  padding: 0.5rem 0 calc(var(--tap-h-lg) * 1.15 + 1.5rem);
  border-top: 1px solid var(--border);
}
.stepedit__state {
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.stepedit__foot .btn {
  min-height: var(--tap-h-lg);
}
</style>
