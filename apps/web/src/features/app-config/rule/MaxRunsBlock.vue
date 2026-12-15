<script setup lang="ts">
import type { ActionInfo } from '@ia-flow/shared';
import { computed } from 'vue';
import ToggleSwitch from '@/ui/ToggleSwitch.vue';
import StepCard from '../blocks/StepCard.vue';
import { chainOf, type NewStepKind, newStep, type Step } from '../model/steps';
import StepPalette from './StepPalette.vue';

// Máximo de corridas (`maxRuns`): Veces, Ventana, Comparte cuenta y Al agotar (los pasos que
// corren en vez de la regla). `counts` y `resetOn` se conservan y se ven en «Ver por dentro».

type MaxRuns = Record<string, unknown> & { max?: number };

const props = defineProps<{
  value: MaxRuns | undefined;
  agents: string[];
  actions: ActionInfo[] | null;
  /** Viene escrito en la regla, no de la política: lleva la raya de «propio». */
  own: boolean;
  disabled?: boolean;
}>();
const emit = defineEmits<{ update: [value: MaxRuns | undefined] }>();

const on = computed(() => props.value !== undefined);
const set = (patch: Record<string, unknown>) => {
  const next: MaxRuns = { ...(props.value ?? { max: 3 }) };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || value === '') delete next[key];
    else next[key] = value;
  }
  emit('update', next);
};

const hours = computed(() => {
  const window = typeof props.value?.window === 'string' ? props.value.window : '';
  const match = /^(\d+)h$/.exec(window);
  return match ? Number(match[1]) : null;
});
const chain = computed(() => chainOf(props.value?.onExhausted));
const setChain = (steps: Step[]) => set({ onExhausted: steps.length > 0 ? steps : undefined });
const add = (kind: NewStepKind) => setChain([...chain.value, newStep(kind, 'agotado')]);
</script>

<template>
  <div class="maxruns" :class="{ 'maxruns--own': own && on }">
    <ToggleSwitch :checked="on" label="Máximo de corridas" :disabled="disabled" @change="(v) => emit('update', v ? { max: 3 } : undefined)" />
    <template v-if="on">
      <div class="maxruns__row">
        <label class="ff-row">
          <span class="uc-label">Veces</span>
          <input
            class="ff-field maxruns__num"
            type="number"
            min="1"
            inputmode="numeric"
            :value="value?.max"
            :disabled="disabled"
            @change="set({ max: Math.max(1, Math.trunc(Number(($event.target as HTMLInputElement).value)) || 1) })"
          />
        </label>
        <label class="ff-row">
          <span class="uc-label">Ventana (h)</span>
          <input
            class="ff-field maxruns__num"
            type="number"
            min="1"
            inputmode="numeric"
            :value="hours ?? ''"
            placeholder="sin ventana"
            :disabled="disabled"
            @change="set({ window: Number(($event.target as HTMLInputElement).value) > 0 ? `${Math.trunc(Number(($event.target as HTMLInputElement).value))}h` : undefined })"
          />
        </label>
        <label class="ff-row">
          <span class="uc-label">Comparte cuenta</span>
          <input
            class="ff-field"
            type="text"
            :value="typeof value?.counter === 'string' ? value.counter : ''"
            placeholder="la de esta regla"
            :disabled="disabled"
            @input="set({ counter: ($event.target as HTMLInputElement).value })"
          />
        </label>
      </div>
      <div class="maxruns__exhausted">
        <span class="uc-label">Al agotar</span>
        <p v-if="chain.length === 0" class="ff-hint">Sin pasos: lo toma una regla sobre «tope agotado».</p>
        <StepCard
          v-for="(s, i) in chain"
          :key="i"
          :step="s"
          :number="`T${i + 1}`"
          :agents="agents"
          :actions="actions"
          :disabled="disabled"
          @update="(next) => setChain(chain.map((c, j) => (j === i ? next : c)))"
          @remove="setChain(chain.filter((_, j) => j !== i))"
        />
        <StepPalette :disabled="disabled" @pick="add" />
      </div>
    </template>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.maxruns {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.maxruns--own {
  padding-left: 0.6rem;
  border-left: 3px solid var(--info);
}
.maxruns__row {
  display: grid;
  gap: 0.5rem;
}
.maxruns__row .ff-field {
  min-height: var(--tap-h);
}
.maxruns__num {
  max-width: 8rem;
}
.maxruns__exhausted {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}
@media (min-width: 640px) {
  .maxruns__row {
    grid-template-columns: auto auto 1fr;
  }
}
</style>
