<script setup lang="ts">
import type { CanvasLimits, CanvasPipeline, CatalogAction, CompositeAction, EventTypeInfo, SavedCondition } from '@ia-flow/shared';
import { canvasUseId } from '@ia-flow/shared';
import { computed, onMounted, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import {
  deletePipeline,
  getCatalogActions,
  getCompositeActions,
  getEventTypes,
  getHookSourceNames,
  getPipelines,
  getSavedConditions,
  getSettings,
  savePipeline,
} from '@/features/canvas/api';
import ActiveSwitch from '@/features/canvas/ActiveSwitch.vue';
import CanvasFooter from '@/features/canvas/CanvasFooter.vue';
import DryRunList from '@/features/canvas/DryRunList.vue';
import EmitsPicker from '@/features/canvas/EmitsPicker.vue';
import { type CanvasDraft, missing, newDraft, toDraft, toInput } from '@/features/canvas/draft';
import { DEFAULT_BOT, dryRun } from '@/features/canvas/dryRun';
import { namedOptions, refIssues } from '@/features/canvas/savedRefs';
import EventPicker from '@/features/canvas/EventPicker.vue';
import InputsPicker from '@/features/canvas/InputsPicker.vue';
import KeyPicker from '@/features/canvas/KeyPicker.vue';
import LimitsPicker from '@/features/canvas/LimitsPicker.vue';
import MemoryNotice from '@/features/canvas/MemoryNotice.vue';
import PipelineEvents from '@/features/canvas/PipelineEvents.vue';
import { conditionFields, eventOptions, eventStatus, templateFields } from '@/features/canvas/labels';
import StepList from '@/features/canvas/StepList.vue';
import { leafSteps } from '@/features/canvas/steps';
import ReposPicker from '@/features/canvas/ReposPicker.vue';
import { useEventSchema } from '@/features/canvas/useEventSchema';
import UsesPicker from '@/features/canvas/UsesPicker.vue';
import ConditionRows from '@/ui/ConditionRows.vue';

// Una pipeline del lienzo: su nombre, el evento que la dispara, lo que usa y su `when` (con la
// prueba en seco contra las muestras de ese evento), sus pasos, y si está activa. Se edita una
// copia y se guarda entera; lo que el runner no puede armar vuelve como 422 y se muestra tal cual.

// `bot`: el login del runner para probar «No es eco», si el runner no lo dice.
const props = withDefaults(defineProps<{ installation: string; id: string; bot?: string }>(), { bot: DEFAULT_BOT });
const router = useRouter();

const isNew = computed(() => props.id === 'nueva');
const types = ref<EventTypeInfo[]>([]);
const conditions = ref<SavedCondition[]>([]);
const runnerBot = ref(props.bot);
const actions = ref<CatalogAction[]>([]);
/** Con qué puede correr un agente (el primero, el default) y con qué fuente firmar un request. */
const providers = ref<string[]>([]);
/** Los repos de la instalación: a cuáles se puede acotar (T45). */
const repos = ref<string[]>([]);
const sources = ref<string[]>([]);
/** Las acciones compuestas de la instalación: un paso puede correr una. */
const composites = ref<CompositeAction[]>([]);
const draft = ref<CanvasDraft | null>(null);
const saved = ref('');
const loadError = ref<string | null>(null);
const notFound = ref(false);
/** El runner guarda el lienzo en memoria: se avisa antes de armar nada. */
const inMemory = ref(false);
/** Los topes de la org: lo que hereda la pipeline donde no pone los suyos. */
const orgLimits = ref<CanvasLimits>({});

async function load() {
  loadError.value = null;
  try {
    const [t, c, a, canvas, settings, hooks, comp] = await Promise.all([
      getEventTypes(props.installation),
      getSavedConditions(props.installation),
      getCatalogActions(props.installation),
      getPipelines(props.installation),
      getSettings(props.installation),
      // Sin fuentes (o sin permiso para leerlas) se edita igual: sólo no se ofrece firmar.
      getHookSourceNames(props.installation).catch(() => [] as string[]),
      // Un runner de antes de las compuestas no las sirve: se edita igual, sin ofrecerlas.
      getCompositeActions(props.installation).catch(() => []),
    ]);
    composites.value = comp;
    sources.value = hooks;
    orgLimits.value = settings.limits;
    const pipelines: CanvasPipeline[] = isNew.value ? [] : canvas.pipelines;
    inMemory.value = canvas.inMemory;
    types.value = t;
    conditions.value = c.conditions;
    runnerBot.value = c.bot ?? props.bot;
    actions.value = a.actions;
    providers.value = a.providers;
    repos.value = a.repos;
    const pipeline = pipelines.find((p) => p.id === props.id);
    notFound.value = !isNew.value && !pipeline;
    draft.value = pipeline ? toDraft(pipeline) : isNew.value ? newDraft(c.conditions) : null;
    saved.value = isNew.value ? '' : JSON.stringify(draft.value);
  } catch (err) {
    loadError.value = extractErrorMessage(err);
  }
}
onMounted(load);
watch(() => props.id, load);

// El esquema y las muestras del evento elegido: de ahí salen los campos y la prueba en seco.
const { schema, samples, loading: typeLoading, error: typeError } = useEventSchema(
  () => props.installation,
  () => draft.value?.on,
);

const fields = computed(() => conditionFields(schema.value?.fields ?? [], samples.value));
const variables = computed(() => templateFields(schema.value?.fields ?? [], samples.value));
const typeOptions = computed(() => eventOptions(types.value));
/** Lo que comparten las listas de pasos: el catálogo, los campos del evento y con qué correr. */
const stepProps = computed(() => ({
  actions: actions.value,
  fields: variables.value,
  types: typeOptions.value,
  providers: providers.value,
  sources: sources.value,
  composites: composites.value,
}));
const result = computed(() => (draft.value?.on && schema.value ? dryRun(draft.value, conditions.value, samples.value, runnerBot.value) : null));

const dirty = computed(() => draft.value !== null && JSON.stringify(draft.value) !== saved.value);
const lacking = computed(() => (draft.value ? missing(draft.value, composites.value) : []));
/** Un `ref` a una condición guardada que no se puede expandir rompería la carga: se dice antes. */
const refProblems = computed(() => (draft.value ? refIssues(draft.value.when, conditions.value) : []));
const named = computed(() => namedOptions(conditions.value));
const saving = ref(false);
/** Cuántas veces se guardó: el explorador vuelve a leer después de guardar. */
const savedCount = ref(0);
const saveError = ref<string | null>(null);
const canSave = computed(() => !saving.value && !lacking.value.length && !refProblems.value.length && (dirty.value || isNew.value));
const status = computed(() => {
  if (lacking.value.length) return `Falta: ${lacking.value.join(', ')}`;
  if (refProblems.value.length) return refProblems.value.join(' · ');
  if (isNew.value) return draft.value?.enabled ? 'Se crea activa' : 'Se crea apagada';
  if (dirty.value) return 'Cambios sin guardar';
  return 'Todo guardado';
});

async function save() {
  if (!draft.value) return;
  saving.value = true;
  saveError.value = null;
  try {
    const pipeline = await savePipeline(props.installation, isNew.value ? null : props.id, toInput(draft.value));
    if (isNew.value) await router.replace({ name: 'canvas-pipeline', params: { installation: props.installation, id: pipeline.id } });
    else {
      draft.value = toDraft(pipeline);
      saved.value = JSON.stringify(draft.value);
      savedCount.value++;
    }
  } catch (err) {
    saveError.value = extractErrorMessage(err);
  } finally {
    saving.value = false;
  }
}

/**
 * El switch de una pipeline ya guardada guarda sólo «activa» sobre lo guardado: activarla no
 * espera al «Guardar» (Julián la creyó activa y no lo estaba). Lo demás que se esté editando
 * sigue sin guardar. En una nueva, la activa «Crear».
 */
const savedDraft = computed(() => (saved.value ? (JSON.parse(saved.value) as CanvasDraft) : null));
const toggling = ref(false);
async function setEnabled(on: boolean) {
  if (!draft.value) return;
  const base = savedDraft.value;
  if (isNew.value || !base) {
    draft.value.enabled = on;
    return;
  }
  toggling.value = true;
  saveError.value = null;
  try {
    const pipeline = await savePipeline(props.installation, props.id, toInput({ ...base, enabled: on }));
    const fresh = toDraft(pipeline);
    saved.value = JSON.stringify(fresh);
    draft.value.enabled = fresh.enabled;
    savedCount.value++;
  } catch (err) {
    saveError.value = extractErrorMessage(err);
  } finally {
    toggling.value = false;
  }
}

async function remove() {
  try {
    await deletePipeline(props.installation, props.id);
    await router.push({ name: 'canvas', params: { installation: props.installation } });
  } catch (err) {
    saveError.value = extractErrorMessage(err);
  }
}
const list = computed(() => ({ name: 'canvas', params: { installation: props.installation } }));

/** El estado del evento elegido, en una línea: qué es, de dónde sale y contra qué se prueba. */
const statusLine = computed(() =>
  eventStatus(types.value.find((t) => t.type === draft.value?.on), schema.value, samples.value.length, typeLoading.value),
);

/** «+ Condición» desde el aviso de activar sin condiciones: el mismo botón de la lista. */
const whenBox = ref<HTMLElement | null>(null);
function addCondition() {
  const button = whenBox.value?.querySelector<HTMLButtonElement>('[data-test="add-condition"]');
  button?.click();
  button?.scrollIntoView({ block: 'center' });
}
</script>

<template>
  <div class="ce">
    <nav class="ce__crumbs" aria-label="Ruta"><RouterLink :to="list" class="link">Eventos</RouterLink> / {{ draft?.name || (isNew ? "Nueva" : "") }}</nav>

    <div v-if="loadError" class="ce__err" role="alert">
      <p>✕ {{ loadError }}</p>
      <button type="button" class="btn" @click="load">Reintentar</button>
    </div>
    <p v-else-if="notFound" class="ce__note">Esa pipeline no existe. <RouterLink :to="list" class="link">Volver a los eventos</RouterLink></p>
    <p v-else-if="!draft" class="ce__note">Leyendo la pipeline…</p>

    <form v-if="draft" class="ce__form" @submit.prevent="save">
      <MemoryNotice v-if="inMemory" />
      <section class="iaf-card ce__card">
        <div class="ce__field">
          <label class="uc-label" for="ce-name">Nombre</label>
          <input id="ce-name" v-model="draft.name" class="ff-field ce__input" maxlength="80" placeholder="Responder a un comentario" data-test="canvas-name" />
        </div>
        <ActiveSwitch
          :model-value="draft.enabled"
          :type="(savedDraft ?? draft).on"
          :conditions="(savedDraft ?? draft).when.length"
          :echo="(savedDraft ?? draft).uses.some((use) => canvasUseId(use) === 'not-echo')"
          :busy="toggling"
          :saves="!isNew"
          @update:model-value="setEnabled"
          @add-condition="addCondition"
        />
      </section>

      <section class="iaf-card ce__card" aria-labelledby="ce-when">
        <h2 id="ce-when" class="uc-label ce__h">Cuándo corre</h2>
        <div class="ce__field">
          <EventPicker v-model="draft.on" :types="types" />
          <p class="ce__status" :title="statusLine" data-test="event-status">{{ statusLine }}</p>
          <p v-if="typeError" class="ff-error" role="alert">✕ {{ typeError }}</p>
        </div>
        <ReposPicker v-if="repos.length" :model-value="draft.repos ?? []" :repos="repos" :on="draft.on" @update:model-value="draft.repos = $event" />
        <UsesPicker v-if="conditions.length" v-model="draft.uses" :conditions="conditions" :bot="runnerBot" />
        <div ref="whenBox" class="ce__field">
          <span class="uc-label">Si además</span>
          <ConditionRows :conditions="draft.when" :fields="fields" :named="named" @update="draft.when = $event as CanvasDraft['when']" />
        </div>
        <DryRunList v-if="samples.length" :result="result" :loading="typeLoading" data-test="dry-run" />
      </section>

      <section class="iaf-card ce__card" aria-labelledby="ce-steps">
        <h2 id="ce-steps" class="uc-label ce__h">Qué hace</h2>
        <InputsPicker v-model="draft.inputs" :fields="fields" />
        <StepList v-bind="stepProps" :steps="draft.steps" @update="draft.steps = $event" />
        <h3 class="uc-label ce__h" data-test="on-error-title">Si un paso falla</h3>
        <StepList v-bind="stepProps" exit="error" leaf :steps="draft.on_error" @update="draft.on_error = leafSteps($event)" />
        <EmitsPicker v-model="draft.emits" :steps="[...draft.steps, ...draft.on_error]" />
        <KeyPicker v-model="draft.key" v-model:max-runs="draft.max_runs" :fields="fields" />
        <LimitsPicker v-model="draft.limits" :org="orgLimits" id-prefix="pipeline" />
      </section>

      <section v-if="!isNew" class="iaf-card ce__card" aria-labelledby="ce-events" data-test="pipeline-events">
        <h2 id="ce-events" class="uc-label ce__h">Lo que llegó</h2>
        <PipelineEvents :installation="installation" :id="id" :reload-key="savedCount" />
      </section>

      <div v-if="saveError" class="iaf-notice iaf-notice--bad" role="alert" data-test="save-error">
        <div class="iaf-notice__text">
          <p class="iaf-notice__title">No se guardó</p>
          <p class="iaf-notice__body">{{ saveError }} → Corrige lo que dice y guarda de nuevo.</p>
        </div>
      </div>

      <CanvasFooter :status="status" :can-save="canSave" :saving="saving" :is-new="isNew" :name="draft.name" :back="list" @remove="remove" />
    </form>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
/* El ancho de lectura del DS (`--flow-max`): un formulario no se estira a la pantalla. */
.ce { display: flex; flex-direction: column; gap: 1rem; min-width: 0; max-width: 40rem; }
.ce__crumbs { font-size: var(--fs-chrome); color: var(--fg-dim); }
.ce__note { margin: 0; color: var(--fg-dim); }
.ce__err { display: flex; flex-direction: column; gap: 0.25rem; color: var(--danger); }
.ce__err p { margin: 0; overflow-wrap: anywhere; }
.ce__err .btn { align-self: flex-start; }
.ce__form { display: flex; flex-direction: column; gap: 1rem; min-width: 0; }
.ce__card { display: flex; flex-direction: column; gap: 1rem; }
.ce__field { display: flex; flex-direction: column; gap: 0.35rem; min-width: 0; }
.ce__input { font-size: var(--fs-input); }
.ce__h { margin: 0; }
/* Una sola línea de estado junto al evento: lo que no entra, se corta. */
.ce__status { margin: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--fg-dim); font-size: var(--fs-chrome); }
</style>
