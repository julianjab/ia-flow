<script setup lang="ts">
import type { DevFlowRepoInput, DevFlowResponse } from '@ia-flow/shared';
import { onMounted, ref } from 'vue';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { getDevFlow, saveDevFlowRepo, setDevFlowPaused } from '@/features/dev-flow/api';
import DevFlowRepoRow from '@/features/dev-flow/DevFlowRepoRow.vue';

// El flujo de desarrollo de una instalación: los repos que la App ve, cada uno con su interruptor y
// sus notas, y «Pausar todo». Un error de un repo (el 409 de «sin CI») queda en su fila; el de la
// lista o la pausa, arriba.

const props = defineProps<{ installation: string }>();

const flow = ref<DevFlowResponse | null>(null);
const error = ref<string | null>(null);
const saving = ref<string | null>(null);
const rowErrors = ref<Record<string, string>>({});
const pausing = ref(false);

async function load() {
  error.value = null;
  try {
    flow.value = await getDevFlow(props.installation);
  } catch (err) {
    error.value = extractErrorMessage(err);
  }
}
onMounted(load);

async function save(repo: string, input: DevFlowRepoInput) {
  saving.value = repo;
  const { [repo]: _, ...rest } = rowErrors.value;
  rowErrors.value = rest;
  try {
    const saved = await saveDevFlowRepo(props.installation, repo, input);
    if (flow.value) flow.value.repos = flow.value.repos.map((r) => (r.repo === repo ? saved : r));
  } catch (err) {
    rowErrors.value = { ...rowErrors.value, [repo]: extractErrorMessage(err) };
  } finally {
    saving.value = null;
  }
}

async function togglePause() {
  if (!flow.value) return;
  pausing.value = true;
  error.value = null;
  try {
    flow.value = await setDevFlowPaused(props.installation, !flow.value.paused);
  } catch (err) {
    error.value = extractErrorMessage(err);
  } finally {
    pausing.value = false;
  }
}
</script>

<template>
  <div class="df">
    <p class="df__desc">
      Refine → build → tests sobre los issues de los repos prendidos. Para que un issue entre, ponle el label <code>status:refine</code>. Un repo
      necesita CI para prenderse. Apagarlo frena lo nuevo; lo que está corriendo termina.
    </p>

    <section v-if="flow?.paused" class="iaf-notice iaf-notice--warn" data-test="dev-paused">
      <div class="iaf-notice__text">
        <p class="iaf-notice__title">Todo está en pausa</p>
        <p class="iaf-notice__body">Ninguna card nueva corre, aunque su repo esté prendido.</p>
      </div>
    </section>

    <p v-if="error" class="ff-error" role="alert" data-test="dev-error">✕ {{ error }}</p>
    <p v-if="!flow && !error" class="ff-hint">Leyendo los repos…</p>
    <template v-if="flow">
      <div class="df__bar">
        <span class="df__count">{{ flow.repos.filter((r) => r.enabled).length }} de {{ flow.repos.length }} prendidos</span>
        <button type="button" class="btn" :class="{ 'btn--primary': flow.paused }" :disabled="pausing" data-test="dev-pause" @click="togglePause">
          {{ pausing ? 'Guardando…' : flow.paused ? 'Reanudar' : 'Pausar todo' }}
        </button>
      </div>
      <p v-if="!flow.repos.length" class="ff-hint" data-test="dev-empty">La App no ve ningún repo de esta organización.</p>
      <ul v-else class="df__list">
        <DevFlowRepoRow
          v-for="r in flow.repos"
          :key="r.repo"
          :repo="r"
          :busy="saving === r.repo"
          :error="rowErrors[r.repo] ?? null"
          @save="save(r.repo, $event)"
        />
      </ul>
    </template>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.df { display: flex; flex-direction: column; gap: 1rem; min-width: 0; max-width: 40rem; }
.df__desc { margin: 0; color: var(--fg-mute); font-size: var(--fs-body-sm); }
.df__bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem; }
.df__count { color: var(--fg-dim); font-size: var(--fs-body-sm); }
.df__list { margin: 0; padding: 0; list-style: none; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); }
</style>
