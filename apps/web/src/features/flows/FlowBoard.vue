<script setup lang="ts">
import type { FlowAgent, FlowCatalog, FlowInput } from '@ia-flow/shared';
import { computed } from 'vue';
import { columnsFor, conditionText } from '@/features/flows/draft';

// El board del flujo: una columna por cada estado de su fuente, con los agentes que corren ahí.
// Tocar un agente lo abre al costado; el tilde lo prende o lo pausa sin abrirlo.

const props = defineProps<{ input: FlowInput; catalog: FlowCatalog; selected: string | null }>();
const emit = defineEmits<{ select: [agent: string]; toggle: [agent: string, enabled: boolean] }>();

const columns = computed(() =>
  columnsFor(props.input.source, props.catalog).map((column) => ({
    ...column,
    agents: props.input.agents.filter((agent) => agent.column === column.id),
  })),
);

const nameOf = (agent: FlowAgent) => props.catalog.agents.find((a) => a.id === agent.agent)?.name ?? agent.agent;
const doesOf = (agent: FlowAgent) => props.catalog.agents.find((a) => a.id === agent.agent)?.does ?? '';
const modelOf = (agent: FlowAgent) => props.catalog.models.find((m) => m.id === agent.model)?.name ?? agent.model;
</script>

<template>
  <div class="fb" role="list" aria-label="Columnas del flujo">
    <section v-for="column in columns" :key="column.id" class="fb__col" :class="{ 'fb__col--idle': !column.runs_agents }" role="listitem" :aria-label="column.name">
      <h3 class="fb__name">
        {{ column.name }}
        <span v-if="column.agents.length" class="fb__count">{{ column.agents.length }}</span>
      </h3>
      <div v-for="agent in column.agents" :key="agent.agent" class="fb__agent" :class="{ 'fb__agent--on': selected === agent.agent, 'fb__agent--off': !agent.enabled }">
        <button type="button" class="fb__open" :aria-pressed="selected === agent.agent" :data-test="`agent-${agent.agent}`" @click="emit('select', agent.agent)">
          <span class="fb__agent-name">{{ nameOf(agent) }}</span>
          <span class="fb__does">{{ doesOf(agent) }}</span>
          <span class="fb__tags">
            <span class="fb__tag">{{ conditionText(agent.condition) }}</span>
            <span class="fb__tag">{{ modelOf(agent) }}</span>
          </span>
        </button>
        <label class="fb__switch">
          <input type="checkbox" :checked="agent.enabled" @change="emit('toggle', agent.agent, ($event.target as HTMLInputElement).checked)" />
          {{ agent.enabled ? 'Activo' : 'Pausado' }}
        </label>
      </div>
      <p v-if="!column.agents.length" class="fb__empty">{{ column.runs_agents ? 'Ningún agente. Espera a una persona.' : 'Aquí no corren agentes.' }}</p>
    </section>
  </div>
</template>

<style scoped>
/* Las columnas bajan de fila antes que pedir scroll horizontal. */
.fb { display: grid; grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr)); gap: 0.5rem; }
.fb__col { display: flex; flex-direction: column; gap: 0.5rem; padding: 0.6rem; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--panel); min-height: 9rem; }
.fb__col--idle { background: var(--bg); }
.fb__name { margin: 0; display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; font-size: var(--fs-body-sm); font-weight: 600; color: var(--fg); }
.fb__count { font-size: var(--fs-micro); color: var(--fg-dim); font-weight: 500; }
.fb__agent { display: flex; flex-direction: column; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel-alt); }
.fb__agent--on { border-color: var(--border-hi); background: var(--panel-hi); }
.fb__agent--off .fb__agent-name,
.fb__agent--off .fb__does { color: var(--fg-dim); }
.fb__open {
  display: flex; flex-direction: column; gap: 0.3rem; min-height: var(--tap-h); padding: 0.55rem 0.65rem;
  border: 0; background: none; color: var(--fg); font: inherit; text-align: left; cursor: pointer; border-radius: var(--radius);
}
.fb__open:focus-visible { outline: 2px solid var(--primary); outline-offset: -2px; }
.fb__agent-name { font-weight: 600; font-size: var(--fs-body-sm); }
.fb__does { font-size: var(--fs-chrome); color: var(--fg-mute); }
.fb__tags { display: flex; flex-wrap: wrap; gap: 0.25rem; }
.fb__tag { font-size: var(--fs-micro); line-height: var(--row-h); padding: 0 0.45rem; border-radius: var(--radius-sm); background: var(--panel-top); color: var(--fg-mute); }
.fb__switch { display: flex; align-items: center; gap: 0.45ch; min-height: var(--tap-h); padding: 0 0.65rem; border-top: 1px solid var(--border-mute); font-size: var(--fs-chrome); color: var(--fg-mute); cursor: pointer; }
.fb__empty { margin: 0; font-size: var(--fs-chrome); color: var(--fg-dimmer); }
</style>
