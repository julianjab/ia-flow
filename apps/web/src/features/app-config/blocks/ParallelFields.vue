<script setup lang="ts">
import type { ActionInfo } from '@ia-flow/shared';
import { computed } from 'vue';
import HintIcon from '@/ui/HintIcon.vue';
import ValueChips from '@/ui/ValueChips.vue';
import { chainOf, routeOf, type Step } from '../model/steps';
import StepChain from './StepChain.vue';

// «A la vez» (`parallel`): agentes que corren al mismo tiempo, cada uno Vota u Opina (`advisory`:
// corre y reporta pero no decide); el grupo pasa si Todos o Alguno de los que votan eligió una de
// las salidas que cuentan (`until`), y cada veredicto lleva su cadena (`exits.<veredicto>.default`).

type Doc = Record<string, unknown>

const props = defineProps<{
  step: Step;
  agents: string[];
  actions: ActionInfo[] | null;
  disabled?: boolean;
}>();
const emit = defineEmits<{ update: [step: Step] }>();

const members = computed(() => (Array.isArray(props.step.parallel) ? (props.step.parallel as Step[]) : []));
const advisory = computed(() => (Array.isArray(props.step.advisory) ? (props.step.advisory as string[]) : []));
const until = computed(() => (props.step.until ?? { all: ['done'] }) as { all?: unknown; any?: unknown });
const mode = computed(() => ('any' in until.value ? 'any' : 'all'));
const counted = computed(() => {
  const value = until.value[mode.value];
  return Array.isArray(value) ? (value as string[]) : typeof value === 'string' ? [value] : [];
});

const set = (patch: Doc) => emit('update', { ...props.step, ...patch });
/** Los agentes que ya están en otro lugar del grupo: un agente vota una sola vez. */
const taken = (index: number) => new Set(members.value.filter((_, i) => i !== index).map(agentOf).filter(Boolean));
const agentOf = (member: Step) => (typeof member.agent === 'string' ? member.agent : '');

function setMembers(next: Step[]) {
  const ids = new Set(next.map(agentOf));
  const keep = advisory.value.filter((id) => ids.has(id));
  const { advisory: _, ...rest } = props.step;
  emit('update', keep.length > 0 ? { ...rest, parallel: next, advisory: keep } : { ...rest, parallel: next });
}
function setAgent(index: number, agent: string) {
  setMembers(members.value.map((m, i) => (i === index ? { ...m, agent } : m)));
}
function setVotes(agent: string, votes: boolean) {
  const next = votes ? advisory.value.filter((id) => id !== agent) : [...new Set([...advisory.value, agent])];
  const { advisory: _, ...rest } = props.step;
  emit('update', next.length > 0 ? { ...rest, advisory: next } : rest);
}
const setUntil = (nextMode: 'all' | 'any', exits: string[]) => set({ until: { [nextMode]: exits.length > 0 ? exits : ['done'] } });

const exits = computed(() => (props.step.exits ?? {}) as Record<string, Doc | undefined>);
const chain = (verdict: 'passed' | 'failed') => chainOf(exits.value[verdict]?.default);
function setChain(verdict: 'passed' | 'failed', steps: Step[]) {
  const next: Record<string, Doc | undefined> = { ...exits.value };
  const { default: _, ...rest } = next[verdict] ?? {};
  next[verdict] = steps.length > 0 ? { ...rest, default: routeOf(steps) } : Object.keys(rest).length > 0 ? rest : undefined;
  const clean = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined));
  const { exits: __, ...withoutExits } = props.step;
  emit('update', Object.keys(clean).length > 0 ? { ...withoutExits, exits: clean } : withoutExits);
}

const VERDICTS = [
  { id: 'passed', label: 'Pasa', empty: 'Sigue con lo que venga después.' },
  { id: 'failed', label: 'No pasa', empty: 'La regla termina.' },
] as const;
</script>

<template>
  <div class="group">
    <ul class="group__members" aria-label="Agentes del grupo">
      <li v-for="(m, i) in members" :key="i" class="group__member" data-test="member">
        <select
          class="ff-field group__agent"
          :aria-label="`Agente ${i + 1}`"
          :value="agentOf(m)"
          :disabled="disabled"
          @change="setAgent(i, ($event.target as HTMLSelectElement).value)"
        >
          <option value="" disabled>Elige un agente</option>
          <option v-if="agentOf(m) && !agents.includes(agentOf(m))" :value="agentOf(m)">{{ agentOf(m) }}</option>
          <option v-for="a in agents" :key="a" :value="a" :disabled="taken(i).has(a)">{{ a }}</option>
        </select>
        <div class="seg group__vote" role="radiogroup" :aria-label="`Qué hace ${agentOf(m) || `el agente ${i + 1}`}`">
          <button
            v-for="[votes, text] in ([[true, 'Vota'], [false, 'Opina']] as const)"
            :key="text"
            type="button"
            class="seg__btn"
            role="radio"
            :aria-checked="advisory.includes(agentOf(m)) !== votes"
            :aria-pressed="advisory.includes(agentOf(m)) !== votes"
            :disabled="disabled || !agentOf(m)"
            @click="setVotes(agentOf(m), votes)"
          >
            {{ text }}
          </button>
        </div>
        <button
          type="button"
          class="group__x"
          :aria-label="`Quitar el agente ${i + 1}`"
          :disabled="disabled || members.length <= 2"
          @click="setMembers(members.filter((_, j) => j !== i))"
        >
          ×
        </button>
      </li>
    </ul>
    <button type="button" class="btn group__add" :disabled="disabled" @click="setMembers([...members, { agent: '' }])">
      + Agente
    </button>

    <div class="ff-row">
      <span class="uc-label">
        Pasa si
        <HintIcon control="Pasa si" text="Cuentan sólo los que votan. Las salidas son las que eligen esos agentes (approved, passed…)." />
      </span>
      <div class="seg group__mode" role="radiogroup" aria-label="Pasa si">
        <button
          v-for="[id, text] in ([['all', 'Todos'], ['any', 'Alguno']] as const)"
          :key="id"
          type="button"
          class="seg__btn"
          role="radio"
          :aria-checked="mode === id"
          :aria-pressed="mode === id"
          :disabled="disabled"
          @click="setUntil(id, counted)"
        >
          {{ text }}
        </button>
      </div>
      <ValueChips label="Eligen" :values="counted" placeholder="approved" :disabled="disabled" @change="(v) => setUntil(mode, v)" />
    </div>

    <div v-for="v in VERDICTS" :key="v.id" class="group__verdict" :data-test="`verdict-${v.id}`">
      <span class="uc-label">{{ v.label }}</span>
      <StepChain
        :steps="chain(v.id)"
        :prefix="`${v.label} `"
        :agents="agents"
        :actions="actions"
        :disabled="disabled"
        :empty="v.empty"
        @update="(steps) => setChain(v.id, steps)"
      />
    </div>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.group {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}
.group__members {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.group__member {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
}
.group__agent {
  flex: 1 1 12rem;
  min-height: var(--tap-h);
}
.group__vote {
  flex: 0 1 12rem;
}
/* Dentro de `.ff-row` (una columna): un ancho, no un `flex-basis`, que ahí sería alto. */
.group__mode {
  width: 100%;
  max-width: 16rem;
}
.group__vote .seg__btn,
.group__mode .seg__btn {
  min-height: var(--tap-h);
}
.group__x {
  display: grid;
  place-items: center;
  min-width: var(--tap-h);
  min-height: var(--tap-h);
  border: 0;
  background: none;
  color: var(--fg-dim);
  font: inherit;
  font-size: 1.1rem;
  cursor: pointer;
}
.group__x:hover:not(:disabled) {
  color: var(--danger);
}
.group__add {
  align-self: flex-start;
  min-height: var(--tap-h);
}
.group__verdict {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}
</style>
