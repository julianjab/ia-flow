<script setup lang="ts">
import { computed, ref } from 'vue';
import { INPUT_NAME } from '@/features/canvas/draft';
import Combobox from '@/ui/Combobox.vue';
import { type ConditionField, fieldOption } from '@/ui/conditionRows';

// La entrada de la pipeline, en una fila compacta que se despliega («entrada: pais ← lead.pais ▸»):
// cada nombre apunta a un campo del evento. Un paso la lee como `{{input.pais}}` y el runner la
// cambia por ese campo al cargar, así el mismo prompt o la misma acción compuesta sirve a eventos
// distintos. El campo se elige entre los del evento, o se escribe.

const props = defineProps<{ modelValue: Record<string, string>; fields: ConditionField[] }>();
const emit = defineEmits<{ 'update:modelValue': [inputs: Record<string, string>] }>();

const open = ref(false);
const rows = computed(() => Object.entries(props.modelValue));
const summary = computed(() =>
  rows.value.length ? rows.value.map(([name, path]) => `${name || '…'} ← ${path || '…'}`).join(', ') : 'ninguna',
);
const options = computed(() => props.fields.map(fieldOption));
const example = computed(() => `{{input.${rows.value[0]?.[0] || 'pais'}}}`);
const nameError = (name: string) => (name && !INPUT_NAME.test(name) ? 'Minúsculas, dígitos y _; empieza con una letra.' : null);

function replace(index: number, name: string, path: string) {
  const next = rows.value.map((row, i) => (i === index ? [name, path] : row));
  emit('update:modelValue', Object.fromEntries(next));
}
const remove = (index: number) => emit('update:modelValue', Object.fromEntries(rows.value.filter((_, i) => i !== index)));
const canAdd = computed(() => !('' in props.modelValue));
const add = () => emit('update:modelValue', { ...props.modelValue, '': '' });
</script>

<template>
  <div class="ip">
    <button type="button" class="ip__open" :aria-expanded="open" data-test="inputs-open" @click="open = !open">
      <span class="ip__use">entrada:</span>
      <span class="ip__sum" data-test="inputs-summary">{{ summary }}</span>
      <span class="ip__caret" aria-hidden="true">{{ open ? '▾' : '▸' }}</span>
    </button>
    <div v-if="open" class="ip__more">
      <p class="ip__help">Un paso la lee como <code>{{ example }}</code>; al cargar se vuelve el campo del evento.</p>
      <div v-for="([name, path], index) in rows" :key="index" class="ip__row" :data-test="`input-${index}`">
        <div class="ip__field">
          <label class="uc-label" :for="`ip-name-${index}`">Nombre</label>
          <input
            :id="`ip-name-${index}`"
            class="ff-field ip__input"
            :class="{ 'ff-field--error': nameError(name) }"
            :value="name"
            placeholder="pais"
            :data-test="`input-name-${index}`"
            @change="replace(index, ($event.target as HTMLInputElement).value.trim(), path)"
          />
          <p v-if="nameError(name)" class="ff-error">{{ nameError(name) }}</p>
        </div>
        <div class="ip__field">
          <span class="uc-label">Campo del evento</span>
          <Combobox
            :options="options"
            :model-value="path"
            label="Campo del evento"
            :placeholder="fields.length ? 'Buscar: lead.pais, issue.number…' : 'Escribe la ruta, ej. lead.pais'"
            empty="Elige un campo…"
            mono
            free
            :data-test="`input-path-${index}`"
            @update:model-value="replace(index, name, $event.trim())"
          />
        </div>
        <button type="button" class="btn ip__drop" :data-test="`input-remove-${index}`" @click="remove(index)">Quitar</button>
      </div>
      <button type="button" class="ff-add" :disabled="!canAdd" data-test="input-add" @click="add">+ Entrada</button>
    </div>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.ip { display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); }
.ip__open {
  display: flex; align-items: center; gap: 0.5ch; min-width: 0; min-height: var(--tap-h); padding: 0 0.75rem;
  border: 0; background: none; color: var(--fg); font: inherit; font-size: var(--fs-body-sm); text-align: left; cursor: pointer;
}
.ip__use { flex: none; color: var(--fg-dim); }
.ip__sum { overflow: hidden; font-family: var(--font-mono); white-space: nowrap; text-overflow: ellipsis; }
.ip__caret { margin-left: auto; color: var(--fg-dim); }
.ip__more { display: flex; flex-direction: column; gap: 0.75rem; padding: 0 0.75rem 0.75rem; }
.ip__row { display: flex; flex-direction: column; gap: 0.6rem; padding: 0.75rem; border: 1px solid var(--border); border-radius: var(--radius); }
.ip__field { display: flex; flex-direction: column; gap: 0.25rem; min-width: 0; }
.ip__input { min-height: var(--tap-h); font-size: var(--fs-input); }
.ip__drop { align-self: flex-start; min-height: var(--tap-h); }
.ip__help { margin: 0; color: var(--fg-dim); font-size: var(--fs-chrome); overflow-wrap: anywhere; }
</style>
