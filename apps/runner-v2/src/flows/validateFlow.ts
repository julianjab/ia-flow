/**
 * Lo que el schema no puede ver de un flujo porque depende del catálogo o de los otros flujos:
 * que sus repos sean del runner y de nadie más, que su Project exista y que cada agente corra en
 * una columna de trabajo de esa fuente. Puro: devuelve los problemas, vacío si no hay.
 */
import {
  CUSTOM_AGENT_PREFIX,
  type Flow,
  type FlowAgent,
  type FlowCatalog,
  type FlowColumn,
  type FlowInput,
  type FlowSource,
} from '@ia-flow/shared'

/** Las columnas de la fuente de un flujo, o `undefined` si su Project no está en el catálogo. */
export function columnsOf(source: FlowSource, catalog: FlowCatalog): FlowColumn[] | undefined {
  if (source.kind === 'issue_status') return catalog.issue_status_columns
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

function agentProblems(
  agent: FlowAgent,
  catalog: FlowCatalog,
  columns: FlowColumn[] | undefined,
): string[] {
  const problems: string[] = []
  if (agent.agent.startsWith(CUSTOM_AGENT_PREFIX)) {
    // Uno propio no tiene plantilla: sin nombre ni instrucciones no hay qué correr.
    if (!agent.name) problems.push(`${agent.agent}: le falta el nombre`)
    if (!agent.prompt?.trim())
      problems.push(`${agent.name ?? agent.agent}: le faltan las instrucciones`)
  } else if (!catalog.agents.some((known) => known.id === agent.agent)) {
    problems.push(`El agente ${agent.agent} no existe`)
  }
  if (!catalog.models.some((model) => model.id === agent.model)) {
    problems.push(`${agent.agent}: el modelo ${agent.model} no existe`)
  }
  // Sin columnas (un Project que no está) ya hay un problema de fuente: no se repite por agente.
  if (!columns) return problems
  const column = columns.find((candidate) => candidate.id === agent.column)
  if (!column) problems.push(`${agent.agent}: la columna ${agent.column} no existe`)
  else if (!column.runs_agents) problems.push(`${agent.agent}: en ${column.name} no corren agentes`)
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
  if (!catalog.templates.some((template) => template.id === input.template)) {
    problems.push(`La plantilla ${input.template} no existe`)
  }
  const ids = input.agents.map((agent) => agent.agent)
  if (new Set(ids).size !== ids.length) problems.push('Hay un agente repetido')
  for (const agent of input.agents) problems.push(...agentProblems(agent, catalog, columns))
  return problems
}
