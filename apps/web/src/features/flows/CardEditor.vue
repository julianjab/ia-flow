<script setup lang="ts">
import type { AgentCard, CardAgent, FlowCatalog, FlowColumn, FlowInput } from '@ia-flow/shared';
import { computed } from 'vue';
import { advancedSummary, agentName } from '@/features/flows/board';
import CardExits from '@/features/flows/CardExits.vue';
import CardUses from '@/features/flows/CardUses.vue';
import CardWhen from '@/features/flows/CardWhen.vue';
import CardWhere from '@/features/flows/CardWhere.vue';
import { fromTemplate } from '@/features/flows/draft';

// Una tarjeta abierta: el agente en su lugar, en cinco secciones — cuándo corre, su brief, sus
// salidas, qué puede usar y dónde corre — y «Avanzado» cerrado con lo que el runner hace solo.
// El brief y cuándo corre son de la tarjeta; lo demás es del agente y vale en todos sus lugares.

const props = defineProps<{ input: FlowInput; index: number; catalog: FlowCatalog; columns: FlowColumn[] }>();
const emit = defineEmits<{ card: [card: AgentCard]; agent: [agent: CardAgent]; remove: [] }>();

const card = computed(() => props.input.board.cards[props.index] as AgentCard);
const agent = computed(() => props.input.board.agents.find((a) => a.id === card.value.agent));
const known = computed(() => props.catalog.agents.find((a) => a.id === card.value.agent));
const places = computed(() => props.input.board.cards.filter((c) => c.agent === card.value.agent).length);
const seeded = computed(() => !!agent.value && fromTemplate(agent.value, props.input.source, props.catalog));
const agents = computed(() => props.input.board.agents.map((a) => ({ id: a.id, name: agentName(a.id, props.catalog) })));
const advancedKeys = computed(() => Object.keys(agent.value?.advanced ?? {}));

const setAgent = (patch: Partial<CardAgent>) => agent.value && emit('agent', { ...agent.value, ...patch });
function setBrief(run: number, brief: string) {
  emit('card', { ...card.value, runs: card.value.runs.map((r, i) => (i === run ? { ...r, brief: brief || undefined } : r)) });
}
const text = (event: Event) => (event.target as HTMLTextAreaElement).value;
</script>

<template>
  <div v-if="agent" class="ce ff-col">
    <header class="ce__id">
      <div>
        <h3 class="ce__name">{{ agentName(agent.id, catalog) }}</h3>
        <p class="ce__does">{{ known?.does ?? 'Agente propio: sus instrucciones las escribís vos.' }}</p>
      </div>
      <span v-if="seeded" class="ce__tag">de la plantilla</span>
    </header>

    <section class="ff-band" aria-labelledby="ce-when">
      <h4 id="ce-when" class="ce__h">Cuándo corre</h4>
      <CardWhen :card="card" :columns="columns" :signals="catalog.signals" @update="emit('card', $event)" />
    </section>

    <section class="ff-band" aria-labelledby="ce-brief">
      <h4 id="ce-brief" class="ce__h">Brief</h4>
      <div v-for="(run, i) in card.runs" :key="i" class="ff-row">
        <label class="uc-label" :for="`ce-brief-${i}`">Por qué corre acá{{ card.runs.length > 1 ? ` · vía ${i + 1}` : '' }}</label>
        <textarea :id="`ce-brief-${i}`" class="ff-field ff-textarea ce__text" rows="2" :value="run.brief ?? ''" placeholder="— sin brief: sólo sus instrucciones —" data-test="card-brief" @change="setBrief(i, text($event))" />
      </div>
      <div class="ff-row">
        <label class="uc-label" for="ce-prompt">Instrucciones del agente</label>
        <textarea id="ce-prompt" class="ff-field ff-textarea ce__text" rows="5" :value="agent.prompt" placeholder="Qué tiene que hacer con el issue, paso a paso." data-test="agent-prompt" @change="setAgent({ prompt: text($event) })" />
        <p v-if="!agent.prompt.trim()" class="ff-error">Sin instrucciones no se puede guardar: no tiene plantilla.</p>
        <p v-else-if="places > 1" class="ff-hint">Valen en sus {{ places }} tarjetas.</p>
      </div>
    </section>

    <section class="ff-band" aria-labelledby="ce-exits">
      <h4 id="ce-exits" class="ce__h">Salidas</h4>
      <CardExits :exits="agent.exits" :columns="columns" :agents="agents" @update="setAgent({ exits: $event })" />
    </section>

    <section class="ff-band" aria-labelledby="ce-uses">
      <h4 id="ce-uses" class="ce__h">Qué usa</h4>
      <CardUses :uses="agent.uses" :actions="catalog.actions" @update="setAgent({ uses: $event })" />
    </section>

    <section class="ff-band" aria-labelledby="ce-where">
      <h4 id="ce-where" class="ce__h">Dónde corre</h4>
      <CardWhere :agent="agent" :providers="catalog.providers" :org-provider="input.provider" :models="catalog.models" @update="emit('agent', $event)" />
    </section>

    <details class="ff-band ff-more ce__more" data-test="card-advanced">
      <summary class="ce__h">Avanzado</summary>
      <div class="ff-more-body">
        <ul v-for="(run, i) in card.runs" :key="i" class="ce__list">
          <li v-for="line in advancedSummary(run)" :key="line">{{ line }}</li>
        </ul>
        <p class="ce__line">Si falla: le pone el label <code>blocked</code> y comenta qué pasó.</p>
        <p v-if="advancedKeys.length" class="ce__line">Conserva del agente: <span class="ff-mono">{{ advancedKeys.join(', ') }}</span>.</p>
      </div>
    </details>

    <footer class="ce__foot">
      <button type="button" class="btn btn--danger" data-test="remove-card" @click="emit('remove')">Quitar la tarjeta</button>
    </footer>
  </div>
</template>

<style scoped src="@/ui/form-fields.css"></style>
<style scoped>
.ce__id { display: flex; align-items: flex-start; justify-content: space-between; gap: 0.5rem; }
.ce__name { margin: 0; font-size: var(--fs-num); }
.ce__does { margin: 0; color: var(--fg-mute); font-size: var(--fs-body-sm); }
.ce__tag { flex: none; font-size: var(--fs-micro); line-height: var(--row-h); padding: 0 0.45rem; border-radius: var(--radius-sm); background: var(--panel-top); color: var(--fg-mute); }
.ce__h { margin: 0; font-size: var(--fs-body); font-weight: 600; color: var(--fg); }
.ce__more > summary { line-height: var(--tap-h); }
.ce__text { font-size: var(--fs-input); }
.ce__list { margin: 0; padding-left: 1.1rem; color: var(--fg-mute); font-size: var(--fs-body-sm); }
.ce__line { margin: 0; color: var(--fg-mute); font-size: var(--fs-body-sm); }
.ce__foot { display: flex; padding-top: 0.75rem; border-top: 1px solid var(--border); }
</style>
