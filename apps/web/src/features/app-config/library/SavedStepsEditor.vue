<script setup lang="ts">
import type { ActionInfo } from '@ia-flow/shared';
import { computed, ref } from 'vue';
import BlockCard from '../blocks/BlockCard.vue';
import StepChain from '../blocks/StepChain.vue';
import type { Step } from '../model/steps';
import { slugOf } from '../ruleStore';

// Unos pasos guardados (`steps/<id>`, compuesto A): Nombre, Para leerlos y la cadena de pasos.
// Desde «+ Paso» de una regla se insertan como copia: cambiarlos acá no cambia las reglas que ya
// los copiaron. Abiertos desde la biblioteca, se editan los que están; su id no cambia.

const props = defineProps<{
  /** Los que se editan; sin esto, unos nuevos. */
  doc?: Record<string, unknown>;
  taken: string[];
  agents: string[];
  actions: ActionInfo[] | null;
  disabled?: boolean;
}>();
const emit = defineEmits<{ save: [id: string, doc: Record<string, unknown>]; cancel: [] }>();

const editing = computed(() => typeof props.doc?.id === 'string');
const name = ref(
  typeof props.doc?.name === 'string' ? props.doc.name : typeof props.doc?.id === 'string' ? props.doc.id : '',
);
const description = ref(typeof props.doc?.description === 'string' ? props.doc.description : '');
const steps = ref<Step[]>(Array.isArray(props.doc?.steps) ? (props.doc.steps as Step[]) : []);

const id = computed(() => (editing.value ? (props.doc?.id as string) : slugOf(name.value)));
const nameProblem = computed(() =>
  !editing.value && id.value && props.taken.includes(id.value) ? 'Ya hay unos con ese nombre.' : null,
);
const ready = computed(() => id.value !== '' && !nameProblem.value && steps.value.length > 0);

function save() {
  if (!ready.value) return;
  emit('save', id.value, {
    id: id.value,
    ...(name.value.trim() ? { name: name.value.trim() } : {}),
    ...(description.value.trim() ? { description: description.value.trim() } : {}),
    steps: steps.value,
  });
}
</script>

<template>
  <BlockCard :title="editing ? `Pasos «${name || id}»` : 'Guardar pasos'">
    <fieldset class="saved" :disabled="disabled">
      <label class="ff-row">
        <span class="uc-label">Nombre</span>
        <input v-model="name" class="ff-field" type="text" placeholder="Pedir decisión" data-test="steps-name" />
        <span v-if="nameProblem" class="ff-error">{{ nameProblem }}</span>
        <span v-else-if="!editing && id" class="ff-hint">Se guardan como <span class="mono">{{ id }}</span>.</span>
      </label>
      <label class="ff-row">
        <span class="uc-label">Para leerlos</span>
        <input v-model="description" class="ff-field" type="text" placeholder="Comenta al owner y termina la regla" />
      </label>
      <StepChain
        :steps="steps"
        prefix=""
        :agents="agents"
        :actions="actions"
        empty="Agrega al menos un paso."
        @update="(next) => (steps = next)"
      />
      <p class="ff-hint">Se insertan como copia: lo que cambies acá no cambia las reglas que ya los usan.</p>
    </fieldset>
    <div class="saved__actions">
      <button type="button" class="btn" @click="emit('cancel')">Cancelar</button>
      <button type="button" class="btn" :disabled="!ready || disabled" data-test="save-steps" @click="save">Guardar</button>
    </div>
  </BlockCard>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.saved {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.saved .ff-field {
  min-height: var(--tap-h);
}
.saved__actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
}
.saved__actions .btn {
  min-height: var(--tap-h);
}
</style>
