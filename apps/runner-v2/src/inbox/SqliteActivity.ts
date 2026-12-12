/**
 * `ActivityPort` sobre la base de ejecuciones: lo que `SqliteActivityReader` guarda (en camelCase,
 * con los tipos del engine) llevado a la forma del wire (`@ia-flow/shared`). Una ejecución se
 * completa con cómo terminó su agente y cuántos tokens gastó, leídos de su traza, con su costo
 * estimado (`pricing.ts`).
 */
import type {
  ExecutionOverview,
  LoggedEvent,
  SqliteActivityReader,
  StoredTraceRecord,
} from '@ia-flow/agent-engine-datasource-sqlite'
import type { EventLogEntry, ExecutionSummary, TraceEntry } from '@ia-flow/shared'
import { type ActivityPort, type OpenedBy, type StoredEvent, taskOfKey } from './ActivityPort.js'
import { estimateCost, type Pricing, pricingTable } from './pricing.js'

/** Los eventos que el engine despachó a algo (lo que tiene sentido volver a despachar). */
const DISPATCHED = new Set(['dispatched', 'injected', 'resumed'])
/** Cuántos eventos de la task se miran buscando el que abrió una ejecución: una task con un PR
 *  junta decenas en minutos (cada `check_suite`, `workflow_run` y `pull_request`). */
const OPENING_SCAN = 500

/** Si `event` es el que abrió esa ejecución: despachado ANTES de que arrancara, y su pipeline
 *  corrió con él. Uno que sólo despertó una pausa (`resumed`) no abre nada. */
function opened(event: LoggedEvent, by: OpenedBy): boolean {
  return (
    event.outcome === 'dispatched' &&
    event.depth > 0 &&
    event.occurredAt <= by.startedAt &&
    event.decisions.some(
      (decision) => decision.pipelineId === by.pipelineId && decision.verdict === 'ran',
    )
  )
}

function toEntry(event: LoggedEvent): EventLogEntry {
  return {
    id: event.id,
    ...(event.parentId ? { parent_id: event.parentId } : {}),
    ...(event.originId ? { origin_id: event.originId } : {}),
    ...(event.deliveryId ? { delivery_id: event.deliveryId } : {}),
    type: event.type,
    occurred_at: event.occurredAt,
    depth: event.depth,
    ...(event.projectId ? { project_id: event.projectId } : {}),
    ...(event.taskRef ? { task_ref: event.taskRef } : {}),
    summary: event.summary,
    outcome: event.outcome,
    ...(event.error ? { error: event.error } : {}),
    decisions: event.decisions.map((decision) => ({
      pipeline_id: decision.pipelineId,
      source_id: decision.sourceId,
      verdict: decision.verdict,
      ...(decision.reason ? { reason: decision.reason } : {}),
      ...(decision.notes?.length ? { notes: decision.notes } : {}),
    })),
    ...(event.executionId ? { execution_id: event.executionId } : {}),
    ...(event.traceId ? { trace_id: event.traceId } : {}),
  }
}

export function toTraceEntry(record: Omit<StoredTraceRecord, 'seq'>): TraceEntry {
  return {
    kind: record.kind,
    ...(record.phase ? { phase: record.phase } : {}),
    name: record.name,
    ...(record.scope ? { scope: record.scope } : {}),
    ...(record.level ? { level: record.level } : {}),
    ...(record.status ? { status: record.status } : {}),
    ...(record.statusMessage ? { status_message: record.statusMessage } : {}),
    start_time: record.startTime,
    ...(record.endTime ? { end_time: record.endTime } : {}),
    ...(record.durationMs !== undefined ? { duration_ms: record.durationMs } : {}),
    trace_id: record.traceId,
    span_id: record.spanId,
    ...(record.parentSpanId ? { parent_span_id: record.parentSpanId } : {}),
    execution_id: record.executionId,
    origin: record.origin,
    attributes: record.attributes,
  }
}

/** Una ejecución cerrada hace más que esto ya no cambia: la telemetría de un host puede llegar unos
 *  segundos tarde, nunca minutos. */
const SETTLED_MS = 5 * 60_000
/** Cuántos resúmenes de ejecuciones cerradas se guardan (la bandeja pide uno por tarjeta). */
const SETTLED_CAPACITY = 2_000

type Summary = ExecutionSummary & { key: string; task_ref?: string; project_id?: string }

export class SqliteActivity implements ActivityPort {
  /** El resumen de una ejecución cerrada no cambia, y armarlo recorre su traza (tokens, cómo
   *  terminó el agente): la bandeja lo pedía en cada carga, una vez por tarjeta. */
  private readonly settled = new Map<string, Summary>()

  constructor(
    private readonly reader: SqliteActivityReader,
    private readonly now: () => number = Date.now,
    /** Los precios con que se estima el costo de cada ejecución (`pricing:`, sobre los defaults). */
    private readonly pricing: Pricing = pricingTable(),
  ) {}

  private summary(row: ExecutionOverview): Summary {
    const cached = this.settled.get(row.id)
    if (cached) return cached
    const built = this.buildSummary(row)
    const closedAt = row.closedAt ? Date.parse(row.closedAt) : Number.NaN
    if (row.status !== 'running' && row.status !== 'paused' && this.now() - closedAt > SETTLED_MS) {
      if (this.settled.size >= SETTLED_CAPACITY) {
        const oldest = this.settled.keys().next().value
        if (oldest !== undefined) this.settled.delete(oldest)
      }
      this.settled.set(row.id, built)
    }
    return built
  }

  private buildSummary(row: ExecutionOverview): Summary {
    const outcome = this.reader.agentOutcome(row.id)
    const failure =
      outcome?.failure ??
      (row.status === 'failed'
        ? { by: 'runtime' as const, message: row.closeReason ?? 'la corrida falló' }
        : undefined)
    return {
      id: row.id,
      key: row.key,
      pipeline_id: row.pipelineId,
      status: row.status,
      started_at: row.startedAt,
      ...(row.closedAt ? { closed_at: row.closedAt } : {}),
      ...(row.closeReason ? { close_reason: row.closeReason } : {}),
      ...(outcome?.agentId ? { agent_id: outcome.agentId } : {}),
      ...(outcome?.exit ? { exit: outcome.exit } : {}),
      ...(outcome?.summary ? { summary: outcome.summary } : {}),
      ...(failure ? { failure } : {}),
      ...(row.status === 'paused' && row.pause
        ? {
            pause: {
              pause_id: row.pause.pauseId,
              ...(row.pause.expiresAt
                ? { expires_at: new Date(row.pause.expiresAt).toISOString() }
                : {}),
            },
          }
        : {}),
      ...this.spent(row.id),
      ...(row.taskRef ? { task_ref: row.taskRef } : {}),
      ...(row.projectId ? { project_id: row.projectId } : {}),
    }
  }

  /** Los tokens de una ejecución y su costo estimado; sin tokens, nada. */
  private spent(executionId: string): Pick<ExecutionSummary, 'usage' | 'cost'> {
    const usage = this.reader.usage(executionId)
    if (usage.inputTokens + usage.outputTokens + usage.cacheReadTokens <= 0) return {}
    const cost = estimateCost(this.pricing, this.reader.usageByModel(executionId))
    return {
      usage: {
        input_tokens: usage.inputTokens,
        output_tokens: usage.outputTokens,
        cache_read_tokens: usage.cacheReadTokens,
      },
      ...(cost ? { cost } : {}),
    }
  }

  executions(query: Parameters<ActivityPort['executions']>[0]) {
    return this.reader.executions(query).map((row) => this.summary(row))
  }

  /** La última cerrada de cada task: una sola lectura de las ejecuciones (son pocas: se podan) y el
   *  resumen sólo de las que se piden. */
  lastClosedByTask(taskRefs: string[]): Map<string, Summary> {
    const wanted = new Set(taskRefs)
    const latest = new Map<string, ExecutionOverview>()
    for (const row of this.reader.executions({
      statuses: ['done', 'failed', 'superseded'],
      limit: 5_000,
    })) {
      const ref = taskOfKey(row.key).taskRef
      if (ref && wanted.has(ref) && !latest.has(ref)) latest.set(ref, row)
    }
    return new Map([...latest].map(([ref, row]) => [ref, this.summary(row)]))
  }

  lastEventAtByTask(taskRefs: string[]): Map<string, string> {
    return this.reader.lastEventAtByTask(taskRefs)
  }

  lastEventAt(taskRef: string): string | undefined {
    return this.reader.eventsForTask(taskRef, 1).at(0)?.occurredAt
  }

  /** La cadena de un origin: el crudo y lo que derivó de él, en orden. */
  eventsForOrigin(originId: string): EventLogEntry[] {
    return this.reader.eventsForOrigin(originId).map(toEntry)
  }

  /** Lo que lleva gastado (USD estimados) la cadena de un origin: el tope de costo lo mira. Una
   *  ejecución de suscripción o sin precio no suma. */
  originCost(originId: string): number {
    return this.reader
      .executionsForOrigin(originId)
      .reduce(
        (total, id) => total + (estimateCost(this.pricing, this.reader.usageByModel(id))?.usd ?? 0),
        0,
      )
  }

  eventsForTask(taskRef: string, limit: number): EventLogEntry[] {
    return this.reader.eventsForTask(taskRef, limit).map(toEntry)
  }

  /** Los eventos crudos que entraron por una entrada (`github.`, `slack.`), del más nuevo. */
  ingressEvents(typePrefix: string, limit: number): EventLogEntry[] {
    return this.reader.recentEvents({ typePrefix, limit }).map(toEntry)
  }

  /** Cuántos eventos entraron por una entrada desde `since` (ISO), y el último. */
  ingressCount(typePrefix: string, since?: string): { count: number; lastAt?: string } {
    return this.reader.countEvents({ typePrefix, ...(since ? { since } : {}) })
  }

  recentEvents(limit: number, projectId?: string): EventLogEntry[] {
    const events = this.reader.recentEvents({ limit: projectId ? limit * 4 : limit })
    return events
      .filter((event) => !projectId || event.projectId === projectId)
      .slice(0, limit)
      .map(toEntry)
  }

  trace(executionId: string, limit?: number): TraceEntry[] {
    const all = this.reader.trace(executionId)
    return (limit === undefined ? all : all.slice(-limit)).map(toTraceEntry)
  }

  /** El último evento de dominio (el que armó el intake, con su payload) que el engine despachó.
   *  Con `openedBy`, el que abrió esa ejecución — no el último de la task, que puede ser uno que
   *  sólo despertó su pausa. */
  lastDispatchedEvent(taskRef: string, openedBy?: OpenedBy): StoredEvent | undefined {
    const candidate = openedBy
      ? this.reader.eventsForTask(taskRef, OPENING_SCAN).find((event) => opened(event, openedBy))
      : this.reader
          .eventsForTask(taskRef, 50)
          .find((event) => DISPATCHED.has(event.outcome) && event.depth > 0)
    const stored = candidate ? this.reader.event(candidate.id) : undefined
    if (!stored || stored.payload === undefined) return undefined
    return {
      id: stored.id,
      type: stored.type,
      payload: stored.payload,
      ...(stored.scope ? { scope: stored.scope } : {}),
    }
  }
}
