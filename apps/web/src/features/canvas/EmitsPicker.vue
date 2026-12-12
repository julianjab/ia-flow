<script setup lang="ts">
import { type CanvasEmit, type CanvasStep, SCHEMA_FIELD_TYPES, type SchemaField } from '@ia-flow/shared';
import { computed, ref } from 'vue';
import { emitsText, undeclared } from '@/features/canvas/steps';
import type { ComboOption } from '@/ui/combobox';
import Combobox from '@/ui/Combobox.vue';

// Los tipos que la pipeline declara que emite, en una fila compacta que se despliega
// («emite: acme.lead.qualified ▸»). Cada uno con sus campos (ruta y tipo): entran al catálogo de
// eventos antes de su primera muestra, y ése es su esquema. Los tipos que emiten los pasos (también
// dentro de las salidas de un agente) y no están declarados se sugieren con «declarar».

const props = defineProps<{ modelValue: CanvasEmit[]; steps: CanvasStep[] }>();
const emit = defineEmits<{ 'update:modelValue': [emits: CanvasEmit[]] }>();

const open = ref(false);
const pending = computed(() => undeclared(props.steps, props.modelValue));
const summary = computed(() => emitsText(props.modelValue));
const fieldTypes: ComboOption[] = SCHEMA_FIELD_TYPES.map((type) => ({ value: type, title: type }));

const put = (list: CanvasEmit[]) => emit('update:modelValue', list);
const setEmit = (index: number, patch: Partial<CanvasEmit>) =>
  put(props.modelValue.map((item, i) => (i === index ? { ...item, ...patch } : item)));
const declare = (type: string) => put([...props.modelValue, { type, fields: [] }]);
const dropEmit = (index: number) => put(props.modelValue.filter((_, i) => i !== index));

function setField(index: number, f: number, patch: Partial<SchemaField>) {
  const fields = props.modelValue[index]?.fields ?? [];
  setEmit(index, { fields: fields.map((field, i) => (i === f ? { ...field, ...patch } : field)) });
}
const addField = (index: number) =>
  setEmit(index, { fields: [...(props.modelValue[index]?.fields ?? []), { path: '', type: 'string' }] });
const dropField = (index: number, f: number) =>
  setEmit(index, { fields: (props.modelValue[index]?.fields ?? []).filter((_, i) => i !== f) });
const value = (event: Event) => (event.target as HTMLInputElement).value.trim();
</script>

<template>
  <div class="em">
    <button type="button" class="em__open" :aria-expanded="open" data-test="emits-open" @click="open = !open">
      <span class="em__use">emite:</span>
      <span class="em__sum" data-test="emits-summary">{{ summary }}</span>
      <span v-if="pending.length" class="iaf-chip iaf-chip--warn em__chip">{{ pending.length }} sin declarar</span>
      <span class="em__caret" aria-hidden="true">{{ open ? '▾' : '▸' }}</span>
    </button>
    <div v-if="open" class="em__more">
      <p class="em__help">Un tipo declarado entra al catálogo de eventos antes de su primera muestra, con estos campos.</p>
      <ul v-if="pending.length" class="em__list" data-test="emits-pending">
        <li v-for="type in pending" :key="type" class="em__pending">
          <span class="em__type">{{ type }}</span>
          <span class="em__note">se emite y no está declarado</span>
          <button type="button" class="btn em__declare" :data-test="`emits-declare-${type}`" @click="declare(type)">declarar</button>
        </li>
      </ul>
      <ul class="em__list">
        <li v-for="(item, index) in modelValue" :key="index" class="em__item" :data-test="`emits-${index}`">
          <div class="em__head">
            <input
              class="ff-field ff-mono em__input em__grow"
              placeholder="acme.algo_paso"
              :aria-label="`Tipo ${index + 1}`"
              :value="item.type"
              :data-test="`emits-${index}-type`"
              @change="setEmit(index, { type: value($event) })"
            />
            <button type="button" class="ff-drop" :aria-label="`Quitar ${item.type || 'el tipo'}`" @click="dropEmit(index)">✕</button>
          </div>
          <ul class="ff-list em__fields">
            <li v-for="(field, f) in item.fields" :key="f" class="ff-list-row" :data-test="`emits-${index}-field-${f}`">
              <input
                class="ff-field ff-mono ff-list-key em__input"
                placeholder="lead.id"
                :aria-label="`Ruta del campo ${f + 1} de ${item.type}`"
                :value="field.path"
                @change="setField(index, f, { path: value($event) })"
              />
              <Combobox
                class="ff-list-val"
                :options="fieldTypes"
                :model-value="field.type"
                :label="`Tipo del campo ${field.path || f + 1}`"
                :searchable="false"
                mono
                @update:model-value="setField(index, f, { type: $event as SchemaField['type'] })"
              />
              <button type="button" class="ff-drop" :aria-label="`Quitar ${field.path || 'el campo'}`" @click="dropField(index, f)">✕</button>
            </li>
            <li><button type="button" class="ff-add" :data-test="`emits-${index}-add-field`" @click="addField(index)">+ Campo</button></li>
          </ul>
        </li>
        <li><button type="button" class="ff-add" data-test="emits-add" @click="declare('')">+ Tipo que emite</button></li>
      </ul>
    </div>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.em { display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); }
.em__open {
  display: flex; align-items: center; gap: 0.5ch; min-width: 0; min-height: var(--tap-h); padding: 0 0.75rem;
  border: 0; background: none; color: var(--fg); font: inherit; font-size: var(--fs-body-sm); text-align: left; cursor: pointer;
}
.em__use { flex: none; color: var(--fg-dim); }
.em__sum { min-width: 0; overflow: hidden; font-family: var(--font-mono); white-space: nowrap; text-overflow: ellipsis; }
.em__chip { flex: none; }
.em__caret { margin-left: auto; color: var(--fg-dim); }
.em__more { display: flex; flex-direction: column; gap: 0.75rem; padding: 0 0.75rem 0.75rem; }
.em__help { margin: 0; color: var(--fg-dim); font-size: var(--fs-chrome); overflow-wrap: anywhere; }
.em__list { display: flex; flex-direction: column; gap: 0.5rem; margin: 0; padding: 0; list-style: none; min-width: 0; }
.em__pending { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 0.75ch; min-width: 0; }
.em__type { min-width: 0; font-family: var(--font-mono); font-size: var(--fs-body-sm); overflow-wrap: anywhere; }
.em__note { color: var(--fg-dim); font-size: var(--fs-chrome); }
.em__declare { margin-left: auto; min-height: var(--tap-h); }
.em__item { display: flex; flex-direction: column; gap: 0.35rem; min-width: 0; padding: 0.5rem; border: 1px solid var(--border-mute); border-radius: var(--radius); background: var(--panel-alt); }
.em__head { display: flex; align-items: center; gap: 0.35rem; min-width: 0; }
.em__grow { flex: 1 1 auto; min-width: 0; }
.em__fields { margin: 0; padding: 0 0 0 0.75rem; list-style: none; }
.em__input { font-size: var(--fs-input); }
</style>
