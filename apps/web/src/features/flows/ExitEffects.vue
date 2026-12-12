<script setup lang="ts">
import type { ExitEffect, FlowColumn } from '@ia-flow/shared';
import LabelChips from '@/features/flows/LabelChips.vue';

// Qué pasa al elegir una salida: una lista de efectos (mover la card, labels, un campo del
// board, cerrar el issue, otro agente, avisar en Slack, entregar el PR y esperar el CI, nada).

const props = defineProps<{ effects: ExitEffect[]; columns: FlowColumn[]; agents: Array<{ id: string; name: string }>; readonly?: boolean }>();
const emit = defineEmits<{ update: [effects: ExitEffect[]] }>();

type Kind = ExitEffect['kind'];
const KINDS: Array<{ kind: Kind; label: string }> = [
  { kind: 'move', label: 'Mover a la columna' },
  { kind: 'labels', label: 'Poner o sacar labels' },
  { kind: 'field', label: 'Cambiar un campo del board' },
  { kind: 'close', label: 'Cerrar el issue' },
  { kind: 'agent', label: 'Pasarle a otro agente' },
  { kind: 'slack', label: 'Avisar en Slack' },
  { kind: 'deliver_pr', label: 'Entregar el PR y esperar el CI' },
  { kind: 'nothing', label: 'Nada' },
];

const firstColumn = () => props.columns.find((c) => c.runs_agents)?.id ?? props.columns[0]?.id ?? 'todo';
function fresh(kind: Kind): ExitEffect {
  switch (kind) {
    case 'move':
      return { kind, column: firstColumn() };
    case 'labels':
      return { kind, add: [], remove: [] };
    case 'field':
      return { kind, field: '', value: '' };
    case 'agent':
      return { kind, agent: props.agents[0]?.id ?? '' };
    case 'deliver_pr':
      return { kind, then: firstColumn(), timeout: '30m' };
    default:
      return { kind } as ExitEffect;
  }
}

function set(index: number, next: ExitEffect | null) {
  const copy = [...props.effects];
  if (next) copy.splice(index, 1, next);
  else copy.splice(index, 1);
  emit('update', copy);
}
const text = (event: Event) => (event.target as HTMLInputElement).value;
</script>

<template>
  <ul class="ee">
    <li v-for="(effect, index) in effects" :key="index" class="ee__row">
      <select class="ff-field ee__kind" :value="effect.kind" :disabled="readonly" aria-label="Qué pasa" @change="set(index, fresh(text($event) as Kind))">
        <option v-for="option in KINDS" :key="option.kind" :value="option.kind">{{ option.label }}</option>
      </select>
      <select v-if="effect.kind === 'move'" class="ff-field ee__arg" :value="effect.column" :disabled="readonly" aria-label="Columna" @change="set(index, { ...effect, column: text($event) })">
        <option v-for="column in columns" :key="column.id" :value="column.id">{{ column.name }}</option>
      </select>
      <div v-else-if="effect.kind === 'labels'" class="ee__labels">
        <LabelChips label="Pone" :labels="effect.add" :readonly="readonly" @update="set(index, { ...effect, add: $event })" />
        <LabelChips label="Saca" :labels="effect.remove" :readonly="readonly" @update="set(index, { ...effect, remove: $event })" />
      </div>
      <template v-else-if="effect.kind === 'field'">
        <input class="ff-field ee__arg" :value="effect.field" :disabled="readonly" placeholder="campo" aria-label="Campo" @change="set(index, { ...effect, field: text($event) })" />
        <input class="ff-field ee__arg" :value="effect.value" :disabled="readonly" placeholder="valor" aria-label="Valor" @change="set(index, { ...effect, value: text($event) })" />
      </template>
      <select v-else-if="effect.kind === 'agent'" class="ff-field ee__arg" :value="effect.agent" :disabled="readonly" aria-label="Agente" @change="set(index, { ...effect, agent: text($event) })">
        <option v-for="agent in agents" :key="agent.id" :value="agent.id">{{ agent.name }}</option>
      </select>
      <template v-else-if="effect.kind === 'deliver_pr'">
        <select class="ff-field ee__arg" :value="effect.then" :disabled="readonly" aria-label="Con el CI en verde, a" @change="set(index, { ...effect, then: text($event) })">
          <option v-for="column in columns" :key="column.id" :value="column.id">En verde → {{ column.name }}</option>
        </select>
        <input class="ff-field ee__narrow" :value="effect.timeout" :disabled="readonly" pattern="\d+(s|m|h)" aria-label="Espera como mucho" @change="set(index, { ...effect, timeout: text($event) })" />
      </template>
      <button v-if="!readonly" type="button" class="ff-drop" aria-label="Quitar el efecto" @click="set(index, null)">✕</button>
    </li>
    <li v-if="!readonly"><button type="button" class="ff-add" @click="emit('update', [...effects, fresh('move')])">+ Efecto</button></li>
  </ul>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.ee { display: flex; flex-direction: column; gap: 0.35rem; margin: 0; padding: 0; list-style: none; min-width: 0; }
.ee__row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.35rem; min-width: 0; }
.ee__row .ff-field { height: var(--tap-h); font-size: var(--fs-input); }
.ee__kind { flex: 1 1 13rem; min-width: 0; }
.ee__arg { flex: 1 1 9rem; min-width: 0; }
.ee__labels { order: 3; flex-basis: 100%; display: flex; flex-wrap: wrap; gap: 0.5rem; min-width: 0; }
.ee__narrow { flex: 0 1 5rem; min-width: 0; }
/* En un teléfono el ✕ queda junto a «qué pasa» y los datos del efecto bajan a su fila. */
@media (max-width: 640px) {
  .ee__row .ff-drop { order: 1; }
  .ee__arg, .ee__narrow { order: 2; }
}
</style>
