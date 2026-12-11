<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { useFlowsStore } from '@/features/flows/store';

// Un proyecto de la config del runner, leído como flujo: sus agentes y pipelines pasan a
// tarjetas, y lo que no se puede leer así queda «hecho a mano». Abre el flujo importado.

const props = defineProps<{ projects: string[] }>();
const store = useFlowsStore();
const router = useRouter();

const project = ref(props.projects[0] ?? '');
const importing = ref(false);
const error = ref<string | null>(null);

async function run() {
  if (!project.value) return;
  importing.value = true;
  error.value = null;
  try {
    const flow = await store.importFrom(project.value);
    await router.push({ name: 'flow', params: { id: flow.id } });
  } catch (err) {
    error.value = extractErrorMessage(err);
  } finally {
    importing.value = false;
  }
}
</script>

<template>
  <div class="fi">
    <label class="uc-label" for="fi-project">Importar de la config</label>
    <div class="fi__row">
      <select id="fi-project" v-model="project" class="ff-field fi__field" data-test="import-project">
        <option v-for="id in projects" :key="id" :value="id">{{ id }}</option>
      </select>
      <button type="button" class="btn" :disabled="importing || !project" data-test="import-flow" @click="run">
        {{ importing ? 'Importando…' : 'Importar' }}
      </button>
    </div>
    <p v-if="error" class="fi__err" role="alert">✕ {{ error }}</p>
  </div>
</template>

<style scoped>
.fi { display: flex; flex-direction: column; gap: 0.3rem; min-width: 0; }
.fi__row { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.fi__field { flex: 1 1 12rem; min-width: 0; }
.fi__err { margin: 0; color: var(--danger); font-size: var(--fs-body-sm); }
</style>
