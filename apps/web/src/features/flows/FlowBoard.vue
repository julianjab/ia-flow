<script setup lang="ts">
import type { CardPlace, FlowCatalog, FlowInput } from '@ia-flow/shared';
import { computed, onBeforeUnmount, ref } from 'vue';
import BoardCard from '@/features/flows/BoardCard.vue';
import { ANYWHERE, CUSTOM_CHOICE, cardsAt } from '@/features/flows/board';
import { columnsFor, fromTemplate } from '@/features/flows/draft';

// El tablero del flujo: una columna por estado de su fuente con sus tarjetas en orden (la primera
// que aplica a un evento es la que corre), la franja de lo que corre en cualquier columna, y lo
// hecho a mano en la config, que se ve con su motivo y no se edita.

const props = defineProps<{ input: FlowInput; catalog: FlowCatalog; selected: number | null }>();
const emit = defineEmits<{
  select: [index: number];
  add: [choice: string, place: CardPlace];
  reorder: [place: CardPlace, from: number, to: number];
}>();

const lanes = computed(() => [
  ...columnsFor(props.input.source, props.catalog).map((column) => ({
    key: column.id,
    name: column.name,
    place: { column: column.id } as CardPlace,
    runs: column.runs_agents,
    cards: cardsAt(props.input.board, { column: column.id }),
  })),
]);
const anywhere = computed(() => cardsAt(props.input.board, ANYWHERE));
const agentOf = (id: string) => props.input.board.agents.find((agent) => agent.id === id);
const seeded = (id: string) => {
  const agent = agentOf(id);
  return !!agent && fromTemplate(agent, props.input.source, props.catalog);
};

function add(event: Event, place: CardPlace) {
  const select = event.target as HTMLSelectElement;
  if (select.value) emit('add', select.value, place);
  select.value = '';
}

// Arrastrar con el handle: Pointer Events (la API de drag de HTML5 no dispara en táctil). La
// posición de destino sale de los centros de las tarjetas del mismo lugar.
const drag = ref<{ key: string; place: CardPlace; from: number; to: number; list: HTMLElement } | null>(null);
function grab(event: PointerEvent, key: string, place: CardPlace, from: number) {
  const list = (event.currentTarget as HTMLElement).closest('[data-lane]') as HTMLElement | null;
  if (!list || event.button !== 0) return;
  drag.value = { key, place, from, to: from, list };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', drop, { once: true });
}
function move(event: PointerEvent) {
  if (!drag.value) return;
  const centers = [...drag.value.list.querySelectorAll<HTMLElement>('[data-pos]')].map((el) => {
    const box = el.getBoundingClientRect();
    return box.top + box.height / 2;
  });
  const below = centers.filter((center) => center < event.clientY).length;
  drag.value.to = Math.max(0, Math.min(centers.length - 1, below > drag.value.from ? below - 1 : below));
}
function drop() {
  window.removeEventListener('pointermove', move);
  const done = drag.value;
  drag.value = null;
  if (done && done.to !== done.from) emit('reorder', done.place, done.from, done.to);
}
onBeforeUnmount(() => window.removeEventListener('pointermove', move));
</script>

<template>
  <div class="fb">
    <div class="fb__cols" role="list" aria-label="Columnas del flujo">
      <section v-for="lane in lanes" :key="lane.key" class="fb__col" :class="{ 'fb__col--idle': !lane.runs }" role="listitem" :aria-label="lane.name">
        <h3 class="fb__name">{{ lane.name }}<span v-if="lane.cards.length" class="fb__count">{{ lane.cards.length }}</span></h3>
        <ol class="fb__cards" :data-lane="lane.key">
          <li v-for="(item, position) in lane.cards" :key="item.index" :data-pos="position" :class="{ 'fb__slot--to': drag?.key === lane.key && drag.to === position && drag.to !== drag.from }">
            <BoardCard
              :card="item.card"
              :agent="agentOf(item.card.agent)"
              :catalog="catalog"
              :selected="selected === item.index"
              :position="position"
              :count="lane.cards.length"
              :seeded="seeded(item.card.agent)"
              @select="emit('select', item.index)"
              @move="emit('reorder', lane.place, position, $event)"
              @grab="grab($event, lane.key, lane.place, position)"
            />
          </li>
        </ol>
        <p v-if="!lane.cards.length" class="fb__empty">{{ lane.runs ? 'Ninguna tarjeta: espera a una persona.' : 'Acá no corren agentes.' }}</p>
        <template v-if="lane.runs">
          <label class="sr-only" :for="`fb-add-${lane.key}`">Agregar una tarjeta en {{ lane.name }}</label>
          <select :id="`fb-add-${lane.key}`" class="fb__add" :data-test="`add-card-${lane.key}`" @change="add($event, lane.place)">
            <option value="">+ Agregar agente</option>
            <option v-for="known in catalog.agents" :key="known.id" :value="known.id">{{ known.name }}</option>
            <option :value="CUSTOM_CHOICE">Agente propio…</option>
          </select>
        </template>
      </section>
    </div>

    <section class="fb__strip" aria-labelledby="fb-anywhere">
      <h3 id="fb-anywhere" class="fb__name">En cualquier columna<span v-if="anywhere.length" class="fb__count">{{ anywhere.length }}</span></h3>
      <p class="fb__note">Corren donde esté la card: el CI en rojo, un review con cambios, un comentario.</p>
      <ol class="fb__cards fb__cards--strip" data-lane="anywhere">
        <li v-for="(item, position) in anywhere" :key="item.index" :data-pos="position">
          <BoardCard
            :card="item.card"
            :agent="agentOf(item.card.agent)"
            :catalog="catalog"
            :selected="selected === item.index"
            :position="position"
            :count="anywhere.length"
            :seeded="seeded(item.card.agent)"
            @select="emit('select', item.index)"
            @move="emit('reorder', ANYWHERE, position, $event)"
            @grab="grab($event, 'anywhere', ANYWHERE, position)"
          />
        </li>
      </ol>
      <label class="sr-only" for="fb-add-anywhere">Agregar una tarjeta en cualquier columna</label>
      <select id="fb-add-anywhere" class="fb__add" data-test="add-card-anywhere" @change="add($event, ANYWHERE)">
        <option value="">+ Agregar agente</option>
        <option v-for="known in catalog.agents" :key="known.id" :value="known.id">{{ known.name }}</option>
        <option :value="CUSTOM_CHOICE">Agente propio…</option>
      </select>
    </section>

    <section v-if="input.board.manual.length" class="fb__strip" aria-labelledby="fb-manual">
      <h3 id="fb-manual" class="fb__name">Hecho a mano en la config</h3>
      <p class="fb__note">Sigue corriendo tal cual; se edita en el YAML.</p>
      <ul class="fb__manual">
        <li v-for="piece in input.board.manual" :key="`${piece.kind}-${piece.id}`" class="fb__piece" data-test="manual-piece">
          <span class="fb__piece-id">{{ piece.kind === 'agent' ? 'Agente' : 'Pipeline' }} <code>{{ piece.id }}</code></span>
          <span v-for="reason in piece.reasons" :key="reason" class="fb__reason">{{ reason }}</span>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.fb { display: flex; flex-direction: column; gap: 0.75rem; min-width: 0; }
/* Las columnas bajan de fila antes que pedir scroll horizontal. */
.fb__cols { display: grid; grid-template-columns: repeat(auto-fill, minmax(10.5rem, 1fr)); gap: 0.5rem; }
.fb__col, .fb__strip { display: flex; flex-direction: column; gap: 0.5rem; padding: 0.6rem; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--panel); min-width: 0; }
.fb__col { min-height: 9rem; }
.fb__col--idle { background: var(--bg); }
.fb__name { margin: 0; display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; font-size: var(--fs-body-sm); font-weight: 600; color: var(--fg); }
.fb__count { font-size: var(--fs-micro); color: var(--fg-dim); font-weight: 500; }
.fb__note { margin: 0; font-size: var(--fs-chrome); color: var(--fg-dim); }
.fb__cards { display: flex; flex-direction: column; gap: 0.4rem; margin: 0; padding: 0; list-style: none; min-width: 0; }
.fb__cards--strip { display: grid; grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr)); }
.fb__slot--to { outline: 2px dashed var(--primary); outline-offset: 2px; border-radius: var(--radius); }
.fb__add {
  min-height: var(--tap-h); margin-top: auto; padding: 0 0.5rem; border: 1px dashed var(--border-hi); border-radius: var(--radius);
  background: none; color: var(--fg-mute); font-family: var(--font-body); font-size: var(--fs-input); cursor: pointer;
}
.fb__add:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
.fb__empty { margin: 0; font-size: var(--fs-chrome); color: var(--fg-dimmer); }
.fb__manual { display: flex; flex-direction: column; gap: 0.35rem; margin: 0; padding: 0; list-style: none; }
.fb__piece { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.35rem 0.6rem; padding: 0.4rem 0.6rem; border: 1px dashed var(--border); border-radius: var(--radius); }
.fb__piece-id { font-size: var(--fs-body-sm); color: var(--fg-mute); }
.fb__reason { font-size: var(--fs-chrome); color: var(--fg-dim); }
</style>
