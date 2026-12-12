<script setup lang="ts">
import { ref, watch } from 'vue';
import type { TemplateField } from '@/ui/schemaForm';
import TemplateInput from '@/ui/TemplateInput.vue';

// Pares clave → valor de un paso `http` (el body o las cabeceras), en una `ff-list`: el valor
// acepta `{{campo}}`. Las filas viven acá mientras se escriben: una clave vacía no se manda, y
// una fila nueva no desaparece por no tener clave todavía.

const props = withDefaults(
  defineProps<{ modelValue: Record<string, unknown> | undefined; fields?: readonly TemplateField[]; idPrefix: string; noun: string; keyHolder?: string }>(),
  { fields: () => [], keyHolder: 'clave' },
);
const emit = defineEmits<{ 'update:modelValue': [value: Record<string, string> | undefined] }>();

interface Row {
  key: string;
  value: string;
}
const text = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));
const fromModel = (): Row[] => Object.entries(props.modelValue ?? {}).map(([key, value]) => ({ key, value: text(value) }));
const rows = ref<Row[]>(fromModel());

function toModel(list: readonly Row[]): Record<string, string> | undefined {
  const entries = list.filter((row) => row.key.trim()).map((row) => [row.key.trim(), row.value] as const);
  return entries.length ? Object.fromEntries(entries) : undefined;
}
// Si el valor cambia desde afuera (otro paso, guardar), las filas se rearman.
watch(
  () => props.modelValue,
  (value) => {
    if (JSON.stringify(toModel(rows.value) ?? {}) !== JSON.stringify(value ?? {})) rows.value = fromModel();
  },
);

function commit(list: Row[]) {
  rows.value = list;
  emit('update:modelValue', toModel(list));
}
const setRow = (index: number, patch: Partial<Row>) => commit(rows.value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
const drop = (index: number) => commit(rows.value.filter((_, i) => i !== index));
</script>

<template>
  <ul class="ff-list pe">
    <li v-for="(row, index) in rows" :key="index" class="ff-list-row" :data-test="`${idPrefix}-${index}`">
      <input
        class="ff-field ff-mono ff-list-key pe__input"
        :value="row.key"
        :placeholder="keyHolder"
        :aria-label="`Clave ${index + 1} de ${noun}`"
        :data-test="`${idPrefix}-${index}-key`"
        @input="setRow(index, { key: ($event.target as HTMLInputElement).value })"
      />
      <span class="ff-eq" aria-hidden="true">→</span>
      <TemplateInput
        class="ff-list-val"
        :model-value="row.value"
        :fields="fields"
        placeholder="{{campo}} o un texto"
        :label="`Valor de ${row.key || `la clave ${index + 1}`}`"
        :data-test="`${idPrefix}-${index}-value`"
        @update:model-value="setRow(index, { value: $event })"
      />
      <button type="button" class="ff-drop" :aria-label="`Quitar ${row.key || 'el par'}`" @click="drop(index)">✕</button>
    </li>
    <li>
      <button type="button" class="ff-add" :data-test="`${idPrefix}-add`" @click="rows = [...rows, { key: '', value: '' }]">+ {{ noun }}</button>
    </li>
  </ul>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.pe { margin: 0; padding: 0; list-style: none; min-width: 0; }
.pe__input { font-size: var(--fs-input); }
</style>
