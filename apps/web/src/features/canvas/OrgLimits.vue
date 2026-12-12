<script setup lang="ts">
import type { CanvasLimits } from '@ia-flow/shared';
import { computed, onMounted, ref } from 'vue';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { getSettings, saveSettings } from '@/features/canvas/api';
import LimitsPicker from '@/features/canvas/LimitsPicker.vue';

// Los topes de la org sobre la cadena de cada evento que llega: valen para todas sus pipelines,
// salvo las que ponen los suyos. Sin fijarlos, no hay tope. Se guardan aparte de las pipelines,
// solos: cada campo emite al salir de él (o con Enter), y eso ya los guarda. Sin botón aparte.

const props = defineProps<{ installation: string }>();

const limits = ref<CanvasLimits | undefined>();
const saved = ref('');
const error = ref<string | null>(null);
const saving = ref(false);
const loaded = ref(false);
const savedOnce = ref(false);
const dirty = computed(() => JSON.stringify(limits.value ?? {}) !== saved.value);
const state = computed(() => {
  if (saving.value) return 'Guardando…';
  if (error.value) return '';
  return savedOnce.value && !dirty.value ? 'Guardado' : '';
});

onMounted(async () => {
  try {
    limits.value = (await getSettings(props.installation)).limits;
    saved.value = JSON.stringify(limits.value ?? {});
    loaded.value = true;
  } catch (err) {
    error.value = extractErrorMessage(err);
  }
});

function change(next: CanvasLimits | undefined) {
  limits.value = next;
  void save();
}

// En serie: si llega otro cambio mientras se guarda, se guarda después lo último.
async function save() {
  if (saving.value || !dirty.value) return;
  saving.value = true;
  error.value = null;
  const sent = limits.value;
  try {
    const stored = (await saveSettings(props.installation, { limits: sent ?? {} })).limits;
    saved.value = JSON.stringify(stored ?? {});
    if (limits.value === sent) limits.value = stored;
    savedOnce.value = true;
  } catch (err) {
    error.value = extractErrorMessage(err);
  } finally {
    saving.value = false;
  }
  if (!error.value) await save();
}
</script>

<template>
  <section class="ol" aria-labelledby="ol-h" data-test="org-limits">
    <h2 id="ol-h" class="uc-label ol__h">Topes de la org</h2>
    <LimitsPicker v-if="loaded" :model-value="limits" id-prefix="org" @update:model-value="change" />
    <p class="ol__state" role="status" data-test="org-limits-state">{{ state }}</p>
    <p v-if="error" class="ol__err" role="alert">
      ✕ No se guardaron los topes: {{ error }}
      <button type="button" class="btn ol__retry" data-test="org-limits-retry" @click="save">Reintentar</button>
    </p>
  </section>
</template>

<style scoped>
.ol { display: flex; flex-direction: column; gap: 0.5rem; min-width: 0; }
.ol__h { margin: 0; }
.ol__state { margin: 0; color: var(--fg-dim); font-size: var(--fs-chrome); }
.ol__state:empty { display: none; }
.ol__err { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; margin: 0; color: var(--danger); overflow-wrap: anywhere; }
.ol__retry { flex: none; }
</style>
