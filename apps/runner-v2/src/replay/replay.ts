/**
 * Reproducir lo que el runner ya decidió contra un engine armado de nuevo, sin correr nada: la red
 * de seguridad para cambiar el engine (PRD de bloques, §6). Por cada evento guardado con su payload
 * se pide el plan en seco (`Engine.explain`) y se compara con las decisiones que quedaron en el
 * `event_log` (qué pipeline corrió, cuál no y por qué); por cada agente que eligió una salida en
 * esa corrida, se compara a qué llevaría esa salida ahora (reporte y destinos) con lo que corrió
 * entonces (`execution_trace`). Puro: recibe lo guardado y el engine, devuelve el informe.
 */
import type { DispatchDecision, DomainEvent, Pipeline, ResolvedRoutes } from '@ia-flow/agent-engine'
import { agentEventType, createEvent, defaultFlowId } from '@ia-flow/agent-engine'
import type { StoredEvent, StoredTraceRecord } from '@ia-flow/agent-engine-datasource-sqlite'

/** Lo que el replay necesita del runner montado. */
export interface ReplayEngine {
  explain(event: DomainEvent<any>): Promise<DispatchDecision[]>
  pipelines(): Pipeline[]
  routesOf(pipeline: Pipeline, agentId: string): ResolvedRoutes
}

/** De dónde salen la traza de una ejecución guardada. */
export type TraceLookup = (executionId: string) => StoredTraceRecord[]

export interface DecisionDiff {
  eventId: string
  type: string
  taskRef?: string
  /** `<fuente>/<pipeline>`. */
  pipeline: string
  /** Lo que se decidió entonces; `undefined` si esa pipeline no existía. */
  before?: DispatchDecision['verdict']
  /** Lo que se decidiría ahora; `undefined` si la pipeline ya no escucha el evento. */
  after?: DispatchDecision['verdict']
  reason?: string
}

/** A dónde lleva una salida: su reporte y sus destinos, por id. */
export interface Route {
  report?: string
  targets: string[]
}

export interface RouteDiff {
  eventId: string
  executionId: string
  pipeline: string
  agentId: string
  exit: string
  before: Route
  /** `undefined`: el agente o la salida ya no existen en esa pipeline. */
  after?: Route
}

export interface ReplayReport {
  /** Eventos guardados con payload: los que se pudieron reproducir. */
  replayed: number
  /** Decisiones (una por pipeline que escuchaba el evento) comparadas. */
  decisions: number
  /** Las que cambian de veredicto porque dependen de un `whenText` y acá no hay clasificador: no
   *  se pueden juzgar en seco, no cuentan como diferencia. */
  indeterminate: number
  decisionDiffs: DecisionDiff[]
  /** Salidas de agente comparadas (una por agente que eligió salida en una corrida guardada). */
  exits: number
  routeDiffs: RouteDiff[]
}

const key = (decision: DispatchDecision) => `${decision.sourceId}/${decision.pipelineId}`
const WHEN_TEXT = /whenText/

export async function replayEvents(
  engine: ReplayEngine,
  events: readonly StoredEvent[],
  trace: TraceLookup,
): Promise<ReplayReport> {
  const report: ReplayReport = {
    replayed: 0,
    decisions: 0,
    indeterminate: 0,
    decisionDiffs: [],
    exits: 0,
    routeDiffs: [],
  }
  for (const stored of events) {
    if (stored.payload === undefined) continue
    report.replayed++
    const now = await engine.explain(storedDomainEvent(stored))
    compareDecisions(stored, now, report)
    if (stored.executionId) compareRoutes(engine, stored, stored.executionId, trace, report)
  }
  return report
}

/** El evento guardado, como se despachó (mismo id, scope, profundidad y hora). Sin payload
 *  guardado, `{}`: quien lo llama ya descartó esos. */
export function storedDomainEvent(stored: StoredEvent): DomainEvent<any> {
  return createEvent(stored.type, stored.payload ?? {}, {
    id: stored.id,
    ...(stored.parentId ? { parentId: stored.parentId } : {}),
    ...(stored.scope ? { scope: stored.scope } : {}),
    depth: stored.depth,
    occurredAt: stored.occurredAt,
  })
}

/** Lo que cambia entre dos juegos de decisiones del mismo evento (una por pipeline que lo
 *  escuchaba): cuántas se compararon, cuántas no se pueden juzgar en seco y las que cambian. */
export interface EventDecisionsDiff {
  decisions: number
  indeterminate: number
  diffs: DecisionDiff[]
}

export function diffDecisions(
  stored: Pick<StoredEvent, 'id' | 'type' | 'taskRef'>,
  before: readonly DispatchDecision[],
  after: readonly DispatchDecision[],
): EventDecisionsDiff {
  const was = new Map(before.map((d) => [key(d), d]))
  const is = new Map(after.map((d) => [key(d), d]))
  const base = {
    eventId: stored.id,
    type: stored.type,
    ...(stored.taskRef ? { taskRef: stored.taskRef } : {}),
  }
  const result: EventDecisionsDiff = { decisions: 0, indeterminate: 0, diffs: [] }
  for (const pipeline of new Set([...was.keys(), ...is.keys()])) {
    result.decisions++
    const diff = decisionDiff(was.get(pipeline), is.get(pipeline))
    if (diff === 'same') continue
    if (diff === 'indeterminate') result.indeterminate++
    else result.diffs.push({ ...base, pipeline, ...diff })
  }
  return result
}

function compareDecisions(stored: StoredEvent, now: DispatchDecision[], report: ReplayReport) {
  const { decisions, indeterminate, diffs } = diffDecisions(stored, stored.decisions, now)
  report.decisions += decisions
  report.indeterminate += indeterminate
  report.decisionDiffs.push(...diffs)
}

/** Qué cambió entre lo decidido entonces y lo que se decidiría ahora para una pipeline. */
function decisionDiff(
  was: DispatchDecision | undefined,
  is: DispatchDecision | undefined,
): 'same' | 'indeterminate' | Omit<DecisionDiff, 'eventId' | 'type' | 'taskRef' | 'pipeline'> {
  if (was?.verdict === is?.verdict) return 'same'
  // Un `whenText` necesita un modelo: en seco no hay veredicto, y eso no es una diferencia.
  if (was && is && WHEN_TEXT.test(is.reason ?? '')) return 'indeterminate'
  const reason = is?.reason ?? was?.reason
  return {
    ...(was ? { before: was.verdict } : {}),
    ...(is ? { after: is.verdict } : {}),
    ...(reason ? { reason } : {}),
  }
}

/** Una salida elegida en la corrida guardada: de qué agente, en qué pipeline, en qué traza (la del
 *  evento que la despachó) y a dónde llevó. */
export interface StoredRoute {
  agentId: string
  exit: string
  route: Route
  /** `ia.pipeline.id` del span del agente: la pipeline que de verdad lo corrió. */
  pipelineId?: string
  traceId?: string
}

/** Qué agentes eligieron salida en la corrida guardada, y a dónde llevó: los spans `agent <id>` con
 *  `ia.agent.exit`, y lo que corrió por esa salida (ver `routeOf`). */
export function storedRoutes(records: readonly StoredTraceRecord[]): StoredRoute[] {
  const spans = finalSpans(records)
  return [...spans.values()].flatMap((span) => {
    const exit = span.attributes['ia.agent.exit']
    if (typeof exit !== 'string' || !span.name.startsWith('agent ')) return []
    const agentId = String(span.attributes['ia.step.id'] ?? span.name.slice('agent '.length))
    const pipelineId = span.attributes['ia.pipeline.id']
    return [
      {
        agentId,
        exit,
        route: routeOf(span, agentId, exit, spans),
        ...(typeof pipelineId === 'string' ? { pipelineId } : {}),
        ...(span.traceId ? { traceId: span.traceId } : {}),
      },
    ]
  })
}

/** Cada span una vez: el de `end` (trae los atributos finales), o el de `start` si no terminó. */
function finalSpans(records: readonly StoredTraceRecord[]): Map<string, StoredTraceRecord> {
  const spans = new Map<string, StoredTraceRecord>()
  for (const record of records) {
    if (record.kind !== 'span') continue
    if (!spans.has(record.spanId) || record.phase === 'end') spans.set(record.spanId, record)
  }
  return spans
}

/**
 * Lo que corrió por la salida `exit` de `agent`, como lo guardó la traza:
 *
 * - en la ejecución (una salida que la pipeline reclama, o un runner sin el core v3): los hijos
 *   del agente con `ia.step.via` `exit:<x>`, y su reporte, `report:<x>`;
 * - en su flujo default (core v3, salida no reclamada): el evento `agent.<id>.<x>` cuelga del
 *   agente, la pipeline `agent-default/<id>/<x>` de ese evento, y los destinos, con
 *   `default:<x>`, del único paso de esa pipeline. Todo en la misma ejecución.
 */
function routeOf(
  agent: StoredTraceRecord,
  agentId: string,
  exit: string,
  spans: Map<string, StoredTraceRecord>,
): Route {
  const tree = new SpanTree(spans)
  const route: Route = { targets: [] }
  for (const child of tree.children(agent)) {
    if (child.attributes['ia.step.via'] === `exit:${exit}`) route.targets.push(stepId(child))
    else if (child.attributes['ia.step.via'] === `report:${exit}`) route.report = stepId(child)
  }
  route.targets.push(...defaultFlowTargets(tree, agent, agentId, exit))
  return route
}

/** Los destinos que corrió el flujo default de la salida: evento → pipeline → su paso → destinos. */
function defaultFlowTargets(
  tree: SpanTree,
  agent: StoredTraceRecord,
  agentId: string,
  exit: string,
): string[] {
  const event = `event ${agentEventType(agentId, exit)}`
  const flow = defaultFlowId(agentId, exit)
  return tree
    .children(agent)
    .filter((span) => span.name === event)
    .flatMap((span) => tree.children(span))
    .filter((span) => span.attributes['ia.pipeline.id'] === flow)
    .flatMap((span) => tree.children(span))
    .flatMap((span) => tree.children(span))
    .filter((span) => span.attributes['ia.step.via'] === `default:${exit}`)
    .map(stepId)
}

class SpanTree {
  private readonly byParent = new Map<string, StoredTraceRecord[]>()

  constructor(spans: Map<string, StoredTraceRecord>) {
    for (const span of spans.values()) {
      if (!span.parentSpanId) continue
      const siblings = this.byParent.get(span.parentSpanId) ?? []
      siblings.push(span)
      this.byParent.set(span.parentSpanId, siblings)
    }
  }

  children(span: StoredTraceRecord): StoredTraceRecord[] {
    return this.byParent.get(span.spanId) ?? []
  }
}

/** La pipeline de una diferencia de salida que no se puede atribuir a ninguna. */
export const NO_PIPELINE = '(sin pipeline)'

function stepId(span: StoredTraceRecord): string {
  return String(span.attributes['ia.step.id'] ?? span.name.replace(/^\w+ /, ''))
}

function compareRoutes(
  engine: ReplayEngine,
  stored: StoredEvent,
  executionId: string,
  trace: TraceLookup,
  report: ReplayReport,
) {
  const ran = stored.decisions.filter((d) => d.verdict === 'ran').map((d) => d.pipelineId)
  // Sólo las salidas de la traza de ESTE evento: uno que retomó una ejecución pausada (`resumed`)
  // no repite las que eligieron los agentes de antes de la pausa, que ya comparó su evento.
  const own = storedRoutes(trace(executionId)).filter(
    (entry) => !stored.traceId || !entry.traceId || entry.traceId === stored.traceId,
  )
  for (const { agentId, exit, route: before, pipelineId } of own) {
    report.exits++
    // La pipeline que lo corrió, de su span; sin ella (una traza vieja), la que decidió `ran`.
    const now = routeNow(engine, pipelineId ? [pipelineId] : ran, agentId, exit)
    if (now.after && sameRoute(before, now.after)) continue
    report.routeDiffs.push({
      eventId: stored.id,
      executionId,
      // Sin la pipeline en el span ni una decisión `ran` (un evento que retomó una pausa, con una
      // traza vieja), no hay de cuál hablar: se dice, en vez de un campo vacío.
      pipeline: now.pipeline ?? (ran.join(',') || NO_PIPELINE),
      agentId,
      exit,
      before,
      ...(now.after ? { after: now.after } : {}),
    })
  }
}

/** A dónde llevaría hoy la salida `exit` de `agentId`, en la pipeline que la corrió entonces (la
 *  primera de `candidates` que hoy corre a ese agente). */
function routeNow(
  engine: ReplayEngine,
  candidates: string[],
  agentId: string,
  exit: string,
): { pipeline?: string; after?: Route } {
  for (const pipeline of engine.pipelines()) {
    if (!candidates.includes(pipeline.id)) continue
    const routes = safeRoutes(engine, pipeline, agentId)
    if (!routes) continue
    const resolved = routes.exits.find((e) => e.name === exit)
    if (!resolved) return { pipeline: pipeline.id }
    return {
      pipeline: pipeline.id,
      after: {
        ...(resolved.report?.id ? { report: resolved.report.id } : {}),
        targets: resolved.targets.map((target) => target.id ?? target.constructor.name),
      },
    }
  }
  return {}
}

function safeRoutes(engine: ReplayEngine, pipeline: Pipeline, agentId: string) {
  try {
    return engine.routesOf(pipeline, agentId)
  } catch {
    return undefined
  }
}

function sameRoute(a: Route, b: Route): boolean {
  return a.report === b.report && a.targets.join('→') === b.targets.join('→')
}
