<script setup lang="ts">
import type { CanvasStep, CatalogAction } from '@ia-flow/shared';
import { computed, ref } from 'vue';
import { actionOptions } from '@/features/canvas/labels';
import type { ComboOption } from '@/ui/combobox';
import Combobox from '@/ui/Combobox.vue';
import type { TemplateField } from '@/ui/schemaForm';
import SchemaForm from '@/ui/SchemaForm.vue';

// Los pasos, en orden: cada uno corre una acción del catálogo del runner (con su input armado de
// su JSON Schema, y plantillas `{{campo}}` sobre el evento) o emite otro evento. Las acciones del
// agente no se ofrecen; las que sirven con un crudo van arriba (`actionOptions`).

const props = defineProps<{ steps: CanvasStep[]; actions: CatalogAction[]; fields: readonly TemplateField[]; types?: readonly ComboOption[] }>();
const emit = defineEmits<{ update: [steps: CanvasStep[]] }>();

/** El payload de un `emit` se escribe como JSON; lo que no se lee queda acá con su error. */
const payloadDraft = ref<Record<number, { text: string; error: string | null }>>({});

const actionOf = (id: string) => props.actions.find((action) => action.id === id);
const options = computed(() => actionOptions(props.actions));
const firstAction = () => options.value[0]?.value ?? '';

function set(index: number, step: CanvasStep | null) {
  const copy = [...props.steps];
  if (step) copy.splice(index, 1, step);
  else {
    copy.splice(index, 1);
    payloadDraft.value = {};
  }
  emit('update', copy);
}
function setKind(index: number, kind: CanvasStep['kind']) {
  if (props.steps[index]?.kind === kind) return;
  set(index, kind === 'action' ? { kind: 'action', action: firstAction(), with: {} } : { kind: 'emit', type: '' });
}
function add() {
  emit('update', [...props.steps, { kind: 'action', action: firstAction(), with: {} }]);
}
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
const value = (event: Event) => (event.target as HTMLInputElement).value;
</script>

<template>
  <ol class="sl">
    <li v-for="(step, index) in steps" :key="index" class="sl__step" :data-test="`step-${index}`">
      <div class="sl__head">
        <span class="sl__n">{{ index + 1 }}</span>
        <div class="seg sl__seg" role="group" :aria-label="`Qué hace el paso ${index + 1}`">
          <button type="button" class="seg__btn sl__kind" :aria-pressed="step.kind === 'action'" @click="setKind(index, 'action')">Acción</button>
          <button type="button" class="seg__btn sl__kind" :aria-pressed="step.kind === 'emit'" :data-test="`step-${index}-emit`" @click="setKind(index, 'emit')">Emitir evento</button>
        </div>
        <button type="button" class="ff-drop" :aria-label="`Quitar el paso ${index + 1}`" @click="set(index, null)">✕</button>
      </div>

      <template v-if="step.kind === 'action'">
        <div class="ff-row">
          <label class="uc-label" :for="`sl-action-${index}`">Acción</label>
          <Combobox
            :id="`sl-action-${index}`"
            :options="options"
            :model-value="step.action"
            label="Acción"
            placeholder="Buscar: comentar, label, slack…"
            empty="— elegí una —"
            mono
            :data-test="`step-${index}-action`"
            @update:model-value="set(index, { kind: 'action', action: $event, with: {} })"
          />
          <p v-if="actionOf(step.action)" class="ff-hint">{{ actionOf(step.action)?.description }}</p>
        </div>
        <SchemaForm
          v-if="actionOf(step.action)"
          :id-prefix="`sl-${index}`"
          :schema="actionOf(step.action)?.input ?? {}"
          :model-value="step.with ?? {}"
          :fields="fields"
          @update:model-value="set(index, { ...step, with: $event })"
        />
      </template>

      <template v-else>
        <div class="ff-row">
          <label class="uc-label" :for="`sl-type-${index}`">Tipo del evento</label>
          <Combobox
            :id="`sl-type-${index}`"
            :options="types ?? []"
            :model-value="step.type"
            label="Tipo del evento"
            placeholder="mi-org.algo_paso"
            empty="— escribí el tipo —"
            mono
            free
            @update:model-value="set(index, { ...step, type: $event.trim() })"
          />
        </div>
        <div class="ff-row">
          <label class="uc-label" :for="`sl-payload-${index}`">Payload</label>
          <textarea
            :id="`sl-payload-${index}`"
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
    </li>
    <li>
      <button type="button" class="ff-add" data-test="add-step" @click="add">+ Paso</button>
    </li>
  </ol>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.sl { display: flex; flex-direction: column; gap: 0.75rem; margin: 0; padding: 0; list-style: none; min-width: 0; }
.sl__step { display: flex; flex-direction: column; gap: 0.6rem; min-width: 0; padding: 0.75rem; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel-alt); }
.sl__head { display: flex; align-items: center; gap: 0.5rem; min-width: 0; }
.sl__n { flex: none; width: 1.5rem; color: var(--fg-dim); font-size: var(--fs-chrome); font-variant-numeric: tabular-nums; }
.sl__seg { flex: 1 1 auto; max-width: 20rem; }
.sl__kind { min-height: var(--tap-h); }
.sl__head > .ff-drop { margin-left: auto; }
.sl__input { font-size: var(--fs-input); }
</style>
