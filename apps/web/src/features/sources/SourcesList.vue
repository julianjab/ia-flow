<script setup lang="ts">
import type { HookSecretResponse, HookSource } from '@ia-flow/shared';
import { computed, onMounted, ref } from 'vue';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { createSource, deleteSource, getSources, rotateSecret, runnerOrigin } from '@/features/sources/api';
import { curlExample } from '@/features/sources/curl';

// Las fuentes de webhook genérico de una instalación: un sistema cualquiera («acme») le manda
// eventos firmados al runner. Crear o regenerar muestra el secreto UNA vez, con el curl para
// probarla; la lista nunca lo trae. Lo que llega aparece como tipo `<fuente>.<evento>` en Eventos.

const props = defineProps<{ installation: string }>();

const sources = ref<HookSource[] | null>(null);
const error = ref<string | null>(null);
const name = ref('');
const idField = ref('');
const actorField = ref('');
const creating = ref(false);
/** El secreto recién creado o regenerado: se ve hasta que se cierra, y no vuelve. */
const fresh = ref<HookSecretResponse | null>(null);
const copied = ref(false);
/** La fila con la pregunta de confirmar (regenerar o eliminar) abierta. */
const asking = ref<{ name: string; what: 'rotate' | 'delete' } | null>(null);

async function load() {
  error.value = null;
  try {
    sources.value = await getSources(props.installation);
  } catch (err) {
    error.value = extractErrorMessage(err);
  }
}
onMounted(load);

async function run(work: () => Promise<void>) {
  error.value = null;
  try {
    await work();
    await load();
  } catch (err) {
    error.value = extractErrorMessage(err);
  }
}

function create() {
  creating.value = true;
  return run(async () => {
    fresh.value = await createSource(props.installation, {
      name: name.value.trim(),
      ...(idField.value.trim() ? { id_field: idField.value.trim() } : {}),
      ...(actorField.value.trim() ? { actor_field: actorField.value.trim() } : {}),
    });
    copied.value = false;
    name.value = idField.value = actorField.value = '';
  }).finally(() => (creating.value = false));
}

function confirm() {
  const pending = asking.value;
  asking.value = null;
  if (!pending) return;
  return run(async () => {
    if (pending.what === 'delete') {
      await deleteSource(props.installation, pending.name);
      if (fresh.value?.source.name === pending.name) fresh.value = null;
    } else {
      fresh.value = await rotateSecret(props.installation, pending.name);
      copied.value = false;
    }
  });
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    copied.value = true;
  } catch {
    copied.value = false;
  }
}

const curl = computed(() => (fresh.value ? curlExample(runnerOrigin(), fresh.value.source) : ''));
const when = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
};
</script>

<template>
  <div class="sl">
    <p class="sl__desc">Un sistema cualquiera le manda eventos firmados al runner. Lo que llega se ve en Eventos como <code>fuente.evento</code>.</p>

    <section v-if="fresh" class="iaf-notice iaf-notice--warn sl__secret" data-test="source-secret">
      <div class="iaf-notice__text">
        <p class="iaf-notice__title">Copia el secreto de «{{ fresh.source.name }}» ahora: no se vuelve a mostrar</p>
        <code class="sl__value" data-test="secret-value">{{ fresh.secret }}</code>
        <div class="sl__row-actions">
          <button type="button" class="btn btn--primary" data-test="copy-secret" @click="copy(fresh.secret)">{{ copied ? 'Copiado' : 'Copiar el secreto' }}</button>
          <button type="button" class="btn" data-test="close-secret" @click="fresh = null">Ya lo guardé</button>
        </div>
        <p class="iaf-notice__body">Para probarla (el secreto va en una variable, no en el comando):</p>
        <pre class="sl__curl" data-test="curl">{{ curl }}</pre>
      </div>
    </section>

    <form class="iaf-card sl__form" @submit.prevent="create">
      <h2 class="uc-label sl__h">Nueva fuente</h2>
      <div class="sl__field">
        <label class="uc-label" for="sl-name">Nombre</label>
        <input id="sl-name" v-model="name" class="ff-field sl__input" placeholder="acme" autocomplete="off" data-test="source-name" />
        <p class="ff-hint">Minúsculas, dígitos y guiones. Es el prefijo de sus eventos: <code>{{ name.trim() || 'acme' }}.lead_created</code>.</p>
      </div>
      <div class="sl__field">
        <label class="uc-label" for="sl-id">Campo del id (opcional)</label>
        <input id="sl-id" v-model="idField" class="ff-field sl__input" placeholder="lead_id" autocomplete="off" data-test="source-id-field" />
        <p class="ff-hint">Un reenvío con el mismo id queda «duplicado». También vale la cabecera <code>x-ia-flow-delivery</code>.</p>
      </div>
      <div class="sl__field">
        <label class="uc-label" for="sl-actor">Campo del actor (opcional)</label>
        <input id="sl-actor" v-model="actorField" class="ff-field sl__input" placeholder="by.email" autocomplete="off" data-test="source-actor-field" />
      </div>
      <button type="submit" class="btn btn--primary sl__create" :disabled="creating || !name.trim()" data-test="create-source">{{ creating ? 'Creando…' : 'Crear fuente' }}</button>
    </form>

    <p v-if="error" class="ff-error" role="alert" data-test="sources-error">✕ {{ error }}</p>
    <p v-if="!sources && !error" class="ff-hint">Leyendo las fuentes…</p>
    <p v-else-if="sources && !sources.length" class="ff-hint" data-test="sources-empty">Todavía no hay fuentes.</p>
    <ul v-if="sources?.length" class="sl__list">
      <li v-for="source in sources" :key="source.name" class="sl__item" :data-test="`source-${source.name}`">
        <span class="sl__name">{{ source.name }}</span>
        <code class="sl__path">{{ source.path }}</code>
        <span class="sl__when">secreto del {{ when(source.rotated_at) }}</span>
        <div v-if="asking?.name === source.name" class="sl__row-actions">
          <span class="sl__ask">{{ asking.what === 'delete' ? `¿Eliminar «${source.name}»? Lo que mande deja de entrar.` : '¿Regenerar? El secreto de ahora deja de valer.' }}</span>
          <button type="button" class="btn" @click="asking = null">No</button>
          <button type="button" class="btn" :class="asking.what === 'delete' ? 'btn--destructive' : 'btn--primary'" data-test="confirm-source" @click="confirm">{{ asking.what === 'delete' ? 'Eliminar' : 'Regenerar' }}</button>
        </div>
        <div v-else class="sl__row-actions">
          <button type="button" class="btn" :data-test="`rotate-${source.name}`" @click="asking = { name: source.name, what: 'rotate' }">Regenerar secreto</button>
          <button type="button" class="btn" :data-test="`delete-${source.name}`" @click="asking = { name: source.name, what: 'delete' }">Eliminar</button>
        </div>
      </li>
    </ul>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.sl { display: flex; flex-direction: column; gap: 1rem; min-width: 0; max-width: 40rem; }
.sl__desc { margin: 0; color: var(--fg-mute); font-size: var(--fs-body-sm); }
.sl__secret .iaf-notice__text { display: flex; flex-direction: column; gap: 0.5rem; min-width: 0; }
.sl__value { padding: 0.5rem; border-radius: var(--radius-sm); background: var(--panel-alt); font-family: var(--font-mono); font-size: var(--fs-chrome); overflow-wrap: anywhere; user-select: all; }
.sl__curl { margin: 0; padding: 0.5rem; overflow-x: auto; border-radius: var(--radius-sm); background: var(--panel-alt); font-family: var(--font-mono); font-size: var(--fs-chrome); white-space: pre; }
.sl__form { display: flex; flex-direction: column; gap: 0.75rem; }
.sl__h { margin: 0; }
.sl__field { display: flex; flex-direction: column; gap: 0.35rem; min-width: 0; }
.sl__input { font-size: var(--fs-input); }
.sl__create { align-self: flex-start; }
.sl__list { margin: 0; padding: 0; list-style: none; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); }
.sl__item { display: flex; flex-direction: column; gap: 0.25rem; padding: 0.75rem; min-width: 0; }
.sl__item + .sl__item { border-top: 1px solid var(--border-mute); }
.sl__name { font-weight: 600; }
.sl__path { color: var(--fg-mute); font-family: var(--font-mono); font-size: var(--fs-chrome); overflow-wrap: anywhere; }
.sl__when { color: var(--fg-dim); font-size: var(--fs-chrome); }
.sl__row-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
.sl__ask { flex: 1 1 100%; font-size: var(--fs-body-sm); }
</style>
