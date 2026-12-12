<script setup lang="ts">
import type { CanvasStep, CatalogAction, CompositeAction } from '@ia-flow/shared';
import { computed, nextTick, ref } from 'vue';
import AgentStep from '@/features/canvas/AgentStep.vue';
import CompositeStep from '@/features/canvas/CompositeStep.vue';
import HttpStep from '@/features/canvas/HttpStep.vue';
import { actionOptions } from '@/features/canvas/labels';
import { KINDS, type StepKind, blank, kindsFor, leafSteps, title } from '@/features/canvas/steps';
import type { ComboOption } from '@/ui/combobox';
import Combobox from '@/ui/Combobox.vue';
import type { TemplateField } from '@/ui/schemaForm';
import MoreMenu, { type MenuItem } from '@/ui/MoreMenu.vue';
import SchemaForm from '@/ui/SchemaForm.vue';

// Los pasos de una salida, en orden: cada uno corre una acción del catálogo del runner (con su
// input armado de su JSON Schema, y plantillas `{{campo}}` sobre el evento), un agente con sus
// salidas, un request HTTP, emite otro evento, anota una entrada en «Lo que llegó» o ignora el
// evento dejándolo dicho. Las acciones del agente no se ofrecen; las que sirven con un crudo van
// arriba (`actionOptions`). `exit` es la salida: «ok» (los pasos) o «error» (lo que corre si uno
// falla). `leaf`: la lista de `on_error` o de una salida de un agente, donde no va otro agente.
// `scope` distingue los ids de una lista anidada (los pasos de una salida). `composites`: las
// acciones compuestas de la instalación; sin ninguna (o dentro de una compuesta) no se ofrecen.

const props = withDefaults(
  defineProps<{
    steps: CanvasStep[];
    actions: CatalogAction[];
    fields: readonly TemplateField[];
    types?: readonly ComboOption[];
    providers?: readonly string[];
    sources?: readonly string[];
    composites?: readonly CompositeAction[];
    exit?: 'ok' | 'error';
    leaf?: boolean;
    scope?: string;
  }>(),
  { exit: 'ok', types: () => [], providers: () => [], sources: () => [], composites: () => [], leaf: false, scope: undefined },
);
const emit = defineEmits<{ update: [steps: CanvasStep[]] }>();

/** El payload de un `emit` se escribe como JSON; lo que no se lee queda acá con su error. */
const payloadDraft = ref<Record<number, { text: string; error: string | null }>>({});

const actionOf = (id: string) => props.actions.find((action) => action.id === id);
const options = computed(() => actionOptions(props.actions));

function set(index: number, step: CanvasStep | null) {
  const copy = [...props.steps];
  if (step) copy.splice(index, 1, step);
  else {
    copy.splice(index, 1);
    payloadDraft.value = {};
  }
  emit('update', copy);
}
const root = ref<HTMLElement | null>(null);
/** Lo primero que hay que completar en el paso `index`: abre su combobox o enfoca su texto. */
async function focusStep(index: number) {
  await nextTick();
  const node = root.value?.querySelector(`[data-test="${dt.value}${index}"]`);
  const target = node?.querySelector<HTMLElement>('[aria-label="Acción"], [aria-label="Acción compuesta"], [aria-label="Tipo del evento"], input, textarea');
  if (target?.tagName === 'BUTTON') target.click();
  else target?.focus();
}
function setKind(index: number, kind: StepKind) {
  if (props.steps[index]?.kind === kind) return;
  set(index, blank(kind));
  void focusStep(index);
}
function add() {
  emit('update', [...props.steps, blank(props.exit === 'error' ? 'log' : 'action')]);
  void focusStep(props.steps.length);
}
/** Los ids y `data-test` de cada lista: la de «ok», la de «error» y las de cada salida conviven. */
const pre = computed(() => (props.scope ? `sl-${props.scope}` : props.exit === 'ok' ? 'sl' : 'sl-error'));
const dt = computed(() => (props.scope ? `${props.scope}-step-` : props.exit === 'ok' ? 'step-' : 'error-step-'));
const addTest = computed(() => (props.scope ? `${props.scope}-add-step` : props.exit === 'ok' ? 'add-step' : 'add-error-step'));
function payloadText(index: number, step: Extract<CanvasStep, { kind: 'emit' }>) {
  return payloadDraft.value[index]?.text ?? (step.payload ? JSON.stringify(step.payload, null, 2) : '');
}
function setPayload(index: number, step: Extract<CanvasStep, { kind: 'emit' }>, text: string) {
  if (!text.trim()) {
    payloadDraft.value[index] = { text, error: null };
    const { payload: _payload, ...rest } = step;
    return set(index, rest);
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('tiene que ser un objeto');
    payloadDraft.value[index] = { text, error: null };
    set(index, { ...step, payload: parsed as Record<string, unknown> });
  } catch (error) {
    payloadDraft.value[index] = { text, error: `No es un objeto JSON: ${(error as Error).message}` };
  }
}
function move(index: number, by: number) {
  const copy = [...props.steps];
  const [step] = copy.splice(index, 1);
  if (step) copy.splice(index + by, 0, step);
  payloadDraft.value = {};
  emit('update', copy);
}
const menu = (index: number): MenuItem[] => [
  ...kindsFor(props.leaf, props.composites.length > 0)
    .filter((kind) => kind !== props.steps[index]?.kind)
    .map((kind) => ({ id: `kind:${kind}`, label: KINDS[kind].menu })),
  { id: 'up', label: 'Subir', disabled: index === 0 },
  { id: 'down', label: 'Bajar', disabled: index === props.steps.length - 1 },
  { id: 'remove', label: 'Quitar el paso', danger: true },
];
function onMenu(index: number, id: string) {
  if (id.startsWith('kind:')) setKind(index, id.slice('kind:'.length) as StepKind);
  else if (id === 'up') move(index, -1);
  else if (id === 'down') move(index, 1);
  else if (id === 'remove') set(index, null);
}
const value = (event: Event) => (event.target as HTMLInputElement).value;
/** Los pasos de la salida `e` del agente del paso `index`: otra lista, en modo hoja. */
const exitScope = (index: number, e: number) => `${dt.value}${index}-exit-${e}`;
</script>

<template>
  <ol ref="root" class="sl">
    <li v-for="(step, index) in steps" :key="index" class="sl__step" :data-test="`${dt}${index}`">
      <span v-if="index > 0" class="sl__arrow" aria-hidden="true">↓</span>
      <div class="sl__node">
      <div class="sl__head">
        <span class="iaf-chip" :class="step.kind === 'action' ? 'iaf-chip--accent' : 'iaf-chip--neutral'">{{ KINDS[step.kind].chip }}</span>
        <span class="sl__name">{{ title(step, exit) || '—' }}</span>
        <MoreMenu :label="`Más del paso ${index + 1}`" :items="menu(index)" :data-test="`${dt}${index}-more`" @pick="onMenu(index, $event)" />
      </div>

      <template v-if="step.kind === 'action'">
        <div class="ff-row">
          <label class="uc-label" :for="`${pre}-action-${index}`">Acción</label>
          <Combobox
            :id="`${pre}-action-${index}`"
            :options="options"
            :model-value="step.action"
            label="Acción"
            placeholder="Buscar: comentar, label, slack…"
            empty="Elige una acción…"
            mono
            :data-test="`${dt}${index}-action`"
            @update:model-value="set(index, { kind: 'action', action: $event, with: {} })"
          />
          <p v-if="actionOf(step.action)" class="ff-hint">{{ actionOf(step.action)?.description }}</p>
        </div>
        <SchemaForm
          v-if="actionOf(step.action)"
          :id-prefix="`${pre}-${index}`"
          :schema="actionOf(step.action)?.input ?? {}"
          :model-value="step.with ?? {}"
          :fields="fields"
          @update:model-value="set(index, { ...step, with: $event })"
        />
      </template>

      <div v-else-if="step.kind === 'log'" class="ff-row">
        <label class="uc-label" :for="`${pre}-log-${index}`">Texto</label>
        <input
          :id="`${pre}-log-${index}`"
          class="ff-field sl__input"
          placeholder="pong para {{actor}}"
          :value="step.text"
          :data-test="`${dt}${index}-log`"
          @change="set(index, { kind: 'log', text: value($event) })"
        />
        <p class="ff-hint">Queda en «Lo que llegó» junto al evento; acepta <code v-pre>{{campo}}</code>.</p>
      </div>

      <HttpStep
        v-else-if="step.kind === 'http'"
        :step="step"
        :fields="fields"
        :sources="sources"
        :id-prefix="`${pre}-http-${index}`"
        :dt="`${dt}${index}`"
        @update="set(index, $event)"
      />

      <AgentStep
        v-else-if="step.kind === 'agent'"
        :step="step"
        :providers="providers"
        :id-prefix="`${pre}-agent-${index}`"
        :dt="`${dt}${index}`"
        @update="set(index, $event)"
      >
        <template #exit="{ exit: out, index: e, update }">
          <StepList
            leaf
            :scope="exitScope(index, e)"
            :steps="out.steps"
            :actions="actions"
            :fields="fields"
            :types="types"
            :sources="sources"
            :composites="composites"
            @update="update(leafSteps($event))"
          />
        </template>
      </AgentStep>

      <CompositeStep
        v-else-if="step.kind === 'composite'"
        :step="step"
        :composites="composites"
        :id-prefix="`${pre}-composite-${index}`"
        :dt="`${dt}${index}`"
        @update="set(index, $event)"
      />

      <p v-else-if="step.kind === 'ignore'" class="ff-hint">No hace nada; en «Lo que llegó» queda «ignorado por {{ exit }}».</p>

      <template v-else>
        <div class="ff-row">
          <label class="uc-label" :for="`${pre}-type-${index}`">Tipo del evento</label>
          <Combobox
            :id="`${pre}-type-${index}`"
            :options="types ?? []"
            :model-value="step.type"
            label="Tipo del evento"
            placeholder="mi-org.algo_paso"
            empty="Escribe el tipo…"
            mono
            free
            @update:model-value="set(index, { ...step, type: $event.trim() })"
          />
        </div>
        <div class="ff-row">
          <label class="uc-label" :for="`${pre}-payload-${index}`">Payload</label>
          <textarea
            :id="`${pre}-payload-${index}`"
            class="ff-field ff-textarea ff-mono sl__input"
            :class="{ 'ff-field--error': payloadDraft[index]?.error }"
            rows="3"
            placeholder="— vacío —"
            :value="payloadText(index, step)"
            @change="setPayload(index, step, value($event))"
          />
          <p v-if="payloadDraft[index]?.error" class="ff-error">{{ payloadDraft[index]?.error }}</p>
          <p v-else class="ff-hint">Un objeto JSON; los textos aceptan <code v-pre>{{campo}}</code> del evento.</p>
        </div>
      </template>
      </div>
    </li>
    <li>
      <button type="button" class="ff-add" :data-test="addTest" @click="add">{{ exit === 'ok' ? '+ Paso' : '+ Qué hacer si falla' }}</button>
    </li>
  </ol>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
/* Cada paso es un «node» del prototipo: chip de tipo y nombre en mono arriba, su control abajo;
   entre pasos, una flecha. */
.sl { display: flex; flex-direction: column; gap: 0.25rem; margin: 0; padding: 0; list-style: none; min-width: 0; }
.sl__step { display: flex; flex-direction: column; align-items: stretch; gap: 0.25rem; min-width: 0; }
.sl__arrow { align-self: center; color: var(--fg-dim); font-family: var(--font-mono); line-height: 1; }
.sl__node { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; padding: 0.75rem; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); }
.sl__head { display: flex; align-items: center; gap: 0.5rem; min-width: 0; }
.sl__name { flex: 1 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-family: var(--font-mono); font-size: var(--fs-body-sm); font-weight: 700; }
.sl__input { font-size: var(--fs-input); }
.sl > li:last-child { margin-top: 0.5rem; }
</style>
