/**
 * Lo que el schema no puede ver de un flujo porque depende del catálogo o de los otros flujos:
 * que sus repos sean del runner y de nadie más, que su Project exista, que cada tarjeta corra en
 * una columna de trabajo de esa fuente y que sus salidas lleven a columnas y agentes que existen.
 * Lo que quedó a mano no se valida: se conserva tal cual. Puro: devuelve los problemas, vacío si
 * no hay.
 */
import {
  type CardAgent,
  CUSTOM_AGENT_PREFIX,
  type Flow,
  type FlowCatalog,
  type FlowColumn,
  type FlowInput,
  type FlowSource,
} from '@ia-flow/shared'

/** Las columnas de la fuente de un flujo, o `undefined` si su board no está en el catálogo. */
export function columnsOf(source: FlowSource, catalog: FlowCatalog): FlowColumn[] | undefined {
  if (source.kind === 'issue_status') return catalog.issue_status_columns
  if (source.kind === 'issues') {
    return catalog.issue_boards.find((board) => board.project === source.project)?.columns
  }
  return catalog.projects.find(
    (project) => project.owner === source.owner && project.number === source.number,
  )?.columns
}

function repoProblems(repos: string[], catalog: FlowCatalog, others: Flow[]): string[] {
  const known = new Set(catalog.repos)
  const problems = repos.flatMap((repo) => {
    const owner = others.find((flow) => flow.repos.includes(repo))
    return [
      ...(known.has(repo) ? [] : [`${repo} no es un repo de este runner`]),
      ...(owner ? [`${repo} ya está en el flujo «${owner.name}»`] : []),
    ]
  })
  if (new Set(repos).size !== repos.length) problems.push('Hay un repo repetido')
  return problems
}

/** Las columnas a las que lleva una salida: mover, o entregar el PR y pasar a otra. */
function exitColumns(agent: CardAgent): string[] {
  return agent.exits.flatMap((exit) =>
    exit.manual
      ? []
      : exit.effects.flatMap((effect) => {
          if (effect.kind === 'move') return [effect.column]
          if (effect.kind === 'deliver_pr') return [effect.then]
          return []
        }),
  )
}

/** Las salidas que llaman a un agente que el flujo no tiene. */
function callProblems(agent: CardAgent, agents: Set<string>): string[] {
  return agent.exits.flatMap((exit) =>
    (exit.manual ? [] : exit.effects).flatMap((effect) =>
      effect.kind === 'agent' && !agents.has(effect.agent)
        ? [`${agent.id}: la salida ${exit.name} llama a ${effect.agent}, que no existe`]
        : [],
    ),
  )
}

function agentProblems(agent: CardAgent, agents: Set<string>, columns?: FlowColumn[]): string[] {
  // Uno propio no tiene plantilla: sin prompt no hay qué correr.
  const problems =
    agent.id.startsWith(CUSTOM_AGENT_PREFIX) && !agent.prompt.trim()
      ? [`${agent.id}: le falta el prompt`]
      : []
  problems.push(...callProblems(agent, agents))
  if (!columns) return problems
  const known = new Set(columns.map((column) => column.id))
  for (const column of new Set(exitColumns(agent))) {
    if (!known.has(column))
      problems.push(`${agent.id}: una salida lleva a ${column}, que no existe`)
  }
  return problems
}

/** Dónde corre cada agente: el suyo, o el de la organización (que tiene que ser del catálogo). */
function providerProblems(input: FlowInput, catalog: FlowCatalog): string[] {
  const known = new Set(catalog.providers)
  if (input.provider !== undefined && known.size > 0 && !known.has(input.provider)) {
    return [`El provider ${input.provider} no es de este runner`]
  }
  if (input.provider !== undefined) return []
  return input.board.agents
    .filter((agent) => !agent.where.provider && !agent.where.providers)
    .map((agent) => `${agent.id}: no dice dónde corre y el flujo no tiene un provider por defecto`)
}

function boardProblems(input: FlowInput, columns?: FlowColumn[]): string[] {
  const { cards, agents } = input.board
  const ids = agents.map((agent) => agent.id)
  const problems = new Set(ids).size !== ids.length ? ['Hay un agente repetido'] : []
  const known = new Set(ids)
  for (const card of cards) {
    if (!known.has(card.agent)) problems.push(`La tarjeta de ${card.agent} no tiene su agente`)
    if (!columns || !('column' in card.place)) continue
    const { column: id } = card.place
    const column = columns.find((candidate) => candidate.id === id)
    if (!column) problems.push(`${card.agent}: la columna ${id} no existe`)
    else if (!column.runs_agents)
      problems.push(`${card.agent}: en ${column.name} no corren agentes`)
  }
  for (const agent of agents) problems.push(...agentProblems(agent, known, columns))
  return problems
}

export function validateFlow(
  input: FlowInput,
  context: { catalog: FlowCatalog; others: Flow[] },
): string[] {
  const { catalog, others } = context
  const columns = columnsOf(input.source, catalog)
  const problems = repoProblems(input.repos, catalog, others)

  if (!columns && input.source.kind === 'project') {
    problems.push(`El Project ${input.source.owner}#${input.source.number} no está en este runner`)
  }
  if (!columns && input.source.kind === 'issues') {
    problems.push(`El board de issues de ${input.source.project} no está en este runner`)
  }
  if (!catalog.templates.some((template) => template.id === input.template)) {
    problems.push(`La plantilla ${input.template} no existe`)
  }
  // Sin columnas (un Project que no está) ya hay un problema de fuente: no se repite por tarjeta.
  problems.push(...boardProblems(input, columns))
  problems.push(...providerProblems(input, catalog))
  return problems
}
