<script setup lang="ts">
import type { CanvasLimits } from '@ia-flow/shared';
import { computed, onMounted, ref } from 'vue';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { getSettings, saveSettings } from '@/features/canvas/api';
import LimitsPicker from '@/features/canvas/LimitsPicker.vue';

// Los topes de la org sobre la cadena de cada evento que llega: valen para todas sus pipelines,
// salvo las que ponen los suyos. Sin fijarlos, no hay tope. Se guardan aparte de las pipelines.

const props = defineProps<{ installation: string }>();

const limits = ref<CanvasLimits | undefined>();
const saved = ref('');
const error = ref<string | null>(null);
const saving = ref(false);
const loaded = ref(false);
const dirty = computed(() => JSON.stringify(limits.value ?? {}) !== saved.value);

onMounted(async () => {
  try {
    limits.value = (await getSettings(props.installation)).limits;
    saved.value = JSON.stringify(limits.value);
    loaded.value = true;
  } catch (err) {
    error.value = extractErrorMessage(err);
  }
});

async function save() {
  saving.value = true;
  error.value = null;
  try {
    limits.value = (await saveSettings(props.installation, { limits: limits.value ?? {} })).limits;
    saved.value = JSON.stringify(limits.value);
  } catch (err) {
    error.value = extractErrorMessage(err);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="ol" aria-labelledby="ol-h" data-test="org-limits">
    <h2 id="ol-h" class="uc-label ol__h">Topes de la org</h2>
    <LimitsPicker v-if="loaded" v-model="limits" id-prefix="org" />
    <div v-if="dirty" class="ol__save">
      <span class="ol__state">Cambios sin guardar</span>
      <button type="button" class="btn btn--primary" :disabled="saving" data-test="org-limits-save" @click="save">Guardar topes</button>
    </div>
    <p v-if="error" class="ol__err" role="alert">✕ {{ error }}</p>
  </section>
</template>

<style scoped>
.ol { display: flex; flex-direction: column; gap: 0.5rem; min-width: 0; }
.ol__h { margin: 0; }
.ol__save { display: flex; align-items: center; justify-content: flex-end; gap: 0.75rem; flex-wrap: wrap; }
.ol__state { color: var(--fg-dim); font-size: var(--fs-chrome); }
.ol__err { margin: 0; color: var(--danger); overflow-wrap: anywhere; }
</style>
