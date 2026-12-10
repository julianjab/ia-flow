<script setup lang="ts">
import type { FlowAgent, FlowCatalog, FlowColumn, FlowCondition } from '@ia-flow/shared';
import { computed } from 'vue';

// Un agente dentro de su flujo, en las franjas del formulario de configuración: qué hace (sus
// instrucciones), cuándo corre (columna y condición) y cómo (modelo y límites). Cada cambio sube
// entero al editor del flujo, que es el que guarda.

const props = defineProps<{ agent: FlowAgent; catalog: FlowCatalog; columns: FlowColumn[] }>();
const emit = defineEmits<{ update: [agent: FlowAgent] }>();

const known = computed(() => props.catalog.agents.find((a) => a.id === props.agent.agent));
const working = computed(() => props.columns.filter((column) => column.runs_agents));

const set = (patch: Partial<FlowAgent>) => emit('update', { ...props.agent, ...patch });

type Op = FlowCondition['op'];
const label = computed(() => (props.agent.condition.op === 'always' ? '' : props.agent.condition.label));
function setCondition(op: Op, text = label.value) {
  if (op === 'always') return set({ condition: { op } });
  set({ condition: { op, label: text.trim() || (op === 'has_label' ? 'needs-design' : 'blocked') } });
}

const value = (event: Event) => (event.target as HTMLInputElement).value;
</script>

<template>
  <div class="ae ff-col">
    <div class="ae__id">
      <h3 class="ae__name">{{ known?.name ?? agent.agent }}</h3>
      <p class="ae__does">{{ known?.does }}</p>
    </div>

    <div class="ff-band">
      <div class="ff-row">
        <label class="uc-label" for="ae-prompt">Instrucciones</label>
        <textarea
          id="ae-prompt"
          class="ff-field ff-textarea ae__prompt"
          rows="6"
          :placeholder="known?.default_prompt"
          :value="agent.prompt ?? ''"
          @input="set({ prompt: value($event).trim() ? value($event) : null })"
        />
        <p class="ff-hint">Vacío usa las de la plantilla. El agente ya recibe el issue y las instrucciones del repo.</p>
      </div>
    </div>

    <div class="ff-band">
      <div class="ff-row ff-row-split">
        <div class="ff-sub">
          <label class="uc-label" for="ae-column">Corre en</label>
          <select id="ae-column" class="ff-field" :value="agent.column" @change="set({ column: value($event) })">
            <option v-for="column in working" :key="column.id" :value="column.id">{{ column.name }}</option>
          </select>
        </div>
        <div class="ff-sub">
          <label class="uc-label" for="ae-op">Condición</label>
          <select id="ae-op" class="ff-field" :value="agent.condition.op" @change="setCondition(value($event) as Op)">
            <option value="always">Siempre</option>
            <option value="has_label">Si tiene el label</option>
            <option value="lacks_label">Si no tiene el label</option>
          </select>
        </div>
        <div v-if="agent.condition.op !== 'always'" class="ff-sub">
          <label class="uc-label" for="ae-label">Label</label>
          <input id="ae-label" class="ff-field ff-mono" :value="label" @change="setCondition(agent.condition.op, value($event))" />
        </div>
      </div>
    </div>

    <div class="ff-band">
      <div class="ff-row">
        <span id="ae-model" class="uc-label">Modelo</span>
        <div class="seg" role="group" aria-labelledby="ae-model">
          <button
            v-for="model in catalog.models"
            :key="model.id"
            type="button"
            class="seg__btn ae__model"
            :aria-pressed="agent.model === model.id"
            :title="model.note"
            @click="set({ model: model.id })"
          >
            {{ model.name }}
          </button>
        </div>
      </div>
      <div class="ff-row ff-row-split">
        <div class="ff-sub">
          <label class="uc-label" for="ae-budget">Tope por ejecución (USD)</label>
          <input id="ae-budget" class="ff-field" type="number" min="1" max="100" step="0.5" :value="agent.budget_usd" @change="set({ budget_usd: Number(value($event)) || agent.budget_usd })" />
          <p class="ff-hint">Al pasarlo se detiene y te pregunta.</p>
        </div>
        <div class="ff-sub">
          <label class="uc-label" for="ae-tries">Intentos por issue</label>
          <input id="ae-tries" class="ff-field" type="number" min="1" max="10" :value="agent.max_tries" @change="set({ max_tries: Math.round(Number(value($event))) || agent.max_tries })" />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.ae__id { display: flex; flex-direction: column; gap: 0.15rem; }
.ae__name { margin: 0; font-size: var(--fs-num); }
.ae__does { margin: 0; color: var(--fg-mute); font-size: var(--fs-body-sm); }
.ae__prompt,
.ae input,
.ae select { font-size: var(--fs-input); }
.ae__model { min-height: var(--tap-h); }
</style>
