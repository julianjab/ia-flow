<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';

// La tarjeta abierta, en un panel que se superpone al tablero desde la derecha: así el tablero
// conserva sus columnas en una fila mientras se edita. En un teléfono ocupa la pantalla y tapa
// la tab bar (R4). Se cierra con «Cerrar», tocando afuera o con Escape; los cambios ya quedaron
// en el borrador del flujo. `actions`: lo que va en su barra junto a «Cerrar» (guardar), porque
// el panel tapa el pie de la página.

defineProps<{ title: string }>();
const emit = defineEmits<{ close: [] }>();

function key(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close');
}
onMounted(() => window.addEventListener('keydown', key));
onBeforeUnmount(() => window.removeEventListener('keydown', key));
</script>

<template>
  <div class="cd">
    <button type="button" class="cd__backdrop" aria-label="Cerrar la tarjeta" tabindex="-1" @click="emit('close')" />
    <aside class="cd__panel" role="dialog" aria-modal="false" :aria-label="title">
      <div class="cd__bar">
        <button type="button" class="btn btn--ghost" data-test="close-card" @click="emit('close')">← Cerrar</button>
        <slot name="actions" />
      </div>
      <slot />
    </aside>
  </div>
</template>

<style scoped>
.cd { position: fixed; inset: 0; z-index: 70; display: flex; justify-content: flex-end; }
.cd__backdrop { position: absolute; inset: 0; border: 0; background: var(--bg); opacity: 0.6; cursor: default; }
.cd__panel {
  position: relative; box-sizing: border-box; width: min(38rem, 100%); height: 100%; overflow-y: auto; overscroll-behavior: contain;
  padding: 0 1rem 1.5rem; border-left: 1px solid var(--border); background: var(--panel);
}
.cd__bar { position: sticky; top: 0; z-index: 1; display: flex; justify-content: space-between; gap: 0.5rem; padding: 0.4rem 0; background: var(--panel); border-bottom: 1px solid var(--border-mute); margin-bottom: 0.75rem; }
</style>
