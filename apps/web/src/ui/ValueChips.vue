<script setup lang="ts">
import { ref } from 'vue';

// Los valores de un control como chips: cada uno con su ×, y un campo al final para agregar otro
// (Enter o «+»). Pedido por el SPEC de la App (`ui/ValueChips.vue`). Los valores son texto; quien
// lo usa decide si un número va como número.

const props = defineProps<{
  values: string[];
  /** Nombra el control para el lector de pantalla y el «Quitar <valor>». */
  label: string;
  placeholder?: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{ change: [values: string[]] }>();

const next = ref('');

function add() {
  const value = next.value.trim();
  if (!value || props.values.includes(value)) return;
  emit('change', [...props.values, value]);
  next.value = '';
}

function remove(value: string) {
  emit(
    'change',
    props.values.filter((v) => v !== value),
  );
}
</script>

<template>
  <div class="chips" role="group" :aria-label="label">
    <span v-for="v in values" :key="v" class="chips__chip">
      <span class="chips__text">{{ v }}</span>
      <button type="button" class="chips__drop" :aria-label="`Quitar ${v}`" :disabled="disabled" @click="remove(v)">×</button>
    </span>
    <span class="chips__new">
      <input
        v-model="next"
        class="chips__input"
        type="text"
        :placeholder="placeholder ?? 'Valor'"
        :aria-label="`Agregar a ${label}`"
        :disabled="disabled"
        @keydown.enter.prevent="add"
      />
      <button type="button" class="chips__add" aria-label="Agregar" :disabled="disabled || !next.trim()" @click="add">+</button>
    </span>
  </div>
</template>

<style scoped>
.chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem;
  min-width: 0;
}
.chips__chip {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  padding-left: 0.5rem;
  border: 1px solid var(--border-hi);
  border-radius: var(--radius-sm);
  background: var(--panel-alt);
  color: var(--fg);
  font-family: var(--font-mono);
  font-size: var(--fs-body-sm);
}
.chips__text {
  min-width: 0;
  overflow-wrap: anywhere;
}
.chips__drop,
.chips__add {
  display: inline-grid;
  place-items: center;
  min-width: var(--tap-h);
  min-height: var(--tap-h);
  border: 0;
  background: none;
  color: var(--fg-dim);
  font: inherit;
  cursor: pointer;
}
.chips__drop:hover,
.chips__add:hover:not(:disabled) {
  color: var(--fg);
}
.chips__new {
  display: inline-flex;
  flex: 1 1 8rem;
  align-items: center;
  min-width: 0;
}
.chips__input {
  flex: 1;
  min-width: 0;
  min-height: var(--tap-h);
  padding: 0 0.5rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--panel-alt);
  color: var(--fg);
  font: inherit;
  font-size: var(--fs-input);
}
@media (min-width: 768px) {
  .chips__input {
    font-size: var(--fs-body-sm);
  }
}
</style>
