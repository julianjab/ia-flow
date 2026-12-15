<script setup lang="ts">
import type { BlockProblem } from '@ia-flow/shared';

// Los problemas que devuelve el runner al validar o al guardar, en un `role="alert"`. Uno de un
// paso (`do.2…`) lleva «Ir al paso», que salta a su tarjeta.

defineProps<{ problems: BlockProblem[] }>();
const emit = defineEmits<{ go: [anchor: string] }>();

/** La tarjeta de un problema en un paso: `do[<n>]…` (como lo ubica el runner) o `do.<n>…` →
 *  `paso-<n+1>`. */
function stepAnchor(path: string): string | null {
  const match = /^do(?:\[(\d+)\]|\.(\d+))/.exec(path);
  const index = match?.[1] ?? match?.[2];
  return index !== undefined ? `paso-${Number(index) + 1}` : null;
}
</script>

<template>
  <div v-if="problems.length > 0" class="problems" role="alert" data-test="problems">
    <p class="problems__title">Hay que arreglar esto para activarla:</p>
    <ul class="problems__list">
      <li v-for="(p, i) in problems" :key="i" class="problems__row">
        <span class="problems__text">
          <span v-if="p.ref.kind !== 'flows'" class="mono">{{ p.ref.kind }}/{{ p.ref.id }}</span>
          <span v-if="p.path" class="mono">{{ p.path }}</span>
          {{ p.message }}
        </span>
        <button
          v-if="p.ref.kind === 'flows' && stepAnchor(p.path)"
          type="button"
          class="btn btn--ghost"
          @click="emit('go', stepAnchor(p.path) as string)"
        >
          Ir al paso
        </button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.problems {
  padding: 0.6rem 0.75rem;
  border-radius: var(--radius);
  background: var(--red-bg);
}
.problems__title {
  margin: 0 0 0.25rem;
  font-weight: 600;
}
.problems__list {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.problems__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  font-size: var(--fs-body-sm);
}
.problems__text {
  flex: 1 1 14rem;
}
.problems__row .btn {
  min-height: var(--tap-h);
}
</style>
