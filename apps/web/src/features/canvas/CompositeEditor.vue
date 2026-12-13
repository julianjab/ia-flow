<script setup lang="ts">
import type { CatalogAction, CompositeActionUsage, CompositeStep, ConditionParam } from '@ia-flow/shared';
import { computed, onMounted, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { deleteCompositeAction, getCatalogActions, getCompositeActions, getEventTypes, getHookSourceNames, saveCompositeAction } from '@/features/canvas/api';
import { stepGap } from '@/features/canvas/draft';
import { eventOptions, paramFields } from '@/features/canvas/labels';
import ParamsEditor from '@/features/canvas/ParamsEditor.vue';
import StepList from '@/features/canvas/StepList.vue';
import { compositeSteps } from '@/features/canvas/steps';
import type { ComboOption } from '@/ui/combobox';

// Crear o editar una acción compuesta (`id` = `nueva` para crear): nombre, descripción,
// parámetros y sus pasos (sin agente ni otra compuesta). Los pasos leen los parámetros como
// `{{params.nombre}}` (al escribir `{{` se ofrecen); el evento no se conoce aquí, así que sus
// campos se escriben. Si ya la usan
// pipelines, guardar pide confirmar en la misma pantalla; borrar, sólo si nadie la usa.

const props = defineProps<{ installation: string; id: string }>();
const router = useRouter();

const PARAM_EXAMPLE = '{{params.nombre}}';
const isNew = computed(() => props.id === 'nueva');
const list = computed(() => ({ name: 'canvas', params: { installation: props.installation } }));

interface Draft { id: string; name: string; description: string; params: ConditionParam[]; steps: CompositeStep[] }

const existing = ref<CompositeActionUsage | null>(null);
const draft = ref<Draft | null>(null);
const actions = ref<CatalogAction[]>([]);
const types = ref<ComboOption[]>([]);
const sources = ref<string[]>([]);
const loadError = ref<string | null>(null);
const notFound = ref(false);
const saveError = ref<string | null>(null);
const saving = ref(false);
const confirming = ref<'save' | 'delete' | null>(null);

const usedBy = computed(() => existing.value?.used_by ?? []);
const usedText = computed(() => `Se usa en ${usedBy.value.length} ${usedBy.value.length === 1 ? 'pipeline' : 'pipelines'}: ${usedBy.value.map((p) => p.name).join(', ')}`);
const canDelete = computed(() => !isNew.value && existing.value !== null && !usedBy.value.length);

const lacking = computed(() => {
  const d = draft.value;
  if (!d) return [];
  const missing: string[] = [];
  if (isNew.value && !d.id.trim()) missing.push('el id');
  if (!d.name.trim()) missing.push('el nombre');
  if (!d.steps.length) missing.push('un paso');
  if (d.params.some((param) => !param.name.trim() || !param.label.trim())) missing.push('nombre y etiqueta de cada parámetro');
  missing.push(...d.steps.flatMap((step, index) => stepGap(step, `del paso ${index + 1}`)));
  return missing;
});
const canSave = computed(() => !saving.value && !lacking.value.length);
const fields = computed(() => paramFields(draft.value?.params ?? []));

async function load() {
  loadError.value = null;
  notFound.value = false;
  try {
    const [found, catalog, eventTypes, hooks] = await Promise.all([
      getCompositeActions(props.installation),
      getCatalogActions(props.installation),
      getEventTypes(props.installation),
      getHookSourceNames(props.installation).catch(() => [] as string[]),
    ]);
    actions.value = catalog.actions;
    types.value = eventOptions(eventTypes);
    sources.value = hooks;
    const action = isNew.value ? null : (found.find((a) => a.id === props.id) ?? null);
    existing.value = action;
    notFound.value = !isNew.value && !action;
    draft.value = isNew.value ? { id: '', name: '', description: '', params: [], steps: [] } : action ? toDraft(action) : null;
  } catch (err) {
    loadError.value = extractErrorMessage(err);
  }
}
// JSON y no structuredClone: lo que llega de un ref es un Proxy.
const toDraft = (a: CompositeActionUsage): Draft => JSON.parse(JSON.stringify({ id: a.id, name: a.name, description: a.description, params: a.params, steps: a.steps }));
onMounted(load);
watch(() => [props.installation, props.id], load);

function onSubmit() {
  if (!canSave.value) return;
  if (usedBy.value.length && !isNew.value) confirming.value = 'save';
  else void save();
}

async function save() {
  if (!draft.value) return;
  confirming.value = null;
  saving.value = true;
  saveError.value = null;
  try {
    await saveCompositeAction(props.installation, { ...draft.value, id: draft.value.id.trim(), name: draft.value.name.trim() }, !isNew.value);
    await router.push(list.value);
  } catch (err) {
    saveError.value = extractErrorMessage(err);
  } finally {
    saving.value = false;
  }
}

async function remove() {
  confirming.value = null;
  saveError.value = null;
  try {
    await deleteCompositeAction(props.installation, props.id);
    await router.push(list.value);
  } catch (err) {
    saveError.value = extractErrorMessage(err);
  }
}
</script>

<template>
  <div class="cx">
    <nav class="cx__crumbs" aria-label="Ruta"><RouterLink :to="list" class="link">Eventos</RouterLink> / {{ draft?.name || (isNew ? 'Nueva acción compuesta' : '') }}</nav>

    <div v-if="loadError" class="cx__err" role="alert">
      <p>✕ {{ loadError }}</p>
      <button type="button" class="btn" @click="load">Reintentar</button>
    </div>
    <p v-else-if="notFound" class="cx__note">Esa acción no existe. <RouterLink :to="list" class="link">Volver a los eventos</RouterLink></p>
    <p v-else-if="!draft" class="cx__note">Leyendo la acción…</p>

    <form v-if="draft" class="cx__form" @submit.prevent="onSubmit">
      <p v-if="usedBy.length" class="iaf-notice iaf-notice--info cx__used" data-test="used-by">{{ usedText }}</p>

      <section class="iaf-card cx__card">
        <div class="cx__field">
          <label class="uc-label" for="cx-id">Id</label>
          <input id="cx-id" v-model="draft.id" class="ff-field cx__input" :disabled="!isNew" placeholder="avisar-y-anotar" data-test="composite-id" />
          <p v-if="isNew" class="cx__hint">Minúsculas, dígitos y guiones. No cambia después.</p>
        </div>
        <div class="cx__field">
          <label class="uc-label" for="cx-name">Nombre</label>
          <input id="cx-name" v-model="draft.name" class="ff-field cx__input" maxlength="80" placeholder="Avisar y anotar" data-test="composite-name" />
        </div>
        <div class="cx__field">
          <label class="uc-label" for="cx-desc">Descripción</label>
          <textarea id="cx-desc" v-model="draft.description" class="ff-field ff-textarea cx__input" rows="2" data-test="composite-description" />
        </div>
      </section>

      <section class="iaf-card cx__card" aria-labelledby="cx-params">
        <h2 id="cx-params" class="uc-label cx__h">Parámetros</h2>
        <p class="cx__hint">Cada pipeline que la use da sus valores; los pasos los leen como <code v-text="PARAM_EXAMPLE"></code>.</p>
        <ParamsEditor v-model="draft.params" />
      </section>

      <section class="iaf-card cx__card" aria-labelledby="cx-steps">
        <h2 id="cx-steps" class="uc-label cx__h">Qué hace</h2>
        <StepList leaf scope="composite" :steps="draft.steps" :actions="actions" :fields="fields" :types="types" :sources="sources" @update="draft.steps = compositeSteps($event)" />
      </section>

      <div v-if="saveError" class="iaf-notice iaf-notice--bad" role="alert" data-test="save-error">
        <div class="iaf-notice__text">
          <p class="iaf-notice__title">No se guardó</p>
          <p class="iaf-notice__body">{{ saveError }}</p>
        </div>
      </div>

      <div v-if="confirming === 'save'" class="iaf-notice iaf-notice--warn" role="alert" data-test="confirm-save">
        <p class="iaf-notice__text iaf-notice__title">Este cambio llega a las {{ usedBy.length }} pipelines que la usan.</p>
        <button type="button" class="btn" data-test="confirm-cancel" @click="confirming = null">Cancelar</button>
        <button type="button" class="btn btn--primary" data-test="confirm-ok" @click="save">Confirmar</button>
      </div>
      <div v-else-if="confirming === 'delete'" class="iaf-notice iaf-notice--warn" role="alert" data-test="confirm-delete">
        <p class="iaf-notice__text iaf-notice__title">¿Borrar «{{ draft.name }}»?</p>
        <button type="button" class="btn" data-test="delete-cancel" @click="confirming = null">Cancelar</button>
        <button type="button" class="btn btn--destructive" data-test="delete-ok" @click="remove">Borrar</button>
      </div>
      <div v-else class="cx__actions">
        <span v-if="lacking.length" class="cx__status" data-test="composite-status">Falta: {{ lacking.join(', ') }}</span>
        <button v-if="canDelete" type="button" class="btn btn--destructive" data-test="composite-delete" @click="confirming = 'delete'">Borrar</button>
        <RouterLink :to="list" class="btn">Cancelar</RouterLink>
        <button type="submit" class="btn btn--primary" :disabled="!canSave" data-test="composite-save">{{ saving ? 'Guardando…' : isNew ? 'Crear' : 'Guardar' }}</button>
      </div>
    </form>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.cx { display: flex; flex-direction: column; gap: 1rem; min-width: 0; max-width: 40rem; }
.cx__crumbs { font-size: var(--fs-chrome); color: var(--fg-dim); }
.cx__note { margin: 0; color: var(--fg-dim); }
.cx__err { display: flex; flex-direction: column; gap: 0.25rem; color: var(--danger); }
.cx__err p { margin: 0; overflow-wrap: anywhere; }
.cx__err .btn { align-self: flex-start; }
.cx__form { display: flex; flex-direction: column; gap: 1rem; min-width: 0; }
.cx__card { display: flex; flex-direction: column; gap: 1rem; }
.cx__field { display: flex; flex-direction: column; gap: 0.35rem; min-width: 0; }
.cx__input { font-size: var(--fs-input); }
.cx__h { margin: 0; }
.cx__hint { margin: 0; color: var(--fg-dim); font-size: var(--fs-chrome); }
.cx__used { margin: 0; }
.cx__actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 0.5rem; }
.cx__actions .btn { text-decoration: none; min-height: var(--tap-h); }
.cx__status { flex: 1 1 100%; color: var(--fg-dim); font-size: var(--fs-chrome); }
</style>
