<script setup lang="ts">
// Un diff por líneas: las que entran con `+` sobre `--green-bg`, las que salen con `−` sobre
// `--red-bg`. El signo va escrito, no sólo el color. Mono, con scroll propio (R2). Pedido por el
// SPEC de la App (`ui/DiffBlock.vue`).

defineProps<{ lines: { sign: ' ' | '+' | '-'; text: string }[]; label: string }>();

const glyph = (sign: ' ' | '+' | '-') => (sign === '-' ? '−' : sign);
</script>

<template>
  <pre class="diff" tabindex="0" :aria-label="label"><span
    v-for="(l, i) in lines"
    :key="i"
    class="diff__line"
    :class="{ 'diff__line--add': l.sign === '+', 'diff__line--del': l.sign === '-' }"
  ><span class="diff__sign" aria-hidden="true">{{ glyph(l.sign) }}</span>{{ l.text }}
</span></pre>
</template>

<style scoped>
.diff {
  margin: 0;
  padding: 0.4rem 0;
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg);
  color: var(--fg-mute);
  font-family: var(--font-mono);
  font-size: var(--fs-body-sm);
  line-height: 1.5;
}
.diff:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}
.diff__line {
  display: block;
  padding: 0 0.75rem;
  white-space: pre;
}
.diff__line--add {
  background: var(--green-bg);
  color: var(--fg);
}
.diff__line--del {
  background: var(--red-bg);
  color: var(--fg);
}
.diff__sign {
  display: inline-block;
  width: 1.25rem;
  color: var(--fg-dim);
}
</style>
