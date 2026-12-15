<script setup lang="ts">
import type { ActionInfo } from '@ia-flow/shared';
import { freshPauseId, type NewStepKind, newStep, type Step } from '../model/steps';
import StepPalette from '../rule/StepPalette.vue';
import StepCard from './StepCard.vue';

// Una cadena de pasos que se edita en el lugar: sus tarjetas numeradas y «+ Paso» al final. La
// usan Al agotar (Topes), cada fila de «Si algo sale mal» y lo que haga falta encadenar.

const props = defineProps<{
  steps: Step[];
  /** El prefijo del número de cada paso (`T` → `T1`, `T2`…). */
  prefix: string;
  agents: string[];
  actions: ActionInfo[] | null;
  disabled?: boolean;
  /** Qué se ve con la cadena vacía. */
  empty?: string;
}>();
const emit = defineEmits<{ update: [steps: Step[]] }>();

const add = (kind: NewStepKind) => emit('update', [...props.steps, newStep(kind, freshPauseId(props.steps))]);
const setAt = (index: number, step: Step) =>
  emit(
    'update',
    props.steps.map((s, i) => (i === index ? step : s)),
  );
const removeAt = (index: number) =>
  emit(
    'update',
    props.steps.filter((_, i) => i !== index),
  );
</script>

<template>
  <div class="chain">
    <p v-if="steps.length === 0 && empty" class="chain__empty">{{ empty }}</p>
    <StepCard
      v-for="(s, i) in steps"
      :key="i"
      :step="s"
      :number="`${prefix}${i + 1}`"
      :agents="agents"
      :actions="actions"
      :disabled="disabled"
      @update="(next) => setAt(i, next)"
      @remove="removeAt(i)"
    />
    <StepPalette :disabled="disabled" @pick="add" @insert="(inserted) => emit('update', [...steps, ...inserted])" />
  </div>
</template>

<style scoped>
.chain {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  min-width: 0;
}
.chain__empty {
  margin: 0;
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
</style>
