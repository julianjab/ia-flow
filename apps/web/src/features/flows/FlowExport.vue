<script setup lang="ts">
import type { FlowExport } from '@ia-flow/shared';
import { onBeforeUnmount, ref } from 'vue';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { exportFlow } from '@/features/flows/api';
import CopyButton from '@/ui/CopyButton.vue';

// Los archivos de la config que escribe el flujo guardado (lo editado sin guardar no entra): cada
// uno se copia o se descarga. Lo que no se tocó sale igual que en la config.

const props = defineProps<{ id: string; dirty: boolean }>();

const result = ref<FlowExport | null>(null);
const loading = ref(false);
const error = ref<string | null>(null);
/** Para descargar cada archivo: una URL por archivo de la última exportación. */
const urls = ref<Record<string, string>>({});

function release() {
  Object.values(urls.value).forEach((url) => URL.revokeObjectURL(url));
  urls.value = {};
}

async function run() {
  loading.value = true;
  error.value = null;
  try {
    const exported = await exportFlow(props.id);
    release();
    urls.value = Object.fromEntries(
      exported.files.map((file) => [file.path, URL.createObjectURL(new Blob([file.content], { type: 'text/yaml' }))]),
    );
    result.value = exported;
  } catch (err) {
    error.value = extractErrorMessage(err);
  } finally {
    loading.value = false;
  }
}

const fileName = (path: string) => path.split('/').pop() ?? path;
onBeforeUnmount(release);
</script>

<template>
  <div class="fx">
    <div class="fx__head">
      <p class="fx__desc">
        Los agentes y pipelines que escribe este flujo<template v-if="result?.project"> en el proyecto <span class="mono">{{ result.project }}</span></template>.
        <template v-if="dirty"> Sale lo guardado: guardá antes para incluir lo último.</template>
      </p>
      <button type="button" class="btn" :disabled="loading" data-test="export-flow" @click="run">
        {{ loading ? 'Exportando…' : result ? 'Exportar de nuevo' : 'Exportar' }}
      </button>
    </div>
    <p v-if="error" class="fx__err" role="alert">✕ {{ error }}</p>
    <ul v-if="result" class="fx__files" data-test="export-files">
      <li v-for="file in result.files" :key="file.path">
        <details class="ff-more">
          <summary class="fx__sum"><span class="mono fx__path">{{ file.path }}</span></summary>
          <div class="fx__acts">
            <CopyButton :value="file.content" :label="file.path">Copiar</CopyButton>
            <a class="btn btn--ghost" :href="urls[file.path]" :download="fileName(file.path)">Descargar</a>
          </div>
          <pre class="fx__pre mono">{{ file.content }}</pre>
        </details>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.fx { display: flex; flex-direction: column; gap: 0.5rem; min-width: 0; }
.fx__head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem; }
.fx__desc { margin: 0; color: var(--fg-mute); font-size: var(--fs-body-sm); flex: 1 1 16rem; }
.fx__err { margin: 0; color: var(--danger); font-size: var(--fs-body-sm); }
.fx__files { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0.25rem; }
.fx__sum { min-height: var(--tap-h); display: flex; align-items: center; }
.fx__path { font-size: var(--fs-body-sm); overflow-wrap: anywhere; }
.fx__acts { display: flex; flex-wrap: wrap; gap: 0.5rem; padding: 0.25rem 0; }
.fx__pre {
  margin: 0; max-height: 20rem; overflow: auto; padding: 0.5rem 0.75rem; border-radius: var(--radius);
  background: var(--bg); color: var(--fg-mute); font-size: var(--fs-micro); white-space: pre;
}
</style>
