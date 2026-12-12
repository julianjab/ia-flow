<script setup lang="ts">
import type { SavedConditionUsage } from '@ia-flow/shared';
import { onMounted, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { getSavedConditions } from '@/features/canvas/api';

// Las condiciones guardadas de la instalación, con cuántas pipelines usa cada una. Editar lleva a
// su pantalla; «Nueva condición», a la pantalla vacía.

const props = defineProps<{ installation: string }>();
const conditions = ref<SavedConditionUsage[] | null>(null);
const error = ref<string | null>(null);

async function load() {
  error.value = null;
  try {
    conditions.value = (await getSavedConditions(props.installation)).conditions;
  } catch (err) {
    error.value = extractErrorMessage(err);
  }
}
onMounted(load);
watch(() => props.installation, load);

const used = (c: SavedConditionUsage) => (c.used_by.length ? `se usa en ${c.used_by.length}` : 'sin usar');
</script>

<template>
  <section class="sc" aria-labelledby="sc-title" data-test="saved-conditions">
    <div class="sc__head">
      <h2 id="sc-title" class="uc-label sc__h">Condiciones guardadas</h2>
      <RouterLink :to="{ name: 'canvas-condition', params: { installation, id: 'nueva' } }" class="btn" data-test="new-condition">+ Nueva condición</RouterLink>
    </div>
    <p v-if="error" class="sc__err" role="alert">✕ {{ error }}</p>
    <ul v-else-if="conditions?.length" class="sc__list">
      <li v-for="c in conditions" :key="c.id" class="sc__row" :data-test="`condition-${c.id}`">
        <span class="sc__name">{{ c.name }}</span>
        <span class="sc__meta">{{ used(c) }}</span>
        <RouterLink :to="{ name: 'canvas-condition', params: { installation, id: c.id } }" class="btn" :data-test="`edit-condition-${c.id}`">Editar</RouterLink>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.sc { display: flex; flex-direction: column; gap: 0.5rem; min-width: 0; }
.sc__head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem; }
.sc__h { margin: 0; }
.sc__head .btn, .sc__row .btn { text-decoration: none; min-height: var(--tap-h); }
.sc__err { margin: 0; color: var(--danger); overflow-wrap: anywhere; }
.sc__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.5rem; }
.sc__row { display: flex; align-items: center; gap: 0.75rem; min-width: 0; padding: 0.4rem 0.4rem 0.4rem 1rem; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--panel-alt); }
.sc__name { flex: 1 1 auto; min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
.sc__meta { flex: none; font-size: var(--fs-chrome); color: var(--fg-dim); }
</style>
