<script setup lang="ts">
import type { ActionInfo } from '@ia-flow/shared';
import { computed } from 'vue';
import { type GroupNode, rootOf, rowsOf } from '../model/conditions';
import { newStep, type Step } from '../model/steps';
import ConditionGroup from './ConditionGroup.vue';
import { useConditionContext } from './conditionContext';
import StepCard from './StepCard.vue';

// «Elige uno» (`choose`): los caminos en orden, cada uno con su condición (el `when` de su paso)
// y su paso; corre sólo el primero que se cumple. El último sin condición es «Si no». Mínimo dos.

const props = defineProps<{
  steps: Step[];
  number: string;
  agents: string[];
  actions: ActionInfo[] | null;
  disabled?: boolean;
}>();
const emit = defineEmits<{ update: [steps: Step[]] }>();

const context = useConditionContext();

/** El paso de un camino sin su `when` (la condición se edita aparte). */
function bare(step: Step): Step {
  const { when: _, ...rest } = step;
  return rest;
}
const hasWhen = (step: Step) => Array.isArray(step.when) && step.when.length > 0;
/** El último camino sin condición es «Si no». */
const otherwise = computed(() => {
  const last = props.steps.at(-1);
  return last !== undefined && !hasWhen(last);
});

const setAt = (index: number, step: Step) =>
  emit(
    'update',
    props.steps.map((s, i) => (i === index ? step : s)),
  );
function setWhen(index: number, root: GroupNode) {
  const step = props.steps[index] as Step;
  const rows = rowsOf(root);
  setAt(index, rows ? { ...bare(step), when: rows } : bare(step));
}
function setStep(index: number, next: Step) {
  const step = props.steps[index] as Step;
  setAt(index, step.when === undefined ? next : { ...next, when: step.when });
}
function removeAt(index: number) {
  if (props.steps.length <= 2) return;
  emit(
    'update',
    props.steps.filter((_, i) => i !== index),
  );
}
/** + Camino: antes de «Si no» si lo hay, con una condición por llenar. */
function add() {
  const camino = { ...newStep('action', props.steps), when: [] };
  const at = otherwise.value ? props.steps.length - 1 : props.steps.length;
  emit('update', [...props.steps.slice(0, at), camino, ...props.steps.slice(at)]);
}
const label = (index: number) =>
  otherwise.value && index === props.steps.length - 1 ? 'Si no' : `Camino ${index + 1}`;
</script>

<template>
  <ol class="choose">
    <li v-for="(s, i) in steps" :key="i" class="choose__path" data-test="path">
      <div class="choose__head">
        <span class="choose__label">{{ label(i) }}</span>
        <button
          type="button"
          class="choose__x"
          :aria-label="`Quitar ${label(i)}`"
          :disabled="disabled || steps.length <= 2"
          @click="removeAt(i)"
        >
          ×
        </button>
      </div>
      <ConditionGroup
        v-if="!(otherwise && i === steps.length - 1)"
        :node="rootOf(s.when as unknown[] | undefined)"
        :fields="context.fields.value"
        :saved="context.saved.value"
        :disabled="disabled"
        @update="(root) => setWhen(i, root)"
      />
      <StepCard
        :step="bare(s)"
        :number="`${number}.${i + 1}`"
        :agents="agents"
        :actions="actions"
        :disabled="disabled"
        @update="(next) => setStep(i, next)"
        @remove="removeAt(i)"
      />
    </li>
  </ol>
  <button type="button" class="btn choose__add" :disabled="disabled" @click="add">+ Camino</button>
</template>

<style scoped>
.choose {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.choose__path {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  padding-left: 0.6rem;
  border-left: 2px solid var(--border-hi);
}
.choose__head {
  display: flex;
  align-items: center;
}
.choose__label {
  font-size: var(--fs-body-sm);
  font-weight: 600;
}
.choose__x {
  display: grid;
  place-items: center;
  min-width: var(--tap-h);
  min-height: var(--tap-h);
  margin-left: auto;
  border: 0;
  background: none;
  color: var(--fg-dim);
  font: inherit;
  font-size: 1.1rem;
  cursor: pointer;
}
.choose__x:hover:not(:disabled) {
  color: var(--danger);
}
.choose__add {
  align-self: flex-start;
  min-height: var(--tap-h);
}
</style>
