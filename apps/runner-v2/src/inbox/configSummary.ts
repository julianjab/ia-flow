/**
 * La config cargada, en corto y de sólo lectura: qué escucha cada pipeline, con qué condiciones,
 * qué agentes y acciones corre, y a dónde lleva cada salida de sus agentes. Es lo que el asistente
 * lee para explicar "por qué pasó esto" sin abrir los YAML.
 */
import {
  type Agent,
  type Condition,
  delegatesToFlow,
  END,
  isAgent,
  type Pipeline,
  type ResolvedRoutes,
  type Runnable,
  withMembers,
} from '@ia-flow/agent-engine'
import type { ConfigSummary, InboxProject } from '@ia-flow/shared'

export interface ConfigSource {
  projects: InboxProject[]
  /** `providers:` de runner.yaml: de cada uno sale sólo lo que `providerSummary` deja pasar. */
  providers?: Record<string, Record<string, unknown>>
  /** `mcp:` de runner.yaml: de cada uno, su id y el host de su URL. */
  mcp?: Array<{ id: string; config: { url?: string } }>
  /** Cada pipeline con el id de su fuente (la global `runner` o un proyecto), y si es un flujo
   *  implícito que arma el engine. */
  pipelines(): Array<{ pipeline: Pipeline; sourceId: string; implicit?: boolean }>
  routesOf(pipeline: Pipeline, agentId: string): ResolvedRoutes
}

/** Cuánto de cada prompt trae el resumen: el completo, de a un agente (`fullPromptOf`). */
export const PROMPT_PREVIEW_CHARS = 1_500

const stepId = (step: { id?: string; constructor: { name: string } }) =>
  step.id ?? step.constructor.name

/** Una condición como se escribe en el YAML: `item.status eq "Refine"`; un grupo, `all(…; …)`, y
 *  su negación, `not(…)`. */
function conditionText(condition: Condition): string {
  const prefix = condition.logic === 'or' ? 'o ' : ''
  if (condition.negated) return `${prefix}not(${conditionText(condition.negated)})`
  if (condition.group) {
    const inner = condition.group.conditions.map(conditionText).join('; ')
    return `${prefix}${condition.group.mode}(${inner})`
  }
  const value = condition.value === undefined ? '' : ` ${JSON.stringify(condition.value)}`
  return `${prefix}${condition.field} ${condition.op}${value}`
}

type ExitSummary = ConfigSummary['agents'][number]['exits'][number]

const targetsText = (targets: Runnable[]) =>
  targets.map((target) => stepId(target)).join(' → ') || '(nada)'

function routeText(routes: ResolvedRoutes): Record<string, string> {
  const out: Record<string, string> = {}
  for (const exit of routes.exits) out[exit.name] = targetsText(exit.targets)
  // Sólo los ids de los pasos: serializar el `ErrorRoute` vuelca las acciones vivas con su cliente
  // (y el `auth` de GitHub: privateKey, token) a una respuesta que lee la web.
  if (routes.onError) {
    const steps = [routes.onError.route.to ?? []].flat().filter((target) => target !== END)
    out.onError = steps.map((target) => stepId(target as Runnable)).join(' → ') || '(nada)'
  }
  return out
}

/** Suma las salidas del agente en `pipeline` a las que ya juntó: una variante por destino y
 *  quién lo decide, con las pipelines que la resuelven así. */
function addExits(exits: Map<string, ExitSummary>, routes: ResolvedRoutes, pipeline: string) {
  for (const exit of routes.exits) {
    const variant = {
      to: targetsText(exit.targets),
      claimed: exit.origin !== 'agent',
      flow: delegatesToFlow(exit),
    }
    const entry = exits.get(exit.name) ?? { name: exit.name, variants: [] }
    exits.set(exit.name, entry)
    const same = entry.variants.find(
      (v) => v.to === variant.to && v.claimed === variant.claimed && v.flow === variant.flow,
    )
    if (same) same.pipelines.push(pipeline)
    else entry.variants.push({ ...variant, pipelines: [pipeline] })
  }
}

/** Un provider sin nada que pueda ser un secreto: una lista de claves permitidas, no una de
 *  prohibidas (un campo nuevo con un token no se cuela solo). Sin `type`, el de Anthropic. */
function providerSummary(id: string, config: Record<string, unknown>) {
  const text = (key: string) =>
    typeof config[key] === 'string' ? (config[key] as string) : undefined
  const max = config.maxConcurrent
  return {
    id,
    type: text('type') ?? 'anthropic-api',
    ...(text('mode') ? { mode: text('mode') } : {}),
    ...(text('provider') ? { provider: text('provider') } : {}),
    ...(typeof max === 'number' ? { max_concurrent: max } : {}),
  }
}

const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined)

/** El modelo de un candidato: su `providerConfig.model`, o el default de su provider en
 *  runner.yaml (o el del provider al que apunta, si es un `remote`). */
function modelOf(
  candidate: { id: string; config: Record<string, unknown> },
  providers: Record<string, Record<string, unknown>>,
): string | undefined {
  const own = providers[candidate.id]
  const target = text(own?.provider)
  return (
    text(candidate.config.model) ??
    text(own?.model) ??
    (target ? text(providers[target]?.model) : undefined)
  )
}

const clip = (value: string, full: boolean) =>
  full || value.length <= PROMPT_PREVIEW_CHARS
    ? value
    : `${value.slice(0, PROMPT_PREVIEW_CHARS)}… [recortado]`

/** Lo que el agente tiene: modelo, MCP, tools y prompt — nada de su config que no esté en una
 *  lista de permitidos (un `providerConfig` puede traer un token). */
function agentDetails(
  agent: Agent,
  providers: Record<string, Record<string, unknown>>,
  fullPrompt: boolean,
) {
  const def = agent.definition
  const models: Record<string, string> = {}
  for (const candidate of agent.candidates) {
    const model = modelOf(candidate, providers)
    if (model) models[candidate.id] = model
  }
  const system = (def.systemPrompts ?? [])
    .map((ref) => ref.text)
    .filter((value): value is string => Boolean(value))
    .join('\n\n')
  return {
    models,
    mcp_servers: [
      ...(def.mcpServers ?? []).map((server) => ({ id: server.id, mounted: true })),
      ...(def.unavailableMcpServers ?? []).map((id) => ({ id, mounted: false })),
    ],
    actions: agent.toolset.names,
    prompt: {
      system: clip(system, fullPrompt),
      system_chars: system.length,
      task: clip(def.prompt, fullPrompt),
      task_chars: def.prompt.length,
    },
  }
}

/** El host de la URL de un MCP; sin URL armable (una variable sin resolver), que viene del env. */
function mcpHost(url: string | undefined): string {
  try {
    return url ? new URL(url).host : '—'
  } catch {
    return 'del ambiente'
  }
}

export function configSummary(
  source: ConfigSource,
  /** El agente cuyo prompt va completo (el resto, recortado a `PROMPT_PREVIEW_CHARS`). */
  options: { fullPromptOf?: string } = {},
): ConfigSummary {
  const agents = new Map<string, ConfigSummary['agents'][number]>()
  const exits = new Map<string, Map<string, ExitSummary>>()
  const pipelines = source.pipelines().map(({ pipeline, sourceId, implicit }) => {
    // Los miembros de un grupo `parallel` son agentes de la pipeline como cualquier otro.
    const steps = pipeline.do.flatMap(withMembers)
    for (const step of steps.filter(isAgent)) {
      const id = stepId(step)
      const routes = source.routesOf(pipeline, id)
      const own = exits.get(id) ?? new Map<string, ExitSummary>()
      exits.set(id, own)
      addExits(own, routes, pipeline.id)
      if (agents.has(id)) continue
      agents.set(id, {
        id,
        providers: step.candidates.map((candidate) => candidate.id),
        routes: routeText(routes),
        exits: [],
        ...agentDetails(step, source.providers ?? {}, options.fullPromptOf === id),
      })
    }
    return {
      id: pipeline.id,
      source_id: sourceId,
      implicit: implicit === true,
      on: pipeline.on,
      when: pipeline.trigger.when.map(conditionText),
      exclusive: pipeline.exclusive,
      position: pipeline.position,
      agents: steps.filter(isAgent).map(stepId),
      actions: steps.filter((step) => !isAgent(step)).map(stepId),
    }
  })
  return {
    projects: source.projects,
    pipelines,
    agents: [...agents.values()].map((agent) => ({
      ...agent,
      exits: [...(exits.get(agent.id)?.values() ?? [])],
    })),
    providers: Object.entries(source.providers ?? {}).map(([id, config]) =>
      providerSummary(id, config),
    ),
    mcp: (source.mcp ?? []).map((entry) => ({ id: entry.id, host: mcpHost(entry.config.url) })),
  }
}
