<script setup lang="ts">
import type { CanvasChain } from '@ia-flow/shared';
import { computed, onMounted, ref } from 'vue';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { getChain, getPipelines } from '@/features/canvas/api';
import { decisionText } from '@/features/canvas/labels';

// El linaje de un evento: la cadena entera de su origin (el evento que llegó y lo que derivó de
// él, con su profundidad), qué hizo cada pipeline con cada uno y lo que lleva gastado la cadena.

const props = defineProps<{ installation: string; origin: string }>();

const chain = ref<CanvasChain | null>(null);
const names = ref(new Map<string, string>());
const error = ref<string | null>(null);

onMounted(async () => {
  try {
    const [c, canvas] = await Promise.all([getChain(props.installation, props.origin), getPipelines(props.installation)]);
    chain.value = c;
    names.value = new Map(canvas.pipelines.map((p) => [`canvas-${p.id}`, `«${p.name}»`]));
  } catch (err) {
    error.value = extractErrorMessage(err);
  }
});

const cost = computed(() => `US$ ${(chain.value?.cost_usd ?? 0).toFixed(2)}`);
</script>

<template>
  <div class="cv" data-test="chain">
    <p v-if="error" class="cv__err" role="alert">✕ {{ error }}</p>
    <p v-else-if="!chain" class="cv__note">Leyendo la cadena…</p>
    <template v-else>
      <ol class="cv__list">
        <li v-for="event in chain.events" :key="event.id" class="cv__event" :style="{ '--depth': Math.min(event.depth, 6) }" :data-test="`chain-${event.depth}`">
          <span class="cv__type"><span class="cv__depth">{{ event.depth }}</span>{{ event.type }}</span>
          <span v-for="decision in event.decisions" :key="decision.pipeline_id" class="cv__decision" :class="{ 'cv__decision--ran': decision.verdict === 'ran' }">
            {{ decisionText(decision, names) }}
          </span>
          <span v-if="!event.decisions.length" class="cv__decision">ninguna pipeline lo escucha</span>
        </li>
      </ol>
      <p class="cv__cost" data-test="chain-cost">Costo acumulado del origin: <span class="cv__mono">{{ cost }}</span></p>
    </template>
  </div>
</template>

<style scoped>
.cv { display: flex; flex-direction: column; gap: 0.35rem; min-width: 0; padding-top: 0.35rem; }
.cv__note, .cv__err { margin: 0; font-size: var(--fs-chrome); color: var(--fg-dim); }
.cv__err { color: var(--danger); overflow-wrap: anywhere; }
.cv__list { display: flex; flex-direction: column; gap: 0.35rem; margin: 0; padding: 0; list-style: none; }
.cv__event { display: flex; flex-direction: column; gap: 0.1rem; min-width: 0; padding-left: calc(var(--depth) * 0.75rem); }
.cv__type { display: flex; align-items: baseline; gap: 0.5ch; font-family: var(--font-mono); font-size: var(--fs-chrome); overflow-wrap: anywhere; }
.cv__depth { flex: none; min-width: 1.4em; padding: 0 0.3em; border: 1px solid var(--border); border-radius: var(--radius); color: var(--fg-dim); text-align: center; }
.cv__decision { padding-left: 2em; color: var(--fg-mute); font-size: var(--fs-chrome); overflow-wrap: anywhere; }
.cv__decision--ran { color: var(--fg); }
.cv__cost { margin: 0; color: var(--fg-mute); font-size: var(--fs-chrome); }
.cv__mono { font-family: var(--font-mono); }
</style>
