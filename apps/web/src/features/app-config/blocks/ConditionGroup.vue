<script setup lang="ts">
import type { EventFieldInfo } from '@ia-flow/shared';
import ToggleSwitch from '@/ui/ToggleSwitch.vue';
import { type CondNode, type GroupMode, type GroupNode, isNotEcho } from '../model/conditions';
import ConditionRow from './ConditionRow.vue';
import PeekYaml from './PeekYaml.vue';

// Un grupo de condiciones: Todas / Alguna, el interruptor No y sus filas (condiciones, grupos
// anidados y guardadas). Lo que la App no sabe dibujar va con «Ver por dentro» y se conserva.

const props = defineProps<{
  node: GroupNode;
  fields: EventFieldInfo[];
  /** Las condiciones guardadas de la fuente (`ref`). */
  saved: string[];
  disabled?: boolean;
  /** El grupo raíz no se quita ni dibuja su propio marco. */
  nested?: boolean;
}>();
const emit = defineEmits<{ update: [node: GroupNode]; remove: []; 'remove-echo': [] }>();

const MODES: { mode: GroupMode; label: string }[] = [
  { mode: 'all', label: 'Todas' },
  { mode: 'any', label: 'Alguna' },
];

const set = (patch: Partial<GroupNode>) => emit('update', { ...props.node, ...patch });
const setItem = (index: number, item: CondNode) =>
  set({ items: props.node.items.map((current, i) => (i === index ? item : current)) });

function removeItem(index: number) {
  const item = props.node.items[index];
  if (!props.nested && item && isNotEcho(item)) emit('remove-echo');
  set({ items: props.node.items.filter((_, i) => i !== index) });
}

const add = (item: CondNode) => set({ items: [...props.node.items, item] });
const addLeaf = () => add({ kind: 'leaf', field: '', op: 'eq', values: [] });
const addGroup = () => add({ kind: 'group', mode: 'all', negate: false, items: [] });
const addRef = () => add({ kind: 'ref', id: props.saved[0] ?? '', negate: false });
</script>

<template>
  <div class="group" :class="{ 'group--nested': nested }" role="group" :aria-label="nested ? 'Grupo' : 'Sólo si'">
    <div class="group__head">
      <div class="seg group__mode" role="radiogroup" aria-label="Se cumplen">
        <button
          v-for="m in MODES"
          :key="m.mode"
          type="button"
          class="seg__btn"
          role="radio"
          :aria-checked="node.mode === m.mode"
          :aria-pressed="node.mode === m.mode"
          :disabled="disabled"
          @click="set({ mode: m.mode })"
        >
          {{ m.label }}
        </button>
      </div>
      <ToggleSwitch :checked="node.negate" label="No" :disabled="disabled" @change="(negate) => set({ negate })" />
      <button v-if="nested" type="button" class="group__x" aria-label="Quitar el grupo" :disabled="disabled" @click="emit('remove')">×</button>
    </div>

    <ol class="group__items">
      <li v-for="(item, i) in node.items" :key="i" class="group__item">
        <template v-if="item.kind === 'leaf'">
          <span v-if="isNotEcho(item)" class="group__echo" data-test="not-echo">No es eco</span>
          <ConditionRow
            :node="item"
            :fields="fields"
            :disabled="disabled"
            @update="(next) => setItem(i, next)"
            @remove="removeItem(i)"
          />
        </template>
        <ConditionGroup
          v-else-if="item.kind === 'group'"
          :node="item"
          :fields="fields"
          :saved="saved"
          :disabled="disabled"
          nested
          @update="(next) => setItem(i, next)"
          @remove="removeItem(i)"
        />
        <div v-else-if="item.kind === 'ref'" class="group__ref">
          <ToggleSwitch
            :checked="item.negate"
            label="No"
            :disabled="disabled"
            @change="(negate) => setItem(i, { ...item, negate })"
          />
          <select
            class="ff-field group__saved"
            aria-label="Condición guardada"
            :value="item.id"
            :disabled="disabled"
            @change="setItem(i, { ...item, id: ($event.target as HTMLSelectElement).value })"
          >
            <option v-if="!saved.includes(item.id)" :value="item.id">{{ item.id || 'Elige una' }}</option>
            <option v-for="s in saved" :key="s" :value="s">{{ s }}</option>
          </select>
          <button type="button" class="group__x" aria-label="Quitar la guardada" :disabled="disabled" @click="removeItem(i)">×</button>
        </div>
        <div v-else class="group__raw">
          <span class="group__raw-text">Una condición que la App no dibuja: se guarda tal cual.</span>
          <PeekYaml :value="item.row" label="La condición en YAML" />
          <button type="button" class="group__x" aria-label="Quitar la condición" :disabled="disabled" @click="removeItem(i)">×</button>
        </div>
      </li>
    </ol>

    <div class="group__add">
      <button type="button" class="btn" :disabled="disabled" @click="addLeaf">+ Condición</button>
      <button type="button" class="btn" :disabled="disabled" @click="addGroup">+ Grupo</button>
      <button type="button" class="btn" :disabled="disabled || saved.length === 0" @click="addRef">+ Guardada</button>
    </div>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.group {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  min-width: 0;
}
.group--nested {
  padding: 0.5rem 0.6rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--panel-alt);
}
.group__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}
.group__mode {
  flex: 0 1 14rem;
}
.group__mode .seg__btn {
  min-height: var(--tap-h);
}
.group__items {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.group__echo {
  display: inline-block;
  margin-bottom: 0.2rem;
  color: var(--fg-dim);
  font-size: var(--fs-chrome);
}
.group__ref,
.group__raw {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
}
.group__saved {
  flex: 1 1 12rem;
  min-height: var(--tap-h);
  border-color: var(--info);
}
.group__raw-text {
  flex: 1 1 14rem;
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.group__x {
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
.group__x:hover:not(:disabled) {
  color: var(--danger);
}
.group__add {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}
.group__add .btn {
  min-height: var(--tap-h);
}
</style>
