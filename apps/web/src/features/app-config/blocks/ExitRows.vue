<script setup lang="ts">
import type { ActionInfo } from '@ia-flow/shared';
import HintIcon from '@/ui/HintIcon.vue';
import { chainOf, freshPauseId, type NewStepKind, newStep, type Step } from '../model/steps';
import StepPalette from '../rule/StepPalette.vue';
import StepCard from './StepCard.vue';

// Salidas → pasos de un paso de agente: por salida, la cadena de pasos que corre en esta regla
// (`outcomes`). Una salida sin cadena corre lo que trae el agente («Por defecto»).

const props = defineProps<{
  /** Las salidas que declara el agente. */
  exits: string[];
  /** La cadena de cada salida en `outcomes` (`undefined`: la regla no la reclama). */
  routes: Record<string, unknown>;
  number: string;
  agents: string[];
  actions: ActionInfo[] | null;
  /** Todos los pasos del flujo, para no repetir el id de una pausa. */
  allSteps: Step[];
  disabled?: boolean;
  /** Sin título: dentro de un bloque que ya se llama «Salidas» (3 · Paso). */
  untitled?: boolean;
}>();
const emit = defineEmits<{ update: [exit: string, chain: Step[] | undefined] }>();

const chain = (exit: string) => chainOf(props.routes[exit]);
const claimed = (exit: string) => props.routes[exit] !== undefined;

function add(exit: string, kind: NewStepKind) {
  emit('update', exit, [...chain(exit), newStep(kind, freshPauseId(props.allSteps))]);
}
function setAt(exit: string, index: number, step: Step) {
  emit(
    'update',
    exit,
    chain(exit).map((s, i) => (i === index ? step : s)),
  );
}
function removeAt(exit: string, index: number) {
  const next = chain(exit).filter((_, i) => i !== index);
  emit('update', exit, next.length > 0 ? next : undefined);
}
</script>

<template>
  <section class="exits" aria-label="Salidas">
    <h5 v-if="!untitled" class="exits__title">
      Salidas
      <HintIcon control="Salidas" text="Al terminar, el agente elige una. Cada fila dice qué pasa en este repo." />
    </h5>
    <ul class="exits__list">
      <li v-for="exit in exits" :key="exit" class="exits__row" data-test="exit">
        <span class="exits__chip mono">{{ exit }}</span>
        <span class="exits__arrow" aria-hidden="true">→</span>
        <div class="exits__chain">
          <template v-if="claimed(exit)">
            <StepCard
              v-for="(s, i) in chain(exit)"
              :key="i"
              :step="s"
              :number="`${number}.${i + 1}`"
              :agents="agents"
              :actions="actions"
              :disabled="disabled"
              @update="(next) => setAt(exit, i, next)"
              @remove="removeAt(exit, i)"
            />
            <span v-if="chain(exit).length === 0" class="exits__end">Terminar</span>
          </template>
          <span v-else class="exits__default">
            Por defecto
            <HintIcon control="Por defecto" text="Nadie la reclama en esta regla: corre lo que trae el agente para esta salida." />
          </span>
          <StepPalette
            :disabled="disabled"
            @pick="(kind) => add(exit, kind)"
            @insert="(steps) => emit('update', exit, [...chain(exit), ...steps])"
          />
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.exits {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  padding-left: 0.75rem;
  border-left: 2px solid var(--border-hi);
}
.exits__title {
  display: flex;
  align-items: center;
  margin: 0;
  font-size: var(--fs-body-sm);
}
.exits__list {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.exits__row {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 0.4rem;
  align-items: start;
}
.exits__chip {
  align-self: center;
  padding: 0 0.5rem;
  border: 1px solid var(--border-hi);
  border-radius: var(--radius-sm);
  font-size: var(--fs-body-sm);
  line-height: var(--row-h);
}
.exits__arrow {
  display: none;
}
.exits__chain {
  display: flex;
  grid-column: 1 / -1;
  flex-direction: column;
  gap: 0.4rem;
  min-width: 0;
}
.exits__default,
.exits__end {
  display: inline-flex;
  align-items: center;
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
@media (min-width: 768px) {
  .exits__row {
    grid-template-columns: 8rem auto 1fr;
  }
  .exits__arrow {
    display: inline;
    align-self: center;
    color: var(--fg-dim);
  }
  .exits__chain {
    grid-column: auto;
  }
}
</style>
