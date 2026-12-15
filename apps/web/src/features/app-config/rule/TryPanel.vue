<script setup lang="ts">
import type { DryRunResult, EventSample } from '@ia-flow/shared';
import { computed, ref, watch } from 'vue';
import BlockCard from '../blocks/BlockCard.vue';
import { useRuleStore } from '../ruleStore';

// 6 · Probar: qué pasaría con un aviso real. Se elige una muestra del primer aviso de la regla y el
// runner la pasa por la fuente con el borrador aplicado (`dry-run`): nada corre. El veredicto de
// esta regla es «Corre la regla», «No corre: <motivo>» o «Corre otra» (una `exclusive` la tapa).

const rules = useRuleStore();
const type = computed(() => rules.draft?.on[0] ?? '');
const list = computed<EventSample[]>(() => (type.value ? (rules.samples[type.value] ?? []) : []));
const picked = ref<number | null>(null);
const result = ref<DryRunResult | null>(null);
const running = ref(false);

watch(type, (t) => {
  picked.value = null;
  result.value = null;
  if (t) void rules.loadSamples(t);
}, { immediate: true });

async function pick(index: number) {
  picked.value = index;
  running.value = true;
  result.value = await rules.tryWith(type.value, index);
  running.value = false;
}

const flowId = computed(() => rules.draft?.id || 'nueva');
const mine = computed(() => result.value?.decisions.find((d) => d.flow_id === flowId.value || d.flow_id === 'nueva'));
const verdict = computed(() => {
  const d = mine.value;
  if (!d) return { text: 'No corre: no escucha este aviso', tone: 'bad' as const };
  if (d.verdict === 'ran') return { text: 'Corre la regla', tone: 'ok' as const };
  if (d.verdict === 'lost_to_exclusive') return { text: 'Corre otra', tone: 'bad' as const };
  return { text: `No corre: ${d.reason ?? 'basta una condición que no se cumple'}`, tone: 'bad' as const };
});

/** Lo que identifica una muestra: quién y qué número, si el payload lo trae. */
function who(sample: EventSample): string {
  const p = sample.payload as Record<string, unknown>;
  const author = typeof p.author === 'string' ? p.author : typeof p.sender === 'string' ? p.sender : '';
  const number = typeof p.number === 'number' ? `#${p.number}` : '';
  return [author, number].filter(Boolean).join(' · ') || sample.type;
}
function ago(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return minutes < 60 ? `hace ${minutes} min` : `hace ${Math.round(minutes / 60)} h`;
}
</script>

<template>
  <BlockCard title="Probar" hint="Pasa un aviso real por la regla, como está ahora. Nada corre.">
    <p v-if="!type" class="try__note">Elige un aviso en Cuándo para probarla.</p>
    <p v-else-if="list.length === 0" class="try__note">Todavía no llegó un aviso de este tipo.</p>
    <template v-else>
      <span class="uc-label" id="try-samples">Elige una muestra</span>
      <div class="try__samples" role="radiogroup" aria-labelledby="try-samples">
        <button
          v-for="(s, i) in list.slice(0, 6)"
          :key="s.recorded_at"
          type="button"
          class="try__sample"
          role="radio"
          :aria-checked="picked === i"
          data-test="sample"
          @click="pick(i)"
        >
          <span class="try__who">{{ who(s) }}</span>
          <span class="try__when">{{ ago(s.recorded_at) }}</span>
        </button>
      </div>
    </template>

    <div v-if="running" class="skeleton try__bone" aria-busy="true"><span class="sr-only">probando</span></div>
    <section v-else-if="result" class="try__result" aria-live="polite" data-test="try-result">
      <p class="try__verdict" :class="`try__verdict--${verdict.tone}`">
        <span aria-hidden="true">{{ verdict.tone === 'ok' ? '✓' : '✗' }}</span> {{ verdict.text }}
      </p>
      <p v-if="result.paused" class="try__note">La organización está en pausa: hoy no correría nada.</p>
      <p v-if="mine?.verdict === 'ran' && rules.draft?.whenText !== undefined" class="try__note">
        <span class="try__ai">IA</span> IA decide se decide al correr; la prueba no le pregunta a la IA.
      </p>
      <ol v-if="mine?.verdict === 'ran' && mine.steps?.length" class="try__steps">
        <li v-for="(s, i) in mine.steps" :key="i">{{ s.type }}<span v-if="s.id"> · <span class="mono">{{ s.id }}</span></span></li>
      </ol>
    </section>
  </BlockCard>
</template>

<style scoped>
.try__note {
  margin: 0;
  color: var(--fg-dim);
  font-size: var(--fs-body-sm);
}
.try__samples {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}
.try__sample {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-height: var(--tap-h);
  padding: 0.4rem 0.6rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--panel-alt);
  color: var(--fg);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.try__sample[aria-checked="true"] {
  border-color: var(--primary);
}
.try__who {
  font-weight: 600;
}
.try__when {
  color: var(--fg-dim);
  font-size: var(--fs-chrome);
}
.try__bone {
  height: 4rem;
  border-radius: var(--radius);
}
.try__result {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}
.try__verdict {
  margin: 0;
  padding: 0.4rem 0.6rem;
  border-radius: var(--radius-sm);
  font-weight: 600;
}
.try__verdict--ok {
  background: var(--green-bg);
  color: var(--green);
}
.try__verdict--bad {
  background: var(--red-bg);
  color: var(--danger);
}
.try__ai {
  padding: 0 0.3rem;
  border: 1px solid var(--border-hi);
  border-radius: var(--radius-sm);
  font-family: var(--font-mono);
  font-size: var(--fs-chrome);
}
.try__steps {
  margin: 0;
  padding-left: 1.25rem;
  font-size: var(--fs-body-sm);
}
@media (min-width: 768px) {
  .try__samples {
    flex-direction: row;
    flex-wrap: wrap;
  }
}
</style>
