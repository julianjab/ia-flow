/**
 * Lo que pasó en el runner, en SQLite: cada evento con lo que decidió cada pipeline (`event_log`),
 * cada span y log de cada ejecución (`execution_trace`), las conversaciones guardadas del asistente
 * (`assistant_conversation`) y las mejoras que propuso un agente (`improvement_proposal`). Es la memoria del asistente y de la
 * bandeja; OTLP (si hay endpoint) es la otra copia, para mirar a fondo en Grafana o Datadog.
 *
 * Usa el MISMO archivo que las ejecuciones (`engine.executions.path`) por una segunda conexión — en
 * WAL eso es seguro — así la bandeja cruza ejecuciones y eventos con un JOIN. Sin base de
 * ejecuciones (driver `memory`), en memoria.
 */
import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DispatchJournal, DispatchRecord, DomainEvent } from '@ia-flow/agent-engine'
import {
  migrate,
  SqliteActivityReader,
  SqliteDispatchJournal,
  SqliteEventSamples,
  SqliteTraceJournal,
} from '@ia-flow/agent-engine-datasource-sqlite'
import type { TraceRecord } from '@ia-flow/telemetry'
import { trace } from '@opentelemetry/api'
import type { ConversationStore } from '../assistant/ConversationStore.js'
import type { ImprovementStore } from '../assistant/ImprovementStore.js'
import type { TraceInsight } from '../assistant/TraceInsight.js'
import type { RunnerConfig } from '../config/RunnerConfig.js'
import type { HookSources } from '../events/hooks/HookSources.js'
import type { CanvasStore } from '../flows/canvas/CanvasStore.js'
import type { DevFlowStore } from '../flows/devFlow/DevFlowStore.js'
import type { FlowStore } from '../flows/FlowStore.js'
import { summarizeEvent } from '../inbox/eventSummary.js'
import { pricingTable } from '../inbox/pricing.js'
import { SqliteActivity } from '../inbox/SqliteActivity.js'
import { SqliteCanvasStore } from './SqliteCanvasStore.js'
import { SqliteConversationStore } from './SqliteConversationStore.js'
import { SqliteDevFlow } from './SqliteDevFlow.js'
import { SqliteFlowStore } from './SqliteFlowStore.js'
import { SqliteHookSources } from './SqliteHookSources.js'
import { SqliteImprovementStore } from './SqliteImprovementStore.js'
import { SqliteSchemaVersions } from './SqliteSchemaVersions.js'
import { SqliteTraceInsight } from './SqliteTraceInsight.js'
import { secretBoxFor } from './secretBox.js'

const DAY_MS = 86_400_000

export interface ActivityStore {
  activity: SqliteActivity
  /** Las conversaciones del asistente, por login de GitHub. */
  conversations: ConversationStore
  /** Las mejoras que propuso un agente, esperando a una persona. */
  improvements: ImprovementStore
  /** Los flujos que se editan desde la web. */
  flows: FlowStore
  /** Los flujos de otro ámbito (`installation:<id>`, los de la GitHub App). */
  flowsIn(scope: string): FlowStore
  /** Búsquedas sobre las trazas de todas las ejecuciones, y cada agente de una por separado. */
  traceInsight: TraceInsight
  /** La base es `:memory:` (sin `engine.executions` con `bun-sqlite`): lo que se guarda, como las
   *  pipelines del lienzo, se pierde al relanzar. */
  inMemory: boolean
  /** Las pipelines del lienzo (`/eventos` en la web): una fuente más del engine. */
  canvas: CanvasStore
  /** Las últimas muestras crudas de cada tipo de evento (`inbox.eventSamples` por tipo). */
  samples: SqliteEventSamples
  /** Las versiones del esquema inferido de cada tipo (la unión de sus últimas muestras). */
  schemas: SqliteSchemaVersions
  /** Las fuentes de webhook genérico. Perezoso: la clave que cifra sus secretos (`hooks.key`,
   *  junto a la base) se crea la primera vez que se piden. */
  hooks(): HookSources
  /** El interruptor por repo del flujo de desarrollo (T69). */
  devFlow: DevFlowStore
  /** El journal del engine: anota y avisa. */
  dispatchJournal: DispatchJournal
  /** Anota un span o log de una ejecución, y avisa. */
  writeTrace(record: TraceRecord): void
  /** Un webhook que no llegó al engine (nadie lo escucha). */
  ignored(event: DomainEvent<any>, reason: string): void
  /** Cada evento anotado y cada registro de traza, en el momento. */
  onDispatch(listener: (entry: DispatchRecord) => void): () => void
  onTrace(listener: (record: TraceRecord) => void): () => void
  /** Borra lo que tiene más de `retentionDays` (las conversaciones, `conversationRetentionDays`;
   *  de las mejoras, sólo las ya decididas). */
  prune(): void
  close(): void
}

function databasePath(cfg: RunnerConfig): string {
  const executions = cfg.engine.executions
  // Ya resuelta por `loadRunnerConfig` (relativa a runner.yaml, o la de IA_FLOW_HOME).
  if (executions?.driver !== 'bun-sqlite' || !executions.path) return ':memory:'
  return executions.path
}

export function openActivityStore(cfg: RunnerConfig, path = databasePath(cfg)): ActivityStore {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const database = new Database(path, { create: true })
  if (path !== ':memory:') database.exec('PRAGMA journal_mode = WAL')
  migrate(database)

  const dispatchListeners = new Set<(entry: DispatchRecord) => void>()
  const traceListeners = new Set<(record: TraceRecord) => void>()
  const notify = <T>(listeners: Set<(value: T) => void>, value: T) => {
    for (const listener of listeners) {
      try {
        listener(value)
      } catch {
        // Un listener roto (un cliente SSE que se fue) no corta la anotación.
      }
    }
  }

  const events = new SqliteDispatchJournal({
    database,
    summarize: (event) => summarizeEvent(event, cfg.inbox.commentExcerpt),
    traceId: () => trace.getActiveSpan()?.spanContext().traceId,
  })
  const traces = new SqliteTraceJournal({
    database,
    onWrite: (record) => notify(traceListeners, record),
  })

  let hookSources: SqliteHookSources | undefined
  const conversations = new SqliteConversationStore(database)
  const improvements = new SqliteImprovementStore(database)

  return {
    activity: new SqliteActivity(
      new SqliteActivityReader(database),
      Date.now,
      pricingTable(cfg.pricing),
    ),
    conversations,
    improvements,
    flows: new SqliteFlowStore(database),
    flowsIn: (scope) => new SqliteFlowStore(database).forScope(scope),
    traceInsight: new SqliteTraceInsight(database),
    inMemory: path === ':memory:',
    canvas: new SqliteCanvasStore(database),
    devFlow: new SqliteDevFlow(database),
    samples: new SqliteEventSamples({ database, perType: cfg.inbox.eventSamples }),
    schemas: new SqliteSchemaVersions(database),
    hooks: () => {
      hookSources ??= new SqliteHookSources(database, secretBoxFor(path))
      return hookSources
    },
    dispatchJournal: {
      record: (entry) => {
        events.record(entry)
        notify(dispatchListeners, entry)
      },
      dispatched: (dedupeKey) => events.dispatched(dedupeKey),
      note: (event, by, note) => events.note(event, by, note),
    },
    writeTrace: (record) => traces.write(record),
    ignored: (event, reason) => events.append({ event, reason }),
    onDispatch: (listener) => {
      dispatchListeners.add(listener)
      return () => dispatchListeners.delete(listener)
    },
    onTrace: (listener) => {
      traceListeners.add(listener)
      return () => traceListeners.delete(listener)
    },
    prune: () => {
      const cutoff = new Date(Date.now() - cfg.inbox.retentionDays * DAY_MS).toISOString()
      new SqliteActivityReader(database).prune(cutoff)
      improvements.prune(cutoff)
      conversations.prune(
        new Date(Date.now() - cfg.inbox.conversationRetentionDays * DAY_MS).toISOString(),
      )
    },
    close: () => database.close(),
  }
}
