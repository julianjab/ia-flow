<script setup lang="ts">
import type { CardCondition } from '@ia-flow/shared';
import { computed } from 'vue';
import {
  type FieldOption,
  type Leaf,
  NEEDS_SIGNAL,
  OP_LABELS,
  opsFor,
  parseValue,
  takesValue,
  valueText,
} from '@/features/flows/fields';

// Las condiciones de una vía como lista: cada fila es `campo · operador · valor` o un grupo que
// se cumple con todas o con alguna de sus filas (y se anida). Los campos salen del catálogo de
// eventos de sus disparadores; uno cuya señal está apagada se ve en gris y no se elige.

const props = withDefaults(
  defineProps<{ conditions: CardCondition[]; fields: FieldOption[]; join?: 'all' | 'any'; readonly?: boolean; depth?: number }>(),
  { join: 'all', readonly: false, depth: 0 },
);
const emit = defineEmits<{ update: [conditions: CardCondition[]] }>();

const joinWord = computed(() => (props.join === 'all' ? 'y' : 'o'));
const fieldOf = (path: string) => props.fields.find((field) => field.path === path);
const isGroup = (c: CardCondition): c is Extract<CardCondition, { all: CardCondition[] }> | Extract<CardCondition, { any: CardCondition[] }> =>
  'all' in c || 'any' in c;
const groupKind = (c: CardCondition) => ('all' in c && c.all ? 'all' : 'any');
const members = (c: CardCondition) => ('all' in c && c.all ? c.all : 'any' in c && c.any ? c.any : []);

const firstField = computed(() => props.fields.find((field) => !field.off));

function set(index: number, next: CardCondition | null) {
  const copy = [...props.conditions];
  if (next) copy.splice(index, 1, next);
  else copy.splice(index, 1);
  emit('update', copy);
}
function setLeaf(index: number, leaf: Leaf, patch: Partial<Leaf>) {
  const next = { ...leaf, ...patch };
  if (patch.field && !opsFor(fieldOf(patch.field)).includes(next.op)) next.op = 'eq';
  if (!takesValue(next.op)) delete next.value;
  set(index, next);
}
function newLeaf(): Leaf {
  const field = firstField.value;
  return { field: field?.path ?? 'item.labels', op: field?.type === 'list' ? 'contains' : 'eq', value: field?.values?.[0] ?? '' };
}
function setGroup(index: number, kind: 'all' | 'any', list: CardCondition[]) {
  set(index, list.length ? (kind === 'all' ? { all: list } : { any: list }) : null);
}
const add = (condition: CardCondition) => emit('update', [...props.conditions, condition]);
const text = (event: Event) => (event.target as HTMLInputElement).value;
const fieldNote = (field: FieldOption) => (field.off ? ` — ${NEEDS_SIGNAL.toLowerCase()}` : field.only ? ` — sólo en ${field.only.join(', ')}` : '');
</script>

<template>
  <ul class="cc" :class="{ 'cc--nested': depth > 0 }">
    <li v-for="(condition, index) in conditions" :key="index" class="cc__item">
      <span v-if="index > 0" class="cc__join">{{ joinWord }}</span>

      <div v-if="isGroup(condition)" class="cc__group">
        <div class="cc__group-head">
          <span class="uc-label">Se cumple con</span>
          <div class="seg" role="group" aria-label="Cómo se juntan">
            <button
              v-for="kind in ['all', 'any'] as const"
              :key="kind"
              type="button"
              class="seg__btn cc__seg"
              :aria-pressed="groupKind(condition) === kind"
              :disabled="readonly"
              @click="setGroup(index, kind, members(condition))"
            >
              {{ kind === 'all' ? 'todas' : 'alguna' }}
            </button>
          </div>
          <button v-if="!readonly" type="button" class="ff-drop" aria-label="Quitar el grupo" @click="set(index, null)">✕</button>
        </div>
        <CardConditions
          :conditions="members(condition)"
          :fields="fields"
          :join="groupKind(condition)"
          :readonly="readonly"
          :depth="depth + 1"
          @update="setGroup(index, groupKind(condition), $event)"
        />
      </div>

      <div v-else class="cc__leaf" :class="{ 'cc__leaf--off': fieldOf(condition.field)?.off }">
        <select
          class="ff-field cc__field"
          :value="condition.field"
          :disabled="readonly"
          aria-label="Campo"
          @change="setLeaf(index, condition, { field: text($event) })"
        >
          <option v-if="!fieldOf(condition.field)" :value="condition.field">{{ condition.field }}</option>
          <option v-for="field in fields" :key="field.path" :value="field.path" :disabled="field.off">
            {{ field.label }}{{ fieldNote(field) }}
          </option>
        </select>
        <select class="ff-field cc__op" :value="condition.op" :disabled="readonly" aria-label="Operador" @change="setLeaf(index, condition, { op: text($event) as Leaf['op'] })">
          <option v-for="op in opsFor(fieldOf(condition.field))" :key="op" :value="op">{{ OP_LABELS[op] }}</option>
        </select>
        <template v-if="takesValue(condition.op)">
          <select
            v-if="fieldOf(condition.field)?.values?.length || fieldOf(condition.field)?.type === 'boolean'"
            class="ff-field cc__value"
            :value="valueText(condition.value)"
            :disabled="readonly"
            aria-label="Valor"
            @change="setLeaf(index, condition, { value: parseValue(fieldOf(condition.field), condition.op, text($event)) })"
          >
            <option v-for="value in fieldOf(condition.field)?.values ?? ['true', 'false']" :key="value" :value="value">{{ value === '' ? '— vacío —' : value }}</option>
          </select>
          <input
            v-else
            class="ff-field cc__value"
            :value="valueText(condition.value)"
            :disabled="readonly"
            :placeholder="condition.op === 'in' || condition.op === 'notIn' ? 'a, b, c' : 'valor'"
            aria-label="Valor"
            @change="setLeaf(index, condition, { value: parseValue(fieldOf(condition.field), condition.op, text($event)) })"
          />
        </template>
        <button v-if="!readonly" type="button" class="ff-drop" aria-label="Quitar la condición" @click="set(index, null)">✕</button>
        <p v-if="fieldOf(condition.field)?.off" class="ff-hint cc__why">{{ NEEDS_SIGNAL }}: este campo no llega.</p>
      </div>
    </li>
    <li v-if="!readonly" class="cc__adds">
      <button type="button" class="ff-add" data-test="add-condition" @click="add(newLeaf())">+ Condición</button>
      <button v-if="depth < 2" type="button" class="ff-add" data-test="add-group" @click="add({ any: [newLeaf()] })">+ Grupo</button>
    </li>
  </ul>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.cc { display: flex; flex-direction: column; gap: 0.35rem; margin: 0; padding: 0; list-style: none; min-width: 0; }
.cc--nested { padding-left: 0.75rem; border-left: 2px solid var(--border); }
.cc__item { display: flex; flex-direction: column; gap: 0.35rem; min-width: 0; }
.cc__join { font-size: var(--fs-chrome); color: var(--fg-dim); }
.cc__leaf { display: flex; flex-wrap: wrap; align-items: center; gap: 0.35rem; min-width: 0; }
.cc__leaf--off .ff-field { color: var(--fg-dim); }
.cc__field { flex: 2 1 12rem; min-width: 0; }
.cc__op { flex: 1 1 8rem; min-width: 0; }
.cc__value { flex: 2 1 9rem; min-width: 0; }
.cc__leaf .ff-field { height: var(--tap-h); font-size: var(--fs-input); }
.cc__why { flex-basis: 100%; margin: 0; }
.cc__group { display: flex; flex-direction: column; gap: 0.35rem; min-width: 0; }
.cc__group-head { display: flex; align-items: center; gap: 0.5rem; }
.cc__seg { min-height: var(--tap-h); }
.cc__adds { display: flex; gap: 0.35rem; }
/* En un teléfono el ✕ queda junto al campo y operador y valor bajan a su fila. */
@media (max-width: 640px) {
  .cc__field { flex-basis: calc(100% - 2.5rem); }
  .cc__leaf > .ff-drop { order: 1; }
  .cc__op, .cc__value, .cc__why { order: 2; }
}
</style>
