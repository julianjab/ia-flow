<script setup lang="ts">
import { computed, ref } from 'vue';
import type { DryRunResult } from '@/features/canvas/dryRun';

// La prueba en seco: cada muestra del tipo con pasa / no pasa y, si no pasa, la fila que falla
// con lo que vino. Es lo que el runner hubiera hecho con esos eventos, sin correr nada. Plegada en
// una fila («prueba en seco: pasan 1 de 9 ▸») debajo de las condiciones: el número cambia al
// tocar una condición, y la lista (larga con muchas muestras) se abre sólo si se pide.

const props = defineProps<{ result: DryRunResult | null; loading: boolean }>();

const open = ref(false);
const passing = computed(() => props.result?.verdicts.filter((v) => v.passes).length ?? 0);
const summary = computed(() => {
  if (props.loading) return 'leyendo las muestras…';
  if (!props.result) return 'leyendo el evento…';
  if (props.result.error) return 'no se pudo probar';
  return `pasan ${passing.value} de ${props.result.verdicts.length}`;
});
const when = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
};
</script>

<template>
  <div class="dr" :aria-busy="loading">
    <button type="button" class="dr__open" :aria-expanded="open" data-test="dry-run-open" @click="open = !open">
      <span class="dr__use">prueba en seco:</span>
      <span class="dr__sum" data-test="dry-run-summary">{{ summary }}</span>
      <span class="dr__caret" aria-hidden="true">{{ open ? '▾' : '▸' }}</span>
    </button>
    <template v-if="open && result && !loading">
      <p v-if="result.error" class="ff-error dr__more" role="alert">✕ {{ result.error }}</p>
      <ul v-else class="dr__list">
        <li v-for="v in result.verdicts" :key="v.eventId" class="dr__row" :data-test="`sample-${v.eventId}`">
          <span class="dr__glyph" :class="v.passes ? 'dr__glyph--ok' : 'dr__glyph--no'" aria-hidden="true">{{ v.passes ? '✓' : '✕' }}</span>
          <span class="dr__body">
            <span class="dr__line">
              <span>{{ v.passes ? 'Pasa' : 'No pasa' }}</span>
              <span class="dr__when">{{ when(v.recordedAt) }}</span>
            </span>
            <span v-if="v.failing" class="dr__why ff-mono">{{ v.failing }}</span>
          </span>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.dr { display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); }
.dr__open {
  display: flex; align-items: center; gap: 0.5ch; min-width: 0; min-height: var(--tap-h); padding: 0 0.75rem;
  border: 0; background: none; color: var(--fg); font: inherit; font-size: var(--fs-body-sm); text-align: left; cursor: pointer;
}
.dr__use { flex: none; color: var(--fg-dim); }
.dr__sum { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.dr__caret { margin-left: auto; color: var(--fg-dim); }
.dr__more { margin: 0; padding: 0 0.75rem 0.75rem; overflow-wrap: anywhere; }
.dr__list { margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--border); }
.dr__row { display: flex; gap: 0.6rem; padding: 0.4rem 0.75rem; min-width: 0; }
.dr__row + .dr__row { border-top: 1px solid var(--border-mute); }
.dr__glyph { flex: none; line-height: var(--row-h); }
.dr__glyph--ok { color: var(--ok, var(--accent)); }
.dr__glyph--no { color: var(--danger); }
.dr__body { display: flex; flex-direction: column; min-width: 0; }
.dr__line { display: flex; flex-wrap: wrap; gap: 0 0.75rem; line-height: var(--row-h); font-size: var(--fs-body-sm); }
.dr__when { color: var(--fg-dim); font-size: var(--fs-chrome); }
.dr__why { color: var(--fg-mute); font-size: var(--fs-chrome); overflow-wrap: anywhere; }
</style>
