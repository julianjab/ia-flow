<script setup lang="ts">
import type { CanvasMaxRuns } from '@ia-flow/shared';
import { computed, ref } from 'vue';
import { keyField, keyFromField, keyText } from '@/features/canvas/labels';
import Combobox from '@/ui/Combobox.vue';
import type { ComboOption } from '@/ui/combobox';
import { type ConditionField, fieldOption } from '@/ui/conditionRows';

// La clave de concurrencia de una pipeline y su tope de corridas, en una fila compacta que se
// despliega («clave: issue.number · 1 vez ▸»). La clave se elige entre los campos del evento,
// como el campo de una condición, o se escribe (`lead-{{id}}`). Sin clave no hay tope: el runner
// no tendría qué contar, así que quitarla quita también el tope.

const props = defineProps<{
  modelValue: string | undefined;
  maxRuns: CanvasMaxRuns | undefined;
  fields: ConditionField[];
}>();
const emit = defineEmits<{
  'update:modelValue': [key: string | undefined];
  'update:maxRuns': [maxRuns: CanvasMaxRuns | undefined];
}>();

const open = ref(false);
const summary = computed(() => keyText(props.modelValue, props.maxRuns));

const NONE: ComboOption = { value: '', title: 'Sin clave', rest: 'cada evento corre por su cuenta' };
/** Sólo los campos con un valor (no un objeto ni una lista) sirven de clave. */
const options = computed(() => [
  NONE,
  ...props.fields.filter((field) => field.type !== 'object' && field.type !== 'list').map(fieldOption),
]);

function setKey(value: string) {
  const key = keyFromField(value);
  emit('update:modelValue', key);
  if (!key && props.maxRuns) emit('update:maxRuns', undefined);
}

function setMax(raw: string) {
  const number = Math.floor(Number(raw));
  if (raw.trim() === '' || Number.isNaN(number) || number < 1) {
    emit('update:maxRuns', undefined);
    return;
  }
  emit('update:maxRuns', { on_exhausted: [], ...props.maxRuns, max: number });
}
</script>

<template>
  <div class="kp">
    <button type="button" class="kp__open" :aria-expanded="open" data-test="key-open" @click="open = !open">
      <span class="kp__use">clave:</span>
      <span class="kp__sum" data-test="key-summary">{{ summary }}</span>
      <span class="kp__caret" aria-hidden="true">{{ open ? '▾' : '▸' }}</span>
    </button>
    <div v-if="open" class="kp__more">
      <div class="kp__field">
        <span class="uc-label">Una vez por…</span>
        <Combobox
          :options="options"
          :model-value="keyField(modelValue)"
          label="Clave"
          :placeholder="fields.length ? 'Buscar: number, id, login…' : 'Escribe la ruta, ej. issue.number'"
          empty="Sin clave"
          mono
          free
          data-test="key-field"
          @update:model-value="setKey"
        />
        <p class="kp__help">Los eventos con la misma clave corren de a uno, en orden, y cuentan juntos para el tope.</p>
      </div>
      <div v-if="modelValue" class="kp__field">
        <label class="uc-label" for="kp-max">Tope de corridas</label>
        <input
          id="kp-max"
          class="ff-field kp__input"
          type="number"
          min="1"
          step="1"
          inputmode="numeric"
          placeholder="sin tope"
          :value="maxRuns?.max ?? ''"
          data-test="key-max-runs"
          @change="setMax(($event.target as HTMLInputElement).value)"
        />
        <p class="kp__help">Cuántas veces corre por clave. Pasado el tope no corre, y queda una nota en «Lo que llegó». Vacío = sin tope.</p>
      </div>
    </div>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.kp { display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); }
.kp__open {
  display: flex; align-items: center; gap: 0.5ch; min-width: 0; min-height: var(--tap-h); padding: 0 0.75rem;
  border: 0; background: none; color: var(--fg); font: inherit; font-size: var(--fs-body-sm); text-align: left; cursor: pointer;
}
.kp__use { flex: none; color: var(--fg-dim); }
.kp__sum { overflow: hidden; font-family: var(--font-mono); white-space: nowrap; text-overflow: ellipsis; }
.kp__caret { margin-left: auto; color: var(--fg-dim); }
.kp__more { display: flex; flex-direction: column; gap: 0.75rem; padding: 0 0.75rem 0.75rem; }
.kp__field { display: flex; flex-direction: column; gap: 0.35rem; min-width: 0; }
.kp__input { max-width: 12rem; font-size: var(--fs-input); }
.kp__help { margin: 0; color: var(--fg-dim); font-size: var(--fs-chrome); overflow-wrap: anywhere; }
</style>
