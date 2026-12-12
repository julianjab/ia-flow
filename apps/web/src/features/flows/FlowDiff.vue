<script setup lang="ts">
import type { FlowChange } from '@ia-flow/shared';
import { computed } from 'vue';
import { hunks } from '@/features/flows/lineDiff';

// Un archivo que cambia en el repo de config, como en una PR: los tramos que cambian con algo de
// contexto. Un archivo nuevo o que sale se ve entero.

const props = defineProps<{ change: FlowChange }>();

const VERB: Record<FlowChange['status'], string> = { added: 'Nuevo', modified: 'Cambia', removed: 'Sale' };
const parts = computed(() => hunks(props.change.before, props.change.after));
const SIGN = { same: ' ', add: '+', del: '−' } as const;
</script>

<template>
  <details class="ff-more fd" open>
    <summary class="fd__sum">
      <span class="fd__verb" :class="`fd__verb--${change.status}`">{{ VERB[change.status] }}</span>
      <span class="mono fd__path">{{ change.path }}</span>
    </summary>
    <div class="fd__body">
      <pre v-for="(hunk, at) in parts" :key="at" class="fd__hunk mono"><span
        v-for="(line, n) in hunk" :key="n" class="fd__line" :class="`fd__line--${line.kind}`">{{ SIGN[line.kind] }} {{ line.text }}
</span></pre>
    </div>
  </details>
</template>

<style scoped>
.fd { min-width: 0; }
.fd__sum { min-height: var(--tap-h); display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
.fd__verb { font-size: var(--fs-chrome); padding: 0 0.5rem; line-height: var(--row-h); border-radius: var(--radius-sm); background: var(--panel-hi); color: var(--fg-mute); }
.fd__verb--added { background: var(--green-bg); color: var(--accent); }
.fd__verb--removed { background: var(--red-bg); color: var(--danger); }
.fd__path { font-size: var(--fs-body-sm); overflow-wrap: anywhere; min-width: 0; }
.fd__body { display: flex; flex-direction: column; gap: 0.4rem; }
.fd__hunk {
  margin: 0; overflow-x: auto; padding: 0.4rem 0; border-radius: var(--radius); background: var(--bg);
  font-size: var(--fs-micro); white-space: pre;
}
.fd__line { display: block; padding: 0 0.75rem; color: var(--fg-dim); }
.fd__line--add { background: var(--green-bg); color: var(--fg); }
.fd__line--del { background: var(--red-bg); color: var(--fg); }
</style>
