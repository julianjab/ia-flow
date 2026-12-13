<script setup lang="ts">
import { computed, ref } from 'vue';
import { defaultRunner, isDefaultRunner, normalizeRunnerUrl, runnerUrl, setRunnerUrl } from '@/features/app-session/runner';

// A qué runner habla esta página (T82): el del build por omisión, u otro que se escribe acá y queda
// en este navegador. Cambiarlo cierra la sesión: otro runner es otra App.

const emit = defineEmits<{ changed: [] }>();

const current = ref(runnerUrl());
const isDefault = ref(isDefaultRunner());
const editing = ref(false);
const draft = ref('');
const error = ref<string | null>(null);
const shown = computed(() => current.value || 'esta misma página');

function open() {
  draft.value = current.value;
  error.value = null;
  editing.value = true;
}

function apply(url: string | null) {
  if (setRunnerUrl(url)) emit('changed');
  current.value = runnerUrl();
  isDefault.value = isDefaultRunner();
  editing.value = false;
}

function save() {
  const url = normalizeRunnerUrl(draft.value);
  if (!url) {
    error.value = 'Una URL http(s) sin query, p. ej. https://runner.acme.dev';
    return;
  }
  apply(url);
}
</script>

<template>
  <section class="rp" aria-labelledby="rp-h">
    <h2 id="rp-h" class="uc-label rp__label">Runner</h2>
    <div v-if="!editing" class="rp__row">
      <span class="mono rp__url" data-test="runner-url">{{ shown }}</span>
      <span v-if="isDefault" class="rp__note">el de siempre</span>
      <button type="button" class="btn btn--ghost" data-test="runner-change" @click="open">Cambiar</button>
    </div>
    <form v-else class="rp__form" @submit.prevent="save">
      <input
        v-model="draft"
        class="ff-field ff-mono"
        :class="{ 'ff-field--error': error }"
        type="url"
        inputmode="url"
        autocomplete="url"
        :placeholder="defaultRunner() || 'https://…'"
        aria-label="URL del runner"
        data-test="runner-input"
      />
      <p v-if="error" class="ff-error" role="alert">{{ error }}</p>
      <p v-else class="ff-hint">Cambiarlo cierra la sesión: entras con la App de ese runner.</p>
      <div class="rp__actions">
        <button type="submit" class="btn" data-test="runner-save">Usar</button>
        <button v-if="!isDefault" type="button" class="btn btn--ghost" data-test="runner-reset" @click="apply(null)">Volver al de siempre</button>
        <button type="button" class="btn btn--ghost" @click="editing = false">Cancelar</button>
      </div>
    </form>
  </section>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.rp { display: flex; flex-direction: column; gap: 0.5rem; padding-top: 1rem; border-top: 1px solid var(--border); }
.rp__label { margin: 0; }
.rp__row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; min-height: var(--tap-h); }
.rp__url { min-width: 0; overflow-wrap: anywhere; font-size: var(--fs-body-sm); }
.rp__note { color: var(--fg-mute); font-size: var(--fs-body-sm); }
.rp__form { display: flex; flex-direction: column; gap: 0.5rem; }
.rp__actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
</style>
