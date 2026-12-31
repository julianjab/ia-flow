<script setup lang="ts">
import type { EventFieldInfo } from '@ia-flow/shared';
import { computed } from 'vue';
import ValueChips from '@/ui/ValueChips.vue';
import { type LeafNode, UNARY_OPS } from '../model/conditions';
import { OPS } from '../model/labels';

// Una condición: campo · comparación · valores, y su ×. Los campos son los datos del aviso; un
// campo que ya estaba y el aviso no declara se conserva (y se muestra crudo).

const props = defineProps<{ node: LeafNode; fields: EventFieldInfo[]; disabled?: boolean }>();
const emit = defineEmits<{ update: [node: LeafNode]; remove: [] }>();

const known = computed(() => props.fields.some((f) => f.path === props.node.field));
const field = computed(() => props.fields.find((f) => f.path === props.node.field));
const unary = computed(() => UNARY_OPS.has(props.node.op));
const texts = computed(() => props.node.values.map((v) => String(v)));

/** Un valor como lo espera el campo: número si el campo es numérico. */
function typed(value: string): unknown {
  if (field.value?.type === 'number' && value.trim() !== '' && !Number.isNaN(Number(value))) return Number(value);
  if (field.value?.type === 'boolean' && (value === 'true' || value === 'false')) return value === 'true';
  return value;
}

const set = (patch: Partial<LeafNode>) => emit('update', { ...props.node, ...patch });
</script>

<template>
  <div class="cond" role="group" aria-label="Condición">
    <select
      class="ff-field cond__field"
      aria-label="Campo"
      :value="node.field"
      :disabled="disabled"
      @change="set({ field: ($event.target as HTMLSelectElement).value })"
    >
      <option value="" disabled>Campo</option>
      <option v-if="node.field && !known" :value="node.field">{{ node.field }}</option>
      <option v-for="f in fields" :key="f.path" :value="f.path">{{ f.label ?? f.path }}</option>
    </select>
    <select
      class="ff-field cond__op"
      aria-label="Comparación"
      :value="node.op"
      :disabled="disabled"
      @change="set({ op: ($event.target as HTMLSelectElement).value })"
    >
      <option v-for="o in OPS" :key="o.op" :value="o.op">{{ o.label }}</option>
    </select>
    <ValueChips
      v-if="!unary"
      class="cond__values"
      label="Valores"
      :values="texts"
      :placeholder="field?.values?.length ? field.values.join(' · ') : 'Valor'"
      :disabled="disabled"
      @change="(values) => set({ values: values.map(typed) })"
    />
    <button type="button" class="cond__x" aria-label="Quitar la condición" :disabled="disabled" @click="emit('remove')">×</button>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.cond {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
}
.cond__field,
.cond__op {
  flex: 1 1 10rem;
  min-width: 0;
  min-height: var(--tap-h);
}
.cond__values {
  flex: 2 1 14rem;
}
.cond__x {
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
.cond__x:hover:not(:disabled) {
  color: var(--danger);
}
</style>
