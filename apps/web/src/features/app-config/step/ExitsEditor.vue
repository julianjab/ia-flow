<script setup lang="ts">
import { computed } from 'vue';
import HintIcon from '@/ui/HintIcon.vue';
import ToggleSwitch from '@/ui/ToggleSwitch.vue';
import { exitsOf } from '../model/exits';

// Las salidas del agente en este paso: por salida, si se ofrece acá (interruptor), su nombre, lo
// que el agente lee para elegirla y lo que trae. `falla` e `interrumpido` son del motor: van a
// «Si algo sale mal».

const props = defineProps<{ agent: Record<string, unknown>; step: Record<string, unknown>; disabled?: boolean }>();
const emit = defineEmits<{ toggle: [name: string, on: boolean] }>();

const views = computed(() => exitsOf(props.agent, props.step));

function help(description: string | undefined, brings: string[]): string {
  const text = description ?? 'Sin descripción para el agente.';
  return brings.length > 0 ? `${text} Trae: ${brings.join(', ')}.` : text;
}
</script>

<template>
  <ul class="exits" aria-label="Salidas del agente">
    <li v-for="v in views" :key="v.name" class="exits__row" data-test="step-exit">
      <ToggleSwitch :checked="v.offered" :label="v.name" :disabled="disabled" @change="(on) => emit('toggle', v.name, on)" />
      <HintIcon :control="v.name" :text="help(v.description, v.brings)" />
      <span v-if="v.optional && !v.offered" class="exits__chip">Apagada en este paso</span>
      <span v-if="v.hasDefault" class="exits__chip">Por defecto</span>
    </li>
    <li class="exits__row exits__row--engine">
      <span class="mono">failed · interrupted</span>
      <span class="exits__note">Son del motor: van a «Si algo sale mal».</span>
    </li>
  </ul>
</template>

<style scoped>
.exits {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.exits__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
  font-family: var(--font-mono);
}
.exits__row--engine {
  min-height: var(--tap-h);
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.exits__note {
  font-family: var(--font-body);
}
.exits__chip {
  padding: 0 0.5rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  color: var(--fg-dim);
  font-family: var(--font-body);
  font-size: var(--fs-chrome);
  line-height: var(--row-h);
}
</style>
