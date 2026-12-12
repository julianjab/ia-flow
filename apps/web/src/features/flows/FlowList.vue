<script setup lang="ts">
import type { Flow } from '@ia-flow/shared';
import { onMounted } from 'vue';
import { sourceText } from '@/features/flows/draft';
import FlowImport from '@/features/flows/FlowImport.vue';
import { useFlowsStore } from '@/features/flows/store';

// Los flujos del runner: cada uno con sus repos, de dónde lee el estado y cuántos agentes corren y en cuántas tarjetas.
// Abrir uno lleva a su editor; «Nuevo flujo» abre el editor vacío. Un runner con config ofrece
// importar uno de sus proyectos.

const store = useFlowsStore();
onMounted(() => void store.load());

const agents = (flow: Flow) => flow.board.agents.length;
</script>

<template>
  <div class="fl">
    <div class="fl__head">
      <p class="fl__desc">Cada flujo agrupa repos y decide qué agente corre en cada columna. Un repo está en un solo flujo.</p>
      <RouterLink :to="{ name: 'flow', params: { id: 'nuevo' } }" class="btn btn--primary" data-test="new-flow">+ Nuevo flujo</RouterLink>
    </div>

    <div v-if="store.error" class="fl__err" role="alert">
      <p class="fl__err-what">✕ {{ store.error }}</p>
      <button type="button" class="btn" @click="store.load">Reintentar</button>
    </div>
    <p v-else-if="store.loading && !store.catalog" class="fl__note">Leyendo los flujos…</p>

    <template v-else-if="store.catalog">
      <FlowImport v-if="store.catalog.config_projects?.length" :projects="store.catalog.config_projects" />
      <p v-if="!store.flows.length" class="fl__note">Todavía no hay flujos. Crea el primero con una plantilla.</p>
      <ul class="fl__grid">
        <li v-for="flow in store.flows" :key="flow.id">
          <RouterLink :to="{ name: 'flow', params: { id: flow.id } }" class="fl__card" :data-test="`flow-${flow.id}`">
            <span class="fl__top">
              <span class="fl__name">{{ flow.name }}</span>
              <span class="fl__state" :class="{ 'fl__state--off': flow.paused }">{{ flow.paused ? 'Pausado' : 'Activo' }}</span>
            </span>
            <span class="fl__source">{{ sourceText(flow.source, store.catalog) }}</span>
            <span class="fl__repos">
              <span v-for="repo in flow.repos" :key="repo" class="fl__repo mono">{{ repo }}</span>
              <span v-if="!flow.repos.length" class="fl__empty">sin repos</span>
            </span>
            <span class="fl__meta">{{ agents(flow) }} agentes · {{ flow.board.cards.length }} tarjetas</span>
          </RouterLink>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.fl { display: flex; flex-direction: column; gap: 1rem; }
.fl__head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; }
.fl__desc { margin: 0; color: var(--fg-mute); font-size: var(--fs-body); max-width: 40rem; }
.fl__note { margin: 0; color: var(--fg-dim); }
.fl__err { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; }
.fl__err-what { margin: 0; color: var(--danger); }
.fl__grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(18rem, 1fr)); gap: 0.75rem; }
.fl__card {
  display: flex; flex-direction: column; gap: 0.5rem; height: 100%; box-sizing: border-box;
  padding: 0.9rem 1rem; border: 1px solid var(--border); border-radius: var(--radius-lg);
  background: var(--panel-alt); color: var(--fg); text-decoration: none;
}
.fl__card:hover { background: var(--panel-hi); }
.fl__card:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.fl__top { display: flex; align-items: baseline; justify-content: space-between; gap: 0.5rem; }
.fl__name { font-family: var(--font-display); font-size: var(--fs-num); font-weight: 600; }
.fl__state { font-size: var(--fs-chrome); color: var(--accent); }
.fl__state--off { color: var(--fg-dim); }
.fl__source { font-size: var(--fs-body-sm); color: var(--fg-mute); }
.fl__repos { display: flex; flex-wrap: wrap; gap: 0.3rem; }
.fl__repo { font-size: var(--fs-micro); padding: 0 0.5rem; line-height: var(--row-h); border-radius: var(--radius-sm); background: var(--panel-hi); color: var(--fg-mute); }
.fl__empty { font-size: var(--fs-body-sm); color: var(--warn); }
.fl__meta { margin-top: auto; padding-top: 0.5rem; border-top: 1px solid var(--border-mute); font-size: var(--fs-chrome); color: var(--fg-dim); }
</style>
