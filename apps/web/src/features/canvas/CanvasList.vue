<script setup lang="ts">
import type { CanvasPipeline } from '@ia-flow/shared';
import { onMounted, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { getPipelines } from '@/features/canvas/api';
import MemoryNotice from '@/features/canvas/MemoryNotice.vue';
import OrgLimits from '@/features/canvas/OrgLimits.vue';
import CompositeActionsList from '@/features/canvas/CompositeActionsList.vue';
import SavedConditionsList from '@/features/canvas/SavedConditionsList.vue';

// Las pipelines del lienzo de una instalación: cada una con el evento que la dispara, cuántos
// pasos tiene y si está activa. Abrir una lleva a su editor; «Nueva pipeline», al editor vacío.

const props = defineProps<{ installation: string }>();
const pipelines = ref<CanvasPipeline[] | null>(null);
const inMemory = ref(false);
const error = ref<string | null>(null);

async function load() {
  error.value = null;
  try {
    const canvas = await getPipelines(props.installation);
    pipelines.value = canvas.pipelines;
    inMemory.value = canvas.inMemory;
  } catch (err) {
    error.value = extractErrorMessage(err);
  }
}
onMounted(load);
watch(() => props.installation, load);

const steps = (p: CanvasPipeline) => `${p.steps.length} ${p.steps.length === 1 ? 'paso' : 'pasos'}`;
</script>

<template>
  <div class="cl">
    <div class="cl__head">
      <p class="cl__desc">Cada pipeline corre sus pasos cuando llega un evento que pasa sus condiciones. Una nueva arranca apagada.</p>
      <RouterLink :to="{ name: 'sources', params: { installation } }" class="btn" data-test="open-sources">Fuentes</RouterLink>
      <RouterLink :to="{ name: 'dev-flow', params: { installation } }" class="btn" data-test="open-dev-flow">Desarrollo</RouterLink>
      <RouterLink :to="{ name: 'canvas-pipeline', params: { installation, id: 'nueva' } }" class="btn btn--primary" data-test="new-canvas">
        + Nueva pipeline
      </RouterLink>
    </div>

    <MemoryNotice v-if="inMemory" />

    <div v-if="error" class="cl__err" role="alert">
      <p class="cl__err-what">✕ {{ error }}</p>
      <button type="button" class="btn" @click="load">Reintentar</button>
    </div>
    <p v-else-if="!pipelines" class="cl__note">Leyendo las pipelines…</p>
    <template v-else>
      <p v-if="!pipelines.length" class="cl__note">Todavía no hay pipelines. Crea la primera.</p>
      <ul class="cl__list">
        <li v-for="p in pipelines" :key="p.id">
          <RouterLink :to="{ name: 'canvas-pipeline', params: { installation, id: p.id } }" class="cl__row" :data-test="`canvas-${p.id}`">
            <span class="cl__top">
              <span class="cl__name">{{ p.name }}</span>
              <span class="cl__state" :class="{ 'cl__state--off': !p.enabled }">{{ p.enabled ? '● Activa' : '○ Apagada' }}</span>
            </span>
            <span class="cl__meta"><span class="mono">{{ p.on }}</span> · {{ steps(p) }}</span>
          </RouterLink>
        </li>
      </ul>
    </template>

    <SavedConditionsList :installation="installation" />

    <CompositeActionsList :installation="installation" />

    <OrgLimits :installation="installation" />
  </div>
</template>

<style scoped>
.cl { display: flex; flex-direction: column; gap: 1rem; min-width: 0; max-width: 40rem; }
.cl__head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; }
.cl__desc { flex: 1 1 18rem; margin: 0; color: var(--fg-mute); font-size: var(--fs-body); max-width: 40rem; }
.cl__head .btn { text-decoration: none; }
.cl__note { margin: 0; color: var(--fg-dim); }
.cl__err { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; }
.cl__err-what { margin: 0; color: var(--danger); overflow-wrap: anywhere; }
.cl__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; }
.cl__row {
  display: flex; flex-direction: column; justify-content: center; gap: 0.2rem; min-height: var(--tap-h-lg); padding: 0.6rem 1rem; box-sizing: border-box;
  border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--panel-alt); color: var(--fg); text-decoration: none; min-width: 0;
}
.cl__row:hover { background: var(--panel-hi); }
.cl__row:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.cl__top { display: flex; align-items: baseline; justify-content: space-between; gap: 0.5rem; min-width: 0; }
.cl__name { font-weight: 600; overflow-wrap: anywhere; }
.cl__state { flex: none; font-size: var(--fs-chrome); color: var(--accent); }
.cl__state--off { color: var(--fg-dim); }
.cl__meta { font-size: var(--fs-chrome); color: var(--fg-dim); overflow-wrap: anywhere; }
</style>
