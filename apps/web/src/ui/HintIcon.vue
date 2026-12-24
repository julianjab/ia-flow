<script setup lang="ts">
import { ref, useId } from 'vue';

// La ayuda ⓘ de un control: un botón de `--tap-h` que abre su texto EN FLUJO, debajo, no en un
// popover anclado (R6: en un teléfono el teclado lo sacaría de la pantalla). El texto queda
// enlazado al botón con `aria-describedby`. Pedido por el SPEC de la App (`ui/HintIcon.vue`).

const props = defineProps<{
  /** El control al que ayuda: «Ayuda: <control>». */
  control: string;
  text: string;
}>();

const open = ref(false);
const id = useId();
</script>

<template>
  <span class="hint">
    <button
      type="button"
      class="hint__btn"
      :aria-label="`Ayuda: ${props.control}`"
      :aria-expanded="open"
      :aria-describedby="open ? id : undefined"
      @click="open = !open"
    >
      ⓘ
    </button>
    <span v-if="open" :id="id" class="hint__text" role="note">{{ text }}</span>
  </span>
</template>

<style scoped>
.hint {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
}
.hint__btn {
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
.hint__btn:hover,
.hint__btn[aria-expanded="true"] {
  color: var(--info);
}
.hint__btn:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: -2px;
  border-radius: var(--radius-sm);
}
.hint__text {
  flex-basis: 100%;
  max-width: 36rem;
  padding: 0.4rem 0.6rem;
  border-left: 3px solid var(--info);
  border-radius: var(--radius-sm);
  background: var(--panel-alt);
  color: var(--fg-mute);
  font-size: var(--fs-body-sm);
}
</style>
