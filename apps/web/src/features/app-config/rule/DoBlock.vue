<script setup lang="ts">
import type { ActionInfo } from '@ia-flow/shared';
import { computed, watch } from 'vue';
import BlockCard from '../blocks/BlockCard.vue';
import ExitRows from '../blocks/ExitRows.vue';
import StepCard from '../blocks/StepCard.vue';
import {
  agentStepCount,
  freshPauseId,
  kindOf,
  type NewStepKind,
  newStep,
  outcomeKey,
  routeOf,
  type Step,
} from '../model/steps';
import StepPalette from './StepPalette.vue';

// 4c · Haz: los pasos de la regla (`do`), numerados, y debajo de cada agente sus salidas → pasos
// (`outcomes`).

const props = defineProps<{
  steps: Step[];
  outcomes: Record<string, unknown> | undefined;
  agents: string[];
  actions: ActionInfo[] | null;
  /** Las salidas de cada agente ya leído. */
  exits: Record<string, string[]>;
  disabled?: boolean;
}>();
const emit = defineEmits<{
  'update-steps': [steps: Step[]];
  'update-outcomes': [outcomes: Record<string, unknown> | undefined];
  'need-exits': [agentId: string];
}>();

const agentIds = computed(() =>
  props.steps.filter((s) => kindOf(s) === 'agent' && typeof s.agent === 'string' && s.agent).map((s) => s.agent as string),
);
watch(agentIds, (ids) => ids.forEach((id) => emit('need-exits', id)), { immediate: true });

const setAt = (index: number, step: Step) =>
  emit(
    'update-steps',
    props.steps.map((s, i) => (i === index ? step : s)),
  );
const removeAt = (index: number) =>
  emit(
    'update-steps',
    props.steps.filter((_, i) => i !== index),
  );
const add = (kind: NewStepKind) => emit('update-steps', [...props.steps, newStep(kind, freshPauseId(props.steps))]);

/** Las cadenas de las salidas de un agente, por salida, leídas de `outcomes`. */
function routesOf(agentId: string): Record<string, unknown> {
  const count = agentStepCount(props.steps);
  return Object.fromEntries(
    (props.exits[agentId] ?? []).map((exit) => [exit, props.outcomes?.[outcomeKey(props.outcomes, count, agentId, exit)]]),
  );
}

function setRoute(agentId: string, exit: string, chain: Step[] | undefined) {
  const key = outcomeKey(props.outcomes, agentStepCount(props.steps), agentId, exit);
  const next = { ...(props.outcomes ?? {}) };
  if (chain === undefined) delete next[key];
  else next[key] = routeOf(chain);
  emit('update-outcomes', Object.keys(next).length > 0 ? next : undefined);
}
</script>

<template>
  <BlockCard title="Haz" variant="do">
    <p v-if="steps.length === 0" class="ff-hint">Agrega el primer paso.</p>
    <ol class="do__list">
      <li v-for="(s, i) in steps" :key="i" class="do__item">
        <StepCard
          :step="s"
          :number="String(i + 1)"
          :agents="agents"
          :actions="actions"
          :disabled="disabled"
          @update="(next) => setAt(i, next)"
          @remove="removeAt(i)"
        />
        <ExitRows
          v-if="kindOf(s) === 'agent' && typeof s.agent === 'string' && exits[s.agent]"
          :exits="exits[s.agent] ?? []"
          :routes="routesOf(s.agent)"
          :number="String(i + 1)"
          :agents="agents"
          :actions="actions"
          :all-steps="steps"
          :disabled="disabled"
          @update="(exit, chain) => setRoute(s.agent as string, exit, chain)"
        />
      </li>
    </ol>
    <StepPalette :disabled="disabled" @pick="add" />
  </BlockCard>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.do__list {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.do__item {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
</style>
