<script setup lang="ts">
import type { EventFieldInfo, EventSample, EventTypeInfo } from '@ia-flow/shared';
import { computed, ref, watch } from 'vue';
import BlockCard from '../blocks/BlockCard.vue';

// 4a · Cuándo: los avisos que disparan la regla (`on`), en grupos, y los datos del primero con el
// valor de una muestra real («Datos del aviso»). Sin muestra no hay valores que mostrar (R13): sólo
// se dice que todavía no llegó ninguna.

const props = defineProps<{
  on: string[];
  events: EventTypeInfo[] | null;
  samples: Record<string, EventSample[]>;
  disabled?: boolean;
}>();
const emit = defineEmits<{ update: [on: string[]]; 'need-samples': [type: string] }>();

const GROUPS = [
  { id: 'task', label: 'Tarea' },
  { id: 'pr', label: 'PR' },
  { id: 'engine', label: 'Agentes' },
  { id: 'source', label: 'Propios' },
] as const;

const groupOf = (e: EventTypeInfo) => (e.origin === 'task' && e.type.startsWith('pr.') ? 'pr' : e.origin);
const grouped = computed(() =>
  GROUPS.map((g) => ({ ...g, events: (props.events ?? []).filter((e) => groupOf(e) === g.id) })).filter(
    (g) => g.events.length > 0,
  ),
);
const labelOf = (type: string) => props.events?.find((e) => e.type === type)?.label ?? type;

function setAt(index: number, type: string) {
  emit(
    'update',
    props.on.map((t, i) => (i === index ? type : t)),
  );
}
const removeAt = (index: number) =>
  emit(
    'update',
    props.on.filter((_, i) => i !== index),
  );
const add = () => emit('update', [...props.on, '']);

/** Los datos del primer aviso, con el valor de la muestra elegida. */
const first = computed(() => props.events?.find((e) => e.type === props.on[0]));
const sampleIndex = ref(0);
watch(
  () => props.on[0],
  (type) => {
    sampleIndex.value = 0;
    if (type) emit('need-samples', type);
  },
  { immediate: true },
);
const sampleList = computed(() => (props.on[0] ? (props.samples[props.on[0]] ?? []) : []));
const sample = computed(() => sampleList.value[sampleIndex.value]);

/** Las etiquetas que llevan más de un dato del aviso: ésos se nombran con su ruta. */
const repeated = computed(() => {
  const count = new Map<string, number>();
  for (const f of first.value?.fields ?? []) if (f.label) count.set(f.label, (count.get(f.label) ?? 0) + 1);
  return new Set([...count].filter(([, n]) => n > 1).map(([label]) => label));
});
const nameOf = (f: EventFieldInfo) => (f.label && !repeated.value.has(f.label) ? f.label : f.path);

function valueAt(payload: Record<string, unknown>, path: string): string {
  let current: unknown = payload;
  for (const part of path.split('.')) {
    if (typeof current !== 'object' || current === null) return '—';
    current = (current as Record<string, unknown>)[part];
  }
  if (current === undefined) return '—';
  return typeof current === 'string' ? current : JSON.stringify(current);
}

function ago(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `hace ${hours} h` : `hace ${Math.round(hours / 24)} d`;
}
</script>

<template>
  <BlockCard title="Cuándo" variant="ev">
    <p v-if="events === null" class="when__loading" aria-busy="true">Cargando los avisos…</p>
    <ul v-else class="when__list">
      <li v-for="(type, i) in on" :key="i" class="when__row">
        <select
          class="ff-field when__pick"
          :aria-label="`Aviso ${i + 1}`"
          :value="type"
          :disabled="disabled"
          @change="setAt(i, ($event.target as HTMLSelectElement).value)"
        >
          <option value="" disabled>Aviso</option>
          <option v-if="type && !events.some((e) => e.type === type)" :value="type">{{ type }}</option>
          <optgroup v-for="g in grouped" :key="g.id" :label="g.label">
            <option v-for="e in g.events" :key="e.type" :value="e.type">{{ e.label }}</option>
          </optgroup>
        </select>
        <button type="button" class="when__x" :aria-label="`Quitar ${labelOf(type)}`" :disabled="disabled" @click="removeAt(i)">×</button>
      </li>
    </ul>
    <button type="button" class="btn when__add" :disabled="disabled || events === null" @click="add">+ Aviso</button>
    <p v-if="on.length === 0" class="ff-hint">Elige el aviso que dispara la regla.</p>

    <section v-if="first && first.fields.length > 0" class="when__data" aria-labelledby="when-data">
      <div class="when__data-head">
        <h4 id="when-data" class="when__data-title">Datos del aviso</h4>
        <select
          v-if="sampleList.length > 0"
          v-model.number="sampleIndex"
          class="ff-field when__sample"
          aria-label="Muestra"
        >
          <option v-for="(s, i) in sampleList" :key="s.recorded_at" :value="i">{{ ago(s.recorded_at) }}</option>
        </select>
      </div>
      <p v-if="sampleList.length === 0" class="ff-hint">Todavía no llegó un aviso de este tipo.</p>
      <dl v-else class="when__fields">
        <template v-for="f in first.fields" :key="f.path">
          <dt class="when__k">{{ nameOf(f) }}</dt>
          <dd class="when__v mono">{{ sample ? valueAt(sample.payload, f.path) : '—' }}</dd>
        </template>
      </dl>
    </section>
  </BlockCard>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.when__loading {
  margin: 0;
  color: var(--fg-dim);
}
.when__list {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.when__row {
  display: flex;
  align-items: center;
  gap: 0.25rem;
}
.when__pick {
  flex: 1;
  min-width: 0;
  min-height: var(--tap-h);
}
.when__x {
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
.when__x:hover:not(:disabled) {
  color: var(--danger);
}
.when__add {
  align-self: flex-start;
  min-height: var(--tap-h);
}
.when__data {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  padding: 0.6rem 0.75rem;
  border-radius: var(--radius);
  background: var(--bg);
}
.when__data-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}
.when__data-title {
  margin: 0;
  font-size: var(--fs-body-sm);
}
.when__sample {
  min-height: var(--tap-h);
}
.when__fields {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.15rem 1rem;
  margin: 0;
}
.when__k {
  color: var(--fg-dim);
  font-size: var(--fs-chrome);
}
.when__v {
  margin: 0 0 0.3rem;
  color: var(--fg-mute);
  font-size: var(--fs-body-sm);
  overflow-wrap: anywhere;
}
@media (min-width: 640px) {
  .when__fields {
    grid-template-columns: minmax(8rem, auto) 1fr;
  }
  .when__v {
    margin: 0;
  }
}
</style>
