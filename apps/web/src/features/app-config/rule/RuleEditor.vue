<script setup lang="ts">
import type { EventFieldInfo } from '@ia-flow/shared';
import { computed, nextTick, ref } from 'vue';
import { useRoute } from 'vue-router';
import { provideConditionContext } from '../blocks/conditionContext';
import PeekYaml from '../blocks/PeekYaml.vue';
import type { Step } from '../model/steps';
import { type FlowDoc, useRuleStore } from '../ruleStore';
import { useAppConfigStore } from '../store';
import DoBlock from './DoBlock.vue';
import OnlyIfBlock from './OnlyIfBlock.vue';
import PolicyBlock from './PolicyBlock.vue';
import ProblemList from './ProblemList.vue';
import SaveSheet from './SaveSheet.vue';
import TryPanel from './TryPanel.vue';
import WhenBlock from './WhenBlock.vue';

// Una regla: nombre, Cuándo, Sólo si e IA decide, Haz, Topes y Probar, con «Guardar…» al pie
// (abre 7 · Guardar). Cada bloque edita su parte del documento; lo que la App no edita (rutas
// viejas, filtros de conteo) se conserva. Sin `can_admin`, todo se lee y nada se guarda.

const props = defineProps<{ runsIn: string }>();
const emit = defineEmits<{ saved: [id: string] }>();

const app = useAppConfigStore();
const rules = useRuleStore();

const doc = computed(() => rules.draft as FlowDoc);
const readOnly = computed(() => !app.canAdmin);

function patch(changes: Record<string, unknown>) {
  const next: Record<string, unknown> = { ...doc.value };
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  rules.draft = next as FlowDoc;
}

/** Los datos que «Sólo si» puede mirar: los de los avisos elegidos, sin repetir. */
const fields = computed<EventFieldInfo[]>(() => {
  const seen = new Map<string, EventFieldInfo>();
  for (const type of doc.value.on) {
    const info = rules.events?.find((e) => e.type === type);
    for (const f of info?.fields ?? []) if (!seen.has(f.path)) seen.set(f.path, f);
  }
  return [...seen.values()];
});

provideConditionContext({ fields, saved: computed(() => rules.conditions) });

const problemsHere = computed(() => rules.problems.filter((p) => p.severity === 'error'));
const warnings = computed(() => rules.problems.filter((p) => p.severity === 'warning'));
const saving = ref(false);
const route = useRoute();
const stepTo = (index: number) => ({ name: 'app-step', params: { ...route.params, step: String(index + 1) } });

function saved(id: string) {
  saving.value = false;
  emit('saved', id);
}

/** «Ir al paso»: cierra la hoja y lleva el foco a la tarjeta del paso. */
async function go(anchor: string) {
  saving.value = false;
  await nextTick();
  const target = document.getElementById(anchor);
  target?.scrollIntoView({ block: 'center' });
  target?.focus();
}

async function reopen() {
  saving.value = false;
  await rules.open(doc.value.id);
}

/** «Guardar como…» de Topes: se guardan con nombre y la regla pasa a nombrarlos. */
async function savePolicy(id: string, policy: Record<string, unknown>) {
  if (!(await rules.savePolicy(id, policy))) return;
  patch({ policy: id, ...Object.fromEntries(Object.keys(policy).map((k) => [k, undefined])) });
}
</script>

<template>
  <form class="rule ff-col" @submit.prevent="saving = true">
    <fieldset class="rule__body" :disabled="readOnly">
      <label class="ff-row">
        <span class="uc-label">Nombre</span>
        <input
          class="ff-field"
          type="text"
          :value="doc.name ?? ''"
          placeholder="Al llegar: revisar"
          data-test="rule-name"
          @input="patch({ name: ($event.target as HTMLInputElement).value || undefined })"
        />
      </label>
      <p class="rule__runs">Corre en <span class="mono">{{ props.runsIn }}</span></p>

      <WhenBlock
        :on="doc.on"
        :events="rules.events"
        :samples="rules.samples"
        :disabled="readOnly"
        @update="(on) => patch({ on })"
        @need-samples="rules.loadSamples"
      />
      <OnlyIfBlock
        :when="doc.when as unknown[] | undefined"
        :when-text="doc.whenText"
        :fields="fields"
        :saved="rules.conditions"
        :disabled="readOnly"
        @update-when="(when) => patch({ when })"
        @update-when-text="(whenText) => patch({ whenText })"
      />
      <DoBlock
        :steps="doc.do as Step[]"
        :outcomes="doc.outcomes as Record<string, unknown> | undefined"
        :agents="rules.agents"
        :actions="rules.actions"
        :exits="rules.exits"
        :disabled="readOnly"
        :step-to="stepTo"
        @update-steps="(steps) => patch({ do: steps })"
        @update-outcomes="(outcomes) => patch({ outcomes })"
        @need-exits="rules.loadExits"
      />
      <PolicyBlock
        :doc="doc"
        :policies="rules.policies"
        :agents="rules.agents"
        :actions="rules.actions"
        :disabled="readOnly"
        @patch="patch"
        @save-as="savePolicy"
      />
    </fieldset>
    <TryPanel />

    <PeekYaml :value="doc" label="La regla en YAML" />

    <p v-if="rules.error && !saving" class="ff-error" role="alert">✕ {{ rules.error }}</p>
    <ProblemList v-if="!saving" :problems="problemsHere" @go="go" />
    <ul v-if="warnings.length > 0" class="rule__warnings">
      <li v-for="(p, i) in warnings" :key="i">{{ p.message }}</li>
    </ul>

    <footer v-if="!readOnly" class="rule__foot">
      <span class="rule__state">{{ rules.dirty ? 'Sin guardar' : 'Sin cambios' }}</span>
      <button type="submit" class="btn btn--primary" :disabled="!rules.dirty" data-test="save">Guardar…</button>
    </footer>
    <SaveSheet :open="saving" @close="saving = false" @saved="saved" @go="go" @reopen="reopen" />
  </form>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.rule {
  gap: 0.75rem;
}
.rule__body {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.rule__body .ff-field {
  min-height: var(--tap-h);
}
.rule__runs {
  margin: 0;
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.rule__warnings {
  margin: 0;
  padding-left: 1rem;
  color: var(--warn);
  font-size: var(--fs-body-sm);
}
.rule__foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.75rem;
  /* Abajo, el alto del botón flotante del asistente: al final de la página no tapa Guardar. */
  padding: 0.5rem 0 calc(var(--tap-h-lg) * 1.15 + 1.5rem);
  border-top: 1px solid var(--border);
}
.rule__state {
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.rule__foot .btn {
  min-height: var(--tap-h-lg);
}
</style>
