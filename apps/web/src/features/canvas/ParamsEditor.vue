<script setup lang="ts">
import { CONDITION_PARAM_TYPES, type ConditionParam, type ConditionParamValue } from '@ia-flow/shared';

// Los parámetros de una condición guardada: cada uno con su nombre (lo que el `when` lee como
// `{{params.nombre}}`), su etiqueta, su tipo y un valor por defecto. Quien la usa los llena.

const props = defineProps<{ modelValue: ConditionParam[] }>();
const emit = defineEmits<{ 'update:modelValue': [params: ConditionParam[]] }>();

const TYPE_LABELS: Record<ConditionParam['type'], string> = { text: 'Texto', number: 'Número', list: 'Lista' };

function patch(index: number, change: Partial<ConditionParam>) {
  const next = props.modelValue.map((param, i) => (i === index ? { ...param, ...change } : param));
  emit('update:modelValue', next);
}
function setType(index: number, type: ConditionParam['type']) {
  const { default: _dropped, ...rest } = props.modelValue[index] as ConditionParam;
  emit('update:modelValue', props.modelValue.map((param, i) => (i === index ? { ...rest, type } : param)));
}
function setDefault(index: number, param: ConditionParam, raw: string) {
  const text = raw.trim();
  let value: ConditionParamValue | undefined;
  if (text === '') value = undefined;
  else if (param.type === 'number') value = Number.isNaN(Number(text)) ? undefined : Number(text);
  else if (param.type === 'list') value = text.split(',').map((item) => item.trim()).filter(Boolean);
  else value = text;
  const { default: _dropped, ...rest } = param;
  emit('update:modelValue', props.modelValue.map((p, i) => (i === index ? (value === undefined ? rest : { ...rest, default: value }) : p)));
}
const shown = (value: ConditionParamValue | undefined) => (Array.isArray(value) ? value.join(', ') : value === undefined ? '' : String(value));
const add = () => emit('update:modelValue', [...props.modelValue, { name: '', label: '', type: 'text' }]);
const remove = (index: number) => emit('update:modelValue', props.modelValue.filter((_, i) => i !== index));
</script>

<template>
  <div class="pe">
    <div v-for="(param, index) in modelValue" :key="index" class="pe__item" :data-test="`param-${index}`">
      <div class="pe__field">
        <label class="uc-label" :for="`pe-name-${index}`">Nombre</label>
        <input :id="`pe-name-${index}`" class="ff-field pe__input" :value="param.name" placeholder="paises" :data-test="`param-name-${index}`" @input="patch(index, { name: ($event.target as HTMLInputElement).value })" />
      </div>
      <div class="pe__field">
        <label class="uc-label" :for="`pe-label-${index}`">Etiqueta</label>
        <input :id="`pe-label-${index}`" class="ff-field pe__input" :value="param.label" placeholder="Países" :data-test="`param-label-${index}`" @input="patch(index, { label: ($event.target as HTMLInputElement).value })" />
      </div>
      <div class="pe__field">
        <label class="uc-label" :for="`pe-type-${index}`">Tipo</label>
        <select :id="`pe-type-${index}`" class="ff-field pe__input" :value="param.type" :data-test="`param-type-${index}`" @change="setType(index, ($event.target as HTMLSelectElement).value as ConditionParam['type'])">
          <option v-for="type in CONDITION_PARAM_TYPES" :key="type" :value="type">{{ TYPE_LABELS[type] }}</option>
        </select>
      </div>
      <div class="pe__field">
        <label class="uc-label" :for="`pe-default-${index}`">Valor por defecto</label>
        <input
          :id="`pe-default-${index}`"
          class="ff-field pe__input"
          :type="param.type === 'number' ? 'number' : 'text'"
          :value="shown(param.default)"
          :placeholder="param.type === 'list' ? 'CO, MX' : 'Sin valor por defecto'"
          :data-test="`param-default-${index}`"
          @change="setDefault(index, param, ($event.target as HTMLInputElement).value)"
        />
      </div>
      <button type="button" class="btn pe__drop" :data-test="`param-remove-${index}`" @click="remove(index)">Quitar parámetro</button>
    </div>
    <button type="button" class="btn pe__add" data-test="param-add" @click="add">+ Parámetro</button>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.pe { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; }
.pe__item { display: flex; flex-direction: column; gap: 0.6rem; padding: 0.75rem; border: 1px solid var(--border); border-radius: var(--radius); }
.pe__field { display: flex; flex-direction: column; gap: 0.25rem; min-width: 0; }
.pe__input { min-height: var(--tap-h); font-size: var(--fs-input); }
.pe__drop, .pe__add { align-self: flex-start; min-height: var(--tap-h); }
</style>
