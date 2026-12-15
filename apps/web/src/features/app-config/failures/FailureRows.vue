<script setup lang="ts">
import type { ActionInfo } from '@ia-flow/shared';
import { computed, ref } from 'vue';
import BlockCard from '../blocks/BlockCard.vue';
import StepChain from '../blocks/StepChain.vue';
import type { FailureKind, FailureRow } from '../model/failures';
import type { Step } from '../model/steps';

// Las filas de «Si algo sale mal»: Falla, Interrumpido y Tope agotado para cualquier agente, y las
// excepciones de un agente. Cada fila es una cadena de pasos; vacía, corre lo del motor.

const props = defineProps<{
  rows: FailureRow[];
  agents: string[];
  actions: ActionInfo[] | null;
  /** Los flujos con tope (los que publican `pipeline.<id>.exhausted`). */
  capped: string[];
  disabled?: boolean;
}>();
const emit = defineEmits<{ update: [rows: FailureRow[]] }>();

const TITLE: Record<FailureKind, string> = { failed: 'Falla', interrupted: 'Interrumpido', exhausted: 'Tope agotado' };
const EMPTY: Record<FailureKind, string> = {
  failed: 'Sin pasos: la tarea queda como estaba.',
  interrupted: 'Terminar.',
  exhausted: 'Sin pasos: la regla no corre más en la tarea.',
};
/** «Tope agotado» es de las reglas, no de un agente: no lleva «cualquier agente». */
function titleOf(row: FailureRow): string {
  if (row.agent) return `${TITLE[row.kind]} · ${row.agent}`;
  return row.kind === 'exhausted' ? TITLE[row.kind] : `${TITLE[row.kind]} · cualquier agente`;
}

const setAt = (index: number, patch: Partial<FailureRow>) =>
  emit(
    'update',
    props.rows.map((r, i) => (i === index ? { ...r, ...patch } : r)),
  );
const removeAt = (index: number) =>
  emit(
    'update',
    props.rows.filter((_, i) => i !== index),
  );

function toggleFlow(index: number, flow: string) {
  const row = props.rows[index];
  if (!row) return;
  setAt(index, { flows: row.flows.includes(flow) ? row.flows.filter((f) => f !== flow) : [...row.flows, flow] });
}

const exceptionFor = ref('');
const free = computed(() => props.agents.filter((a) => !props.rows.some((r) => r.agent === a)));
function addException() {
  const agent = exceptionFor.value;
  if (!agent) return;
  emit('update', [
    ...props.rows,
    { kind: 'failed', agent, flows: [], steps: [] },
    { kind: 'interrupted', agent, flows: [], steps: [] },
  ]);
  exceptionFor.value = '';
}
</script>

<template>
  <div class="frows">
    <BlockCard
      v-for="(row, i) in rows"
      :key="`${row.kind}-${row.agent ?? '*'}`"
      :title="titleOf(row)"
      :removable="row.agent !== null && !disabled"
      data-test="failure-row"
      @remove="removeAt(i)"
    >
      <fieldset v-if="row.kind === 'exhausted'" class="frows__flows">
        <legend class="uc-label">De qué reglas</legend>
        <p v-if="capped.length === 0" class="ff-hint">Ninguna regla tiene tope todavía.</p>
        <button
          v-for="f in capped"
          :key="f"
          type="button"
          class="filter-chip mono"
          :aria-pressed="row.flows.includes(f)"
          :disabled="disabled"
          @click="toggleFlow(i, f)"
        >
          {{ f }}
        </button>
      </fieldset>
      <StepChain
        :steps="row.steps"
        :prefix="`${i + 1}.`"
        :agents="agents"
        :actions="actions"
        :disabled="disabled"
        :empty="EMPTY[row.kind]"
        @update="(steps: Step[]) => setAt(i, { steps })"
      />
    </BlockCard>

    <div v-if="!disabled" class="frows__add">
      <select v-model="exceptionFor" class="ff-field" aria-label="Agente de la excepción">
        <option value="" disabled>Elige un agente</option>
        <option v-for="a in free" :key="a" :value="a">{{ a }}</option>
      </select>
      <button type="button" class="btn" :disabled="!exceptionFor" data-test="add-exception" @click="addException">
        + Excepción para un agente
      </button>
    </div>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.frows {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.frows__flows {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.frows__flows legend {
  margin-bottom: 0.35rem;
  padding: 0;
}
.frows__flows .filter-chip {
  min-height: var(--tap-h);
}
.frows__add {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.frows__add .ff-field {
  flex: 1 1 12rem;
  min-height: var(--tap-h);
}
.frows__add .btn {
  min-height: var(--tap-h);
}
</style>
