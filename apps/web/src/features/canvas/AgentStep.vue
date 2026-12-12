<script setup lang="ts">
import type { CanvasAgentExit, CanvasStep } from '@ia-flow/shared';
import { computed } from 'vue';
import { blankExit, exitNameError } from '@/features/canvas/steps';
import type { ComboOption } from '@/ui/combobox';
import Combobox from '@/ui/Combobox.vue';

// Un paso `agent`: su prompt (lee el evento con `{{campo}}`), con qué provider corre (vacío = el
// del runner, el primero de `providers`) y sus salidas. El agente elige una leyendo su «cuándo»,
// y corren sus pasos: esos pasos los dibuja quien lo monta, en el slot `exit` (un `StepList` en
// modo hoja, sin otro agente adentro).

type Agent = Extract<CanvasStep, { kind: 'agent' }>;
const props = defineProps<{ step: Agent; providers: readonly string[]; idPrefix: string; dt: string }>();
const emit = defineEmits<{ update: [step: Agent] }>();
defineSlots<{ exit(props: { exit: CanvasAgentExit; index: number; update: (steps: CanvasAgentExit['steps']) => void }): unknown }>();

const providerOptions = computed<ComboOption[]>(() => [
  { value: '', title: `Por defecto · ${props.providers[0] ?? '—'}`, rest: 'el del runner' },
  ...props.providers.map((name) => ({ value: name, title: name })),
]);

function setProvider(value: string) {
  const { provider: _provider, ...rest } = props.step;
  emit('update', value ? { ...rest, provider: value } : rest);
}
function setExit(index: number, patch: Partial<CanvasAgentExit>) {
  emit('update', { ...props.step, exits: props.step.exits.map((exit, i) => (i === index ? { ...exit, ...patch } : exit)) });
}
const dropExit = (index: number) => emit('update', { ...props.step, exits: props.step.exits.filter((_, i) => i !== index) });
const addExit = () => emit('update', { ...props.step, exits: [...props.step.exits, blankExit()] });
const value = (event: Event) => (event.target as HTMLInputElement).value;
</script>

<template>
  <div class="as">
    <div class="ff-row">
      <label class="uc-label" :for="`${idPrefix}-prompt`">Prompt</label>
      <textarea
        :id="`${idPrefix}-prompt`"
        class="ff-field ff-textarea as__input"
        rows="4"
        placeholder="Clasifica el lead {{name}} según {{source}}…"
        :value="step.prompt"
        :data-test="`${dt}-prompt`"
        @change="emit('update', { ...step, prompt: value($event) })"
      />
      <p class="ff-hint">Lee el evento con <code v-pre>{{campo}}</code>.</p>
    </div>

    <div class="ff-row">
      <label class="uc-label" :for="`${idPrefix}-provider`">Provider</label>
      <div v-if="!providers.length" class="iaf-notice iaf-notice--warn" role="alert" :data-test="`${dt}-no-providers`">
        <p class="iaf-notice__body">El runner no tiene con qué correr agentes.</p>
      </div>
      <Combobox
        v-else
        :id="`${idPrefix}-provider`"
        :options="providerOptions"
        :model-value="step.provider ?? ''"
        label="Provider"
        mono
        :data-test="`${dt}-provider`"
        @update:model-value="setProvider"
      />
    </div>

    <span class="uc-label">Salidas</span>
    <ul class="as__exits">
      <li v-for="(exit, index) in step.exits" :key="index" class="as__exit" :data-test="`${dt}-exit-${index}`">
        <div class="as__exit-head">
          <div class="ff-row as__grow">
            <label class="uc-label" :for="`${idPrefix}-exit-${index}-name`">Nombre</label>
            <input
              :id="`${idPrefix}-exit-${index}-name`"
              class="ff-field ff-mono as__input"
              :class="{ 'ff-field--error': exitNameError(step.exits, index) }"
              placeholder="calificado"
              :value="exit.name"
              :data-test="`${dt}-exit-${index}-name`"
              @change="setExit(index, { name: value($event).trim() })"
            />
            <p v-if="exitNameError(step.exits, index)" class="ff-error">{{ exitNameError(step.exits, index) }}</p>
          </div>
          <button
            type="button"
            class="ff-drop as__drop"
            :disabled="step.exits.length === 1"
            :aria-label="`Quitar la salida ${exit.name || index + 1}`"
            :data-test="`${dt}-exit-${index}-drop`"
            @click="dropExit(index)"
          >
            ✕
          </button>
        </div>
        <div class="ff-row">
          <label class="uc-label" :for="`${idPrefix}-exit-${index}-when`">Cuándo la elige</label>
          <input
            :id="`${idPrefix}-exit-${index}-when`"
            class="ff-field as__input"
            placeholder="el lead tiene presupuesto y fecha"
            :value="exit.when"
            :data-test="`${dt}-exit-${index}-when`"
            @change="setExit(index, { when: value($event) })"
          />
        </div>
        <slot name="exit" :exit="exit" :index="index" :update="(steps: CanvasAgentExit['steps']) => setExit(index, { steps })" />
      </li>
      <li>
        <button type="button" class="ff-add" :data-test="`${dt}-add-exit`" @click="addExit">+ Salida</button>
      </li>
    </ul>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.as { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; }
.as__input { font-size: var(--fs-input); }
.as__exits { display: flex; flex-direction: column; gap: 0.5rem; margin: 0; padding: 0; list-style: none; min-width: 0; }
.as__exit { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; padding: 0.75rem; border: 1px solid var(--border-mute); border-radius: var(--radius); background: var(--panel-alt); }
.as__exit-head { display: flex; align-items: flex-start; gap: 0.5rem; min-width: 0; }
.as__grow { flex: 1 1 auto; }
.as__drop { margin-top: 1.6rem; }
.as__drop:disabled { opacity: 0.4; cursor: default; }
</style>
