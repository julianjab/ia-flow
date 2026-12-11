<script setup lang="ts">
import type { AgentCard, CardCondition, CardRun, CardTrigger, EventSignal, FlowColumn } from '@ia-flow/shared';
import { computed } from 'vue';
import { toggleTrigger } from '@/features/flows/board';
import CardConditions from '@/features/flows/CardConditions.vue';
import { ALSO_ON, fieldsFor, moreTriggers, NEEDS_SIGNAL } from '@/features/flows/fields';

// Cuándo corre una tarjeta: dónde está (una columna o la franja «en cualquier columna»), qué la
// dispara y qué tiene que traer el evento. Lo básico a la vista —llega a la columna y cuatro
// «también ante…»—; los demás eventos, plegados, con los que piden una señal en gris. Una
// tarjeta leída de la config puede correr por varias vías. Las condiciones de su pipeline son
// compartidas con otras tarjetas: se ven, no se editan acá.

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
const toggle = (index: number, run: CardRun, trigger: CardTrigger) => setRun(index, toggleTrigger(run, trigger));
const setStep = (index: number, run: CardRun, step: CardCondition[]) =>
  setRun(index, { ...run, conditions: { ...run.conditions, step } });
const usesMore = (run: CardRun) => more.value.some((option) => run.triggers.includes(option.trigger));
const only = (run: CardRun, trigger: CardTrigger) => run.triggers.length === 1 && run.triggers[0] === trigger;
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

    <div v-for="(run, index) in card.runs" :key="index" class="cw__run">
      <p v-if="card.runs.length > 1" class="cw__via">Vía {{ index + 1 }}<span v-if="run.pipeline" class="cw__pipe"> · {{ run.pipeline }}</span></p>
      <label v-if="inColumn" class="ff-check cw__check">
        <input type="checkbox" :checked="run.triggers.includes('arrive')" :disabled="only(run, 'arrive')" data-test="trigger-arrive" @change="toggle(index, run, 'arrive')" />
        Llega a la columna
      </label>
      <fieldset class="cw__also">
        <legend class="uc-label">{{ inColumn ? 'También ante' : 'Corre ante' }}</legend>
        <label v-for="also in ALSO_ON" :key="also.trigger" class="ff-check cw__check">
          <input
            type="checkbox"
            :checked="run.triggers.includes(also.trigger)"
            :disabled="only(run, also.trigger)"
            :data-test="`trigger-${also.trigger}`"
            @change="toggle(index, run, also.trigger)"
          />
          {{ also.label }}
        </label>
      </fieldset>
      <details class="ff-more" :open="usesMore(run)">
        <summary class="cw__summary">Más eventos…</summary>
        <div class="ff-chips cw__more" role="group" aria-label="Más eventos">
          <button
            v-for="option in more"
            :key="option.trigger"
            type="button"
            class="ff-chip"
            :class="{ 'ff-chip--on': run.triggers.includes(option.trigger) }"
            :aria-pressed="run.triggers.includes(option.trigger)"
            :disabled="option.off && !run.triggers.includes(option.trigger)"
            :title="option.off ? NEEDS_SIGNAL : undefined"
            :data-test="`trigger-${option.trigger}`"
            @click="toggle(index, run, option.trigger)"
          >
            {{ option.label }}
          </button>
        </div>
        <p v-if="more.some((o) => o.off)" class="ff-hint">Los apagados: {{ NEEDS_SIGNAL.toLowerCase() }}.</p>
      </details>

      <div v-if="run.conditions.pipeline.length" class="ff-row">
        <span class="uc-label">Condiciones de su pipeline</span>
        <CardConditions :conditions="run.conditions.pipeline" :fields="fieldsFor(run.triggers, signals)" readonly />
        <p class="ff-hint">Las comparte con otras tarjetas de {{ run.pipeline }}: se editan en la config.</p>
      </div>
      <div class="ff-row">
        <span class="uc-label">Si además</span>
        <CardConditions :conditions="run.conditions.step" :fields="fieldsFor(run.triggers, signals)" @update="setStep(index, run, $event)" />
        <p v-if="!run.conditions.step.length" class="ff-hint">Sin condiciones corre siempre que pase lo de arriba.</p>
      </div>
    </div>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.cw { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; }
.cw__place { height: var(--tap-h); font-size: var(--fs-input); }
.cw__run { display: flex; flex-direction: column; gap: 0.6rem; min-width: 0; }
.cw__run + .cw__run { padding-top: 0.75rem; border-top: 1px dashed var(--border); }
.cw__via { margin: 0; font-size: var(--fs-body-sm); font-weight: 600; }
.cw__pipe { color: var(--fg-dim); font-weight: 400; font-family: var(--font-mono); font-size: var(--fs-chrome); }
.cw__check { min-height: var(--tap-h); }
.cw__also { display: grid; grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr)); margin: 0; padding: 0; border: 0; min-width: 0; }
.cw__also > legend { padding: 0; margin-bottom: 0.15rem; }
.cw__summary { line-height: var(--tap-h); font-size: var(--fs-body-sm); color: var(--fg-mute); }
.cw__more { padding-top: 0.25rem; }
.ff-chip:disabled { color: var(--fg-dimmer); cursor: not-allowed; }
</style>
