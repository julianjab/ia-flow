<script setup lang="ts">
import type { Flow, FlowPublishPreview, FlowPublishResult, FlowPublishTarget } from '@ia-flow/shared';
import { computed, ref, watch } from 'vue';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { previewPublish, publishFlow } from '@/features/flows/api';
import FlowDiff from '@/features/flows/FlowDiff.vue';

// Proponer el flujo guardado como PR al repo de config de la organización: primero se ve qué
// archivos cambian contra la rama base, y sólo después se confirma. La PR la abre el runner con su
// identidad, desde una rama nueva; la base no se toca. El destino queda guardado en el flujo.

const props = defineProps<{ id: string; dirty: boolean; target?: FlowPublishTarget }>();
const emit = defineEmits<{ published: [flow: Flow] }>();

const repo = ref(props.target?.repo ?? '');
const path = ref(props.target?.path ?? '');
const base = ref(props.target?.base ?? 'main');
const preview = ref<FlowPublishPreview | null>(null);
const result = ref<FlowPublishResult | null>(null);
const busy = ref<'preview' | 'publish' | null>(null);
const error = ref<string | null>(null);

const target = computed(() => ({ repo: repo.value.trim(), path: path.value.trim().replace(/^\/+|\/+$/g, ''), base: base.value.trim() }));
const ready = computed(() => /^[\w.-]+\/[\w.-]+$/.test(target.value.repo) && !!target.value.base);
// Lo que se vio deja de valer si cambia el destino o el flujo.
watch([target, () => props.dirty], () => {
  preview.value = null;
});

async function look() {
  busy.value = 'preview';
  error.value = null;
  result.value = null;
  try {
    preview.value = await previewPublish(props.id, target.value);
  } catch (err) {
    error.value = extractErrorMessage(err);
  } finally {
    busy.value = null;
  }
}

async function confirm() {
  if (!preview.value) return;
  busy.value = 'publish';
  error.value = null;
  try {
    result.value = await publishFlow(props.id, preview.value.target, preview.value.base_sha);
    preview.value = null;
    emit('published', result.value.flow);
  } catch (err) {
    error.value = extractErrorMessage(err);
  } finally {
    busy.value = null;
  }
}
</script>

<template>
  <div class="fp">
    <p class="fp__desc">Proponé el flujo guardado como PR al repo de config. Primero ves qué cambia; la PR sale de una rama nueva.</p>
    <div class="fp__target">
      <div class="fp__field">
        <label class="uc-label" for="fp-repo">Repo</label>
        <input id="fp-repo" v-model="repo" class="ff-field mono" placeholder="owner/repo" autocomplete="off" data-test="publish-repo" />
      </div>
      <div class="fp__field">
        <label class="uc-label" for="fp-path">Carpeta del runner.yaml</label>
        <input id="fp-path" v-model="path" class="ff-field mono" placeholder="la raíz" autocomplete="off" data-test="publish-path" />
      </div>
      <div class="fp__field">
        <label class="uc-label" for="fp-base">Rama base</label>
        <input id="fp-base" v-model="base" class="ff-field mono" autocomplete="off" data-test="publish-base" />
      </div>
    </div>
    <div class="fp__acts">
      <span v-if="dirty" class="fp__note">Guardá el flujo antes: se propone lo guardado.</span>
      <button type="button" class="btn" :disabled="!ready || dirty || busy !== null" data-test="publish-preview" @click="look">
        {{ busy === 'preview' ? 'Comparando…' : 'Ver cambios' }}
      </button>
    </div>

    <p v-if="error" class="fp__err" role="alert">✕ {{ error }}</p>
    <p v-if="result" class="fp__ok" role="status" data-test="publish-result">
      ✓ PR abierta en <a class="link mono" :href="result.url" target="_blank" rel="noopener">{{ target.repo }}#{{ result.number }}</a>
      desde <span class="mono">{{ result.branch }}</span>.
    </p>

    <template v-if="preview">
      <p v-if="!preview.changes.length" class="fp__note" data-test="publish-nothing">
        La config de <span class="mono">{{ preview.target.base }}</span> ya está igual: no hay nada que proponer.
      </p>
      <template v-else>
        <p class="fp__summary">
          {{ preview.changes.length }} {{ preview.changes.length === 1 ? 'archivo cambia' : 'archivos cambian' }} en
          <span class="mono">{{ preview.target.repo }}</span> contra <span class="mono">{{ preview.target.base }}</span>
          (<span class="mono">{{ preview.base_sha.slice(0, 7) }}</span>):
        </p>
        <div class="fp__diff" data-test="publish-diff">
          <FlowDiff v-for="change in preview.changes" :key="change.path" :change="change" />
        </div>
        <div class="fp__acts">
          <button type="button" class="btn" :disabled="busy !== null" @click="preview = null">Cancelar</button>
          <button type="button" class="btn btn--primary" :disabled="busy !== null" data-test="publish-confirm" @click="confirm">
            {{ busy === 'publish' ? 'Abriendo la PR…' : 'Confirmar y abrir la PR' }}
          </button>
        </div>
      </template>
    </template>
  </div>
</template>

<style scoped>
.fp { display: flex; flex-direction: column; gap: 0.6rem; min-width: 0; }
.fp__desc, .fp__summary { margin: 0; color: var(--fg-mute); font-size: var(--fs-body-sm); }
.fp__target { display: grid; grid-template-columns: 1fr; gap: 0.5rem; }
@media (min-width: 640px) {
  .fp__target { grid-template-columns: 2fr 2fr 1fr; }
}
.fp__field { display: flex; flex-direction: column; gap: 0.3rem; min-width: 0; }
.fp__acts { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 0.5rem; }
.fp__note { margin: 0; color: var(--fg-dim); font-size: var(--fs-body-sm); }
.fp__err { margin: 0; color: var(--danger); font-size: var(--fs-body-sm); }
.fp__ok { margin: 0; color: var(--accent); font-size: var(--fs-body-sm); }
.fp__diff { display: flex; flex-direction: column; gap: 0.4rem; min-width: 0; }
</style>
