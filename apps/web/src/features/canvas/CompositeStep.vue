<script setup lang="ts">
import type { CanvasLeafStep, CompositeAction, ConditionParam, ConditionParamValue } from '@ia-flow/shared';
import { computed } from 'vue';
import Combobox from '@/ui/Combobox.vue';

// Un paso «acción compuesta»: cuál de las de la instalación corre y los valores de sus parámetros
// (el default se ve de placeholder; vacío = usa el default). Un valor puede leer el evento con
// `{{campo}}` o la entrada de la pipeline con `{{input.x}}`.

type Step = Extract<CanvasLeafStep, { kind: 'composite' }>;

const props = defineProps<{ step: Step; composites: readonly CompositeAction[]; idPrefix: string; dt: string }>();
const emit = defineEmits<{ update: [step: Step] }>();

const options = computed(() =>
  props.composites.map((action) => ({ value: action.id, title: action.name, ...(action.description ? { rest: action.description } : {}) })),
);
const chosen = computed(() => props.composites.find((action) => action.id === props.step.id));

function setParam(param: ConditionParam, raw: string) {
  const text = raw.trim();
  let value: ConditionParamValue | undefined;
  if (text === '') value = undefined;
  else if (param.type === 'number') value = Number.isNaN(Number(text)) ? undefined : Number(text);
  else if (param.type === 'list') value = text.split(',').map((item) => item.trim()).filter(Boolean);
  else value = text;
  const next = { ...props.step.with };
  if (value === undefined || (Array.isArray(value) && !value.length)) delete next[param.name];
  else next[param.name] = value;
  emit('update', { ...props.step, with: next });
}
const shown = (value: ConditionParamValue | undefined) => (Array.isArray(value) ? value.join(', ') : value === undefined ? '' : String(value));
const placeholder = (param: ConditionParam) => shown(param.default) || (param.type === 'list' ? 'Separados por comas' : 'Obligatorio');
</script>

<template>
  <div class="cs">
    <div class="ff-row">
      <label class="uc-label" :for="`${idPrefix}-id`">Acción compuesta</label>
      <Combobox
        :id="`${idPrefix}-id`"
        :options="options"
        :model-value="step.id"
        label="Acción compuesta"
        placeholder="Buscar una acción compuesta…"
        empty="Elige una acción compuesta…"
        :data-test="`${dt}-composite`"
        @update:model-value="emit('update', { kind: 'composite', id: $event, with: {} })"
      />
      <p v-if="chosen?.description" class="ff-hint">{{ chosen.description }}</p>
    </div>
    <div v-for="param in chosen?.params ?? []" :key="param.name" class="ff-row" :data-test="`${dt}-param-${param.name}`">
      <label class="uc-label" :for="`${idPrefix}-${param.name}`">{{ param.label }}</label>
      <input
        :id="`${idPrefix}-${param.name}`"
        class="ff-field cs__input"
        :type="param.type === 'number' ? 'number' : 'text'"
        :value="shown(step.with[param.name])"
        :placeholder="placeholder(param)"
        :data-test="`${dt}-param-input-${param.name}`"
        @change="setParam(param, ($event.target as HTMLInputElement).value)"
      />
    </div>
    <p v-if="chosen?.params.length" class="ff-hint">Acepta <code v-pre>{{campo}}</code> del evento y <code v-pre>{{input.x}}</code> de la entrada.</p>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.cs { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; }
.cs__input { min-height: var(--tap-h); font-size: var(--fs-input); }
</style>
