<script setup lang="ts">
// El interruptor: prendido o apagado, con su etiqueta al lado («Prendido», «Sí» o el nombre de lo
// que prende). Un `button role="switch"` de `--tap-h`; el estado lo dice `aria-checked` y también
// el texto, no sólo el color. Pedido por el SPEC de la App de configuración (`ui/ToggleSwitch.vue`).

const props = defineProps<{
  checked: boolean;
  /** Lo que se lee al lado, y lo que anuncia el lector de pantalla. */
  label: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{ change: [checked: boolean] }>();
</script>

<template>
  <button
    type="button"
    role="switch"
    class="switch"
    :aria-checked="checked"
    :disabled="disabled"
    @click="emit('change', !props.checked)"
  >
    <span class="switch__track" :class="{ 'switch__track--on': checked }" aria-hidden="true">
      <span class="switch__thumb" />
    </span>
    <span class="switch__label">{{ label }}</span>
  </button>
</template>

<style scoped>
.switch {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  min-height: var(--tap-h);
  padding: 0 0.25rem;
  border: 0;
  background: none;
  color: var(--fg-mute);
  font: inherit;
  font-size: var(--fs-body-sm);
  cursor: pointer;
}
.switch:disabled {
  cursor: default;
  opacity: 0.6;
}
.switch:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
  border-radius: var(--radius-sm);
}
.switch__track {
  position: relative;
  flex: none;
  width: 2.1rem;
  height: 1.25rem;
  border: 1px solid var(--border-hi);
  border-radius: 999px;
  background: var(--panel-hi);
  transition: background 120ms;
}
.switch__track--on {
  border-color: var(--info);
  background: var(--blue-bg);
}
.switch__thumb {
  position: absolute;
  top: 50%;
  left: 0.15rem;
  width: 0.85rem;
  height: 0.85rem;
  border-radius: 50%;
  background: var(--fg-dim);
  transform: translateY(-50%);
  transition: left 120ms;
}
.switch__track--on .switch__thumb {
  left: calc(100% - 1rem);
  background: var(--info);
}
@media (prefers-reduced-motion: reduce) {
  .switch__track,
  .switch__thumb {
    transition: none;
  }
}
</style>
