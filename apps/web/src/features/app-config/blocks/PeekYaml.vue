<script setup lang="ts">
import { computed } from 'vue';
import { stringify } from 'yaml';
import CodeBlock from '@/ui/CodeBlock.vue';

// «Ver por dentro»: el YAML v3 de un bloque, plegado y de sólo lectura (no se edita YAML en la App).

const props = defineProps<{ value: unknown; label?: string }>();
const yaml = computed(() => stringify(props.value).trimEnd());
</script>

<template>
  <details class="peek">
    <summary class="peek__sum">Ver por dentro</summary>
    <CodeBlock :code="yaml" :label="label ?? 'YAML del bloque'" />
  </details>
</template>

<style scoped>
.peek {
  min-width: 0;
}
.peek__sum {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap-h);
  color: var(--info);
  font-size: var(--fs-body-sm);
  cursor: pointer;
}
.peek__sum:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
  border-radius: var(--radius-sm);
}
.peek[open] .peek__sum {
  margin-bottom: 0.4rem;
}
</style>
