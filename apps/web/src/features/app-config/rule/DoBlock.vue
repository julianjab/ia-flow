<script setup lang="ts">
import type { ActionInfo } from '@ia-flow/shared';
import { computed, watch } from 'vue';
import { type RouteLocationRaw, RouterLink } from 'vue-router';
import BlockCard from '../blocks/BlockCard.vue';
import ExitRows from '../blocks/ExitRows.vue';
import StepCard from '../blocks/StepCard.vue';
import { freshPauseId, kindOf, type NewStepKind, newStep, routesFor, type Step, withRoute } from '../model/steps';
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
  /** A dónde lleva «Abrir el paso» de un agente (3 · Paso); sin esto, no se ofrece. */
  stepTo?: (index: number) => RouteLocationRaw;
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

const routesOf = (agentId: string) => routesFor(props.outcomes, props.steps, agentId, props.exits[agentId] ?? []);
const setRoute = (agentId: string, exit: string, chain: Step[] | undefined) =>
  emit('update-outcomes', withRoute(props.outcomes, props.steps, agentId, exit, chain));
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
        <RouterLink
          v-if="stepTo && kindOf(s) === 'agent' && typeof s.agent === 'string' && s.agent"
          :to="stepTo(i)"
          class="link do__open"
        >
          Abrir el paso: salidas e instrucciones
        </RouterLink>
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
    <StepPalette :disabled="disabled" @pick="add" @insert="(inserted) => emit('update-steps', [...steps, ...inserted])" />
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
.do__open {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  min-height: var(--tap-h);
  font-size: var(--fs-body-sm);
}
.do__item {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
</style>
