<script setup lang="ts">
import type { CompositeActionUsage } from '@ia-flow/shared';
import { onMounted, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { getCompositeActions } from '@/features/canvas/api';

// Las acciones compuestas de la instalación («avisar y anotar»), con cuántas pipelines usa cada
// una. Editar lleva a su pantalla; «Nueva acción compuesta», a la pantalla vacía.

const props = defineProps<{ installation: string }>();
const actions = ref<CompositeActionUsage[] | null>(null);
const error = ref<string | null>(null);

async function load() {
  error.value = null;
  try {
    actions.value = await getCompositeActions(props.installation);
  } catch (err) {
    error.value = extractErrorMessage(err);
  }
}
onMounted(load);
watch(() => props.installation, load);

const used = (a: CompositeActionUsage) => (a.used_by.length ? `se usa en ${a.used_by.length}` : 'sin usar');
const steps = (a: CompositeActionUsage) => `${a.steps.length} ${a.steps.length === 1 ? 'paso' : 'pasos'}`;
</script>

<template>
  <section class="ca" aria-labelledby="ca-title" data-test="composite-actions">
    <div class="ca__head">
      <h2 id="ca-title" class="uc-label ca__h">Acciones compuestas</h2>
      <RouterLink :to="{ name: 'canvas-composite', params: { installation, id: 'nueva' } }" class="btn" data-test="new-composite">+ Nueva acción compuesta</RouterLink>
    </div>
    <p v-if="error" class="ca__err" role="alert">✕ {{ error }}</p>
    <ul v-else-if="actions?.length" class="ca__list">
      <li v-for="a in actions" :key="a.id" class="ca__row" :data-test="`composite-${a.id}`">
        <span class="ca__name">{{ a.name }}</span>
        <span class="ca__meta">{{ steps(a) }} · {{ used(a) }}</span>
        <RouterLink :to="{ name: 'canvas-composite', params: { installation, id: a.id } }" class="btn" :data-test="`edit-composite-${a.id}`">Editar</RouterLink>
      </li>
    </ul>
    <p v-else-if="actions" class="ca__empty">Una secuencia de pasos con nombre y parámetros, para usarla como un paso en varias pipelines.</p>
  </section>
</template>

<style scoped>
.ca { display: flex; flex-direction: column; gap: 0.5rem; min-width: 0; }
.ca__head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem; }
.ca__h { margin: 0; }
.ca__head .btn, .ca__row .btn { text-decoration: none; min-height: var(--tap-h); }
.ca__err { margin: 0; color: var(--danger); overflow-wrap: anywhere; }
.ca__empty { margin: 0; color: var(--fg-dim); font-size: var(--fs-chrome); }
.ca__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; }
.ca__row { display: flex; align-items: center; gap: 0.75rem; min-width: 0; padding: 0.4rem 0.4rem 0.4rem 1rem; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--panel-alt); }
.ca__name { flex: 1 1 auto; min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
.ca__meta { flex: none; font-size: var(--fs-chrome); color: var(--fg-dim); }
</style>
