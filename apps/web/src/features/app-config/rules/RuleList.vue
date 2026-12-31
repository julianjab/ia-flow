<script setup lang="ts">
import type { BlockProblem } from '@ia-flow/shared';
import { RouterLink } from 'vue-router';

// La lista de reglas de un ámbito: cada una con su nombre y, si la fuente tiene errores en ella,
// «Revisar». Abre la regla.

const props = defineProps<{
  flows: { id: string; name?: string }[];
  problems: BlockProblem[];
  /** Los params de la ruta del ámbito (`inst`, `kind`, `scope`). */
  params: Record<string, string>;
}>();

const broken = (id: string) =>
  props.problems.some((p) => p.ref.kind === 'flows' && p.ref.id === id && p.severity === 'error');
</script>

<template>
  <ul class="rules" aria-label="Reglas">
    <li v-for="f in flows" :key="f.id">
      <RouterLink :to="{ name: 'app-rule', params: { ...params, flow: f.id } }" class="rules__row" data-test="rule">
        <span class="rules__main">
          <span class="rules__name">{{ f.name ?? f.id }}</span>
          <span v-if="f.name" class="rules__id mono">{{ f.id }}</span>
        </span>
        <span v-if="broken(f.id)" class="rules__chip">Revisar</span>
      </RouterLink>
    </li>
  </ul>
</template>

<style scoped>
.rules {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.rules__row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-height: var(--tap-h);
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--panel);
  color: var(--fg);
}
.rules__row:hover {
  border-left-color: var(--info);
  background: var(--panel-hi);
  color: var(--fg);
  text-decoration: none;
}
.rules__main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.rules__name {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.rules__id {
  color: var(--fg-dim);
  font-size: var(--fs-chrome);
}
.rules__chip {
  flex: none;
  padding: 0 0.5rem;
  border-radius: var(--radius-sm);
  background: var(--yellow-bg);
  color: var(--warn);
  font-size: var(--fs-chrome);
  line-height: var(--row-h);
}
</style>
