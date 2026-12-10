/**
 * Cómo cambia un flujo mientras se edita, sin red: elegir una plantilla, cambiar de fuente,
 * agregar un agente del catálogo. Lo que el runner valida al guardar (repos de otro flujo, un
 * Project que ya no está) no se repite acá.
 */
import type {
  Flow,
  FlowAgent,
  FlowCatalog,
  FlowCatalogAgent,
  FlowColumn,
  FlowCondition,
  FlowInput,
  FlowSource,
} from '@ia-flow/shared'

const DEFAULT_TEMPLATE = 'basic'

export function columnsFor(source: FlowSource, catalog: FlowCatalog): FlowColumn[] {
  if (source.kind === 'issue_status') return catalog.issue_status_columns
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
  const wanted = agent.default_column[source.kind].toLowerCase()
  return (working.find((column) => column.id.toLowerCase() === wanted) ?? working[0])?.id ?? wanted
}

export function agentFromCatalog(
  agent: FlowCatalogAgent,
  source: FlowSource,
  catalog: FlowCatalog,
): FlowAgent {
  return {
    agent: agent.id,
    enabled: true,
    column: defaultColumn(agent, source, catalog),
    condition: agent.default_condition,
    model: agent.default_model,
    prompt: null,
    budget_usd: agent.default_budget_usd,
    max_tries: 3,
  }
}

/** Los agentes de la plantilla: los que ya estaban conservan sus ajustes, los nuevos traen los
 *  del catálogo, y los que la plantilla no tiene salen. */
export function withTemplate(
  input: FlowInput,
  templateId: string,
  catalog: FlowCatalog,
): FlowInput {
  const template = catalog.templates.find((t) => t.id === templateId)
  if (!template) return input
  const agents = template.agents.flatMap((id) => {
    const kept = input.agents.find((agent) => agent.agent === id)
    if (kept) return [kept]
    const known = catalog.agents.find((agent) => agent.id === id)
    return known ? [agentFromCatalog(known, input.source, catalog)] : []
  })
  return { ...input, template: templateId, agents }
}

/** Otra fuente: cada agente cuya columna no existe ahí vuelve a la que le toca. */
export function withSource(input: FlowInput, source: FlowSource, catalog: FlowCatalog): FlowInput {
  const working = new Set(
    columnsFor(source, catalog)
      .filter((column) => column.runs_agents)
      .map((column) => column.id),
  )
  const agents = input.agents.map((agent) => {
    if (working.has(agent.column)) return agent
    const known = catalog.agents.find((candidate) => candidate.id === agent.agent)
    return known ? { ...agent, column: defaultColumn(known, source, catalog) } : agent
  })
  return { ...input, source, agents }
}

/** Un flujo nuevo: Status del issue y la plantilla básica, sin repos. */
export function newFlow(catalog: FlowCatalog): FlowInput {
  return withTemplate(
    {
      name: 'Nuevo flujo',
      paused: false,
      repos: [],
      source: { kind: 'issue_status' },
      template: DEFAULT_TEMPLATE,
      agents: [],
      pr_rules: { ci_failed: true, changes_requested: true, mention: false },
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
  if (a.kind === 'issue_status' || b.kind === 'issue_status') return a.kind === b.kind
  return a.owner === b.owner && a.number === b.number
}

export function sourceText(source: FlowSource, catalog: FlowCatalog): string {
  if (source.kind === 'issue_status') return 'Status del issue'
  const project = catalog.projects.find(
    (p) => p.owner === source.owner && p.number === source.number,
  )
  return `Project · ${project?.title ?? `${source.owner}#${source.number}`}`
}

export function conditionText(condition: FlowCondition): string {
  if (condition.op === 'always') return 'Siempre'
  if (condition.op === 'has_label') return `Con label ${condition.label}`
  return `Sin label ${condition.label}`
}

/** Los repos que este flujo puede sumar: los del runner que no están en otro flujo. */
export function freeRepos(catalog: FlowCatalog, flows: Flow[], ownId: string | null): string[] {
  const taken = new Set(flows.filter((flow) => flow.id !== ownId).flatMap((flow) => flow.repos))
  return catalog.repos.filter((repo) => !taken.has(repo))
}
