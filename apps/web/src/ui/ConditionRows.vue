<script setup lang="ts">
import type { ConditionOp, ConditionRow } from '@ia-flow/rules';
import { computed, nextTick, ref } from 'vue';
import Combobox from '@/ui/Combobox.vue';
import TemplateInput from '@/ui/TemplateInput.vue';
import type { TemplateField } from '@/ui/schemaForm';
import { type ConditionField, fieldOption, type Leaf, OP_LABELS, opsFor, parseValue, takesValue, valueOptions, valueText } from '@/ui/conditionRows';

// Un `when` como lista: cada fila es `campo · operador · valor` o un grupo que se cumple con
// todas o con alguna de sus filas (y se anida). Los campos llegan por prop —de dónde salen es
// cosa de quien lo usa—; uno apagado se ve en gris, no se elige y dice por qué. Campo, operador y
// valores (si son una lista) se eligen con el combobox; el campo también se escribe. Con
// `valueFields`, el valor escrito ofrece esas plantillas (`{{params.x}}`) al escribir `{{`.

const props = withDefaults(
  defineProps<{ conditions: ConditionRow[]; fields: ConditionField[]; valueFields?: readonly TemplateField[]; join?: 'all' | 'any'; readonly?: boolean; depth?: number }>(),
  { valueFields: () => [], join: 'all', readonly: false, depth: 0 },
);
const emit = defineEmits<{ update: [conditions: ConditionRow[]] }>();

const joinWord = computed(() => (props.join === 'all' ? 'y' : 'o'));
const fieldOf = (path: string) => props.fields.find((field) => field.path === path);
const isGroup = (c: ConditionRow): c is Extract<ConditionRow, { all: ConditionRow[] }> | Extract<ConditionRow, { any: ConditionRow[] }> =>
  'all' in c || 'any' in c;
const groupKind = (c: ConditionRow) => ('all' in c && c.all ? 'all' : 'any');
const members = (c: ConditionRow) => ('all' in c && c.all ? c.all : 'any' in c && c.any ? c.any : []);

const fieldOptions = computed(() => props.fields.map(fieldOption));
const opOptions = (path: string) => opsFor(fieldOf(path)).map((op) => ({ value: op, title: OP_LABELS[op] }));

// El valor con plantillas se guarda al salir del campo, como el `@change` del input: parsearlo en
// cada tecla se comería la coma de una lista a medio escribir.
const typing = ref<{ index: number; text: string } | null>(null);
const typed = (index: number, value: unknown) => (typing.value?.index === index ? typing.value.text : valueText(value));
function commitTyped(index: number, condition: Leaf) {
  if (typing.value?.index !== index) return;
  const text = typing.value.text;
  typing.value = null;
  setLeaf(index, condition, { value: parseValue(fieldOf(condition.field), condition.op, text) });
}


function set(index: number, next: ConditionRow | null) {
  const copy = [...props.conditions];
  if (next) copy.splice(index, 1, next);
  else copy.splice(index, 1);
  emit('update', copy);
}
function setLeaf(index: number, leaf: Leaf, patch: Partial<Leaf>) {
  const next = { ...leaf, ...patch };
  if (patch.field && !opsFor(fieldOf(patch.field)).includes(next.op)) next.op = opsFor(fieldOf(patch.field))[0] ?? 'eq';
  if (!takesValue(next.op)) delete next.value;
  set(index, next);
}
/** Una condición nueva nace sin campo: lo elige quien la agrega, nunca el primero de la lista. */
function newLeaf(): Leaf {
  return { field: '', op: 'eq', value: '' };
}
function setGroup(index: number, kind: 'all' | 'any', list: ConditionRow[]) {
  set(index, list.length ? (kind === 'all' ? { all: list } : { any: list }) : null);
}
const root = ref<HTMLElement | null>(null);
/** Agrega y abre el combobox de campo de la fila nueva (dentro de un grupo, su primera fila). */
async function add(condition: ConditionRow) {
  const index = props.conditions.length;
  emit('update', [...props.conditions, condition]);
  await nextTick();
  const rows = [...(root.value?.children ?? [])].filter((row) => row.classList.contains('cc__item'));
  rows[index]?.querySelector<HTMLElement>('[aria-label="Campo"]')?.click();
}
const text = (event: Event) => (event.target as HTMLInputElement).value;
</script>

<template>
  <ul ref="root" class="cc" :class="{ 'cc--nested': depth > 0 }">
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
        <ConditionRows
          :conditions="members(condition)"
          :fields="fields"
          :value-fields="valueFields"
          :join="groupKind(condition)"
          :readonly="readonly"
          :depth="depth + 1"
          @update="setGroup(index, groupKind(condition), $event)"
        />
      </div>

      <div v-else class="cc__leaf" :class="{ 'cc__leaf--off': fieldOf(condition.field)?.off }">
        <!-- Sin esquema para el evento no hay lista: la ruta se escribe (`comment.body`). -->
        <Combobox
          class="cc__field"
          :options="fieldOptions"
          :model-value="condition.field"
          :disabled="readonly"
          label="Campo"
          :placeholder="fields.length ? 'Buscar: body, login, label…' : 'Escribe la ruta, ej. comment.body'"
          empty="— elige el campo —"
          mono
          free
          @update:model-value="setLeaf(index, condition, { field: $event })"
        />
        <Combobox
          class="cc__op"
          :options="opOptions(condition.field)"
          :model-value="condition.op"
          :disabled="readonly"
          label="Operador"
          :searchable="false"
          @update:model-value="setLeaf(index, condition, { op: $event as ConditionOp })"
        />
        <template v-if="takesValue(condition.op)">
          <Combobox
            v-if="valueOptions(fieldOf(condition.field)).length"
            class="cc__value"
            :options="valueOptions(fieldOf(condition.field))"
            :model-value="valueText(condition.value)"
            :disabled="readonly"
            label="Valor"
            :searchable="valueOptions(fieldOf(condition.field)).length > 6"
            free
            @update:model-value="setLeaf(index, condition, { value: parseValue(fieldOf(condition.field), condition.op, $event) })"
          />
          <TemplateInput
            v-else-if="valueFields.length && !readonly"
            class="cc__value"
            :model-value="typed(index, condition.value)"
            :fields="valueFields"
            :placeholder="condition.op === 'in' || condition.op === 'notIn' ? 'a, b, c o {{params.x}}' : 'valor o {{params.x}}'"
            label="Valor"
            @update:model-value="typing = { index, text: $event }"
            @focusout="commitTyped(index, condition)"
          />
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
        <p v-if="fieldOf(condition.field)?.off && fieldOf(condition.field)?.offHint" class="ff-hint cc__why">{{ fieldOf(condition.field)?.offHint }}</p>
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
.cc__leaf > .cc__field, .cc__leaf > .cc__op, .cc__leaf > .cc__value { align-self: flex-start; }
/* Abierto, el combobox toma la fila entera: su lista necesita el ancho. */
.cc__leaf > .cb--open { flex-basis: 100%; }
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
