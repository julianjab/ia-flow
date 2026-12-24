<script setup lang="ts">
import type { ActionInfo } from '@ia-flow/shared';
import { computed } from 'vue';

// Los campos de texto de una acción (`with`), desde el JSON Schema de su input: uno por propiedad
// de texto o número. Lo que el schema no dice (u otra forma) se conserva y se ve en «Ver por
// dentro». Un texto puede llevar datos del aviso como `{{task.number}}`.

const props = defineProps<{
  action: ActionInfo | undefined;
  with: Record<string, unknown>;
  disabled?: boolean;
}>();
const emit = defineEmits<{ update: [value: Record<string, unknown>] }>();

interface Field {
  key: string;
  type: 'string' | 'number';
  long: boolean;
  description?: string;
  required: boolean;
}

const fields = computed<Field[]>(() => {
  const schema = props.action?.input;
  const properties = (schema?.properties ?? {}) as Record<string, { type?: unknown; description?: unknown }>;
  const required = new Set(Array.isArray(schema?.required) ? (schema.required as string[]) : []);
  return Object.entries(properties)
    .filter(([, p]) => p.type === 'string' || p.type === 'number' || p.type === 'integer')
    .map(([key, p]) => ({
      key,
      type: p.type === 'string' ? 'string' : 'number',
      long: key === 'body' || key === 'text' || key === 'message',
      ...(typeof p.description === 'string' ? { description: p.description } : {}),
      required: required.has(key),
    }));
});

function set(field: Field, raw: string) {
  const next = { ...props.with };
  if (raw === '') delete next[field.key];
  else next[field.key] = field.type === 'number' && !raw.includes('{{') && !Number.isNaN(Number(raw)) ? Number(raw) : raw;
  emit('update', next);
}

const text = (key: string) => {
  const value = props.with[key];
  return value === undefined ? '' : String(value);
};
</script>

<template>
  <div class="afields">
    <label v-for="f in fields" :key="f.key" class="ff-row">
      <span class="uc-label">{{ f.key }}{{ f.required ? '' : ' (opcional)' }}</span>
      <textarea
        v-if="f.long"
        class="ff-field ff-textarea"
        rows="3"
        :value="text(f.key)"
        :disabled="disabled"
        @input="set(f, ($event.target as HTMLTextAreaElement).value)"
      />
      <input
        v-else
        class="ff-field"
        type="text"
        :value="text(f.key)"
        :disabled="disabled"
        @input="set(f, ($event.target as HTMLInputElement).value)"
      />
      <span v-if="f.description" class="ff-hint">{{ f.description }}</span>
    </label>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.afields {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.afields .ff-field {
  min-height: var(--tap-h);
}
</style>
