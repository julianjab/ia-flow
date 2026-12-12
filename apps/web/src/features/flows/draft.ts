/**
 * Cómo cambia un flujo mientras se edita, sin red: sembrarlo desde una plantilla, cambiar de
 * fuente, elegir otra plantilla. Lo que el runner valida al guardar (repos de otro flujo, un
 * Project que ya no está, una salida a una columna que no existe) no se repite acá.
 */
import type {
  AgentCard,
  CardAgent,
  CardCondition,
  CardRun,
  CardTrigger,
  Flow,
  FlowCatalog,
  FlowCatalogAgent,
  FlowColumn,
  FlowInput,
  FlowSource,
} from '@ia-flow/shared'

const DEFAULT_TEMPLATE = 'basic'
/** Cómo nombra una semilla la columna de otro agente del catálogo (ver `flowSeeds.ts`). */
const AGENT_COLUMN = 'agent:'

export function columnsFor(source: FlowSource, catalog: FlowCatalog): FlowColumn[] {
  if (source.kind === 'issue_status') return catalog.issue_status_columns
  if (source.kind === 'issues') {
    return catalog.issue_boards.find((board) => board.project === source.project)?.columns ?? []
  }
  return (
    catalog.projects.find((p) => p.owner === source.owner && p.number === source.number)?.columns ??
    []
  )
}

/** La columna que le toca a un agente con esa fuente; la primera de trabajo si no la tiene. */
export function defaultColumn(
  agent: FlowCatalogAgent,
  source: FlowSource,
  catalog: FlowCatalog,
): string {
  const working = columnsFor(source, catalog).filter((column) => column.runs_agents)
  // Un board de issues declara sus columnas: puede llamarlas como un Project o como el Status.
  const wanted = (
    source.kind === 'issues'
      ? [agent.default_column.project, agent.default_column.issue_status]
      : [agent.default_column[source.kind]]
  ).map((name) => name.toLowerCase())
  const found = wanted
    .map((name) => working.find((column) => column.id.toLowerCase() === name))
    .find(Boolean)
  return (found ?? working[0])?.id ?? (wanted[0] as string)
}

/** Una vía nueva: el runner le arma su pipeline al compilar. */
export function newRun(
  triggers: CardTrigger[],
  conditions: CardCondition[],
  order: number,
  brief?: string,
): CardRun {
  return {
    order,
    triggers,
    conditions: { pipeline: [], step: conditions },
    grouped: false,
    judge: {},
    ...(brief ? { brief } : {}),
    filters: { column: 'item.status' },
    advanced: {},
  }
}

/** El agente de la semilla con las columnas de sus salidas resueltas para esta fuente. */
export function seededAgent(
  seed: FlowCatalogAgent,
  source: FlowSource,
  catalog: FlowCatalog,
): CardAgent {
  const column = (value: string) => {
    if (!value.startsWith(AGENT_COLUMN)) return value
    const other = catalog.agents.find((agent) => agent.id === value.slice(AGENT_COLUMN.length))
    return other ? defaultColumn(other, source, catalog) : value
  }
  return {
    ...seed.agent,
    exits: seed.agent.exits.map((exit) => ({
      ...exit,
      effects: exit.effects.map((effect) => {
        if (effect.kind === 'move') return { ...effect, column: column(effect.column) }
        if (effect.kind === 'deliver_pr') return { ...effect, then: column(effect.then) }
        return effect
      }),
    })),
  }
}

/** Las tarjetas de la semilla: la de su columna y las de «en cualquier columna». */
export function seededCards(
  seed: FlowCatalogAgent,
  source: FlowSource,
  catalog: FlowCatalog,
  order: number,
): AgentCard[] {
  return [
    {
      agent: seed.id,
      place: { column: defaultColumn(seed, source, catalog) },
      runs: [newRun(['arrive'], seed.arrive.conditions, order, seed.arrive.brief)],
    },
    ...seed.anywhere.map((extra) => ({
      agent: seed.id,
      place: { anywhere: true as const },
      runs: [newRun(extra.triggers, extra.conditions, order, extra.brief)],
    })),
  ]
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Si el agente sigue como lo trajo la plantilla (con esta fuente). */
export function fromTemplate(agent: CardAgent, source: FlowSource, catalog: FlowCatalog): boolean {
  const seed = catalog.agents.find((known) => known.id === agent.id)
  return !!seed && same(agent, seededAgent(seed, source, catalog))
}

/** Los agentes de la plantilla: los que ya estaban conservan sus tarjetas y ajustes, los nuevos
 *  se siembran, y los del catálogo que la plantilla no tiene salen. Los propios se quedan. */
export function withTemplate(
  input: FlowInput,
  templateId: string,
  catalog: FlowCatalog,
): FlowInput {
  const template = catalog.templates.find((t) => t.id === templateId)
  if (!template) return input
  const known = new Set(catalog.agents.map((agent) => agent.id))
  const wanted = new Set(template.agents)
  const stays = (id: string) => !known.has(id) || wanted.has(id)
  const board = {
    ...input.board,
    cards: input.board.cards.filter((card) => stays(card.agent)),
    agents: input.board.agents.filter((agent) => stays(agent.id)),
  }
  template.agents.forEach((id, order) => {
    const seed = catalog.agents.find((agent) => agent.id === id)
    if (!seed || board.agents.some((agent) => agent.id === id)) return
    board.agents.push(seededAgent(seed, input.source, catalog))
    board.cards.push(...seededCards(seed, input.source, catalog, order))
  })
  return { ...input, template: templateId, board }
}

/** Otra fuente: cada tarjeta cuya columna no existe ahí vuelve a la que le toca, y un agente que
 *  seguía como su plantilla toma las columnas de la nueva fuente en sus salidas. */
export function withSource(input: FlowInput, source: FlowSource, catalog: FlowCatalog): FlowInput {
  const working = columnsFor(source, catalog).filter((column) => column.runs_agents)
  const ids = new Set(working.map((column) => column.id))
  const cards = input.board.cards.map((card) => {
    if (!('column' in card.place) || ids.has(card.place.column)) return card
    const seed = catalog.agents.find((agent) => agent.id === card.agent)
    const column = seed ? defaultColumn(seed, source, catalog) : working[0]?.id
    return column ? { ...card, place: { column } } : card
  })
  const agents = input.board.agents.map((agent) => {
    const seed = catalog.agents.find((known) => known.id === agent.id)
    return seed && fromTemplate(agent, input.source, catalog)
      ? seededAgent(seed, source, catalog)
      : agent
  })
  return { ...input, source, board: { ...input.board, cards, agents } }
}

/** Un flujo nuevo: Status del issue y la plantilla básica sembrada, sin repos. Se puede guardar
 *  sin tocar nada. */
export function newFlow(catalog: FlowCatalog): FlowInput {
  return withTemplate(
    {
      name: 'Nuevo flujo',
      paused: false,
      repos: [],
      source: { kind: 'issue_status' },
      template: DEFAULT_TEMPLATE,
      ...(catalog.providers[0] ? { provider: catalog.providers[0] } : {}),
      board: { cards: [], agents: [], manual: [] },
    },
    DEFAULT_TEMPLATE,
    catalog,
  )
}

/** Una copia suelta del flujo guardado. Por JSON y no `structuredClone`: el flujo llega desde el
 *  store como proxy reactivo, que `structuredClone` no sabe copiar; es JSON plano igual. */
export function toInput(flow: Flow): FlowInput {
  const { id: _id, created_at: _created, updated_at: _updated, ...input } = flow
  return JSON.parse(JSON.stringify(input)) as FlowInput
}

export function sameSource(a: FlowSource, b: FlowSource): boolean {
  if (a.kind === 'project' && b.kind === 'project') {
    return a.owner === b.owner && a.number === b.number
  }
  if (a.kind === 'issues' && b.kind === 'issues') return a.project === b.project
  return a.kind === b.kind && a.kind === 'issue_status'
}

export function sourceText(source: FlowSource, catalog: FlowCatalog): string {
  if (source.kind === 'issue_status') return 'Status del issue'
  if (source.kind === 'issues') return `Issues · ${source.project}`
  const project = catalog.projects.find(
    (p) => p.owner === source.owner && p.number === source.number,
  )
  return `Project · ${project?.title ?? `${source.owner}#${source.number}`}`
}

/** Los repos que este flujo puede sumar: los del runner que no están en otro flujo. */
export function freeRepos(catalog: FlowCatalog, flows: Flow[], ownId: string | null): string[] {
  const taken = new Set(flows.filter((flow) => flow.id !== ownId).flatMap((flow) => flow.repos))
  return catalog.repos.filter((repo) => !taken.has(repo))
}

/** Lo que se manda al guardar: sin efectos de labels que no ponen ni sacan ninguna (quedan así
 *  mientras se edita). Una salida que se queda sin efectos por eso es «nada». */
export function forSave(input: FlowInput): FlowInput {
  const agents = input.board.agents.map((agent) => ({
    ...agent,
    exits: agent.exits.map((exit) => {
      if (exit.manual) return exit
      const effects = exit.effects.filter(
        (effect) => effect.kind !== 'labels' || effect.add.length > 0 || effect.remove.length > 0,
      )
      if (effects.length === exit.effects.length) return exit
      return { ...exit, effects: effects.length ? effects : [{ kind: 'nothing' as const }] }
    }),
  }))
  return { ...input, board: { ...input.board, agents } }
}
