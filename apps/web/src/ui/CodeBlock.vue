<script setup lang="ts">
import CopyButton from './CopyButton.vue';

// Texto copiable de sólo lectura (el YAML de «Ver por dentro»): mono, con scroll horizontal
// propio para que la página no scrollee de lado (R2), y su botón de copiar. Pedido por el SPEC de
// la App (`ui/CodeBlock.vue`).

defineProps<{ code: string; label: string }>();
</script>

<template>
  <div class="code">
    <pre class="code__pre" tabindex="0" :aria-label="label"><code>{{ code }}</code></pre>
    <CopyButton class="code__copy" :value="code" :label="label" />
  </div>
</template>

<style scoped>
.code {
  position: relative;
  min-width: 0;
}
.code__pre {
  margin: 0;
  padding: 0.6rem 0.75rem;
  padding-right: calc(var(--tap-h) + 0.5rem);
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg);
  color: var(--fg-mute);
  font-family: var(--font-mono);
  font-size: var(--fs-body-sm);
  line-height: 1.5;
}
.code__pre:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
.code__copy {
  position: absolute;
  top: 0.25rem;
  right: 0.25rem;
}
</style>
