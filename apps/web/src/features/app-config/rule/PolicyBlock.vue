<script setup lang="ts">
import type { ActionInfo } from '@ia-flow/shared';
import { computed, ref } from 'vue';
import BlockCard from '../blocks/BlockCard.vue';
import { slugOf } from '../ruleStore';
import IfRunningBlock from './IfRunningBlock.vue';
import MaxRunsBlock from './MaxRunsBlock.vue';

// 5 · Topes: unos topes guardados con nombre (`policy: <id>`) y, encima, lo que la regla declara
// suelto (pisa sólo ese control). «Guardar como…» guarda lo suelto como topes con nombre y la
// regla pasa a nombrarlos.

const props = defineProps<{
  doc: Record<string, unknown>;
  policies: string[];
  agents: string[];
  actions: ActionInfo[] | null;
  disabled?: boolean;
}>();
const emit = defineEmits<{
  patch: [changes: Record<string, unknown>];
  'save-as': [id: string, policy: Record<string, unknown>];
}>();

/** Lo que la regla declara suelto y «Guardar como…» se lleva. */
const LOOSE = ['maxRuns', 'ifRunning', 'ifQueued', 'ifPaused', 'exclusive'] as const;

const named = computed(() => (typeof props.doc.policy === 'string' ? props.doc.policy : ''));
const inline = computed(() => (props.doc.policy && typeof props.doc.policy === 'object' ? (props.doc.policy as Record<string, unknown>) : null));
const loose = computed(() => Object.fromEntries(LOOSE.filter((k) => props.doc[k] !== undefined).map((k) => [k, props.doc[k]])));

const naming = ref(false);
const name = ref('');
function saveAs() {
  const id = slugOf(name.value);
  if (!id || Object.keys(loose.value).length === 0) return;
  emit('save-as', id, loose.value);
  naming.value = false;
  name.value = '';
}
</script>

<template>
  <BlockCard title="Topes" hint="Cuántas veces corre la regla por tarea y qué hace si ya hay una corrida.">
    <label class="ff-row">
      <span class="uc-label">Topes guardados</span>
      <select
        class="ff-field"
        :value="named"
        :disabled="disabled || inline !== null"
        @change="emit('patch', { policy: ($event.target as HTMLSelectElement).value || undefined })"
      >
        <option value="">Ninguno</option>
        <option v-if="named && !policies.includes(named)" :value="named">{{ named }}</option>
        <option v-for="p in policies" :key="p" :value="p">{{ p }}</option>
      </select>
      <span v-if="inline" class="ff-hint">La regla trae su política escrita adentro: se ve en «Ver por dentro».</span>
    </label>

    <h4 class="topes__title">Máximo de corridas</h4>
    <MaxRunsBlock
      :value="doc.maxRuns as Record<string, unknown> | undefined"
      :own="named !== ''"
      :agents="agents"
      :actions="actions"
      :disabled="disabled"
      @update="(maxRuns) => emit('patch', { maxRuns })"
    />

    <h4 class="topes__title">Si ya corre</h4>
    <IfRunningBlock :value="doc" :disabled="disabled" @update="(key, value) => emit('patch', { [key]: value })" />

    <div class="topes__save">
      <button
        v-if="!naming"
        type="button"
        class="btn"
        :disabled="disabled || Object.keys(loose).length === 0"
        @click="naming = true"
      >
        Guardar como…
      </button>
      <template v-else>
        <input v-model="name" class="ff-field" type="text" placeholder="Nombre de los topes" aria-label="Nombre de los topes" />
        <button type="button" class="btn" @click="naming = false">Cancelar</button>
        <button type="button" class="btn" :disabled="!slugOf(name)" data-test="save-policy" @click="saveAs">Guardar</button>
      </template>
    </div>
  </BlockCard>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.topes__title {
  margin: 0.25rem 0 0;
  font-size: var(--fs-body-sm);
}
.topes__save {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}
.topes__save .ff-field {
  flex: 1 1 12rem;
  min-height: var(--tap-h);
}
.topes__save .btn,
.ff-row .ff-field {
  min-height: var(--tap-h);
}
</style>
