<script setup lang="ts">
import type { PlainChange } from '../model/plain';

// «En llano»: una fila por cambio, con su signo escrito (+ agrega, − quita, ~ cambia).

defineProps<{ changes: PlainChange[] }>();

const SIGN = { '+': '+', '-': '−', '~': '~' } as const;
const WORD = { '+': 'Agrega', '-': 'Quita', '~': 'Cambia' } as const;
</script>

<template>
  <p v-if="changes.length === 0" class="plain__none">Sin cambios</p>
  <ul v-else class="plain" aria-label="Cambios">
    <li v-for="(c, i) in changes" :key="i" class="plain__row" :class="`plain__row--${c.sign === '-' ? 'del' : c.sign === '+' ? 'add' : 'mod'}`">
      <span class="plain__sign" aria-hidden="true">{{ SIGN[c.sign] }}</span>
      <span class="sr-only">{{ WORD[c.sign] }}:</span>
      <span>{{ c.text }}</span>
    </li>
  </ul>
</template>

<style scoped>
.plain__none {
  margin: 0;
  color: var(--fg-dim);
}
.plain {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.plain__row {
  display: flex;
  gap: 0.5rem;
  padding: 0.3rem 0.6rem;
  border-radius: var(--radius-sm);
  background: var(--panel-alt);
  font-size: var(--fs-body-sm);
}
.plain__row--add {
  background: var(--green-bg);
}
.plain__row--del {
  background: var(--red-bg);
}
.plain__sign {
  flex: none;
  width: 1rem;
  font-family: var(--font-mono);
  font-weight: 600;
}
</style>
