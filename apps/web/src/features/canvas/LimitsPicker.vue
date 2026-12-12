<script setup lang="ts">
import type { CanvasLimits } from '@ia-flow/shared';
import { computed, ref } from 'vue';
import { limitsText, pipelineLimitsText } from '@/features/canvas/labels';

// Los topes de la cadena de eventos que abre un evento que llega (su origin), en una fila
// compacta que se despliega («topes: los de la org: sin tope ▸»). Con `org`, son los de una
// pipeline: vacío = usa el de la org. Sin `org`, son los de la org: vacío = sin tope. El corte
// por tipo repetido en la cadena no se configura: se aplica siempre.

const props = defineProps<{ modelValue: CanvasLimits | undefined; org?: CanvasLimits; idPrefix: string }>();
const emit = defineEmits<{ 'update:modelValue': [limits: CanvasLimits | undefined] }>();

const open = ref(false);
const forPipeline = computed(() => props.org !== undefined);
const summary = computed(() =>
  forPipeline.value ? pipelineLimitsText(props.modelValue, props.org) : limitsText(props.modelValue),
);

type Key = keyof CanvasLimits;
const value = (key: Key) => props.modelValue?.[key] ?? '';
const placeholder = (key: Key) => {
  const inherited = props.org?.[key];
  if (!forPipeline.value) return 'sin tope';
  return inherited === undefined ? 'org: sin tope' : `org: ${inherited}`;
};

function set(key: Key, raw: string) {
  const number = raw.trim() === '' ? undefined : Number(raw);
  const next: CanvasLimits = { ...props.modelValue };
  if (number === undefined || Number.isNaN(number) || number < 0) delete next[key];
  else next[key] = key === 'max_depth' ? Math.floor(number) : number;
  emit('update:modelValue', Object.keys(next).length ? next : undefined);
}
</script>

<template>
  <div class="lp">
    <button type="button" class="lp__open" :aria-expanded="open" :data-test="`${idPrefix}-limits-open`" @click="open = !open">
      <span class="lp__use">topes:</span>
      <span class="lp__sum" :data-test="`${idPrefix}-limits-summary`">{{ summary }}</span>
      <span class="lp__caret" aria-hidden="true">{{ open ? '▾' : '▸' }}</span>
    </button>
    <div v-if="open" class="lp__more">
      <div class="lp__field">
        <label class="uc-label" :for="`${idPrefix}-depth`">Profundidad máxima</label>
        <input
          :id="`${idPrefix}-depth`"
          class="ff-field lp__input"
          type="number"
          min="0"
          step="1"
          inputmode="numeric"
          :placeholder="placeholder('max_depth')"
          :value="value('max_depth')"
          :data-test="`${idPrefix}-max-depth`"
          @change="set('max_depth', ($event.target as HTMLInputElement).value)"
        />
        <p class="lp__help">0 = sólo el evento que llega; 1 = también lo que él emite, y así.</p>
      </div>
      <div class="lp__field">
        <label class="uc-label" :for="`${idPrefix}-cost`">Costo máximo por origin (US$)</label>
        <input
          :id="`${idPrefix}-cost`"
          class="ff-field lp__input"
          type="number"
          min="0"
          step="0.5"
          inputmode="decimal"
          :placeholder="placeholder('max_cost_per_origin')"
          :value="value('max_cost_per_origin')"
          :data-test="`${idPrefix}-max-cost`"
          @change="set('max_cost_per_origin', ($event.target as HTMLInputElement).value)"
        />
        <p class="lp__help">Lo que pueden gastar los agentes de toda la cadena de un evento que llega. Alcanzado, no corre nada más.</p>
      </div>
      <p class="lp__help">{{ forPipeline ? 'Vacío = el de la org.' : 'Vacío = sin tope.' }} Un tipo de evento que se repite en la cadena se corta siempre.</p>
    </div>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.lp { display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); }
.lp__open {
  display: flex; align-items: center; gap: 0.5ch; min-width: 0; min-height: var(--tap-h); padding: 0 0.75rem;
  border: 0; background: none; color: var(--fg); font: inherit; font-size: var(--fs-body-sm); text-align: left; cursor: pointer;
}
.lp__use { flex: none; color: var(--fg-dim); }
.lp__sum { overflow: hidden; font-family: var(--font-mono); white-space: nowrap; text-overflow: ellipsis; }
.lp__caret { margin-left: auto; color: var(--fg-dim); }
.lp__more { display: flex; flex-direction: column; gap: 0.75rem; padding: 0 0.75rem 0.75rem; }
.lp__field { display: flex; flex-direction: column; gap: 0.35rem; min-width: 0; }
.lp__input { max-width: 12rem; font-size: var(--fs-input); }
.lp__help { margin: 0; color: var(--fg-dim); font-size: var(--fs-chrome); overflow-wrap: anywhere; }
</style>
