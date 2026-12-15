<script setup lang="ts">
// La biblioteca del ámbito: cada bloque guardado con nombre, su tipo y «Abrir». Las condiciones se
// usan en Sólo si con «+ Guardada»; los topes, en Topes de una regla; los pasos, en «+ Paso».

export interface LibraryItem {
  kind: 'conditions' | 'policies' | 'steps';
  id: string;
  name?: string;
}

defineProps<{ items: LibraryItem[]; open: string | null }>();
const emit = defineEmits<{ open: [item: LibraryItem] }>();

const TYPE = { conditions: 'Condición', policies: 'Topes', steps: 'Pasos' } as const;
</script>

<template>
  <p v-if="items.length === 0" class="lib__empty">Todavía no guardaste nada.</p>
  <ul v-else class="lib" aria-label="Bloques guardados">
    <li v-for="item in items" :key="`${item.kind}/${item.id}`" class="lib__row" data-test="library-row">
      <span class="lib__main">
        <span class="lib__name" :class="{ mono: !item.name }">{{ item.name ?? item.id }}</span>
        <span class="lib__type">{{ TYPE[item.kind] }}</span>
      </span>
      <button
        type="button"
        class="btn"
        :aria-expanded="open === `${item.kind}/${item.id}`"
        @click="emit('open', item)"
      >
        Abrir
      </button>
    </li>
  </ul>
</template>

<style scoped>
.lib__empty {
  margin: 0;
  color: var(--fg-dim);
}
.lib {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.lib__row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--panel);
}
.lib__main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.lib__name {
  overflow-wrap: anywhere;
}
.lib__type {
  color: var(--fg-dim);
  font-size: var(--fs-chrome);
}
.lib__row .btn {
  min-height: var(--tap-h);
}
</style>
