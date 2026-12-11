<script setup lang="ts">
import type { AgentCard, CardAgent, FlowCatalog } from '@ia-flow/shared';
import { computed } from 'vue';
import { agentName, plainBrief } from '@/features/flows/board';
import { triggerLabel } from '@/features/flows/fields';

// Una tarjeta cerrada en el tablero: el agente, por qué corre ahí, qué la dispara y dónde corre.
// El handle la reordena: se arrastra con el mouse o el dedo, y con Alt+↑/↓ cuando tiene el foco
// (↑/↓ solas quedan para moverse entre tarjetas).

const props = defineProps<{ card: AgentCard; agent: CardAgent | undefined; catalog: FlowCatalog; selected: boolean; position: number; count: number; seeded: boolean }>();
const emit = defineEmits<{ select: []; move: [to: number]; grab: [event: PointerEvent] }>();

const name = computed(() => agentName(props.card.agent, props.catalog));
const brief = computed(() => plainBrief(props.card.runs.find((run) => run.brief)?.brief ?? props.catalog.agents.find((a) => a.id === props.card.agent)?.does ?? ''));
const triggers = computed(() => [...new Set(props.card.runs.flatMap((run) => run.triggers))].map(triggerLabel));
const model = computed(() => {
  const id = props.agent?.where.providerConfig?.model as string | undefined;
  if (props.agent?.runsWhere === 'conditional') return 'según la task';
  const host = props.agent?.where.provider;
  const modelName = props.catalog.models.find((m) => m.id === id)?.name ?? id;
  return [host, modelName].filter(Boolean).join(' · ') || 'el de la organización';
});

function key(event: KeyboardEvent) {
  if (!event.altKey) return;
  const to = event.key === 'ArrowUp' ? props.position - 1 : event.key === 'ArrowDown' ? props.position + 1 : null;
  if (to === null || to < 0 || to >= props.count) return;
  event.preventDefault();
  emit('move', to);
}
</script>

<template>
  <div class="bc" :class="{ 'bc--on': selected }">
    <button
      type="button"
      class="bc__handle"
      :aria-label="`Reordenar ${name} (posición ${position + 1} de ${count}, Alt+↑/↓)`"
      :disabled="count < 2"
      @keydown="key"
      @pointerdown="emit('grab', $event)"
    >
      ⠿
    </button>
    <button type="button" class="bc__open" :aria-pressed="selected" :data-test="`card-${card.agent}`" @click="emit('select')">
      <span class="bc__name">
        {{ name }}
        <span v-if="seeded" class="bc__tag">plantilla</span>
      </span>
      <span class="bc__brief">{{ brief }}</span>
      <span class="bc__tags">
        <span v-for="label in triggers" :key="label" class="bc__tag">{{ label }}</span>
        <span class="bc__tag bc__tag--where">{{ model }}</span>
      </span>
    </button>
  </div>
</template>

<style scoped>
.bc { display: flex; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel-alt); min-width: 0; }
.bc--on { border-color: var(--border-hi); background: var(--panel-hi); }
.bc__handle {
  flex: none; width: var(--tap-h-sm); min-height: var(--tap-h); border: 0; border-right: 1px solid var(--border-mute);
  background: none; color: var(--fg-dim); cursor: grab; touch-action: none; font-size: var(--fs-body);
}
.bc__handle:disabled { cursor: default; color: var(--fg-dimmer); }
.bc__handle:focus-visible, .bc__open:focus-visible { outline: 2px solid var(--primary); outline-offset: -2px; }
.bc__open {
  flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 0.3rem; min-height: var(--tap-h); padding: 0.55rem 0.65rem;
  border: 0; background: none; color: var(--fg); font: inherit; text-align: left; cursor: pointer;
}
.bc__name { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; font-weight: 600; font-size: var(--fs-body-sm); }
.bc__brief { font-size: var(--fs-chrome); color: var(--fg-mute); overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.bc__tags { display: flex; flex-wrap: wrap; gap: 0.25rem; }
.bc__tag { font-size: var(--fs-micro); font-weight: 400; line-height: var(--row-h); padding: 0 0.45rem; border-radius: var(--radius-sm); background: var(--panel-top); color: var(--fg-mute); }
.bc__tag--where { color: var(--fg-dim); }
</style>
