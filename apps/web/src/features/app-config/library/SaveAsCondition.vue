<script setup lang="ts">
import type { EventFieldInfo, EventTypeInfo } from '@ia-flow/shared';
import { computed, ref } from 'vue';
import HintIcon from '@/ui/HintIcon.vue';
import BlockCard from '../blocks/BlockCard.vue';
import ConditionGroup from '../blocks/ConditionGroup.vue';
import { type GroupNode, namedNodeOf, rootOfNamed } from '../model/conditions';
import { slugOf } from '../ruleStore';

// Guardar como condición: una condición con nombre (`conditions/<id>`) que las reglas usan cerrada
// con «+ Guardada». Nombre, Para leerla, Vale para (los avisos sobre los que tiene sentido) y la
// condición. Abierta desde la biblioteca, edita la que está; su id no cambia.

const props = defineProps<{
  /** La guardada que se edita; sin esto, una nueva. */
  doc?: Record<string, unknown>;
  events: EventTypeInfo[];
  saved: string[];
  taken: string[];
  disabled?: boolean;
}>();
const emit = defineEmits<{ save: [id: string, doc: Record<string, unknown>]; cancel: [] }>();

const editing = computed(() => typeof props.doc?.id === 'string');
const name = ref(typeof props.doc?.id === 'string' ? props.doc.id : '');
const description = ref(typeof props.doc?.description === 'string' ? props.doc.description : '');
const on = ref<string[]>(Array.isArray(props.doc?.on) ? (props.doc.on as string[]) : []);
const root = ref<GroupNode>(props.doc ? rootOfNamed(props.doc) : { kind: 'group', mode: 'all', negate: false, items: [] });

const id = computed(() => (editing.value ? name.value : slugOf(name.value)));
const nameProblem = computed(() => (!editing.value && id.value && props.taken.includes(id.value) ? 'Ya hay una con ese nombre.' : null));
const fields = computed<EventFieldInfo[]>(() => {
  const seen = new Map<string, EventFieldInfo>();
  const types = on.value.length > 0 ? on.value : props.events.map((e) => e.type);
  for (const type of types) {
    for (const f of props.events.find((e) => e.type === type)?.fields ?? []) if (!seen.has(f.path)) seen.set(f.path, f);
  }
  return [...seen.values()];
});
const node = computed(() => namedNodeOf(root.value));
const ready = computed(() => id.value !== '' && !nameProblem.value && node.value !== undefined);

function toggleEvent(type: string) {
  on.value = on.value.includes(type) ? on.value.filter((t) => t !== type) : [...on.value, type];
}

function save() {
  if (!ready.value || !node.value) return;
  emit('save', id.value, {
    ...node.value,
    id: id.value,
    ...(description.value.trim() ? { description: description.value.trim() } : {}),
    ...(on.value.length > 0 ? { on: on.value } : {}),
  });
}
</script>

<template>
  <BlockCard :title="editing ? `Condición «${name}»` : 'Guardar como condición'">
    <fieldset class="saveas" :disabled="disabled">
      <label class="ff-row">
        <span class="uc-label">Nombre</span>
        <input
          v-model="name"
          class="ff-field"
          type="text"
          placeholder="Tarea con dueño"
          :readonly="editing"
          :aria-invalid="nameProblem !== null"
          data-test="condition-name"
        />
        <span v-if="nameProblem" class="ff-error">{{ nameProblem }}</span>
        <span v-else-if="!editing && id" class="ff-hint">Se guarda como <span class="mono">{{ id }}</span>.</span>
      </label>
      <label class="ff-row">
        <span class="uc-label">Para leerla</span>
        <input v-model="description" class="ff-field" type="text" placeholder="La tarea tiene a alguien asignado" />
      </label>
      <fieldset class="saveas__on">
        <legend class="uc-label">
          Vale para
          <HintIcon control="Vale para" text="Los avisos sobre los que tiene sentido. Usarla en una regla de otro aviso no carga." />
        </legend>
        <button
          v-for="e in events"
          :key="e.type"
          type="button"
          class="filter-chip"
          :aria-pressed="on.includes(e.type)"
          @click="toggleEvent(e.type)"
        >
          {{ e.label }}
        </button>
      </fieldset>
      <ConditionGroup :node="root" :fields="fields" :saved="saved.filter((s) => s !== id)" @update="(next) => (root = next)" />
    </fieldset>
    <div class="saveas__actions">
      <button type="button" class="btn" @click="emit('cancel')">Cancelar</button>
      <button type="button" class="btn" :disabled="!ready || disabled" data-test="save-condition" @click="save">Guardar</button>
    </div>
  </BlockCard>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.saveas {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.saveas .ff-field {
  min-height: var(--tap-h);
}
.saveas__on {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.saveas__on legend {
  display: flex;
  align-items: center;
  padding: 0;
}
.saveas__on .filter-chip {
  min-height: var(--tap-h);
}
.saveas__actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
}
.saveas__actions .btn {
  min-height: var(--tap-h);
}
</style>
