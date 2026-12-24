import type {
  DispatchDecision,
  ExecutionRecord,
  ExecutionStatus,
  PauseJSON,
} from '@ia-flow/agent-engine'
import type { TraceRecord, TraceValue } from '@ia-flow/telemetry'
import { migrate } from './migrations.js'
import type { SqliteDatabase, SqliteStatement } from './SqliteDatabase.js'
import type { EventLogOutcome, EventSummaryValue } from './SqliteDispatchJournal.js'

/** Una fila de `event_log`: un evento y qué se decidió con él. */
export interface LoggedEvent {
  id: string
  parentId?: string
  deliveryId?: string
  type: string
  occurredAt: string
  depth: number
  projectId?: string
  /** `owner/repo#n` — el `issue` del scope. */
  taskRef?: string
  summary: Record<string, EventSummaryValue>
  outcome: EventLogOutcome
  error?: string
  decisions: DispatchDecision[]
  executionId?: string
  traceId?: string
  recordedAt: string
}

/** Un evento con lo necesario para volver a despacharlo (`createEvent(type, payload, { id,
 *  scope, … })`). `payload` sólo si se guardó (ver `SqliteDispatchJournalOptions.keepPayload`). */
export interface StoredEvent extends LoggedEvent {
  scope?: Record<string, unknown>
  payload?: unknown
}

/** Un registro de la traza de una ejecución, con su orden (`seq`): para pedir lo que sigue. */
export interface StoredTraceRecord extends TraceRecord {
  seq: number
}

/** Una ejecución como la cuenta la actividad: su registro (sin el checkpoint) y de qué task es. */
export interface ExecutionOverview extends Omit<ExecutionRecord, 'checkpoint'> {
  taskRef?: string
  projectId?: string
}

export interface ExecutionUsageTotals {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
}

/** Los tokens de una ejecución por modelo y por quién los pidió (el `scope` del span: el provider
 *  de la API o el del CLI): para estimar su costo, que depende de los dos. */
export interface ModelUsageTotals extends ExecutionUsageTotals {
  /** `gen_ai.response.model` (o el pedido, si no vino): `unknown` si no hay ninguno. */
  model: string
  scope?: string
  cacheWriteTokens: number
}

/**
 * Cómo terminó el agente de una ejecución — del último span `agent <id>` que terminó
 * (`ia.step.kind = agent`). Los atributos los pone `stepTrace` del core:
 * - `ia.agent.id`: el agente; `ia.agent.exit`: la salida que eligió (`submit_<salida>`; el span
 *   event `route` repite el nombre como `ia.route.exit`, pero no es un atributo del span);
 *   `ia.agent.exit_input`: lo que entregó en los campos propios de esa salida (JSON);
 *   `ia.agent.outcome`: lo que reportó el provider; `ia.agent.summary`: su resumen.
 * - Si falló, el span queda en ERROR y el motivo es su mensaje de estado: un `fail_turn` del
 *   modelo llega como "Agent(<id>): el agente declaró que falló: <motivo>" (`by: agent`); cualquier
 *   otro error es del runtime. `ia.step.error_handled` dice qué lo cubrió (un `onError`).
 * - `ia.agent.interrupted_by` si cedió su turno; `ia.agent.waiting` si pausó esperando un evento.
 */
export interface AgentOutcome {
  agentId: string
  exit?: string
  /** Los campos propios de la salida, sin validar. */
  exitInput?: Record<string, unknown>
  outcome?: string
  summary?: string
  status?: 'ok' | 'error' | 'unset'
  failure?: { by: 'agent' | 'runtime'; message: string }
  errorHandledBy?: string
  interruptedBy?: string
  waiting?: string
  endTime?: string
}

export interface PruneResult {
  events: number
  traces: number
  executions: number
}

/** Desde cuándo se borra (ISO): uno para todo, o las trazas con su propio corte —son el grueso de
 *  la base— y el resto (eventos, ejecuciones cerradas) con otro. */
export type PruneCutoff = string | { events: string; traces: string }

/** Cuántas filas borra cada lote de la poda (`pruneSteps`): una transacción corta por lote. */
export const PRUNE_BATCH = 5_000

/** Hasta dónde llegó `clearSkippedPayloads`: el último evento que miró, en el orden del índice. */
export interface EventCursor {
  at: string
  id: number
}

/** Cuántas páginas libres devuelve al disco cada paso de `vacuumSteps` (4 KB cada una). */
export const VACUUM_PAGES = 2_000

/** Las ejecuciones que una poda nunca toca. */
const LIVE_EXECUTIONS = `SELECT id FROM executions WHERE status IN ('running', 'paused')`

type SeqRow = { v: number | null } | null | undefined

/** `PRAGMA auto_vacuum`: 0 = NONE, 1 = FULL, 2 = INCREMENTAL. */
const INCREMENTAL_VACUUM = 2

/** `ia.agent.exit_input` de vuelta a un objeto; uno que el tope de los atributos cortó no se lee. */
function parsedExitInput(json: string | undefined): Pick<AgentOutcome, 'exitInput'> {
  if (json === undefined) return {}
  try {
    return { exitInput: JSON.parse(json) as Record<string, unknown> }
  } catch {
    return {}
  }
}

const AGENT_FAILURE = /el agente declaró que falló: ([\s\S]*)$/

interface EventRow {
  id: string
  parent_id: string | null
  delivery_id: string | null
  type: string
  occurred_at: string
  depth: number
  project_id: string | null
  task_ref: string | null
  summary_json: string
  scope_json: string | null
  payload_json: string | null
  outcome: EventLogOutcome
  error: string | null
  decisions_json: string
  execution_id: string | null
  trace_id: string | null
  recorded_at: string
}

interface TraceRow {
  seq: number
  execution_id: string
  kind: TraceRecord['kind']
  phase: TraceRecord['phase'] | null
  name: string
  scope: string | null
  level: TraceRecord['level'] | null
  status: TraceRecord['status'] | null
  status_message: string | null
  start_time: string
  end_time: string | null
  duration_ms: number | null
  trace_id: string
  span_id: string
  parent_span_id: string | null
  origin: string
  attributes_json: string
}

interface ExecutionRow {
  id: string
  key: string
  pipeline_id: string
  status: ExecutionStatus
  started_at: string
  waited_ms: number
  closed_at: string | null
  close_reason: string | null
  pause_json: string | null
}

/** Una ejecución cuya `key` (JSON de pares `[clave, valor]`) tiene `['issue', $taskRef]`. Sin
 *  JSON válido (una `executionKey` propia de la app), no matchea — en vez de romper la consulta. */
const TASK_FILTER = `($taskRef IS NULL OR CASE WHEN json_valid(e.key) THEN EXISTS (
    SELECT 1 FROM json_each(e.key) AS pair
    WHERE pair.type = 'array'
      AND CASE WHEN pair.type = 'array' THEN json_extract(pair.value, '$[0]') END = 'issue'
      AND CASE WHEN pair.type = 'array' THEN CAST(json_extract(pair.value, '$[1]') AS TEXT) END = $taskRef
  ) ELSE 0 END)`

/**
 * Lo que pasó, leído de SQLite: los eventos (`event_log`), la traza de cada ejecución
 * (`execution_trace`) y las ejecuciones (`executions`). Es el lado de lectura de
 * `SqliteDispatchJournal`, `SqliteTraceJournal` y `SqliteExecutionRepository` — sobre la misma
 * base —, para contestar "¿qué pasó con este evento / esta task?". Sin estado propio.
 */
export class SqliteActivityReader {
  constructor(private readonly db: SqliteDatabase) {
    migrate(db)
  }

  /** Cuándo llegó el último evento de cada task, de una vez (una consulta, no una por task: con la
   *  base en un disco de red, cada consulta cuesta). Las que no tienen eventos, no están. */
  lastEventAtByTask(taskRefs: string[]): Map<string, string> {
    if (taskRefs.length === 0) return new Map()
    const rows = this.db
      .prepare(
        `SELECT task_ref, MAX(occurred_at) AS last_at FROM event_log
         WHERE task_ref IN (SELECT value FROM json_each($refs))
         GROUP BY task_ref`,
      )
      .all({ $refs: JSON.stringify(taskRefs) }) as Array<{ task_ref: string; last_at: string }>
    return new Map(rows.map((row) => [row.task_ref, row.last_at]))
  }

  /** Los eventos de una task, del más nuevo al más viejo. */
  eventsForTask(taskRef: string, limit = 50): LoggedEvent[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM event_log WHERE task_ref = $taskRef
         ORDER BY occurred_at DESC, recorded_at DESC LIMIT $limit`,
      )
      .all({ $taskRef: taskRef, $limit: limit }) as EventRow[]
    return rows.map(toEntry)
  }

  /** Los eventos de una entrega (un webhook) — el original y los que derivaron de él, en orden. */
  eventsForDelivery(deliveryId: string): LoggedEvent[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM event_log WHERE delivery_id = $deliveryId
         ORDER BY depth, occurred_at, recorded_at`,
      )
      .all({ $deliveryId: deliveryId }) as EventRow[]
    return rows.map(toEntry)
  }

  /** Un evento, con su scope y su payload (si se guardó): para mostrarlo o reproducirlo. */
  event(id: string): StoredEvent | undefined {
    const row = this.db.prepare('SELECT * FROM event_log WHERE id = $id').get({ $id: id }) as
      | EventRow
      | null
      | undefined
    if (!row) return undefined
    return {
      ...toEntry(row),
      ...(row.scope_json ? { scope: JSON.parse(row.scope_json) as Record<string, unknown> } : {}),
      ...(row.payload_json ? { payload: JSON.parse(row.payload_json) as unknown } : {}),
    }
  }

  /** El último evento de una task — sólo con esos resultados, si se piden. */
  lastEventForTask(taskRef: string, opts: { outcomes?: string[] } = {}): LoggedEvent | undefined {
    const row = this.db
      .prepare(
        `SELECT * FROM event_log WHERE task_ref = $taskRef
           AND ($outcomes IS NULL OR outcome IN (SELECT value FROM json_each($outcomes)))
         ORDER BY occurred_at DESC, recorded_at DESC LIMIT 1`,
      )
      .get({
        $taskRef: taskRef,
        $outcomes: opts.outcomes ? JSON.stringify(opts.outcomes) : null,
      }) as EventRow | null | undefined
    return row ? toEntry(row) : undefined
  }

  /** Los eventos más nuevos (desde `since`, ISO, si se pide; sólo los de tipo `typePrefix…`, como
   *  `github.` para lo que llegó por webhook), del más nuevo al más viejo. */
  recentEvents(opts: { since?: string; limit?: number; typePrefix?: string } = {}): LoggedEvent[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM event_log WHERE ($since IS NULL OR occurred_at >= $since)
           AND ($prefix IS NULL OR substr(type, 1, length($prefix)) = $prefix)
         ORDER BY occurred_at DESC, recorded_at DESC LIMIT $limit`,
      )
      .all({
        $since: opts.since ?? null,
        $prefix: opts.typePrefix ?? null,
        $limit: opts.limit ?? 100,
      }) as EventRow[]
    return rows.map(toEntry)
  }

  /** Cuántos eventos de tipo `typePrefix…` hay desde `since` (ISO), y cuándo llegó el último. */
  countEvents(opts: { typePrefix: string; since?: string }): { count: number; lastAt?: string } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS n, MAX(occurred_at) AS last FROM event_log
         WHERE substr(type, 1, length($prefix)) = $prefix AND ($since IS NULL OR occurred_at >= $since)`,
      )
      .get({ $prefix: opts.typePrefix, $since: opts.since ?? null }) as {
      n: number
      last: string | null
    }
    return { count: row.n, ...(row.last ? { lastAt: row.last } : {}) }
  }

  /** La traza de una ejecución en orden, desde después de `afterSeq` (para seguirla en vivo). */
  trace(
    executionId: string,
    opts: { limit?: number; afterSeq?: number } = {},
  ): StoredTraceRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM execution_trace WHERE execution_id = $executionId AND seq > $afterSeq
         ORDER BY seq LIMIT $limit`,
      )
      .all({
        $executionId: executionId,
        $afterSeq: opts.afterSeq ?? 0,
        $limit: opts.limit ?? 2_000,
      }) as TraceRow[]
    return rows.map(toTraceEntry)
  }

  /** Las ejecuciones, de la más nueva a la más vieja — de una task y en esos estados, si se piden. */
  executions(
    opts: { taskRef?: string; statuses?: ExecutionStatus[]; limit?: number } = {},
  ): ExecutionOverview[] {
    const rows = this.db
      .prepare(
        `SELECT e.id, e.key, e.pipeline_id, e.status, e.started_at, e.waited_ms, e.closed_at,
           e.close_reason, e.pause_json
         FROM executions AS e
         WHERE ${TASK_FILTER}
           AND ($statuses IS NULL OR e.status IN (SELECT value FROM json_each($statuses)))
         ORDER BY e.started_at DESC, e.id LIMIT $limit`,
      )
      .all({
        $taskRef: opts.taskRef ?? null,
        $statuses: opts.statuses ? JSON.stringify(opts.statuses) : null,
        $limit: opts.limit ?? 50,
      }) as ExecutionRow[]
    return rows.map(toExecutionEntry)
  }

  /** Los tokens de una ejecución: la suma de los `gen_ai.usage.*` de sus spans (un span por
   *  request al modelo, tanto en el provider de la API como en el del CLI). */
  usage(executionId: string): ExecutionUsageTotals {
    const row = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(json_extract(attributes_json, '$."gen_ai.usage.input_tokens"')), 0) AS input,
           COALESCE(SUM(json_extract(attributes_json, '$."gen_ai.usage.output_tokens"')), 0) AS output,
           COALESCE(SUM(json_extract(attributes_json, '$."gen_ai.usage.cache_read_input_tokens"')), 0) AS cache_read
         FROM execution_trace
         WHERE execution_id = $executionId AND kind = 'span' AND phase = 'end'`,
      )
      .get({ $executionId: executionId }) as { input: number; output: number; cache_read: number }
    return {
      inputTokens: Number(row.input),
      outputTokens: Number(row.output),
      cacheReadTokens: Number(row.cache_read),
    }
  }

  /** Como `usage`, separado por modelo y por scope del span que pidió (ver `ModelUsageTotals`). */
  usageByModel(executionId: string): ModelUsageTotals[] {
    const rows = this.db
      .prepare(
        `SELECT
           COALESCE(json_extract(attributes_json, '$."gen_ai.response.model"'),
                    json_extract(attributes_json, '$."gen_ai.request.model"'), 'unknown') AS model,
           scope,
           COALESCE(SUM(json_extract(attributes_json, '$."gen_ai.usage.input_tokens"')), 0) AS input,
           COALESCE(SUM(json_extract(attributes_json, '$."gen_ai.usage.output_tokens"')), 0) AS output,
           COALESCE(SUM(json_extract(attributes_json, '$."gen_ai.usage.cache_read_input_tokens"')), 0) AS cache_read,
           COALESCE(SUM(json_extract(attributes_json, '$."gen_ai.usage.cache_creation_input_tokens"')), 0) AS cache_write
         FROM execution_trace
         WHERE execution_id = $executionId AND kind = 'span' AND phase = 'end'
           AND (json_extract(attributes_json, '$."gen_ai.usage.input_tokens"') IS NOT NULL
             OR json_extract(attributes_json, '$."gen_ai.usage.output_tokens"') IS NOT NULL)
         GROUP BY model, scope
         ORDER BY model, scope`,
      )
      .all({ $executionId: executionId }) as Array<{
      model: string
      scope: string | null
      input: number
      output: number
      cache_read: number
      cache_write: number
    }>
    return rows.map((row) => ({
      model: String(row.model),
      ...(row.scope ? { scope: row.scope } : {}),
      inputTokens: Number(row.input),
      outputTokens: Number(row.output),
      cacheReadTokens: Number(row.cache_read),
      cacheWriteTokens: Number(row.cache_write),
    }))
  }

  /** Cómo terminó el último agente de la ejecución (ver `AgentOutcome`), si alguno terminó. */
  agentOutcome(executionId: string): AgentOutcome | undefined {
    const row = this.db
      .prepare(
        `SELECT * FROM execution_trace
         WHERE execution_id = $executionId AND kind = 'span' AND phase = 'end'
           AND json_extract(attributes_json, '$."ia.step.kind"') = 'agent'
           AND json_extract(attributes_json, '$."ia.agent.id"') IS NOT NULL
         ORDER BY seq DESC LIMIT 1`,
      )
      .get({ $executionId: executionId }) as TraceRow | null | undefined
    if (!row) return undefined
    const attributes = JSON.parse(row.attributes_json) as Record<string, TraceValue>
    const str = (key: string) => {
      const value = attributes[key]
      return typeof value === 'string' ? value : undefined
    }
    const optional = (key: string, value: string | undefined) =>
      value === undefined ? {} : { [key]: value }
    const message = row.status === 'error' ? (row.status_message ?? 'error') : undefined
    const byAgent = message?.match(AGENT_FAILURE)
    return {
      agentId: str('ia.agent.id') as string,
      ...optional('exit', str('ia.agent.exit')),
      ...parsedExitInput(str('ia.agent.exit_input')),
      ...optional('outcome', str('ia.agent.outcome')),
      ...optional('summary', str('ia.agent.summary')),
      ...(row.status ? { status: row.status } : {}),
      ...(message
        ? {
            failure: byAgent
              ? { by: 'agent' as const, message: byAgent[1] as string }
              : { by: 'runtime' as const, message },
          }
        : {}),
      ...optional('errorHandledBy', str('ia.step.error_handled')),
      ...optional('interruptedBy', str('ia.agent.interrupted_by')),
      ...optional('waiting', str('ia.agent.waiting')),
      ...optional('endTime', row.end_time ?? undefined),
    }
  }

  /**
   * Borra lo anterior a `olderThan` (ISO): los eventos, la traza de las ejecuciones que ya no
   * están vivas, y las ejecuciones que cerraron antes (con lo que recibieron). Una ejecución
   * corriendo o pausada nunca se toca, por vieja que sea. Todo de una vez: el runner, que no puede
   * frenar su event loop, recorre `pruneSteps` cediendo entre lotes.
   */
  prune(olderThan: PruneCutoff, batch = PRUNE_BATCH): PruneResult {
    const total: PruneResult = { events: 0, traces: 0, executions: 0 }
    for (const step of this.pruneSteps(olderThan, batch)) {
      total.events += step.events
      total.traces += step.traces
      total.executions += step.executions
    }
    return total
  }

  /**
   * La poda por lotes: cada paso borra hasta `batch` filas en su propia transacción y dice cuántas.
   * Ninguna sentencia recorre una tabla grande: los eventos van por `event_log_occurred`, y la
   * traza —sin índice sobre `start_time`, y crearlo sobre una base de GB sería otro recorrido—
   * por rango de `seq` hasta el primero que no venció (`traceSeqFrom`). `seq` crece con el orden
   * en que se anota cada span (al cerrarse), no con su `start_time`: el corte puede correrse lo
   * que dura un span, nada para una retención en días.
   */
  *pruneSteps(olderThan: PruneCutoff, batch = PRUNE_BATCH): Generator<PruneResult> {
    const cutoff =
      typeof olderThan === 'string' ? { events: olderThan, traces: olderThan } : olderThan
    const none = { events: 0, traces: 0, executions: 0 }
    const deleteEvents = this.db.prepare(
      `DELETE FROM event_log WHERE rowid IN (
         SELECT rowid FROM event_log WHERE occurred_at < $cutoff LIMIT $batch)`,
    )
    for (;;) {
      const events = this.inTransaction(() =>
        this.changed(deleteEvents, { $cutoff: cutoff.events, $batch: batch }),
      )
      if (events > 0) yield { ...none, events }
      if (events < batch) break
    }
    const end = this.traceSeqFrom(cutoff.traces)
    // `start_time` también: el rango sale de una búsqueda binaria que supone `seq` y `start_time`
    // en orden, y una fila nueva con un `start_time` viejo (un timestamp que faltó y quedó en 1970,
    // el reloj corrido de un host) podía correr el corte y llevarse traza reciente.
    const deleteTraces = this.db.prepare(
      `DELETE FROM execution_trace WHERE seq >= $from AND seq < $to AND start_time < $cutoff
         AND execution_id NOT IN (${LIVE_EXECUTIONS})`,
    )
    const nextSeq = this.db.prepare(
      'SELECT seq FROM execution_trace WHERE seq >= $seq ORDER BY seq LIMIT 1',
    )
    // De lo que existe a lo que existe: un hueco (lo que ya se podó) no cuesta un lote.
    const existing = (seq: number) =>
      (nextSeq.get({ $seq: seq }) as { seq: number } | null | undefined)?.seq ?? end
    for (let from = this.minTraceSeq() ?? end; from < end; ) {
      const to = Math.min(end, from + batch)
      const traces = this.inTransaction(() =>
        this.changed(deleteTraces, { $from: from, $to: to, $cutoff: cutoff.traces }),
      )
      yield { ...none, traces }
      from = existing(to)
    }
    const closed = this.db.prepare(
      `SELECT id FROM executions WHERE status NOT IN ('running', 'paused')
         AND closed_at IS NOT NULL AND closed_at < $cutoff LIMIT $batch`,
    )
    for (;;) {
      const ids = (closed.all({ $cutoff: cutoff.events, $batch: batch }) as { id: string }[]).map(
        (row) => row.id,
      )
      if (ids.length === 0) break
      const executions = this.inTransaction(() => {
        const list = JSON.stringify(ids)
        this.db
          .prepare(
            'DELETE FROM execution_inbox WHERE execution_id IN (SELECT value FROM json_each($ids))',
          )
          .run({ $ids: list })
        return this.changed(
          this.db.prepare('DELETE FROM executions WHERE id IN (SELECT value FROM json_each($ids))'),
          { $ids: list },
        )
      })
      yield { ...none, executions }
      if (ids.length < batch) break
    }
  }

  /**
   * Vacía el payload de los eventos que nadie despachó (`skipped`, `ignored`) anteriores a
   * `olderThan`: quedan su tipo, su motivo, sus ids y su scope. El payload es lo que más pesa de
   * `event_log`, y lo de un skipped sólo lo leen los replays (`--replay-events`, el de un ámbito),
   * que miran lo reciente.
   *
   * Cada paso mira a lo sumo `batch` eventos: una ventana de `event_log_occurred` (sólo el índice)
   * y, de esa ventana, vacía los que corresponden. Filtrar por `outcome` en la misma consulta
   * recorría todo lo anterior al corte —y leía el overflow del payload de cada despachado, que va
   * antes de `outcome` en la fila— en una sola sentencia. Cada paso dice hasta dónde llegó
   * (`cursor`): la corrida siguiente arranca ahí y no vuelve a pasar por lo ya visto.
   */
  *clearSkippedPayloads(
    olderThan: string,
    { batch = PRUNE_BATCH, from }: { batch?: number; from?: EventCursor } = {},
  ): Generator<{ payloads: number; cursor: EventCursor }> {
    // `(occurred_at, rowid)` es el orden de `event_log_occurred`: el cursor no pierde los empates.
    const window = this.db.prepare(
      `SELECT rowid AS id, occurred_at AS at FROM event_log
         WHERE (occurred_at, rowid) > ($at, $id) AND occurred_at < $cutoff
         ORDER BY occurred_at, rowid LIMIT $batch`,
    )
    const clear = this.db.prepare(
      `UPDATE event_log SET payload_json = NULL
         WHERE rowid IN (SELECT value FROM json_each($ids))
           AND outcome IN ('skipped', 'ignored') AND payload_json IS NOT NULL`,
    )
    for (let cursor = from ?? { at: '', id: 0 }; ; ) {
      const rows = window.all({
        $at: cursor.at,
        $id: cursor.id,
        $cutoff: olderThan,
        $batch: batch,
      }) as EventCursor[]
      if (rows.length === 0) return
      const payloads = this.inTransaction(() =>
        this.changed(clear, { $ids: JSON.stringify(rows.map((row) => row.id)) }),
      )
      cursor = rows[rows.length - 1] as EventCursor
      yield { payloads, cursor }
      if (rows.length < batch) return
    }
  }

  /**
   * Devuelve al disco las páginas que liberó la poda, de a `pages` por paso (`PRAGMA
   * incremental_vacuum`). Sólo si la base está en `auto_vacuum = INCREMENTAL` —eso se elige al
   * crearla o con un `VACUUM` a mano—; si no, no hace nada: un `VACUUM` entero bloquea la base.
   */
  *vacuumSteps(pages = VACUUM_PAGES): Generator<{ freed: number }> {
    const mode = (this.db.prepare('PRAGMA auto_vacuum').get() as { auto_vacuum: number } | null)
      ?.auto_vacuum
    if (mode !== INCREMENTAL_VACUUM) return
    const free = () =>
      (this.db.prepare('PRAGMA freelist_count').get() as { freelist_count: number }).freelist_count
    for (let before = free(); before > 0; ) {
      this.db.exec(`PRAGMA incremental_vacuum(${Math.max(1, Math.floor(pages))})`)
      const after = free()
      if (after >= before) return
      yield { freed: before - after }
      before = after
    }
  }

  /** El primer `seq` cuyo span empezó en o después de `cutoff` (o uno más que el último): hasta
   *  ahí se poda. Búsqueda binaria por la clave primaria, sin recorrer la tabla. */
  private traceSeqFrom(cutoff: string): number {
    const first = this.minTraceSeq()
    // Cada extremo en su propia consulta: `MIN(seq), MAX(seq)` juntos recorren la tabla.
    const last = (this.db.prepare('SELECT MAX(seq) AS v FROM execution_trace').get() as SeqRow)?.v
    if (first === undefined || last === null || last === undefined) return 0
    const at = this.db.prepare(
      'SELECT seq, start_time FROM execution_trace WHERE seq >= $seq ORDER BY seq LIMIT 1',
    )
    let lo = first
    let hi = last + 1
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      const row = at.get({ $seq: mid }) as { seq: number; start_time: string } | null | undefined
      if (!row || row.start_time >= cutoff) hi = mid
      else lo = row.seq + 1
    }
    return lo
  }

  private minTraceSeq(): number | undefined {
    const row = this.db.prepare('SELECT MIN(seq) AS v FROM execution_trace').get() as SeqRow
    return row?.v ?? undefined
  }

  private changed(statement: SqliteStatement, params: Record<string, unknown>): number {
    statement.run(params)
    return Number((this.db.prepare('SELECT changes() AS n').get() as { n: number }).n)
  }

  private inTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}

function toEntry(row: EventRow): LoggedEvent {
  return {
    id: row.id,
    ...(row.parent_id ? { parentId: row.parent_id } : {}),
    ...(row.delivery_id ? { deliveryId: row.delivery_id } : {}),
    type: row.type,
    occurredAt: row.occurred_at,
    depth: row.depth,
    ...(row.project_id ? { projectId: row.project_id } : {}),
    ...(row.task_ref ? { taskRef: row.task_ref } : {}),
    summary: JSON.parse(row.summary_json) as Record<string, EventSummaryValue>,
    outcome: row.outcome,
    ...(row.error ? { error: row.error } : {}),
    decisions: JSON.parse(row.decisions_json) as DispatchDecision[],
    ...(row.execution_id ? { executionId: row.execution_id } : {}),
    ...(row.trace_id ? { traceId: row.trace_id } : {}),
    recordedAt: row.recorded_at,
  }
}

function toTraceEntry(row: TraceRow): StoredTraceRecord {
  return {
    seq: row.seq,
    kind: row.kind,
    ...(row.phase ? { phase: row.phase } : {}),
    name: row.name,
    ...(row.scope ? { scope: row.scope } : {}),
    ...(row.level ? { level: row.level } : {}),
    ...(row.status ? { status: row.status } : {}),
    ...(row.status_message ? { statusMessage: row.status_message } : {}),
    startTime: row.start_time,
    ...(row.end_time ? { endTime: row.end_time } : {}),
    ...(row.duration_ms !== null ? { durationMs: row.duration_ms } : {}),
    traceId: row.trace_id,
    spanId: row.span_id,
    ...(row.parent_span_id ? { parentSpanId: row.parent_span_id } : {}),
    executionId: row.execution_id,
    origin: row.origin,
    attributes: JSON.parse(row.attributes_json) as Record<string, TraceValue>,
  }
}

function toExecutionEntry(row: ExecutionRow): ExecutionOverview {
  const task = taskOfKey(row.key)
  return {
    id: row.id,
    key: row.key,
    pipelineId: row.pipeline_id,
    status: row.status,
    startedAt: row.started_at,
    waitedMs: row.waited_ms,
    ...(row.closed_at ? { closedAt: row.closed_at } : {}),
    ...(row.close_reason ? { closeReason: row.close_reason } : {}),
    ...(row.pause_json ? { pause: JSON.parse(row.pause_json) as PauseJSON } : {}),
    ...task,
  }
}

/** `issue` y `projectId` de la `key` de una ejecución (la de `scopeExecutionKey`: JSON de pares).
 *  Una key de otra forma no dice de qué task es. */
function taskOfKey(key: string): { taskRef?: string; projectId?: string } {
  let pairs: unknown
  try {
    pairs = JSON.parse(key)
  } catch {
    return {}
  }
  if (!Array.isArray(pairs)) return {}
  const out: { taskRef?: string; projectId?: string } = {}
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2) continue
    const [name, value] = pair as [unknown, unknown]
    if (typeof value !== 'string' && typeof value !== 'number') continue
    if (name === 'issue') out.taskRef = String(value)
    if (name === 'projectId') out.projectId = String(value)
  }
  return out
}
