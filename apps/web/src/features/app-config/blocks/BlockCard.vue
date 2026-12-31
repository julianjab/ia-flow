<script setup lang="ts">
import { useId } from 'vue';
import HintIcon from '@/ui/HintIcon.vue';

// El marco de un bloque de la regla: su título con ⓘ, un × opcional y el contenido. La variante
// dice qué es: `ev` (Cuándo, borde `--info`), `grp` (un grupo anidado, hundido), `do` (Haz) y
// `person` (lo que menciona a una persona, `--warn`).

const props = withDefaults(
  defineProps<{
    title: string;
    hint?: string;
    variant?: 'plain' | 'ev' | 'grp' | 'do' | 'person';
    removable?: boolean;
  }>(),
  { variant: 'plain', removable: false },
);
const emit = defineEmits<{ remove: [] }>();
const id = useId();
</script>

<template>
  <section class="block" :class="`block--${props.variant}`" :aria-labelledby="id">
    <header class="block__head">
      <h3 :id="id" class="block__title">{{ title }}</h3>
      <HintIcon v-if="hint" :control="title" :text="hint" />
      <span class="block__actions"><slot name="actions" /></span>
      <button v-if="removable" type="button" class="block__x" :aria-label="`Quitar ${title}`" @click="emit('remove')">×</button>
    </header>
    <div class="block__body"><slot /></div>
  </section>
</template>

<style scoped>
.block {
  display: flex;
  flex-direction: column;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--panel);
}
.block--ev {
  border-color: var(--info);
}
.block--grp {
  border-radius: var(--radius);
  background: var(--panel-alt);
}
.block--person {
  border-color: var(--warn);
}
.block__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem;
  padding: 0.25rem 0.5rem 0 0.75rem;
}
.block__title {
  margin: 0;
  font-size: var(--fs-body);
}
.block__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
  margin-left: auto;
}
.block__x {
  display: grid;
  place-items: center;
  min-width: var(--tap-h);
  min-height: var(--tap-h);
  border: 0;
  background: none;
  color: var(--fg-dim);
  font: inherit;
  font-size: 1.1rem;
  cursor: pointer;
}
.block__x:hover {
  color: var(--danger);
}
.block__body {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  min-width: 0;
  padding: 0.5rem 0.75rem 0.75rem;
}
</style>
