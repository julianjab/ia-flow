<script setup lang="ts">
import { computed, ref } from 'vue';
import HintIcon from '@/ui/HintIcon.vue';
import ToggleSwitch from '@/ui/ToggleSwitch.vue';
import ValueChips from '@/ui/ValueChips.vue';
import { exitNameProblem, type NewExit } from '../model/exits';

// + Salida: Nombre, Para el agente (obligatorio: es la `description` que el modelo lee para
// elegirla), Trae (lo que entrega además) y Opcional.

const props = defineProps<{ agent: Record<string, unknown> }>();
const emit = defineEmits<{ add: [exit: NewExit]; cancel: [] }>();

const name = ref('');
const description = ref('');
const brings = ref<string[]>([]);
const optional = ref(false);

const nameProblem = computed(() => (name.value ? exitNameProblem(name.value, props.agent) : null));
const ready = computed(() => name.value !== '' && !nameProblem.value && description.value.trim() !== '');

function add() {
  if (!ready.value) return;
  emit('add', { name: name.value, description: description.value.trim(), brings: brings.value, optional: optional.value });
}
</script>

<template>
  <section class="newexit" aria-label="Salida nueva">
    <label class="ff-row">
      <span class="uc-label">Nombre</span>
      <input
        v-model="name"
        class="ff-field mono"
        type="text"
        placeholder="needs_design"
        :aria-invalid="nameProblem !== null"
        aria-describedby="newexit-name"
        data-test="exit-name"
      />
      <span v-if="nameProblem" id="newexit-name" class="ff-error">{{ nameProblem }}</span>
    </label>
    <label class="ff-row">
      <span class="uc-label">
        Para el agente
        <HintIcon control="Para el agente" text="El agente lee esto para elegir la salida. Es obligatorio." />
      </span>
      <textarea
        v-model="description"
        class="ff-field ff-textarea"
        rows="2"
        placeholder="Elígela si la tarea necesita un diseño antes de construirse."
        data-test="exit-description"
      />
    </label>
    <div class="ff-row">
      <span class="uc-label">Trae</span>
      <ValueChips label="Trae" :values="brings" placeholder="motivo" @change="(v) => (brings = v)" />
    </div>
    <ToggleSwitch :checked="optional" label="Opcional" @change="(v) => (optional = v)" />
    <p class="ff-hint">Una salida nueva cambia el agente en todo el ámbito.</p>
    <div class="newexit__actions">
      <button type="button" class="btn" @click="emit('cancel')">Cancelar</button>
      <button type="button" class="btn" :disabled="!ready" data-test="exit-add" @click="add">Agregar salida</button>
    </div>
  </section>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.newexit {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--border-hi);
  border-radius: var(--radius);
  background: var(--panel-alt);
}
.newexit .ff-field {
  min-height: var(--tap-h);
}
.newexit__actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
}
.newexit__actions .btn {
  min-height: var(--tap-h);
}
</style>
