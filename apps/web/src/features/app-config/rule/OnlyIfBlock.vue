<script setup lang="ts">
import type { EventFieldInfo } from '@ia-flow/shared';
import { computed, ref } from 'vue';
import ToggleSwitch from '@/ui/ToggleSwitch.vue';
import BlockCard from '../blocks/BlockCard.vue';
import ConditionGroup from '../blocks/ConditionGroup.vue';
import { type GroupNode, rootOf, rowsOf } from '../model/conditions';

// 4b · Sólo si: las condiciones del `when` y, aparte, «IA decide» (`whenText`). Quitar «No es eco»
// avisa (t86-eco A): sin ella, la regla puede correr con lo que escribe el propio runner.

const props = defineProps<{
  when: unknown[] | undefined;
  whenText: unknown;
  fields: EventFieldInfo[];
  saved: string[];
  disabled?: boolean;
}>();
const emit = defineEmits<{ 'update-when': [rows: unknown[] | undefined]; 'update-when-text': [text: unknown] }>();

const root = computed(() => rootOf(props.when));
const echoRemoved = ref(false);
const update = (next: GroupNode) => emit('update-when', rowsOf(next));

/** `whenText` es un texto o `{ text, systemPrompts }`: la App edita el texto y conserva el resto. */
const question = computed(() => {
  const value = props.whenText;
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && typeof (value as { text?: unknown }).text === 'string') {
    return (value as { text: string }).text;
  }
  return '';
});
const aiOn = computed(() => props.whenText !== undefined);

function setQuestion(text: string) {
  const value = props.whenText;
  if (value && typeof value === 'object') emit('update-when-text', { ...value, text });
  else emit('update-when-text', text);
}
const toggleAi = (on: boolean) => emit('update-when-text', on ? '' : undefined);
</script>

<template>
  <BlockCard
    title="Sólo si"
    hint="Las condiciones se revisan antes de hacer nada. Si una no se cumple, la regla no corre."
  >
    <ConditionGroup
      :node="root"
      :fields="fields"
      :saved="saved"
      :disabled="disabled"
      @update="update"
      @remove-echo="echoRemoved = true"
    />
    <p v-if="echoRemoved" class="only__warn" role="status" data-test="echo-warning">
      Sin «No es eco», la regla puede correr con lo que escribe el propio runner.
    </p>
  </BlockCard>
  <BlockCard
    title="IA decide"
    hint="Se le pregunta a la IA después de las demás condiciones. Si no decide, la regla no corre."
  >
    <ToggleSwitch :checked="aiOn" label="Sí" :disabled="disabled" @change="toggleAi" />
    <label v-if="aiOn" class="ff-row">
      <span class="uc-label">Pregunta</span>
      <input
        class="ff-field"
        type="text"
        :value="question"
        placeholder="¿La tarea pide un cambio de diseño?"
        :disabled="disabled"
        data-test="ai-question"
        @input="setQuestion(($event.target as HTMLInputElement).value)"
      />
    </label>
  </BlockCard>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.only__warn {
  margin: 0;
  padding: 0.4rem 0.6rem;
  border-radius: var(--radius-sm);
  background: var(--yellow-bg);
  color: var(--warn);
  font-size: var(--fs-body-sm);
}
</style>
