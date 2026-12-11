<script setup lang="ts">
import { computed } from 'vue';
import { type SchemaProp, schemaProps } from '@/ui/schemaForm';
import TemplateInput from '@/ui/TemplateInput.vue';

// Un formulario armado de un JSON Schema de objeto: texto, número, sí/no, una lista cerrada
// (`enum`) y una lista de textos. Los textos aceptan plantillas `{{campo}}` sobre los campos que
// llegan por `paths`. Emite el objeto entero; un campo vacío sale del objeto.

const props = withDefaults(
  defineProps<{ schema: Record<string, unknown>; modelValue: Record<string, unknown>; paths?: readonly string[]; idPrefix?: string }>(),
  { paths: () => [], idPrefix: 'sf' },
);
const emit = defineEmits<{ 'update:modelValue': [value: Record<string, unknown>] }>();

const fields = computed(() => schemaProps(props.schema));
const fieldId = (prop: SchemaProp) => `${props.idPrefix}-${prop.key}`;

function set(key: string, value: unknown) {
  const next = { ...props.modelValue };
  if (value === undefined || value === '') delete next[key];
  else next[key] = value;
  emit('update:modelValue', next);
}
const text = (key: string) => {
  const value = props.modelValue[key];
  return value === undefined || value === null ? '' : String(value);
};
const list = (key: string): string[] => {
  const value = props.modelValue[key];
  return Array.isArray(value) ? value.map(String) : [];
};
function setItem(key: string, index: number, value: string) {
  const items = list(key);
  items.splice(index, 1, value);
  set(key, items);
}
function dropItem(key: string, index: number) {
  const items = list(key).filter((_, i) => i !== index);
  set(key, items.length ? items : undefined);
}
function setNumber(prop: SchemaProp, raw: string) {
  if (raw.trim() === '') return set(prop.key, undefined);
  const value = Number(raw);
  if (!Number.isNaN(value)) set(prop.key, prop.kind === 'integer' ? Math.trunc(value) : value);
}
const value = (event: Event) => (event.target as HTMLInputElement).value;
</script>

<template>
  <div class="sf">
    <p v-if="!fields.length" class="ff-hint">No pide nada.</p>
    <div v-for="prop in fields" :key="prop.key" class="ff-row" :data-test="`schema-${prop.key}`">
      <label v-if="prop.kind !== 'boolean'" class="uc-label" :for="fieldId(prop)">
        {{ prop.label }}<span v-if="prop.required" class="sf__req" aria-hidden="true"> *</span>
      </label>

      <select
        v-if="prop.kind === 'enum'"
        :id="fieldId(prop)"
        class="ff-field sf__input"
        :value="text(prop.key)"
        @change="set(prop.key, value($event) || undefined)"
      >
        <option v-if="!prop.required" value="">— sin elegir —</option>
        <option v-for="option in prop.options" :key="option" :value="option">{{ option }}</option>
      </select>

      <input
        v-else-if="prop.kind === 'number' || prop.kind === 'integer'"
        :id="fieldId(prop)"
        class="ff-field ff-narrow sf__input"
        type="number"
        inputmode="decimal"
        :step="prop.kind === 'integer' ? 1 : 'any'"
        :value="text(prop.key)"
        :placeholder="prop.placeholder"
        @change="setNumber(prop, value($event))"
      />

      <label v-else-if="prop.kind === 'boolean'" class="ff-check sf__check">
        <input :id="fieldId(prop)" type="checkbox" :checked="modelValue[prop.key] === true" @change="set(prop.key, ($event.target as HTMLInputElement).checked)" />
        {{ prop.label }}
      </label>

      <ul v-else-if="prop.kind === 'strings'" class="ff-list sf__list">
        <li v-for="(item, index) in list(prop.key)" :key="index" class="sf__item">
          <TemplateInput
            :id="index === 0 ? fieldId(prop) : undefined"
            class="sf__grow"
            :model-value="item"
            :paths="paths"
            :label="`${prop.label} ${index + 1}`"
            @update:model-value="setItem(prop.key, index, $event)"
          />
          <button type="button" class="ff-drop" :aria-label="`Quitar ${item || 'el valor'}`" @click="dropItem(prop.key, index)">✕</button>
        </li>
        <li><button type="button" class="ff-add" :data-test="`add-${prop.key}`" @click="set(prop.key, [...list(prop.key), ''])">+ {{ prop.label }}</button></li>
      </ul>

      <TemplateInput
        v-else-if="prop.kind === 'string'"
        :id="fieldId(prop)"
        :model-value="text(prop.key)"
        :paths="paths"
        :label="prop.label"
        :placeholder="prop.placeholder"
        @update:model-value="set(prop.key, $event)"
      />

      <p v-else class="ff-hint">Este campo ({{ prop.type }}) todavía no se edita acá.</p>

      <p v-if="prop.description" class="ff-hint">{{ prop.description }}</p>
    </div>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.sf { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; }
.sf__input { font-size: var(--fs-input); }
.sf__req { color: var(--warn); }
.sf__check { min-height: var(--tap-h); }
.sf__list { margin: 0; padding: 0; list-style: none; }
.sf__item { display: flex; align-items: flex-start; gap: 0.35rem; min-width: 0; }
.sf__item > .ff-drop { margin-top: calc((var(--tap-h) - 1.35rem) / 2); }
.sf__grow { flex: 1; min-width: 0; }
</style>
