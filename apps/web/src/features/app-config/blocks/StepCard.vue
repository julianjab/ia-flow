<script setup lang="ts">
import type { ActionInfo } from '@ia-flow/shared';
import { computed } from 'vue';
import { kindOf, type Step, stepLabel } from '../model/steps';
import ActionFields from './ActionFields.vue';
import ChooseFields from './ChooseFields.vue';
import ParallelFields from './ParallelFields.vue';
import PeekYaml from './PeekYaml.vue';

// Un paso de Haz, numerado, con sus controles según el tipo: Agente (cuál e instrucciones),
// Acción (qué y sus campos), Avisar (qué aviso), Esperar (el plazo), A la vez (el grupo) y Elige
// uno (sus caminos). Los demás tipos se ven con «Ver por dentro» y se conservan. Las claves que
// la App no edita quedan como estaban.

const props = defineProps<{
  step: Step;
  number: string;
  agents: string[];
  actions: ActionInfo[] | null;
  disabled?: boolean;
}>();
const emit = defineEmits<{ update: [step: Step]; remove: [] }>();

const kind = computed(() => kindOf(props.step));
const title = computed(() => `${props.number} · ${stepLabel(kind.value)}`);
const set = (patch: Step) => emit('update', { ...props.step, ...patch });
const str = (key: string) => (typeof props.step[key] === 'string' ? (props.step[key] as string) : '');

const action = computed(() => props.actions?.find((a) => a.id === props.step.action));
const withValue = computed(() => (props.step.with ?? {}) as Record<string, unknown>);

function setBrief(brief: string) {
  if (brief) set({ brief });
  else {
    const { brief: _, ...rest } = props.step;
    emit('update', rest);
  }
}

/** El plazo de una espera en minutos (`timeout.after: 45m`); otra forma no se edita acá. */
const minutes = computed(() => {
  const timeout = props.step.timeout as { after?: unknown } | undefined;
  const after = typeof timeout?.after === 'string' ? timeout.after : '';
  const match = /^(\d+)(m|h)$/.exec(after);
  if (!match) return null;
  return match[2] === 'h' ? Number(match[1]) * 60 : Number(match[1]);
});
function setMinutes(value: number) {
  if (!Number.isInteger(value) || value <= 0) return;
  const timeout = (props.step.timeout ?? {}) as Record<string, unknown>;
  set({ timeout: { ...timeout, after: `${value}m` } });
}
</script>

<template>
  <section :id="`paso-${number.replace(/\./g, '-')}`" class="step" :aria-label="title" tabindex="-1">
    <header class="step__head">
      <h4 class="step__title">{{ title }}</h4>
      <button type="button" class="step__x" :aria-label="`Quitar el paso ${number}`" :disabled="disabled" @click="emit('remove')">×</button>
    </header>

    <div v-if="kind === 'agent'" class="step__body">
      <label class="ff-row">
        <span class="uc-label">Agente</span>
        <select class="ff-field" :value="str('agent')" :disabled="disabled" @change="set({ agent: ($event.target as HTMLSelectElement).value })">
          <option value="" disabled>Elige un agente</option>
          <option v-if="str('agent') && !agents.includes(str('agent'))" :value="str('agent')">{{ str('agent') }}</option>
          <option v-for="a in agents" :key="a" :value="a">{{ a }}</option>
        </select>
      </label>
      <label class="ff-row">
        <span class="uc-label">Instrucciones</span>
        <textarea
          class="ff-field ff-textarea"
          rows="3"
          :value="str('brief')"
          placeholder="Por qué corre acá. Puede usar datos del aviso: {{task.number}}"
          :disabled="disabled"
          @input="setBrief(($event.target as HTMLTextAreaElement).value)"
        />
      </label>
    </div>

    <div v-else-if="kind === 'action'" class="step__body">
      <label class="ff-row">
        <span class="uc-label">Qué</span>
        <select
          class="ff-field"
          :value="str('action')"
          :disabled="disabled || actions === null"
          @change="set({ action: ($event.target as HTMLSelectElement).value })"
        >
          <option value="" disabled>{{ actions === null ? 'Cargando…' : 'Elige una acción' }}</option>
          <option v-if="str('action') && !action" :value="str('action')">{{ str('action') }}</option>
          <option v-for="a in actions ?? []" :key="a.id" :value="a.id">{{ a.id }}</option>
        </select>
        <span v-if="action?.description" class="ff-hint">{{ action.description }}</span>
      </label>
      <ActionFields :action="action" :with="withValue" :disabled="disabled" @update="(next) => set({ with: next })" />
    </div>

    <div v-else-if="kind === 'emit'" class="step__body">
      <label class="ff-row">
        <span class="uc-label">Aviso</span>
        <input
          class="ff-field"
          type="text"
          :value="str('emit')"
          placeholder="pedido.listo"
          :disabled="disabled"
          @input="set({ emit: ($event.target as HTMLInputElement).value })"
        />
      </label>
    </div>

    <div v-else-if="kind === 'pause'" class="step__body">
      <label v-if="minutes !== null" class="ff-row">
        <span class="uc-label">Plazo (min)</span>
        <input
          class="ff-field step__num"
          type="number"
          min="1"
          inputmode="numeric"
          :value="minutes"
          :disabled="disabled"
          @change="setMinutes(Number(($event.target as HTMLInputElement).value))"
        />
      </label>
      <p class="ff-hint">Los avisos que la reanudan se ven en «Ver por dentro».</p>
    </div>

    <div v-else-if="kind === 'parallel'" class="step__body">
      <ParallelFields :step="step" :agents="agents" :actions="actions" :disabled="disabled" @update="(next) => emit('update', next)" />
    </div>

    <div v-else-if="kind === 'choose'" class="step__body">
      <ChooseFields
        :steps="(step.choose as Record<string, unknown>[]) ?? []"
        :number="number"
        :agents="agents"
        :actions="actions"
        :disabled="disabled"
        @update="(choose) => set({ choose })"
      />
    </div>

    <p v-else class="ff-hint step__other">Este paso todavía no se arma desde la App: se guarda tal cual.</p>

    <PeekYaml :value="step" :label="`El paso ${number} en YAML`" />
  </section>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.step {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  min-width: 0;
  padding: 0.25rem 0.75rem 0.5rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--panel-alt);
}
.step__head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.step__title {
  margin: 0;
  font-size: var(--fs-body-sm);
}
.step__x {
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
.step__x:hover:not(:disabled) {
  color: var(--danger);
}
.step__body {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.step__body .ff-field {
  min-height: var(--tap-h);
}
.step__num {
  max-width: 8rem;
}
.step__other {
  margin: 0;
}
</style>
