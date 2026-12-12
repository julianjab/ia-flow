<script setup lang="ts">
import { type CanvasStep, HTTP_METHODS } from '@ia-flow/shared';
import { computed } from 'vue';
import PairsEditor from '@/features/canvas/PairsEditor.vue';
import type { ComboOption } from '@/ui/combobox';
import Combobox from '@/ui/Combobox.vue';
import type { TemplateField } from '@/ui/schemaForm';
import TemplateInput from '@/ui/TemplateInput.vue';

// Un paso `http`: la URL (el host escrito, `{{campo}}` después), el método, el body como pares
// clave → valor, las cabeceras plegadas y, si se elige, la fuente de webhook con cuyo secreto el
// runner firma el request. El secreto no pasa por acá: la pipeline sólo nombra la fuente.

type Http = Extract<CanvasStep, { kind: 'http' }>;
const props = defineProps<{ step: Http; fields: readonly TemplateField[]; sources: readonly string[]; idPrefix: string; dt: string }>();
const emit = defineEmits<{ update: [step: Http] }>();

const methods: ComboOption[] = HTTP_METHODS.map((method) => ({ value: method, title: method }));
const NO_SIGN: ComboOption = { value: '', title: 'Sin firma', rest: 'el request va como está' };
const signOptions = computed<ComboOption[]>(() => [NO_SIGN, ...props.sources.map((name) => ({ value: name, title: name }))]);

/** Pone (o quita, con `undefined`) una clave del paso. */
function patch<K extends 'url' | 'method' | 'headers' | 'body' | 'sign'>(key: K, value: Http[K] | undefined) {
  const next: Http = { ...props.step };
  if (value === undefined) delete next[key];
  else next[key] = value as Http[K];
  emit('update', next);
}
const setSign = (source: string) => patch('sign', source ? { source } : undefined);
const headerCount = computed(() => Object.keys(props.step.headers ?? {}).length);
/** Plegadas salvo que el paso ya traiga alguna; después, las abre y cierra quien edita. */
const headersOpen = headerCount.value > 0;
</script>

<template>
  <div class="hs">
    <div class="ff-row">
      <label class="uc-label" :for="`${idPrefix}-url`">URL</label>
      <TemplateInput
        :id="`${idPrefix}-url`"
        :model-value="step.url"
        :fields="fields"
        label="URL"
        placeholder="https://api.acme.dev/leads/{{id}}"
        :data-test="`${dt}-url`"
        @update:model-value="patch('url', $event.trim())"
      />
    </div>
    <div class="ff-row">
      <label class="uc-label" :for="`${idPrefix}-method`">Método</label>
      <Combobox
        :id="`${idPrefix}-method`"
        class="hs__method"
        :options="methods"
        :model-value="step.method"
        label="Método"
        :searchable="false"
        mono
        :data-test="`${dt}-method`"
        @update:model-value="patch('method', $event as Http['method'])"
      />
    </div>
    <div class="ff-row">
      <span class="uc-label">Body</span>
      <PairsEditor
        :model-value="step.body"
        :fields="fields"
        :id-prefix="`${dt}-body`"
        noun="Campo del body"
        @update:model-value="patch('body', $event)"
      />
    </div>
    <details class="ff-more" :open="headersOpen">
      <summary class="hs__summary">Cabeceras{{ headerCount ? ` · ${headerCount}` : '' }}</summary>
      <div class="ff-more-body">
        <PairsEditor
          :model-value="step.headers"
          :fields="fields"
          :id-prefix="`${dt}-headers`"
          noun="Cabecera"
          key-holder="X-Acme-Origen"
          @update:model-value="patch('headers', $event)"
        />
      </div>
    </details>
    <div class="ff-row">
      <label class="uc-label" :for="`${idPrefix}-sign`">Firmar con la fuente…</label>
      <Combobox
        :id="`${idPrefix}-sign`"
        :options="signOptions"
        :model-value="step.sign?.source ?? ''"
        label="Firmar con la fuente"
        empty="Sin firma"
        mono
        :data-test="`${dt}-sign`"
        @update:model-value="setSign"
      />
      <p class="ff-hint">Firma con el secreto guardado de esa fuente; el secreto no se muestra aquí.</p>
    </div>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.hs { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; }
.hs__method { max-width: 12rem; }
.hs__summary { line-height: var(--tap-h); color: var(--fg-mute); font-size: var(--fs-body-sm); }
</style>
