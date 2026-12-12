<script setup lang="ts">
import type { CanvasEvent } from '@ia-flow/shared';
import { onMounted, ref, watch } from 'vue';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { getPipelineEvents } from '@/features/canvas/api';

// El explorador de una pipeline: lo último que llegó de su tipo y qué hizo el engine con ella
// (corrió, o no y por qué, con las condiciones guardadas por su nombre). Se lee al abrir y con
// «Actualizar»; no se refresca solo.

const props = defineProps<{ installation: string; id: string; reloadKey?: number }>();

const events = ref<CanvasEvent[] | null>(null);
const error = ref<string | null>(null);
const loading = ref(false);

async function load() {
  loading.value = true;
  error.value = null;
  try {
    events.value = await getPipelineEvents(props.installation, props.id);
  } catch (err) {
    error.value = extractErrorMessage(err);
  } finally {
    loading.value = false;
  }
}
onMounted(load);
watch(() => [props.id, props.reloadKey], load);

const VERDICT: Record<CanvasEvent['verdict'], string> = {
  ran: 'Corrió',
  mismatch: 'No corrió',
  lost_to_exclusive: 'No corrió: ganó otra',
};
const when = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
};
/** Lo que dice el resumen del evento, en una línea (`actor: ana · body: /ping`). */
const summary = (event: CanvasEvent) =>
  Object.entries(event.summary)
    .slice(0, 3)
    .map(([key, value]) => `${key}: ${value}`)
    .join(' · ');
</script>

<template>
  <div class="pe" :aria-busy="loading">
    <div class="pe__head">
      <p class="pe__sum" data-test="events-summary">
        <template v-if="events">{{ events.length ? `Los últimos ${events.length}` : 'Todavía no llegó nada para esta pipeline.' }}</template>
        <template v-else-if="!error">Leyendo lo que llegó…</template>
      </p>
      <button type="button" class="btn btn--ghost" :disabled="loading" data-test="events-reload" @click="load">Actualizar</button>
    </div>
    <p v-if="error" class="ff-error" role="alert">✕ {{ error }}</p>
    <ul v-if="events?.length" class="pe__list">
      <li v-for="event in events" :key="event.id" class="pe__row" :data-test="`event-${event.id}`">
        <span class="pe__glyph" :class="event.verdict === 'ran' ? 'pe__glyph--ok' : 'pe__glyph--no'" aria-hidden="true">{{ event.verdict === 'ran' ? '✓' : '✕' }}</span>
        <span class="pe__body">
          <span class="pe__line">
            <span class="pe__verdict">{{ VERDICT[event.verdict] }}</span>
            <span class="pe__when">{{ when(event.occurred_at) }}</span>
          </span>
          <span v-if="event.reason" class="pe__why">{{ event.reason }}</span>
          <span v-if="summary(event)" class="pe__what">{{ summary(event) }}</span>
        </span>
      </li>
    </ul>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.pe { display: flex; flex-direction: column; gap: 0.5rem; min-width: 0; }
.pe__head { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
.pe__sum { margin: 0; color: var(--fg-mute); font-size: var(--fs-body-sm); }
.pe__list { margin: 0; padding: 0; list-style: none; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel-alt); }
.pe__row { display: flex; gap: 0.6rem; padding: 0.5rem 0.75rem; min-width: 0; }
.pe__row + .pe__row { border-top: 1px solid var(--border-mute); }
.pe__glyph { flex: none; line-height: var(--row-h); }
.pe__glyph--ok { color: var(--ok, var(--accent)); }
.pe__glyph--no { color: var(--danger); }
.pe__body { display: flex; flex-direction: column; gap: 0.1rem; min-width: 0; }
.pe__line { display: flex; flex-wrap: wrap; gap: 0 0.75rem; line-height: var(--row-h); font-size: var(--fs-body-sm); }
.pe__verdict { font-weight: 600; }
.pe__when { color: var(--fg-dim); font-size: var(--fs-chrome); }
.pe__why { color: var(--fg-mute); font-family: var(--font-mono); font-size: var(--fs-chrome); overflow-wrap: anywhere; }
.pe__what { overflow: hidden; color: var(--fg-dim); font-size: var(--fs-chrome); white-space: nowrap; text-overflow: ellipsis; }
</style>
