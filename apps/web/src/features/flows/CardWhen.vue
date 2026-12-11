<script setup lang="ts">
import type { AgentCard, CardCondition, CardRun, CardTrigger, EventSignal, FlowColumn } from '@ia-flow/shared';
import { computed } from 'vue';
import ConditionRows from '@/ui/ConditionRows.vue';
import { hasTrigger, onlyTrigger, toggleTrigger } from '@/features/flows/board';
import { ALSO_ON, conditionFields, fieldsFor, moreTriggers, NEEDS_SIGNAL, triggerLabel } from '@/features/flows/fields';

// Cuándo corre una tarjeta: dónde está (una columna o la franja «en cualquier columna»), qué la
// dispara y qué tiene que traer el evento. Lo básico a la vista —llega a la columna y cuatro
// «también ante…»—; los demás eventos, plegados, con los que piden una señal en gris. Cada
// disparador que se prende es una vía aparte, con sus condiciones: la que ya corría no cambia.
// Las condiciones de la pipeline de una vía son compartidas con otras tarjetas: se ven, no se
// editan acá.

const props = defineProps<{ card: AgentCard; columns: FlowColumn[]; signals: EventSignal[] }>();
const emit = defineEmits<{ update: [card: AgentCard] }>();

const more = computed(() => moreTriggers(props.signals));
const inColumn = computed(() => 'column' in props.card.place);
const working = computed(() => props.columns.filter((column) => column.runs_agents));
const placeValue = computed(() => ('column' in props.card.place ? props.card.place.column : ''));

function setPlace(value: string) {
  emit('update', { ...props.card, place: value ? { column: value } : { anywhere: true } });
}
function setRun(index: number, run: CardRun) {
  emit('update', { ...props.card, runs: props.card.runs.map((old, i) => (i === index ? run : old)) });
}
const toggle = (trigger: CardTrigger) => emit('update', toggleTrigger(props.card, trigger));
const setStep = (index: number, run: CardRun, step: CardCondition[]) =>
  setRun(index, { ...run, conditions: { ...run.conditions, step } });
const has = (trigger: CardTrigger) => hasTrigger(props.card, trigger);
const only = (trigger: CardTrigger) => onlyTrigger(props.card, trigger);
const usesMore = computed(() => more.value.some((option) => has(option.trigger)));
const runTitle = (run: CardRun) => run.triggers.map(triggerLabel).join(' · ');
const fieldsOf = (run: CardRun) => conditionFields(fieldsFor(run.triggers, props.signals));
</script>

<template>
  <div class="cw">
    <div class="ff-row">
      <label class="uc-label" for="cw-place">Dónde</label>
      <select id="cw-place" class="ff-field cw__place" :value="placeValue" data-test="card-place" @change="setPlace(($event.target as HTMLSelectElement).value)">
        <option v-for="column in working" :key="column.id" :value="column.id">En {{ column.name }}</option>
        <option value="">En cualquier columna</option>
      </select>
    </div>

    <label v-if="inColumn" class="ff-check cw__check">
      <input type="checkbox" :checked="has('arrive')" :disabled="only('arrive')" data-test="trigger-arrive" @change="toggle('arrive')" />
      Llega a la columna
    </label>
    <fieldset class="cw__also">
      <legend class="uc-label">{{ inColumn ? 'También ante' : 'Corre ante' }}</legend>
      <label v-for="also in ALSO_ON" :key="also.trigger" class="ff-check cw__check">
        <input
          type="checkbox"
          :checked="has(also.trigger)"
          :disabled="only(also.trigger)"
          :data-test="`trigger-${also.trigger}`"
          @change="toggle(also.trigger)"
        />
        {{ also.label }}
      </label>
    </fieldset>
    <details class="ff-more" :open="usesMore">
      <summary class="cw__summary">Más eventos…</summary>
      <div class="ff-chips cw__more" role="group" aria-label="Más eventos">
        <button
          v-for="option in more"
          :key="option.trigger"
          type="button"
          class="ff-chip"
          :class="{ 'ff-chip--on': has(option.trigger) }"
          :aria-pressed="has(option.trigger)"
          :disabled="(option.off && !has(option.trigger)) || only(option.trigger)"
          :title="option.off ? NEEDS_SIGNAL : undefined"
          :data-test="`trigger-${option.trigger}`"
          @click="toggle(option.trigger)"
        >
          {{ option.label }}
        </button>
      </div>
      <p v-if="more.some((o) => o.off)" class="ff-hint">Los apagados: {{ NEEDS_SIGNAL.toLowerCase() }}.</p>
    </details>

    <div v-for="(run, index) in card.runs" :key="index" class="cw__run" data-test="card-run">
      <p class="cw__via">{{ runTitle(run) }}<span v-if="run.pipeline" class="cw__pipe"> · {{ run.pipeline }}</span></p>
      <div v-if="run.conditions.pipeline.length" class="ff-row">
        <span class="uc-label">Condiciones de su pipeline</span>
        <ConditionRows :conditions="run.conditions.pipeline" :fields="fieldsOf(run)" readonly />
        <p class="ff-hint">Las comparte con otras tarjetas de {{ run.pipeline }}: se editan en la config.</p>
      </div>
      <div class="ff-row">
        <span class="uc-label">Si además</span>
        <ConditionRows :conditions="run.conditions.step" :fields="fieldsOf(run)" @update="setStep(index, run, $event as CardCondition[])" />
        <p v-if="!run.conditions.step.length" class="ff-hint">Sin condiciones corre siempre que pase lo de arriba.</p>
      </div>
    </div>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.cw { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; }
.cw__place { height: var(--tap-h); font-size: var(--fs-input); }
.cw__run { display: flex; flex-direction: column; gap: 0.6rem; min-width: 0; padding-top: 0.75rem; border-top: 1px dashed var(--border); }
.cw__via { margin: 0; font-size: var(--fs-body-sm); font-weight: 600; }
.cw__pipe { color: var(--fg-dim); font-weight: 400; font-family: var(--font-mono); font-size: var(--fs-chrome); }
.cw__check { min-height: var(--tap-h); }
.cw__also { display: grid; grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr)); margin: 0; padding: 0; border: 0; min-width: 0; }
.cw__also > legend { padding: 0; margin-bottom: 0.15rem; }
.cw__summary { line-height: var(--tap-h); font-size: var(--fs-body-sm); color: var(--fg-mute); }
.cw__more { padding-top: 0.25rem; }
.ff-chip:disabled { color: var(--fg-dimmer); cursor: not-allowed; }
</style>
