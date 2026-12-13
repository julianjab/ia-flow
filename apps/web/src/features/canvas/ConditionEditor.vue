<script setup lang="ts">
import type { ConditionRow } from '@ia-flow/rules';
import type { ConditionParam, SavedCondition, SavedConditionUsage } from '@ia-flow/shared';
import { computed, onMounted, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { extractErrorMessage } from '@/composables/extractErrorMessage';
import { deleteCondition, getSavedConditions, saveCondition } from '@/features/canvas/api';
import { paramFields } from '@/features/canvas/labels';
import { namedOptions, refIssues } from '@/features/canvas/savedRefs';
import ParamsEditor from '@/features/canvas/ParamsEditor.vue';
import ConditionRows from '@/ui/ConditionRows.vue';

// Crear o editar una condición guardada (`id` = `nueva` para crear): nombre, descripción,
// parámetros y su `when`. Los campos del evento no se conocen aquí: la ruta se escribe; el valor
// ofrece los parámetros (`{{params.nombre}}`) al escribir `{{`. Si ya la
// usan pipelines, guardar pide confirmar en la misma pantalla; borrar, sólo las no sembradas.

const props = defineProps<{ installation: string; id: string }>();
const router = useRouter();

const PARAM_EXAMPLE = '{{params.nombre}}';
const isNew = computed(() => props.id === 'nueva');
const list = computed(() => ({ name: 'canvas', params: { installation: props.installation } }));

interface Draft { id: string; name: string; description: string; when: ConditionRow[]; params: ConditionParam[] }

const existing = ref<SavedConditionUsage | null>(null);
const others = ref<SavedConditionUsage[]>([]);
const draft = ref<Draft | null>(null);
const loadError = ref<string | null>(null);
const notFound = ref(false);
const saveError = ref<string | null>(null);
const saving = ref(false);
const confirming = ref<'save' | 'delete' | null>(null);

const usedBy = computed(() => existing.value?.used_by ?? []);
const usedText = computed(() => `Se usa en ${usedBy.value.length} ${usedBy.value.length === 1 ? 'pipeline' : 'pipelines'}: ${usedBy.value.map((p) => p.name).join(', ')}`);
const canDelete = computed(() => !isNew.value && existing.value !== null && !existing.value.seeded);

const lacking = computed(() => {
  const d = draft.value;
  if (!d) return [];
  const missing: string[] = [];
  if (isNew.value && !d.id.trim()) missing.push('el id');
  if (!d.name.trim()) missing.push('el nombre');
  if (!d.when.length || d.when.some((row) => 'field' in row && !row.field)) missing.push('una condición con su campo');
  if (d.params.some((param) => !param.name.trim() || !param.label.trim())) missing.push('nombre y etiqueta de cada parámetro');
  return missing;
});
/** Las otras que su `when` puede usar por `ref`, y lo que rompería la carga (ciclos incluidos). */
const named = computed(() => namedOptions(others.value, props.id));
const refProblems = computed(() => (draft.value ? refIssues(draft.value.when, others.value, draft.value.id || props.id) : []));
const canSave = computed(() => !saving.value && !lacking.value.length && !refProblems.value.length);
const valueFields = computed(() => paramFields(draft.value?.params ?? []));

async function load() {
  loadError.value = null;
  notFound.value = false;
  try {
    const { conditions } = await getSavedConditions(props.installation);
    others.value = conditions;
    if (isNew.value) {
      existing.value = null;
      draft.value = { id: '', name: '', description: '', when: [], params: [] };
      return;
    }
    const found = conditions.find((c) => c.id === props.id) ?? null;
    existing.value = found;
    notFound.value = !found;
    draft.value = found ? toDraft(found) : null;
  } catch (err) {
    loadError.value = extractErrorMessage(err);
  }
}
const toDraft = (c: SavedCondition): Draft => ({
  id: c.id,
  name: c.name,
  description: c.description,
  when: structuredClone(c.when) as ConditionRow[],
  params: structuredClone(c.params),
});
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
    await saveCondition(props.installation, { ...draft.value, id: draft.value.id.trim(), name: draft.value.name.trim(), when: draft.value.when as SavedCondition['when'] }, !isNew.value);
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
    await deleteCondition(props.installation, props.id);
    await router.push(list.value);
  } catch (err) {
    saveError.value = extractErrorMessage(err);
  }
}
</script>

<template>
  <div class="co">
    <nav class="co__crumbs" aria-label="Ruta"><RouterLink :to="list" class="link">Eventos</RouterLink> / {{ draft?.name || (isNew ? 'Nueva condición' : '') }}</nav>

    <div v-if="loadError" class="co__err" role="alert">
      <p>✕ {{ loadError }}</p>
      <button type="button" class="btn" @click="load">Reintentar</button>
    </div>
    <p v-else-if="notFound" class="co__note">Esa condición no existe. <RouterLink :to="list" class="link">Volver a los eventos</RouterLink></p>
    <p v-else-if="!draft" class="co__note">Leyendo la condición…</p>

    <form v-if="draft" class="co__form" @submit.prevent="onSubmit">
      <p v-if="usedBy.length" class="iaf-notice iaf-notice--info co__used" data-test="used-by">{{ usedText }}</p>

      <section class="iaf-card co__card">
        <div class="co__field">
          <label class="uc-label" for="co-id">Id</label>
          <input id="co-id" v-model="draft.id" class="ff-field co__input" :disabled="!isNew" placeholder="pais-en" data-test="condition-id" />
          <p v-if="isNew" class="co__hint">Minúsculas, dígitos y guiones. No cambia después.</p>
        </div>
        <div class="co__field">
          <label class="uc-label" for="co-name">Nombre</label>
          <input id="co-name" v-model="draft.name" class="ff-field co__input" maxlength="80" placeholder="País en la lista" data-test="condition-name" />
        </div>
        <div class="co__field">
          <label class="uc-label" for="co-desc">Descripción</label>
          <textarea id="co-desc" v-model="draft.description" class="ff-field ff-textarea co__input" rows="2" data-test="condition-description" />
        </div>
        <p v-for="caveat in existing?.caveats ?? []" :key="caveat" class="co__caveat" data-test="caveat">
          <span class="iaf-tag">Límite</span> <span>{{ caveat }}</span>
        </p>
      </section>

      <section class="iaf-card co__card" aria-labelledby="co-params">
        <h2 id="co-params" class="uc-label co__h">Parámetros</h2>
        <p class="co__hint">Cada pipeline que la use da sus valores; el <code>when</code> los lee como <code v-text="PARAM_EXAMPLE"></code>.</p>
        <ParamsEditor v-model="draft.params" />
      </section>

      <section class="iaf-card co__card" aria-labelledby="co-when">
        <h2 id="co-when" class="uc-label co__h">Se cumple si</h2>
        <ConditionRows :conditions="draft.when" :fields="[]" :value-fields="valueFields" :named="named" @update="draft.when = $event" />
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
      <div v-else class="co__actions">
        <span v-if="lacking.length" class="co__status" data-test="condition-status">Falta: {{ lacking.join(', ') }}</span>
        <span v-else-if="refProblems.length" class="co__status" data-test="condition-status">{{ refProblems.join(' · ') }}</span>
        <button v-if="canDelete" type="button" class="btn btn--destructive" data-test="condition-delete" @click="confirming = 'delete'">Borrar</button>
        <RouterLink :to="list" class="btn">Cancelar</RouterLink>
        <button type="submit" class="btn btn--primary" :disabled="!canSave" data-test="condition-save">{{ saving ? 'Guardando…' : isNew ? 'Crear' : 'Guardar' }}</button>
      </div>
    </form>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.co { display: flex; flex-direction: column; gap: 1rem; min-width: 0; max-width: 40rem; }
.co__crumbs { font-size: var(--fs-chrome); color: var(--fg-dim); }
.co__note { margin: 0; color: var(--fg-dim); }
.co__err { display: flex; flex-direction: column; gap: 0.25rem; color: var(--danger); }
.co__err p { margin: 0; overflow-wrap: anywhere; }
.co__err .btn { align-self: flex-start; }
.co__form { display: flex; flex-direction: column; gap: 1rem; min-width: 0; }
.co__card { display: flex; flex-direction: column; gap: 1rem; }
.co__field { display: flex; flex-direction: column; gap: 0.35rem; min-width: 0; }
.co__input { font-size: var(--fs-input); }
.co__h { margin: 0; }
.co__hint { margin: 0; color: var(--fg-dim); font-size: var(--fs-chrome); }
.co__caveat { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5ch; margin: 0; color: var(--fg-dim); font-size: var(--fs-body-sm); }
.co__used { margin: 0; }
.co__actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 0.5rem; }
.co__actions .btn { text-decoration: none; min-height: var(--tap-h); }
.co__status { flex: 1 1 100%; color: var(--fg-dim); font-size: var(--fs-chrome); }
</style>
