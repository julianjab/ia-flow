/**
 * El tablero de tarjetas mientras se edita, sin red: qué tarjetas hay en cada lugar y en qué orden,
 * agregar, quitar y reordenar. El orden de un lugar es la prioridad: si varias tarjetas aplican al
 * mismo evento, corre la primera.
 */
import {
  type AgentCard,
  type CardAgent,
  type CardCondition,
  type CardPlace,
  type CardRun,
  type CardTrigger,
  CUSTOM_AGENT_PREFIX,
  type FlowCatalog,
  type FlowInput,
} from '@ia-flow/shared'
import { newRun, seededAgent, seededCards } from '@/features/flows/draft'
import { ALSO_ON } from '@/features/flows/fields'

type Board = FlowInput['board']

/** Lo que se agrega desde «+ Agregar agente»: un agente del catálogo o uno propio. */
export const CUSTOM_CHOICE = 'custom'

export const ANYWHERE: CardPlace = { anywhere: true }

export const samePlace = (a: CardPlace, b: CardPlace) =>
  'anywhere' in a ? 'anywhere' in b : 'column' in b && a.column === b.column

const priority = (card: AgentCard) => Math.min(...card.runs.map((run) => run.order))

/** Las tarjetas de un lugar con su índice en el tablero, en su orden. */
export function cardsAt(board: Board, place: CardPlace): Array<{ card: AgentCard; index: number }> {
  return board.cards
    .map((card, index) => ({ card, index }))
    .filter(({ card }) => samePlace(card.place, place))
    .sort((a, b) => priority(a.card) - priority(b.card) || a.index - b.index)
}

/** Mueve una tarjeta dentro de su lugar (de la posición `from` a `to`) y renumera la prioridad de
 *  las tarjetas de ese lugar. */
export function reorder(board: Board, place: CardPlace, from: number, to: number): Board {
  const order = cardsAt(board, place).map(({ index }) => index)
  if (to < 0 || to >= order.length || from === to) return board
  const [moved] = order.splice(from, 1)
  order.splice(to, 0, moved as number)
  const cards = [...board.cards]
  order.forEach((index, position) => {
    const card = cards[index] as AgentCard
    cards[index] = { ...card, runs: card.runs.map((run) => ({ ...run, order: position })) }
  })
  return { ...board, cards }
}

const nextOrder = (board: Board, place: CardPlace) =>
  cardsAt(board, place).reduce((max, { card }) => Math.max(max, priority(card) + 1), 0)

const firstRun = (place: CardPlace, order: number): CardRun =>
  newRun('anywhere' in place ? ['comment'] : ['arrive'], [], order)

/** Suma una tarjeta en un lugar: de un agente que ya está, de uno del catálogo (sembrado) o de uno
 *  propio con su prompt vacío. Devuelve el flujo y el índice de la tarjeta nueva. */
export function addCard(
  input: FlowInput,
  choice: string,
  place: CardPlace,
  catalog: FlowCatalog,
): { input: FlowInput; added: number } {
  const board = input.board
  const order = nextOrder(board, place)
  const seed = catalog.agents.find((agent) => agent.id === choice)
  let agents = board.agents
  let id = choice
  if (choice === CUSTOM_CHOICE) {
    const taken = new Set(board.agents.map((agent) => agent.id))
    let n = 1
    while (taken.has(`${CUSTOM_AGENT_PREFIX}${n}`)) n++
    id = `${CUSTOM_AGENT_PREFIX}${n}`
    agents = [...agents, ownAgent(id)]
  } else if (seed && !board.agents.some((agent) => agent.id === choice)) {
    agents = [...agents, seededAgent(seed, input.source, catalog)]
  }
  const seededRun =
    seed && !('anywhere' in place) && !board.agents.some((agent) => agent.id === choice)
      ? seededCards(seed, input.source, catalog, order)[0]?.runs[0]
      : undefined
  const card: AgentCard = { agent: id, place, runs: [seededRun ?? firstRun(place, order)] }
  const cards = [...board.cards, card]
  return { input: { ...input, board: { ...board, agents, cards } }, added: cards.length - 1 }
}

export function ownAgent(id: string): CardAgent {
  return {
    id,
    prompt: '',
    runsWhere: 'default',
    where: {},
    uses: [],
    exits: [
      { name: 'done', when: 'Terminó lo que tenía que hacer.', effects: [{ kind: 'nothing' }] },
    ],
    advanced: {},
  }
}

/** Quita una tarjeta. Un agente sin tarjetas sale del flujo. */
export function removeCard(board: Board, index: number): Board {
  const gone = board.cards[index]
  const cards = board.cards.filter((_, i) => i !== index)
  const agents = cards.some((card) => card.agent === gone?.agent)
    ? board.agents
    : board.agents.filter((agent) => agent.id !== gone?.agent)
  return { ...board, cards, agents }
}

export const updateCard = (board: Board, index: number, card: AgentCard): Board => ({
  ...board,
  cards: board.cards.map((old, i) => (i === index ? card : old)),
})

export const updateAgent = (board: Board, agent: CardAgent): Board => ({
  ...board,
  agents: board.agents.map((old) => (old.id === agent.id ? agent : old)),
})

/** Otros disparadores: la vía deja su pipeline y el runner le arma una nueva con sus defaults. */
export function withTriggers(run: CardRun, triggers: CardTrigger[]): CardRun {
  const { pipeline: _pipeline, on: _on, ...rest } = run
  return {
    ...rest,
    triggers,
    advanced: {},
    filters: { column: run.filters.column },
  }
}

/**
 * Lo que hace el runner con una vía nueva, en palabras: el espejo de `defaultAdvanced` de
 * `compilePipelines` (runner). Una vía leída de la config conserva lo suyo.
 */
export function advancedSummary(run: CardRun): string[] {
  if (run.pipeline) {
    const keys = Object.keys(run.advanced)
    return keys.length
      ? [`Conserva lo de su pipeline (${run.pipeline}): ${keys.join(', ')}.`]
      : [`Conserva lo de su pipeline (${run.pipeline}).`]
  }
  const human = run.triggers.some((t) => ['comment', 'pr_review', 'labeled'].includes(t))
  return [
    'Una ejecución por tarea a la vez.',
    run.triggers.includes('arrive')
      ? 'Si ya corre algo y la card cambia de columna, lo interrumpe.'
      : human
        ? 'Si ya corre algo, espera en la cola sin reemplazar lo que espera.'
        : 'Si ya corre algo, espera.',
    'Lo que escribe el propio runner (sus comentarios, los bots) no la dispara.',
  ]
}

/** Cómo se llama un agente en el tablero: el nombre del catálogo, o «Agente propio n». */
export function agentName(id: string, catalog: FlowCatalog): string {
  const known = catalog.agents.find((agent) => agent.id === id)
  if (known) return known.name
  return id.startsWith(CUSTOM_AGENT_PREFIX)
    ? `Agente propio ${id.slice(CUSTOM_AGENT_PREFIX.length)}`
    : id
}

const sameCondition = (a: CardCondition, b: CardCondition) =>
  JSON.stringify(a) === JSON.stringify(b)

export const hasTrigger = (card: AgentCard, trigger: CardTrigger) =>
  card.runs.some((run) => run.triggers.includes(trigger))

/** Si `trigger` es lo único que dispara la tarjeta: apagarlo la dejaría sin correr nunca. */
export const onlyTrigger = (card: AgentCard, trigger: CardTrigger) =>
  card.runs.every((run) => run.triggers.length === 1 && run.triggers[0] === trigger)

/** Saca un disparador de una vía que tiene varios (leída así de la config): cambian sus eventos,
 *  así que deja su pipeline. Si era de «también ante…», se lleva su condición. */
function withoutTrigger(run: CardRun, trigger: CardTrigger): CardRun {
  const next = withTriggers(
    run,
    run.triggers.filter((t) => t !== trigger),
  )
  const preset = ALSO_ON.find((also) => also.trigger === trigger)?.condition
  if (!preset) return next
  const step = next.conditions.step.filter((c) => !sameCondition(c, preset))
  return { ...next, conditions: { ...next.conditions, step } }
}

/**
 * Prende o apaga un disparador de la tarjeta. Prenderlo suma una vía aparte (con la condición que
 * lo hace útil, si es de «también ante…»), con la prioridad de la tarjeta: las vías que ya tenía
 * no se tocan, así que siguen en su pipeline y con su lugar entre las otras tarjetas. Apagarlo
 * quita la vía que corría sólo por él. El último no se apaga.
 */
export function toggleTrigger(card: AgentCard, trigger: CardTrigger): AgentCard {
  if (!hasTrigger(card, trigger)) {
    const preset = ALSO_ON.find((also) => also.trigger === trigger)?.condition
    const run = newRun([trigger], preset ? [preset] : [], priority(card))
    return { ...card, runs: [...card.runs, run] }
  }
  if (onlyTrigger(card, trigger)) return card
  const runs = card.runs.flatMap((run) => {
    if (!run.triggers.includes(trigger)) return [run]
    return run.triggers.length === 1 ? [] : [withoutTrigger(run, trigger)]
  })
  return { ...card, runs }
}

/** Un brief (markdown) como texto corrido para la tarjeta del tablero: sin títulos, viñetas,
 *  énfasis, código ni links, en una línea. */
export function plainBrief(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+)/gm, '')
    .replace(/\*\*|~~|`/g, '')
    .replace(/(?<!\w)[*_](\S(?:[^*_]*\S)?)[*_](?!\w)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}
