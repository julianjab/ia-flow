<script setup lang="ts">
import type { CardExit, FlowColumn } from '@ia-flow/shared';
import ExitEffects from '@/features/flows/ExitEffects.vue';

// Las salidas del agente: cuándo la elige (texto para el modelo, no condiciones) y qué pasa. Una
// salida que no entra en lo básico se ve con su motivo y no se edita: viaja tal cual.

const props = defineProps<{ exits: CardExit[]; columns: FlowColumn[]; agents: Array<{ id: string; name: string }> }>();
const emit = defineEmits<{ update: [exits: CardExit[]] }>();

function set(index: number, next: CardExit | null) {
  const copy = [...props.exits];
  if (next) copy.splice(index, 1, next);
  else copy.splice(index, 1);
  emit('update', copy);
}
function add() {
  const taken = new Set(props.exits.map((exit) => exit.name));
  let n = props.exits.length + 1;
  while (taken.has(`salida_${n}`)) n++;
  emit('update', [...props.exits, { name: `salida_${n}`, when: '', effects: [{ kind: 'nothing' }] }]);
}
const text = (event: Event) => (event.target as HTMLInputElement).value;
const slug = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');
</script>

<template>
  <ul class="cx">
    <li v-for="(exit, index) in exits" :key="index" class="cx__exit" :data-test="`exit-${exit.name}`">
      <div class="cx__head">
        <input class="ff-field ff-mono cx__name" :value="exit.name" :disabled="!!exit.manual" aria-label="Nombre de la salida" @change="set(index, { ...exit, name: slug(text($event)) || exit.name })" />
        <button v-if="!exit.manual" type="button" class="ff-drop" aria-label="Quitar la salida" @click="set(index, null)">✕</button>
      </div>
      <div class="ff-row">
        <label class="uc-label" :for="`cx-when-${index}`">Cuándo la elige</label>
        <textarea
          :id="`cx-when-${index}`"
          class="ff-field ff-textarea cx__when"
          rows="2"
          :value="exit.when ?? ''"
          :disabled="!!exit.manual"
          placeholder="— lo decide el agente sin guía —"
          @change="set(index, { ...exit, when: text($event) || undefined })"
        />
      </div>
      <div class="ff-row">
        <span class="uc-label">Qué pasa</span>
        <ExitEffects :effects="exit.effects" :columns="columns" :agents="agents" :readonly="!!exit.manual" @update="set(index, { ...exit, effects: $event })" />
        <p v-if="exit.manual" class="ff-hint">Hecha a mano: {{ exit.manual }}. Se conserva tal cual.</p>
        <p v-else-if="!exit.effects.length" class="ff-hint">Sin efectos, el destino lo pone su pipeline. Para que no pase nada, «Nada».</p>
      </div>
    </li>
    <li><button type="button" class="ff-add" data-test="add-exit" @click="add">+ Salida</button></li>
  </ul>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.cx { display: flex; flex-direction: column; gap: 0.75rem; margin: 0; padding: 0; list-style: none; min-width: 0; }
.cx__exit { display: flex; flex-direction: column; gap: 0.5rem; padding: 0.6rem; border: 1px solid var(--border); border-radius: var(--radius); min-width: 0; }
.cx__head { display: flex; align-items: center; gap: 0.35rem; }
.cx__name { flex: 1; min-width: 0; height: var(--tap-h); font-size: var(--fs-input); }
.cx__when { font-size: var(--fs-input); }
</style>
