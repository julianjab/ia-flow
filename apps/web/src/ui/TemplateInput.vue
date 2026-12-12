<script setup lang="ts">
import { computed, ref } from 'vue';
import { filterOptions } from '@/ui/combobox';
import type { TemplateField } from '@/ui/schemaForm';

// Un campo de texto que acepta plantillas `{{campo}}`: al escribir `{{` ofrece, debajo y en el
// flujo (R6: nada de popover anclado), los campos que matchean lo que va escrito, cada uno con su
// tipo y lo que vale abajo; tocar uno lo completa. Los campos llegan por prop.

const props = withDefaults(
  defineProps<{ modelValue: string; fields?: readonly TemplateField[]; id?: string; placeholder?: string; label?: string; invalid?: boolean }>(),
  { fields: () => [], id: undefined, placeholder: undefined, label: undefined, invalid: false },
);
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const input = ref<HTMLInputElement | null>(null);
const caret = ref<number | null>(null);

/** Dónde arranca el `{{` abierto antes del cursor, y lo escrito después; null si no hay. */
const open = computed(() => {
  if (caret.value === null || !props.fields.length) return null;
  const before = props.modelValue.slice(0, caret.value);
  const start = before.lastIndexOf('{{');
  if (start < 0 || before.lastIndexOf('}}') > start) return null;
  return { start, query: before.slice(start + 2).trim() };
});
const suggestions = computed(() => {
  const at = open.value;
  if (!at) return [];
  const options = props.fields.map((field) => ({ value: field.path, title: field.path, terms: field.hint }));
  return filterOptions(options, at.query)
    .slice(0, 8)
    .map((option) => props.fields.find((field) => field.path === option.value) as TemplateField);
});

function track(event: Event) {
  caret.value = (event.target as HTMLInputElement).selectionStart;
}
function onInput(event: Event) {
  emit('update:modelValue', (event.target as HTMLInputElement).value);
  track(event);
}
function pick(path: string) {
  const at = open.value;
  if (!at || caret.value === null) return;
  const value = `${props.modelValue.slice(0, at.start)}{{${path}}}${props.modelValue.slice(caret.value)}`;
  const next = at.start + path.length + 4;
  emit('update:modelValue', value);
  caret.value = null;
  requestAnimationFrame(() => {
    input.value?.focus();
    input.value?.setSelectionRange(next, next);
  });
}
</script>

<template>
  <div class="ti">
    <input
      :id="id"
      ref="input"
      class="ff-field ti__input"
      :class="{ 'ff-field--error': invalid }"
      :value="modelValue"
      :placeholder="placeholder"
      :aria-label="label"
      autocomplete="off"
      @input="onInput"
      @click="track"
      @keyup="track"
      @blur="caret = null"
    />
    <ul v-if="suggestions.length" class="ti__list" role="listbox" :aria-label="`Campos del evento para ${label ?? 'el campo'}`">
      <li v-for="field in suggestions" :key="field.path">
        <button type="button" class="ti__opt" role="option" :aria-selected="false" :data-test="`template-${field.path}`" @pointerdown.prevent @mousedown.prevent @click="pick(field.path)">
          <span class="ff-mono ti__path">{{ field.path }}</span>
          <span v-if="field.type || field.hint" class="ti__sub">
            <span v-if="field.type" class="ti__chip">{{ field.type }}</span>
            <span v-if="field.hint" class="ti__hint">{{ field.hint }}</span>
          </span>
        </button>
      </li>
    </ul>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.ti { display: flex; flex-direction: column; gap: 0.25rem; min-width: 0; }
.ti__input { font-size: var(--fs-input); }
.ti__list { display: flex; flex-direction: column; margin: 0; padding: 0.25rem; list-style: none; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--panel-alt); }
.ti__opt {
  display: flex; flex-direction: column; align-items: stretch; justify-content: center; gap: 2px; width: 100%; min-height: var(--tap-h); padding: 0.3rem 0.75ch; border: 0; border-radius: var(--radius-sm);
  background: none; color: var(--fg-mute); font-size: var(--fs-body-sm); text-align: left; cursor: pointer; min-width: 0;
}
.ti__path { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.ti__sub { display: flex; align-items: center; gap: 0.5ch; min-width: 0; color: var(--fg-dim); font-size: var(--fs-micro); }
.ti__chip { flex: none; padding: 0 0.6ch; border-radius: var(--radius-sm); background: var(--panel); color: var(--fg-mute); }
.ti__hint { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.ti__opt:hover, .ti__opt:focus-visible { background: var(--panel-hi); color: var(--fg); outline: none; }
</style>
