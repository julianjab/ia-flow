<script setup lang="ts">
import type { CardUse, FlowAction } from '@ia-flow/shared';
import { computed } from 'vue';

// Qué puede usar el agente: las acciones del catálogo, partidas en las que leen y las que
// escriben (cambian algo en GitHub). Una acción con `with` u `options` en el YAML se ve y no se
// quita desde acá: viaja tal cual.

const props = defineProps<{ uses: CardUse[]; actions: FlowAction[] }>();
const emit = defineEmits<{ update: [uses: CardUse[]] }>();

const groups = computed(() => [
  { id: 'read', label: 'Lee', actions: props.actions.filter((action) => !action.writes) },
  { id: 'write', label: 'Escribe', actions: props.actions.filter((action) => action.writes) },
]);
const useOf = (id: string) => props.uses.find((use) => use.action === id);
// Lo que usa y no está en el catálogo (una acción propia de la config).
const others = computed(() => props.uses.filter((use) => !props.actions.some((action) => action.id === use.action)));

function toggle(action: FlowAction) {
  const current = useOf(action.id);
  if (current?.configured) return;
  if (current) return emit('update', props.uses.filter((use) => use.action !== action.id));
  const entry = action.writes ? { action: action.id, allowWrite: true } : action.id;
  emit('update', [...props.uses, { action: action.id, write: action.writes, configured: false, entry }]);
}
</script>

<template>
  <div class="cu">
    <div v-for="group in groups" :key="group.id" class="ff-row">
      <span :id="`cu-${group.id}`" class="uc-label">{{ group.label }}</span>
      <div class="ff-chips" role="group" :aria-labelledby="`cu-${group.id}`">
        <button
          v-for="action in group.actions"
          :key="action.id"
          type="button"
          class="ff-chip"
          :class="{ 'ff-chip--on': !!useOf(action.id) }"
          :aria-pressed="!!useOf(action.id)"
          :title="useOf(action.id)?.configured ? 'Configurada en la config: se conserva' : action.id"
          :data-test="`use-${action.id}`"
          @click="toggle(action)"
        >
          <span class="ff-chip-check" aria-hidden="true">{{ useOf(action.id) ? '✓' : '' }}</span>{{ action.name }}
        </button>
      </div>
    </div>
    <p v-if="others.length" class="ff-hint">También usa, configuradas a mano: <span class="ff-mono">{{ others.map((use) => use.action).join(', ') }}</span>.</p>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.cu { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; }
</style>
