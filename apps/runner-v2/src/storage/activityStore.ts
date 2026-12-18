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
  type EventCursor,
  migrate,
  SqliteActivityReader,
  SqliteDispatchJournal,
  SqliteTraceJournal,
} from '@ia-flow/agent-engine-datasource-sqlite'
import type { TraceRecord } from '@ia-flow/telemetry'
import { trace } from '@opentelemetry/api'
import type { ConversationStore } from '../assistant/ConversationStore.js'
import type { ImprovementStore } from '../assistant/ImprovementStore.js'
import type { SlackProposalStore } from '../assistant/slack/SlackProposalStore.js'
import type { TraceInsight } from '../assistant/TraceInsight.js'
import type { RunnerConfig } from '../config/RunnerConfig.js'
import type { AgentConversationStore } from '../engine/agentConversations.js'
import { summarizeEvent } from '../inbox/eventSummary.js'
import { pricingTable } from '../inbox/pricing.js'
import { SqliteActivity } from '../inbox/SqliteActivity.js'
import { SqliteAgentConversations } from './SqliteAgentConversations.js'
import { SqliteConversationStore } from './SqliteConversationStore.js'
import { SqliteImprovementStore } from './SqliteImprovementStore.js'
import { SqliteSlackProposals } from './SqliteSlackProposals.js'
import { SqliteTraceInsight } from './SqliteTraceInsight.js'

const DAY_MS = 86_400_000

export interface ActivityStore {
  activity: SqliteActivity
  /** Las conversaciones del asistente, por login de GitHub. */
  conversations: ConversationStore
  /** Las conversaciones de los agentes con `conversation:` (por hilo de Slack). */
  agentConversations: AgentConversationStore
  /** Las mejoras que propuso un agente, esperando a una persona. */
  improvements: ImprovementStore
  /** Las propuestas publicadas en Slack, esperando un clic. */
  slackProposals: SlackProposalStore
  /** Búsquedas sobre las trazas de todas las ejecuciones, y cada agente de una por separado. */
  traceInsight: TraceInsight
  /** El journal del engine: anota y avisa. */
  dispatchJournal: DispatchJournal
  /** Anota un span o log de una ejecución, y avisa. */
  writeTrace(record: TraceRecord): void
  /** Un webhook que no llegó al engine (nadie lo escucha). */
  ignored(event: DomainEvent<any>, reason: string): void
  /** Cada evento anotado y cada registro de traza, en el momento. */
  onDispatch(listener: (entry: DispatchRecord) => void): () => void
  onTrace(listener: (record: TraceRecord) => void): () => void
  /** Borra lo que tiene más de `retentionDays` (la traza, `traceRetentionDays`; las
   *  conversaciones, `conversationRetentionDays`; de las mejoras, sólo las ya decididas), por
   *  lotes: cada paso es una transacción corta. Quien la corre cede entre pasos (`startPruning`). */
  pruneSteps(): Iterable<unknown>
  close(): void
}

/** La base del runner: la de las ejecuciones, o en memoria si no hay (driver `memory`). */
export function databasePath(cfg: RunnerConfig): string {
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

  const conversations = new SqliteConversationStore(database)
  const improvements = new SqliteImprovementStore(database)
  const slackProposals = new SqliteSlackProposals(database)
  const agentConversations = new SqliteAgentConversations(database)

  // Hasta dónde llegó el vaciado de los payloads skipped, entre corridas de la poda.
  const skippedCursor: { at?: EventCursor } = {}
  return {
    activity: new SqliteActivity(
      new SqliteActivityReader(database),
      Date.now,
      pricingTable(cfg.pricing),
    ),
    conversations,
    agentConversations,
    improvements,
    slackProposals,
    traceInsight: new SqliteTraceInsight(database),
    dispatchJournal: {
      record: (entry) => {
        events.record(entry)
        notify(dispatchListeners, entry)
      },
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
    pruneSteps: () =>
      pruneSteps(
        cfg,
        database,
        [improvements, slackProposals],
        conversations,
        skippedCursor,
        agentConversations,
      ),
    close: () => database.close(),
  }
}

/** Hace `days` días, en ISO. */
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString()

/** La poda de la base de actividad, paso por paso: la traza y los eventos por lotes
 *  (`SqliteActivityReader.pruneSteps`), las mejoras y las conversaciones (tablas chicas), y al
 *  final el espacio liberado, de vuelta al disco por lotes (`vacuumSteps`). */
function* pruneSteps(
  cfg: RunnerConfig,
  database: Database,
  /** Las mejoras y las propuestas de Slack: se podan con los eventos. */
  proposals: Array<{ prune(cutoff: string): void }>,
  conversations: { prune(cutoff: string): void },
  skipped: { at?: EventCursor },
  /** Las de los agentes: vencen por su propio `ttlDays`, no por la retención de la bandeja. */
  agentConversations?: { prune(now: number): number },
): Generator<unknown> {
  const events = daysAgo(cfg.inbox.retentionDays)
  const traces = daysAgo(cfg.inbox.traceRetentionDays ?? cfg.inbox.retentionDays)
  const reader = new SqliteActivityReader(database)
  if (cfg.inbox.skippedPayloadDays !== undefined) {
    const from = skipped.at
    for (const step of reader.clearSkippedPayloads(daysAgo(cfg.inbox.skippedPayloadDays), {
      ...(from ? { from } : {}),
    })) {
      // Hasta dónde miró: la corrida siguiente sigue de ahí (un reinicio vuelve a empezar, una vez).
      skipped.at = step.cursor
      yield step
    }
  }
  yield* reader.pruneSteps({ events, traces })
  for (const store of proposals) store.prune(events)
  yield
  conversations.prune(daysAgo(cfg.inbox.conversationRetentionDays))
  yield
  if (agentConversations) yield { agentConversations: agentConversations.prune(Date.now()) }
  // Lo que se borró vuelve al disco, si la base está en `auto_vacuum = INCREMENTAL`.
  yield* reader.vacuumSteps()
}
