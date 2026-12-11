<script setup lang="ts">
import { computed } from 'vue';
import type { DryRunResult } from '@/features/canvas/dryRun';

// La prueba en seco: cada muestra del tipo con pasa / no pasa y, si no pasa, la fila que falla
// con lo que vino. Es lo que el runner hubiera hecho con esos eventos, sin correr nada.

const props = defineProps<{ result: DryRunResult | null; loading: boolean; bot: string; usesBot: boolean }>();

const passing = computed(() => props.result?.verdicts.filter((v) => v.passes).length ?? 0);
const when = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
};
</script>

<template>
  <div class="dr" :aria-busy="loading">
    <p v-if="loading" class="ff-hint">Leyendo las muestras…</p>
    <p v-else-if="!result" class="ff-hint">Elegí un evento para probar contra lo que ya llegó.</p>
    <template v-else>
      <p v-if="result.error" class="ff-error" role="alert">✕ {{ result.error }}</p>
      <p v-else-if="!result.verdicts.length" class="ff-hint">Este tipo todavía no tiene muestras: no hay contra qué probar.</p>
      <template v-else>
        <p class="dr__sum" data-test="dry-run-summary">Pasan {{ passing }} de {{ result.verdicts.length }}.</p>
        <ul class="dr__list">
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
      <p v-if="usesBot" class="ff-hint">«No es eco» se prueba con el login <code>{{ bot }}</code>.</p>
    </template>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.dr { display: flex; flex-direction: column; gap: 0.5rem; min-width: 0; }
.dr__sum { margin: 0; font-size: var(--fs-body-sm); color: var(--fg-mute); }
.dr__list { margin: 0; padding: 0; list-style: none; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel-alt); }
.dr__row { display: flex; gap: 0.6rem; padding: 0.4rem 0.75rem; min-width: 0; }
.dr__row + .dr__row { border-top: 1px solid var(--border-mute); }
.dr__glyph { flex: none; line-height: var(--row-h); }
.dr__glyph--ok { color: var(--accent); }
.dr__glyph--no { color: var(--danger); }
.dr__body { display: flex; flex-direction: column; min-width: 0; }
.dr__line { display: flex; flex-wrap: wrap; gap: 0 0.75rem; line-height: var(--row-h); font-size: var(--fs-body-sm); }
.dr__when { color: var(--fg-dim); font-size: var(--fs-chrome); }
.dr__why { color: var(--fg-mute); font-size: var(--fs-chrome); overflow-wrap: anywhere; }
</style>
